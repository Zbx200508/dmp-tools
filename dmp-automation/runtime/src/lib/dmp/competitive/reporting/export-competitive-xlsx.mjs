import { mkdir } from "node:fs/promises";
import path from "node:path";
import XLSX from "xlsx";
import {verifiedEntries} from '../validate-capture.mjs';

function flattenObject(value, prefix = "", target = {}) {
  if (value === null || value === undefined) {
    target[prefix || "value"] = value;
    return target;
  }

  if (Array.isArray(value)) {
    target[prefix || "value"] = JSON.stringify(value);
    return target;
  }

  if (typeof value !== "object") {
    target[prefix || "value"] = value;
    return target;
  }

  for (const [key, child] of Object.entries(value)) {
    const nextPrefix = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === "object" && !Array.isArray(child)) {
      flattenObject(child, nextPrefix, target);
      continue;
    }
    target[nextPrefix] = Array.isArray(child) ? JSON.stringify(child) : child;
  }
  return target;
}

function withAutoFilterAndWidths(sheet, columns, rows) {
  sheet["!autofilter"] = {
    ref: XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: Math.max(rows.length, 1), c: Math.max(columns.length - 1, 0) },
    }),
  };
  sheet["!cols"] = columns.map((key) => ({
    wch: Math.min(
      Math.max(
        12,
        key.length,
        ...rows.slice(0, 200).map((row) => String(row?.[key] ?? "").slice(0, 80).length),
      ) + 2,
      40,
    ),
  }));
  return sheet;
}

function applyColumnFormats(sheet, columns, rows, columnFormats = {}) {
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    for (let columnIndex = 0; columnIndex < columns.length; columnIndex += 1) {
      const columnName = columns[columnIndex];
      const format = columnFormats?.[columnName];
      if (!format) continue;

      const cellRef = XLSX.utils.encode_cell({ r: rowIndex + 1, c: columnIndex });
      const cell = sheet[cellRef];
      if (!cell || typeof cell.v !== "number") continue;
      cell.z = format;
    }
  }
}

function rowsToSheet(rows, columns = null, columnFormats = null) {
  const safeRows = rows.length ? rows : [{ note: "No data" }];
  const safeColumns = columns?.length ? columns : Object.keys(safeRows[0] || {});
  const aoa = [
    safeColumns,
    ...safeRows.map((row) => safeColumns.map((column) => row?.[column] ?? null)),
  ];
  const sheet = XLSX.utils.aoa_to_sheet(aoa);
  applyColumnFormats(sheet, safeColumns, safeRows, columnFormats || {});
  return withAutoFilterAndWidths(sheet, safeColumns, safeRows);
}

const DISPLAY_FORMATS = {
  percent2: "0.00%",
  percent4: "0.0000%",
  integer: "#,##0",
  decimal1: "#,##0.0",
  decimal2: "#,##0.00",
};

function truncateJson(value, maxLength = 20000) {
  const text = JSON.stringify(value ?? null);
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength)}...`;
}

function extractRowPayload(response) {
  const data = response?.data;
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.list)) return data.list;
  if (Array.isArray(data?.pageList)) return data.pageList;
  if (Array.isArray(data?.rows)) return data.rows;
  if (Array.isArray(data?.items)) return data.items;
  if (Array.isArray(data?.records)) return data.records;
  if (Array.isArray(data?.content)) return data.content;
  if (Array.isArray(data?.data)) return data.data;
  if (data && typeof data === "object") return [data];
  if (response && typeof response === "object") return [response];
  return [];
}

function getCaptureEntries(capture, bucketKeys) {
  return (bucketKeys || []).flatMap((bucketKey) =>
    (capture?.captures?.[bucketKey] || []).map((entry) => ({
      bucketKey,
      ...entry,
    })),
  );
}

function buildRowsFromEntries(entries, extraMeta = {}) {
  return (entries || []).flatMap((entry, index) => {
    const payloadRows = extractRowPayload(entry.response);
    if (payloadRows.length) {
      return payloadRows.map((item, payloadIndex) => ({
        ...extraMeta,
        bucketKey: entry.bucketKey || "",
        captureIndex: index + 1,
        payloadIndex: payloadIndex + 1,
        capturedAt: entry.capturedAt,
        competitionType: entry.request?.query?.competitionType || "",
        tagId: entry.request?.query?.tagId || "",
        moduleInstanceId: entry.request?.query?.moduleInstanceId || "",
        request_url: entry.request?.url || "",
        ...flattenObject(item),
      }));
    }

    return [
      {
        ...extraMeta,
        bucketKey: entry.bucketKey || "",
        captureIndex: index + 1,
        payloadIndex: 1,
        capturedAt: entry.capturedAt,
        competitionType: entry.request?.query?.competitionType || "",
        tagId: entry.request?.query?.tagId || "",
        moduleInstanceId: entry.request?.query?.moduleInstanceId || "",
        request_url: entry.request?.url || "",
        response_json: truncateJson(entry.response),
      },
    ];
  });
}

function buildTagChartRows(capture) {
  return Object.entries(capture?.tagCharts || {}).flatMap(([bucketKey, grouped]) =>
    Object.entries(grouped || {}).flatMap(([tagId, entries]) =>
      (entries || []).flatMap((entry, index) => {
        const payloadRows = extractRowPayload(entry.response);
        if (payloadRows.length) {
          return payloadRows.map((item, payloadIndex) => ({
            bucketKey,
            tagId,
            captureIndex: index + 1,
            payloadIndex: payloadIndex + 1,
            capturedAt: entry.capturedAt,
            competitionType: entry.request?.query?.competitionType || "",
            moduleInstanceId: entry.request?.query?.moduleInstanceId || "",
            request_url: entry.request?.url || "",
            ...flattenObject(item),
          }));
        }

        return [
          {
            bucketKey,
            tagId,
            captureIndex: index + 1,
            payloadIndex: 1,
            capturedAt: entry.capturedAt,
            competitionType: entry.request?.query?.competitionType || "",
            moduleInstanceId: entry.request?.query?.moduleInstanceId || "",
            request_url: entry.request?.url || "",
            response_json: truncateJson(entry.response),
          },
        ];
      }),
    ),
  );
}

function getCaptureContext(result) {
  const capture = result?.capture || null;
  const pageState = capture?.pageState || {};
  const { analysisPeriod, comparePeriod } = pickPeriods(pageState);
  const { selfItem, competitorItems } = pickItems(pageState);
  const competitor = competitorItems[0] || null;

  return {
    capture,
    pageState,
    analysisPeriod,
    comparePeriod,
    selfItem,
    competitor,
  };
}

function buildBusinessOverviewRows(result) {
  const { capture, pageState, analysisPeriod, comparePeriod, selfItem, competitor } = getCaptureContext(result);
  return [
    {
      分析模式: pageState?.analysisMode || "竞争商品分析",
      当前页签: pageState?.activeTab || "",
      分析对象名称: selfItem?.title || "",
      分析对象ID: selfItem?.itemId || "",
      对比对象名称: competitor?.title || "",
      对比对象ID: competitor?.itemId || "",
      分析周期: analysisPeriod || "",
      对比周期: comparePeriod || "",
      已抓取接口分桶: Object.keys(capture?.captures || {}).join(", "),
      已抓取画像分桶: Object.keys(capture?.tagCharts || {}).join(", "),
    },
  ];
}

function getCompetitiveBuildSummary(result) {
  const build = result?.build || {};
  const execution = build?.execution || {};
  const verification = execution.finalVerification || execution.verification || {};
  const capture = result?.capture || {};
  const pageState = capture?.pageState || {};
  const { analysisPeriod, comparePeriod, selfItem, competitor } = getCaptureContext(result);

  return [
    {
      执行状态: result?.status || "unknown",
      前置建包状态: build?.status || "skipped",
      竞争态势抓取状态: capture ? "captured" : "skipped",
      分析模式: pageState?.analysisMode || "竞争商品分析",
      当前页签: pageState?.activeTab || "",
      分析对象名称: selfItem?.title || "",
      分析对象ID: selfItem?.itemId || "",
      对比对象名称: competitor?.title || "",
      对比对象ID: competitor?.itemId || "",
      分析周期: analysisPeriod || "",
      对比周期: comparePeriod || "",
      模版商品数: build?.planSummary?.itemCount || 0,
      预期人群包数: build?.planSummary?.jobCount || 0,
      实际创建包数: execution.createdCount || 0,
      已跳过已存在: execution.skippedExistingJobs?.length || 0,
      校验命中数: Array.isArray(verification.found) ? verification.found.length : 0,
      漏建数: Array.isArray(verification.missing) ? verification.missing.length : 0,
      重复数: Array.isArray(verification.duplicates) ? verification.duplicates.length : 0,
      抓取分桶数: capture?.summary?.capturedBuckets?.length || 0,
      抓取响应数: capture?.summary?.totalCaptureCount || 0,
      JSON报告路径: result?.reportFile || "",
      Excel结果路径: result?.reportExport?.outputFile || "",
    },
  ];
}

function buildCompetitiveBuildPlanRows(result) {
  const jobs = Array.isArray(result?.build?.compiledJobs) ? result.build.compiledJobs : [];
  return jobs.map((job) => ({
    人群包名称: job?.crowdName || "",
    解析器: job?.audience?.resolverId || "",
    标签名称: job?.audience?.candidateTag?.tagName || job?.audience?.tagName || "",
    标签ID: job?.audience?.candidateTag?.tagId || job?.audience?.tagId || "",
    行为: Array.isArray(job?.audience?.logicTree?.children?.[0]?.behaviors)
      ? job.audience.logicTree.children[0].behaviors.join(",")
      : "",
    圈选对象: Array.isArray(job?.audience?.logicTree?.children?.[0]?.itemIds)
      ? job.audience.logicTree.children[0].itemIds.join(",")
      : "",
    逻辑草案: truncateJson(job?.audience?.logicTree, 12000),
  }));
}

function buildCaptureSummaryRows(capture) {
  return [
    ...Object.entries(capture?.summary?.captureCounts || {}).map(([bucketKey, count]) => ({
      分桶类型: "核心接口",
      分桶标识: bucketKey,
      抓取次数: count,
    })),
    ...Object.entries(capture?.summary?.tagChartCounts || {}).map(([bucketKey, count]) => ({
      分桶类型: "画像接口",
      分桶标识: bucketKey,
      抓取次数: count,
    })),
  ];
}

function buildBucketRows(bucketKey, entries) {
  return (entries || []).flatMap((entry, index) => {
    const payloadRows = extractRowPayload(entry.response);
    if (payloadRows.length) {
      return payloadRows.map((item, payloadIndex) => ({
        bucketKey,
        captureIndex: index + 1,
        payloadIndex: payloadIndex + 1,
        capturedAt: entry.capturedAt,
        competitionType: entry.request?.query?.competitionType || "",
        tagId: entry.request?.query?.tagId || "",
        moduleInstanceId: entry.request?.query?.moduleInstanceId || "",
        ...flattenObject(item),
      }));
    }

    return [
      {
        bucketKey,
        captureIndex: index + 1,
        payloadIndex: 1,
        capturedAt: entry.capturedAt,
        competitionType: entry.request?.query?.competitionType || "",
        tagId: entry.request?.query?.tagId || "",
        moduleInstanceId: entry.request?.query?.moduleInstanceId || "",
        response_json: truncateJson(entry.response),
      },
    ];
  });
}

function collectRawSummaryRows(capture) {
  const rows = [];

  for (const [bucketKey, entries] of Object.entries(capture?.captures || {})) {
    for (const entry of entries || []) {
      rows.push({
        bucketKey,
        capturedAt: entry.capturedAt,
        competitionType: entry.request?.query?.competitionType || "",
        tagId: entry.request?.query?.tagId || "",
        moduleInstanceId: entry.request?.query?.moduleInstanceId || "",
        request_json: truncateJson(entry.request),
        response_json: truncateJson(entry.response),
      });
    }
  }

  for (const [bucketKey, grouped] of Object.entries(capture?.tagCharts || {})) {
    for (const [tagId, entries] of Object.entries(grouped || {})) {
      for (const entry of entries || []) {
        rows.push({
          bucketKey,
          capturedAt: entry.capturedAt,
          competitionType: entry.request?.query?.competitionType || "",
          tagId,
          moduleInstanceId: entry.request?.query?.moduleInstanceId || "",
          request_json: truncateJson(entry.request),
          response_json: truncateJson(entry.response),
        });
      }
    }
  }

  return rows;
}

function cleanMetricName(value) {
  return String(value || "").replace(/[]/g, "").replace(/\s+/g, " ").trim();
}

function cleanLabel(value) {
  return String(value || "").replace(/[]/g, "").replace(/\s+/g, " ").trim();
}

function splitMetricAndChange(value) {
  const text = String(value || "").trim();
  const match = text.match(/^(.*?)(?:\s+([+-]?\d+(?:\.\d+)?%))$/);
  if (!match) {
    return {
      value: text,
      change: "",
    };
  }
  return {
    value: String(match[1] || "").trim(),
    change: String(match[2] || "").trim(),
  };
}

function pickPeriods(pageSection) {
  const periods = pageSection?.visiblePeriods || [];
  const labels = periods.map((item) => String(item || "").trim()).filter(Boolean);
  const dates = labels.filter((item) => /\d{4}-\d{2}-\d{2}|昨日|昨天/.test(item));
  let analysisPeriod = "";
  let comparePeriod = "";

  if (labels.includes("分析周期") && labels.includes("对比周期")) {
    const analysisIndex = labels.indexOf("分析周期");
    const compareIndex = labels.indexOf("对比周期");
    const analysisDates = labels
      .slice(analysisIndex + 1, compareIndex)
      .filter((item) => /\d{4}-\d{2}-\d{2}|昨日|昨天/.test(item));
    const compareDates = labels
      .slice(compareIndex + 1)
      .filter((item) => /\d{4}-\d{2}-\d{2}|昨日|昨天/.test(item));

    if (analysisDates.length >= 2) {
      analysisPeriod = `${analysisDates[0]}至${analysisDates[1]}`;
    } else if (analysisDates.length === 1) {
      analysisPeriod = `${analysisDates[0]}至昨日`;
    }

    if (compareDates.length >= 2) {
      comparePeriod = `${compareDates[0]}至${compareDates[1]}`;
    } else if (compareDates.length === 1) {
      comparePeriod = compareDates[0];
    }
  }

  if (!analysisPeriod) {
    analysisPeriod = dates.length >= 2 ? `${dates[0]}至${dates[1]}` : dates[0] || "";
  }
  if (!comparePeriod) {
    comparePeriod = dates.length >= 4 ? `${dates[2]}至${dates[3]}` : dates[2] || "";
  }
  return {
    analysisPeriod,
    comparePeriod,
  };
}

function pickItems(pageSection) {
  const items = pageSection?.items || [];
  const selfItem = items.find((item) => item.role === "self_item") || items[0] || null;
  const competitorItems = items.filter((item) => item.role !== "self_item");
  return {
    selfItem,
    competitorItems,
  };
}

// 一次抓取的pageState.items可能包含批内全部竞品，必须按调用方指定的targetItemId
// 精确挑出"这一份导出行"该用哪个竞品，而不是无脑取第一个——否则批内商品会串数据。
function pickTargetCompetitor(pageSection, targetItemId) {
  const { selfItem, competitorItems } = pickItems(pageSection);
  const normalizedTarget = normalizeEntityId(targetItemId);
  if (normalizedTarget && normalizedTarget === normalizeEntityId(selfItem?.itemId)) {
    return { selfItem, competitor: selfItem };
  }
  const competitor = normalizedTarget
    ? competitorItems.find((item) => normalizeEntityId(item?.itemId) === normalizedTarget) || null
    : competitorItems[0] || null;
  return { selfItem, competitor };
}

function normalizeEntityId(value) {
  if (Array.isArray(value)) return normalizeEntityId(value[0]);
  return String(value || "").trim();
}

function toNumericIfPossible(value) {
  if (typeof value === "number") return value;
  const text = String(value ?? "").trim();
  if (!text) return value;
  if (!/^-?\d+(?:\.\d+)?$/.test(text)) return value;
  return Number(text);
}

function getResponseList(response) {
  if (Array.isArray(response?.list)) return response.list;
  if (Array.isArray(response?.data?.list)) return response.data.list;
  if (Array.isArray(response?.rows)) return response.rows;
  if (Array.isArray(response?.data?.rows)) return response.data.rows;
  if (Array.isArray(response)) return response;
  return [];
}

function resolveCapturedEntity(entry, pageState) {
  const body = entry?.request?.body || {};
  const targetId =
    normalizeEntityId(body?.competitorIds) ||
    normalizeEntityId(body?.compareItemId) ||
    normalizeEntityId(body?.entityId) ||
    normalizeEntityId(entry?.request?.query?.competitorIds) ||
    normalizeEntityId(entry?.request?.query?.entityId);
  const { selfItem, competitorItems } = pickItems(pageState);
  const allItems = [selfItem, ...competitorItems].filter(Boolean);
  const matched = allItems.find((item) => normalizeEntityId(item?.itemId) === targetId) || null;

  if (matched) {
    return {
      name: matched.title || "",
      itemId: matched.itemId || "",
      objectType: matched.role === "self_item" ? "分析对象" : "竞争商品",
    };
  }

  if (targetId) {
    return { name: "", itemId: targetId, objectType: "待核验对象" };
  }

  return {
    name: targetId || "",
    itemId: targetId || "",
    objectType: targetId && targetId === normalizeEntityId(selfItem?.itemId) ? "分析对象" : "竞争商品",
  };
}

function buildStructureRowsFromCapture(entries, pageState, columnConfig, targetItemId) {
  const { analysisPeriod, comparePeriod } = pickPeriods(pageState);
  const normalizedTarget = normalizeEntityId(targetItemId);
  // 这类接口是每个竞品各发一次独立请求，entry本身就带着具体的竞品id（在resolveCapturedEntity里解析）。
  // 本店行已移除，只保留竞品行；同时只保留目标商品自己那一条，避免同批其它竞品的行被重复贴上来。
  return (entries || [])
    .filter((entry) => {
      const entity = resolveCapturedEntity(entry, pageState);
      if (entity.objectType !== "竞争商品" && normalizeEntityId(entity.itemId) !== normalizedTarget) return false;
      if (!normalizedTarget) return true;
      return normalizeEntityId(entity.itemId) === normalizedTarget;
    })
    .map((entry) => {
    const entity = resolveCapturedEntity(entry, pageState);
    const items = getResponseList(entry.response);
    const row = {
      商品名称: entity.name,
      商品id: entity.itemId,
      对象类型: entity.objectType,
      分析周期: analysisPeriod,
      对比周期: comparePeriod,
    };

    for (const column of Object.values(columnConfig)) {
      row[column] = "";
    }

    for (const item of items) {
      const label = cleanLabel(item?.channelName || item?.name || item?.label || "");
      const targetColumn = columnConfig[label];
      if (!targetColumn) continue;
      row[targetColumn] = item?.clickRate ?? item?.costRate ?? item?.value ?? "";
    }

    return row;
  });
}

function extractAudienceContext(body) {
  const groups = body?.selectTagOptionSetDTO?.selectTagOptionSetDTO || [];
  const selects = groups.flatMap((group) => Array.isArray(group?.selects) ? group.selects : []);
  const itemId = selects
    .map((item) => String(item?.values || "").trim())
    .find((value) => /^\d{6,}(,\d{6,})*$/.test(value)) || "";
  const behavior = selects
    .map((item) => String(item?.names || "").trim())
    .find((value) => ["浏览", "搜索", "收藏", "加购", "购买"].includes(value)) || "";
  const period = selects
    .map((item) => String(item?.names || "").trim())
    .find((value) => /最近\d+天/.test(value)) || "";
  return {
    itemId,
    behavior,
    period,
  };
}

function buildAudienceRowsFromTagCharts(capture) {
  const entries = Object.values(capture?.tagCharts?.tag_chart_102 || {}).flatMap((list) => list || []);
  const pageState = capture?.pageState || {};
  const { analysisPeriod, comparePeriod } = pickPeriods(pageState);

  const latest = new Map();
  for(const entry of entries){const body=entry.request?.body||{};latest.set(JSON.stringify(body),entry);}
  return [...latest.values()].filter(e=>e.response?.info?.ok===true).flatMap((entry) => {
    const context = extractAudienceContext(entry?.request?.body || {});
    const entity = resolveCapturedEntity({
      ...entry,
      request: {
        ...(entry?.request || {}),
        body: {
          entityId: context.itemId,
        },
      },
    }, pageState);
    const chartRows = entry?.response?.data?.result?.chartDataFull || [];

    return chartRows.map((item) => ({
      商品名称: context.itemId.includes(',') ? '所列商品合并人群' : entity.name,
      商品id: context.itemId,
      对象类型: context.itemId.includes(',') ? '竞争商品合并人群' : entity.objectType,
      行为: context.behavior,
      画像周期: context.period || '接口未声明周期',
      标签名称: item?.tagName || "",
      选项名称: item?.optionName || "",
      占比: toNumericIfPossible(item?.rate ?? ""),
      覆盖人数: toNumericIfPossible(item?.optionNum ?? ""),
      关联业务分析周期: analysisPeriod,
      说明: '画像按其实际请求周期，不能视为业务历史月份画像',
    }));
  });
}

function getMetricPair(metricNode, selfId, competitorId) {
  const list = Array.isArray(metricNode?.competitorList) ? metricNode.competitorList : [];
  const pick = (targetId) =>
    list.find((item) => normalizeEntityId(item?.competitorId) === normalizeEntityId(targetId)) || null;

  return {
    self: pick(selfId),
    competitor: pick(competitorId),
  };
}

function buildEntityCompareRowsFromObject(data, pageState, metricConfig, targetItemId) {
  const { analysisPeriod, comparePeriod } = pickPeriods(pageState);
  const { selfItem, competitor } = pickTargetCompetitor(pageState, targetItemId);
  const selfId = normalizeEntityId(selfItem?.itemId);
  const competitorId = normalizeEntityId(competitor?.itemId);
  if (!competitorId) return [];

  const competitorRow = {
    商品名称: competitor?.title || "",
    商品id: competitor?.itemId || "",
    对象类型: competitorId === selfId ? "分析对象" : "竞争商品",
    分析周期: analysisPeriod,
    对比周期: comparePeriod,
  };

  for (const [metricKey, columnName] of Object.entries(metricConfig)) {
    const pair = getMetricPair(data?.[metricKey], selfId, competitorId);
    competitorRow[columnName] = pair.competitor?.base ?? "";
  }

  return [competitorRow];
}

function buildBaseControlRows(entries, pageState, targetItemId) {
  const entry = (entries || [])[0];
  const data = entry?.response?.data || {};
  return buildEntityCompareRowsFromObject(data, pageState, {
    click: "点击量控比",
    cartCnt: "加购量控比",
    alipayCnt: "成交笔数控比",
  }, targetItemId);
}

function buildManageIndicatorRows(entries, pageState, targetItemId) {
  const entry = (entries || [])[0];
  const data = entry?.response?.data || {};
  return buildEntityCompareRowsFromObject(data, pageState, {
    cartRate: "整体加购率",
    alipayConversion: "整体成交转化率",
    averageOrderValue: "整体笔单价",
    click: "整体IPV",
    buyCrowdGmvRate: "新客成交占比",
    alipayCnt: "整体成交笔数",
  }, targetItemId);
}

function buildPromotionIndicatorRows(entries, pageState, targetItemId) {
  const entry = (entries || [])[0];
  const data = entry?.response?.data || {};
  return buildEntityCompareRowsFromObject(data, pageState, {
    alipayCnt1d: "当天引导成交笔数",
    clickCost: "单次点击成本",
    roi1d: "当天引导ROI",
    click: "付费点击量",
  }, targetItemId);
}

function flattenFlowChannels(channels, parentName = "") {
  const result = [];
  for (const channel of channels || []) {
    const name = cleanLabel(channel?.channelName || "");
    if (!name) continue;
    result.push({
      parentName,
      channel,
      name,
    });
    const subChannels = Array.isArray(channel?.subChannels) ? channel.subChannels : [];
    for (const item of flattenFlowChannels(subChannels, name)) {
      result.push(item);
    }
  }
  return result;
}

function getChannelMetricValue(channel, metricKey, targetId) {
  const metricNode = channel?.[metricKey];
  const pair = getMetricPair(metricNode, targetId, targetId);
  return pair.self?.base ?? "";
}

function buildFlowIndicatorRows(entries, pageState, targetItemId) {
  const entry = (entries || [])[0];
  const channels = entry?.response?.data?.list || [];
  const flattened = flattenFlowChannels(channels);
  const { analysisPeriod, comparePeriod } = pickPeriods(pageState);
  const { competitor } = pickTargetCompetitor(pageState, targetItemId);
  const competitorId = normalizeEntityId(competitor?.itemId);
  if (!competitorId) return [];
  const rows = [];

  for (const item of flattened) {
    const parentName = item.parentName || "";
    const channel = item.channel;
    const name = item.name;

    // 本店行已移除，只保留竞品行
    rows.push({
      商品名称: competitor?.title || "",
      商品id: competitor?.itemId || "",
      对象类型: competitor?.role === "self_item" ? "分析对象" : "竞争商品",
      上级流量名称: parentName,
      流量名称: name,
      当天引导成交笔数: getChannelMetricValue(channel, "alipayCnt1d", competitorId),
      当天引导成交转化率: getChannelMetricValue(channel, "alipayConversion1d", competitorId),
      广告点击率: getChannelMetricValue(channel, "clickRate", competitorId),
      当天引导加购率: getChannelMetricValue(channel, "cartRate1d", competitorId),
      广告当天引导ROI: getChannelMetricValue(channel, "roi1d", competitorId),
      点击量: getChannelMetricValue(channel, "click", competitorId),
      分析周期: analysisPeriod,
      对比周期: comparePeriod,
    });
  }

  return rows;
}

function parseBaseMetricRows(pageSection, tableIndex, metricConfig, includeComparePeriod = false) {
  const { analysisPeriod, comparePeriod } = pickPeriods(pageSection);
  const { selfItem, competitorItems } = pickItems(pageSection);
  const competitor = competitorItems[0] || null;
  const rows = pageSection?.visibleTables?.[tableIndex]?.rows || [];
  const metrics = {};

  for (const row of rows) {
    const cells = (row?.cells || []).map((cell) => cleanLabel(cell?.text));
    const metricName = cleanMetricName(cells.length >= 4 ? cells[1] : cells[0] || "");
    if (!metricName) continue;
    const targetKey = Object.keys(metricConfig).find((key) => key === metricName);
    if (!targetKey) continue;

    const selfPayload = splitMetricAndChange(
      cells.length >= 4 ? cells[2] || "" : cells[1] || "",
    );
    const competitorPayload = splitMetricAndChange(
      cells.length >= 4 ? cells[3] || "" : cells[2] || "",
    );
    metrics[targetKey] = {
      selfValue: selfPayload.value,
      selfChange: selfPayload.change,
      competitorValue: competitorPayload.value,
      competitorChange: competitorPayload.change,
    };
  }

  const selfRow = {
    商品名称: selfItem?.title || "",
    商品id: selfItem?.itemId || "",
    分析周期: analysisPeriod,
    ...(includeComparePeriod ? { 对比周期: comparePeriod } : {}),
  };
  const competitorRow = {
    商品名称: competitor?.title || "竞争商品A",
    商品id: competitor?.itemId || "",
    分析周期: analysisPeriod,
    ...(includeComparePeriod ? { 对比周期: comparePeriod } : {}),
  };

  for (const [label, columns] of Object.entries(metricConfig)) {
    selfRow[columns.value] = metrics[label]?.selfValue || "";
    if (columns.change) selfRow[columns.change] = metrics[label]?.selfChange || "";
    competitorRow[columns.value] = metrics[label]?.competitorValue || "";
    if (columns.change) competitorRow[columns.change] = metrics[label]?.competitorChange || "";
  }

  return [competitorRow];
}

function parseCoreIndicatorRows(pageSection) {
  const { analysisPeriod, comparePeriod } = pickPeriods(pageSection);
  const { selfItem, competitorItems } = pickItems(pageSection);
  const competitor = competitorItems[0] || null;
  const rows = pageSection?.visibleTables?.[2]?.rows || [];
  const result = [];

  let currentParent = "";
  for (const row of rows) {
    const cells = (row?.cells || []).map((cell) => cleanLabel(cell?.text));
    if (!cells.length) continue;

    const label = cells.length >= 4 ? cells[1] || "" : cells[0] || "";
    const cleaned = cleanLabel(label)
      .replace(/\s+人\s+词$/, "")
      .replace(/\s+人$/, "")
      .trim();
    if (!cleaned) continue;
    if (cleaned.includes("请将表格右上角")) continue;
    if (cleaned === "-- --" || cleaned === "--") continue;
    if (cleaned === "内容营销" || cleaned === "全站推广") {
      currentParent = "";
    }

    const selfPayload = splitMetricAndChange(
      cells.length >= 4 ? cells[2] || "" : cells[1] || "",
    );
    const competitorPayload = splitMetricAndChange(
      cells.length >= 4 ? cells[3] || "" : cells[2] || "",
    );

    const isParent = cleaned === "内容营销" || cleaned === "全站推广" || cleaned === "关键词推广" || cleaned === "人群推广";
    if (cleaned === "超级直播" || cleaned === "货品全站推广") {
      if (cleaned === "超级直播") currentParent = "内容营销";
      if (cleaned === "货品全站推广") currentParent = "全站推广";
    } else if (cleaned === "内容营销" || cleaned === "全站推广") {
      currentParent = cleaned;
    }

    const parentName = isParent ? "" : currentParent;
    // 本店行已移除，只保留竞品行
    result.push({
      商品名称: competitor?.title || "竞争商品A",
      商品id: competitor?.itemId || "",
      对象类型: "竞争商品",
      上级流量名称: parentName,
      流量名称: cleaned,
      当天引导成交笔数: "",
      当天引导成交转化率: "",
      广告点击率: "",
      当天引导加购率: "",
      广告当天引导ROI: "",
      点击量: competitorPayload.value,
      点击量变化率: competitorPayload.change,
      分析周期: analysisPeriod,
      对比周期: comparePeriod,
    });
  }

  return result;
}

function buildPlaceholderStructureRows({
  analysisPeriod,
  comparePeriod,
  selfItem,
  competitor,
  columns,
  note,
}) {
  // 本店行已移除，只保留竞品行
  const entities = [
    {
      商品名称: competitor?.title || "",
      商品id: competitor?.itemId || "",
      对象类型: "竞争商品",
    },
  ];

  return entities.map((item) => {
    const row = {
      ...item,
      分析周期: analysisPeriod,
      对比周期: comparePeriod,
    };
    for (const column of columns) {
      row[column] = "";
    }
    row.备注 = note;
    return row;
  });
}

function buildCompetePageStructuredSheets(pageResult) {
  const base = pageResult?.基础分析 || {};
  const flow = pageResult?.流量分析 || {};
  const audience = pageResult?.客群分析 || {};
  const { analysisPeriod, comparePeriod } = pickPeriods(base);
  const { selfItem, competitorItems } = pickItems(base);
  const competitor = competitorItems[0] || null;

  const manageRows = parseBaseMetricRows(
    base,
    1,
    {
      "整体加购率": { value: "整体加购率" },
      "整体成交转化率": { value: "整体成交转化率" },
      "整体笔单价": { value: "整体笔单价" },
      "整体IPV": { value: "整体IPV" },
      "整体成交笔数": { value: "整体成交笔数" },
    },
    true,
  ).map((row) => ({
    ...row,
    新客成交占比: "",
  }));

  const promotionRows = parseBaseMetricRows(
    base,
    3,
    {
      "当天引导成交笔数": { value: "当天引导成交笔数", change: "当天引导成交笔数变化率" },
      "单次点击成本": { value: "单次点击成本", change: "单次点击成本变化率" },
      "当天引导ROI": { value: "当天引导ROI", change: "当天引导ROI变化率" },
      "付费点击量": { value: "付费点击量", change: "付费点击量变化率" },
    },
    true,
  );

  const flowRows = parseCoreIndicatorRows(flow);
  const paidFreeRows = buildPlaceholderStructureRows({
    analysisPeriod,
    comparePeriod,
    selfItem,
    competitor,
    columns: ["付费", "免费搜索", "免费推荐", "免费其他"],
    note: "当前仅完成页面级结构化导出，渠道占比待接口层补采集。",
  });
  const investorRows = buildPlaceholderStructureRows({
    analysisPeriod,
    comparePeriod,
    selfItem,
    competitor,
    columns: ["关键词推广", "内容营销", "全站推广", "人群推广", "店铺运营"],
    note: "当前仅完成页面级结构化导出，投资结构占比待接口层补采集。",
  });
  const audienceRows = buildPlaceholderStructureRows({
    analysisPeriod: pickPeriods(audience).analysisPeriod || analysisPeriod,
    comparePeriod: pickPeriods(audience).comparePeriod || comparePeriod,
    selfItem,
    competitor,
    columns: ["用户年龄", "城市等级"],
    note: "当前仅完成标签层识别，画像分布明细待接口层补采集。",
  });
  const noteRows = [
    {
      模块: "付免流量结构",
      状态: "待补采集",
      说明:
        "当前页面 DOM 仅抓到图表说明文案，未抓到可稳定落表的渠道占比数值。后续需补接口抓包或图表数据解析。",
      分析对象商品: selfItem?.title || "",
      对比对象商品: competitor?.title || "",
      分析周期: analysisPeriod,
      对比周期: comparePeriod,
    },
    {
      模块: "无界投资结构",
      状态: "待补采集",
      说明:
        "当前页面 DOM 仅抓到图表说明文案，未抓到可稳定落表的投资结构占比数值。后续需补接口抓包或图表数据解析。",
      分析对象商品: selfItem?.title || "",
      对比对象商品: competitor?.title || "",
      分析周期: analysisPeriod,
      对比周期: comparePeriod,
    },
    {
      模块: "客群分析",
      状态: "待补采集",
      说明:
        "当前页面仅抓到画像标签名称，未抓到各分组占比明细。若要导出完整画像表，需要补客群图表接口层解析。",
      分析对象商品: selfItem?.title || "",
      对比对象商品: competitor?.title || "",
      分析周期: pickPeriods(audience).analysisPeriod || analysisPeriod,
      对比周期: pickPeriods(audience).comparePeriod || comparePeriod,
    },
  ];

  const overviewRows = [
    {
      页面类型: "竞争商品分析",
      分析对象商品: selfItem?.title || "",
      分析对象商品id: selfItem?.itemId || "",
      对比对象商品: competitor?.title || "",
      对比对象商品id: competitor?.itemId || "",
      分析周期: analysisPeriod,
      对比周期: comparePeriod,
      已结构化Sheet: "经营指标对比,推广指标对比,核心指标,付免流量结构,无界投资结构,客群分析",
      待补Sheet: "渠道占比与画像分布接口补采集",
    },
  ];

  return [
    { name: "总览", rows: overviewRows },
    {
      name: "经营指标对比",
      rows: manageRows,
      formats: {
        整体加购率: DISPLAY_FORMATS.percent2,
        整体成交转化率: DISPLAY_FORMATS.percent2,
        新客成交占比: DISPLAY_FORMATS.percent2,
        整体笔单价: DISPLAY_FORMATS.decimal1,
        整体IPV: DISPLAY_FORMATS.integer,
        整体成交笔数: DISPLAY_FORMATS.integer,
      },
    },
    {
      name: "推广指标对比",
      rows: promotionRows,
      formats: {
        当天引导成交笔数: DISPLAY_FORMATS.integer,
        单次点击成本: DISPLAY_FORMATS.decimal2,
        当天引导ROI: DISPLAY_FORMATS.decimal2,
        付费点击量: DISPLAY_FORMATS.integer,
      },
    },
    {
      name: "核心指标",
      rows: flowRows,
      formats: {
        当天引导成交笔数: DISPLAY_FORMATS.integer,
        当天引导成交转化率: DISPLAY_FORMATS.percent2,
        广告点击率: DISPLAY_FORMATS.percent2,
        当天引导加购率: DISPLAY_FORMATS.percent2,
        广告当天引导ROI: DISPLAY_FORMATS.decimal2,
        点击量: DISPLAY_FORMATS.integer,
      },
    },
    {
      name: "付免流量结构",
      rows: paidFreeRows,
      formats: {
        付费: DISPLAY_FORMATS.percent2,
        免费搜索: DISPLAY_FORMATS.percent2,
        免费推荐: DISPLAY_FORMATS.percent2,
        免费其他: DISPLAY_FORMATS.percent2,
      },
    },
    {
      name: "无界投资结构",
      rows: investorRows,
      formats: {
        关键词推广: DISPLAY_FORMATS.percent2,
        内容营销: DISPLAY_FORMATS.percent2,
        全站推广: DISPLAY_FORMATS.percent2,
        人群推广: DISPLAY_FORMATS.percent2,
        店铺运营: DISPLAY_FORMATS.percent2,
      },
    },
    {
      name: "客群分析",
      rows: audienceRows,
      formats: {
        占比: DISPLAY_FORMATS.percent2,
        覆盖人数: DISPLAY_FORMATS.integer,
      },
    },
    { name: "待补采集说明", rows: noteRows },
    {
      name: "原始页面抓取",
      rows: [
        {
          raw_json: truncateJson(pageResult, 60000),
        },
      ],
    },
  ];
}

function looksLikeCompetePageScrape(result) {
  return Boolean(result?.基础分析 && result?.流量分析);
}

function looksLikeRawCapturePayload(result) {
  return Boolean(result?.pageState && (result?.captures || result?.tagCharts));
}

function looksLikeBatchCaptureResult(result) {
  return Array.isArray(result?.captureBatch?.results);
}

function appendSheetRows(map, sheetName, rows) {
  if (!rows?.length) return;
  const current = map.get(sheetName) || [];
  current.push(...rows);
  map.set(sheetName, current);
}

export function buildCapturedResultSheets(result, targetItemId) {
  const { capture, analysisPeriod, comparePeriod, selfItem, competitor } = getCaptureContext(result);
  const dates=(analysisPeriod||'').match(/\d{4}-\d{2}-\d{2}/g)||[];
  const dateRange=capture?.requestPeriod||(dates.length===2?{beginDate:dates[0],endDate:dates[1]}:null);
  const businessBuckets = [
    { name: "竞争控比分析", keys: ["item_base_control", "shop_base_control"] },
    { name: "经营指标对比", keys: ["item_manage_indicator", "shop_manage_indicator"] },
    { name: "推广指标对比", keys: ["item_promotion_indicator", "shop_promotion_indicator"] },
    { name: "核心指标", keys: ["item_flow_indicator", "shop_flow_indicator"] },
    { name: "付免流量结构", keys: ["item_paid_free", "shop_paid_free"] },
    { name: "无界投资结构", keys: ["item_investor", "shop_investor"] },
    { name: "客群分析", keys: ["item_crowd_structural", "shop_crowd_structural"] },
    { name: "竞争商品列表", keys: ["benchmark_shoplist"] },
  ];

  const sheets = [
    { name: "业务总览", rows: buildBusinessOverviewRows(result) },
  ];

  // 批量抓取里一次请求可能覆盖批内全部竞品，targetItemId 指定"这份sheet该导出哪个商品"，
  // 各builder内部按此精确匹配，避免同批其它竞品的数据串进来。
  const structuredBucketBuilders = {
    "竞争控比分析": (entries) => buildBaseControlRows(entries, capture?.pageState || {}, targetItemId),
    "经营指标对比": (entries) => buildManageIndicatorRows(entries, capture?.pageState || {}, targetItemId),
    "推广指标对比": (entries) => buildPromotionIndicatorRows(entries, capture?.pageState || {}, targetItemId),
    "核心指标": (entries) => buildFlowIndicatorRows(entries, capture?.pageState || {}, targetItemId),
    "付免流量结构": (entries) =>
      buildStructureRowsFromCapture(entries, capture?.pageState || {}, {
        付费: "付费",
        免费搜索: "免费搜索",
        免费推荐: "免费推荐",
        免费其他: "免费其他",
        效果广告: "付费",
        "品牌及站外广告": "付费",
      }, targetItemId),
    "无界投资结构": (entries) =>
      buildStructureRowsFromCapture(entries, capture?.pageState || {}, {
        关键词推广: "关键词推广",
        内容营销: "内容营销",
        全站推广: "全站推广",
        人群推广: "人群推广",
        店铺运营: "店铺运营",
      }, targetItemId),
    "客群分析": () => buildAudienceRowsFromTagCharts(capture),
  };
  const structuredBucketFormats = {
    "竞争控比分析": {
      点击量控比: DISPLAY_FORMATS.percent2,
      加购量控比: DISPLAY_FORMATS.percent2,
      成交笔数控比: DISPLAY_FORMATS.percent2,
    },
    "经营指标对比": {
      整体加购率: DISPLAY_FORMATS.percent2,
      整体成交转化率: DISPLAY_FORMATS.percent2,
      新客成交占比: DISPLAY_FORMATS.percent2,
      整体笔单价: DISPLAY_FORMATS.decimal1,
      整体IPV: DISPLAY_FORMATS.integer,
      整体成交笔数: DISPLAY_FORMATS.integer,
    },
    "推广指标对比": {
      当天引导成交笔数: DISPLAY_FORMATS.integer,
      单次点击成本: DISPLAY_FORMATS.decimal2,
      当天引导ROI: DISPLAY_FORMATS.decimal2,
      付费点击量: DISPLAY_FORMATS.integer,
    },
    "核心指标": {
      当天引导成交笔数: DISPLAY_FORMATS.integer,
      当天引导成交转化率: DISPLAY_FORMATS.percent2,
      广告点击率: DISPLAY_FORMATS.percent2,
      当天引导加购率: DISPLAY_FORMATS.percent2,
      广告当天引导ROI: DISPLAY_FORMATS.decimal2,
      点击量: DISPLAY_FORMATS.integer,
    },
    "付免流量结构": {
      付费: DISPLAY_FORMATS.percent2,
      免费搜索: DISPLAY_FORMATS.percent2,
      免费推荐: DISPLAY_FORMATS.percent2,
      免费其他: DISPLAY_FORMATS.percent2,
    },
    "无界投资结构": {
      关键词推广: DISPLAY_FORMATS.percent2,
      内容营销: DISPLAY_FORMATS.percent2,
      全站推广: DISPLAY_FORMATS.percent2,
      人群推广: DISPLAY_FORMATS.percent2,
      店铺运营: DISPLAY_FORMATS.percent2,
    },
    "客群分析": {
      占比: DISPLAY_FORMATS.percent2,
      覆盖人数: DISPLAY_FORMATS.integer,
    },
  };

  for (const bucket of businessBuckets) {
    const rawEntries = getCaptureEntries(capture, bucket.keys);
    const entries = bucket.keys.some(k=>/^item_|^shop_/.test(k))&&bucket.name!=='客群分析'
      ? verifiedEntries(rawEntries,targetItemId,dateRange) : rawEntries;
    if (!entries.length && bucket.name !== "客群分析") continue;
    const rows = structuredBucketBuilders[bucket.name]
      ? structuredBucketBuilders[bucket.name](entries)
      : buildRowsFromEntries(entries, {
          sheetName: bucket.name,
        });
    sheets.push({
      name: bucket.name,
      rows,
      formats: structuredBucketFormats[bucket.name] || null,
    });
  }

  const tagChartRows = buildTagChartRows(capture);
  if (tagChartRows.length) {
    sheets.push({
      name: "客群标签图",
      rows: tagChartRows,
    });
  }

  sheets.push({
    name: "抓取摘要",
    rows: buildCaptureSummaryRows(capture),
  });

  sheets.push({
    name: "页面信息",
    rows: [
      {
        分析周期: analysisPeriod,
        对比周期: comparePeriod,
        分析对象名称: selfItem?.title || "",
        分析对象ID: selfItem?.itemId || "",
        对比对象名称: competitor?.title || "",
        对比对象ID: competitor?.itemId || "",
        页面地址: capture?.pageUrl || "",
        来源地址: capture?.sourceUrl || "",
        当前页签: capture?.pageState?.activeTab || "",
        分析模式: capture?.pageState?.analysisMode || "",
      },
    ],
  });

  sheets.push({
    name: "原始请求汇总",
    rows: collectRawSummaryRows(capture),
  });

  for (const [bucketKey, entries] of Object.entries(capture?.captures || {})) {
    sheets.push({
      name: bucketKey,
      rows: buildBucketRows(bucketKey, entries),
    });
  }

  for (const [bucketKey, grouped] of Object.entries(capture?.tagCharts || {})) {
    const rows = Object.entries(grouped || {}).flatMap(([tagId, entries]) =>
      buildBucketRows(bucketKey, entries).map((row) => ({
        tagId,
        ...row,
      })),
    );
    sheets.push({
      name: bucketKey,
      rows,
    });
  }

  return sheets;
}

async function exportFromPageScrape(outputFile, result) {
  const workbook = XLSX.utils.book_new();
  const sheets = buildCompetePageStructuredSheets(result);
  for (const sheet of sheets) {
    XLSX.utils.book_append_sheet(
      workbook,
      rowsToSheet(sheet.rows, null, sheet.formats || null),
      sheet.name.slice(0, 31),
    );
  }
  const absoluteOutputFile = path.resolve(outputFile);
  await mkdir(path.dirname(absoluteOutputFile), { recursive: true });
  XLSX.writeFile(workbook, absoluteOutputFile);
  return {
    outputFile: absoluteOutputFile,
    sheetNames: workbook.SheetNames,
    mode: "page_scrape_structured",
  };
}

async function exportFromCapturedResult(outputFile, result) {
  const workbook = XLSX.utils.book_new();
  const summaryRows = getCompetitiveBuildSummary(result);
  XLSX.utils.book_append_sheet(workbook, rowsToSheet(summaryRows), "执行摘要");

  const buildRows = buildCompetitiveBuildPlanRows(result);
  if (buildRows.length) {
    XLSX.utils.book_append_sheet(workbook, rowsToSheet(buildRows), "前置对象清单");
  }

  const sheets = buildCapturedResultSheets(result);
  for (const sheet of sheets) {
    XLSX.utils.book_append_sheet(
      workbook,
      rowsToSheet(sheet.rows, null, sheet.formats || null),
      sheet.name.slice(0, 31),
    );
  }

  const absoluteOutputFile = path.resolve(outputFile);
  await mkdir(path.dirname(absoluteOutputFile), { recursive: true });
  XLSX.writeFile(workbook, absoluteOutputFile);
  return {
    outputFile: absoluteOutputFile,
    sheetNames: workbook.SheetNames,
    mode: "captured_result",
  };
}

async function exportFromBatchCapturedResult(outputFile, result) {
  const workbook = XLSX.utils.book_new();
  const batch = result?.captureBatch || {};
  const items = Array.isArray(batch.results) ? batch.results : [];
  const sheetRows = new Map();
  XLSX.utils.book_append_sheet(workbook, rowsToSheet(items.map((item,index)=>({序号:index+1,商品ID:item.input?.itemId||'',商品名称:item.input?.productName||'',状态:item.status,代码:item.code||'',查询范围:item.scope||'competitive_item_selector',说明:item.error||'',角色:item.selection?.role||''}))), '执行结果');

  let outputIndex = 0;
  for (const item of items) {
    if (!["captured","partial_capture"].includes(item.status) || !item.capture) continue;
    outputIndex += 1;
    // 批量抓取时一次capture可能覆盖同批全部竞品，这里必须传入本条item自己的itemId，
    // 让各sheet的builder精确挑出这一个商品的数据，而不是整批共享的第一个竞品。
    const targetItemId = item?.selection?.itemId || item?.input?.itemId || "";
    const perSheets = buildCapturedResultSheets({
      status: "captured",
      capture: item.capture,
    }, targetItemId);

    for (const sheet of perSheets) {
      const rows = (sheet.rows || []).map((row) => ({
        序号: outputIndex,
        输入商品ID: item?.input?.itemId || "",
        输入商品名称: item?.input?.productName || "",
        ...row,
      }));
      appendSheetRows(sheetRows, sheet.name, rows);
    }
  }

  const formatsBySheet = {
    "竞争控比分析": {
      点击量控比: DISPLAY_FORMATS.percent2,
      加购量控比: DISPLAY_FORMATS.percent2,
      成交笔数控比: DISPLAY_FORMATS.percent2,
    },
    "经营指标对比": {
      整体加购率: DISPLAY_FORMATS.percent2,
      整体成交转化率: DISPLAY_FORMATS.percent2,
      新客成交占比: DISPLAY_FORMATS.percent2,
      整体笔单价: DISPLAY_FORMATS.decimal1,
      整体IPV: DISPLAY_FORMATS.integer,
      整体成交笔数: DISPLAY_FORMATS.integer,
    },
    "推广指标对比": {
      当天引导成交笔数: DISPLAY_FORMATS.integer,
      单次点击成本: DISPLAY_FORMATS.decimal2,
      当天引导ROI: DISPLAY_FORMATS.decimal2,
      付费点击量: DISPLAY_FORMATS.integer,
    },
    "核心指标": {
      当天引导成交笔数: DISPLAY_FORMATS.integer,
      当天引导成交转化率: DISPLAY_FORMATS.percent2,
      广告点击率: DISPLAY_FORMATS.percent2,
      当天引导加购率: DISPLAY_FORMATS.percent2,
      广告当天引导ROI: DISPLAY_FORMATS.decimal2,
      点击量: DISPLAY_FORMATS.integer,
    },
    "付免流量结构": {
      付费: DISPLAY_FORMATS.percent2,
      免费搜索: DISPLAY_FORMATS.percent2,
      免费推荐: DISPLAY_FORMATS.percent2,
      免费其他: DISPLAY_FORMATS.percent2,
    },
    "无界投资结构": {
      关键词推广: DISPLAY_FORMATS.percent2,
      内容营销: DISPLAY_FORMATS.percent2,
      全站推广: DISPLAY_FORMATS.percent2,
      人群推广: DISPLAY_FORMATS.percent2,
      店铺运营: DISPLAY_FORMATS.percent2,
    },
  };

  // 只保留这6个业务sheet，其余(业务总览/客群分析/抓取摘要/页面信息/原始请求汇总等)不再导出
  for (const sheetName of [
    "竞争控比分析",
    "经营指标对比",
    "推广指标对比",
    "核心指标",
    "付免流量结构",
    "无界投资结构",
  ]) {
    const rows = sheetRows.get(sheetName) || [];
    if (!rows.length) continue;
    XLSX.utils.book_append_sheet(
      workbook,
      rowsToSheet(rows, null, formatsBySheet[sheetName] || null),
      sheetName.slice(0, 31),
    );
  }

  const absoluteOutputFile = path.resolve(outputFile);
  await mkdir(path.dirname(absoluteOutputFile), { recursive: true });
  XLSX.writeFile(workbook, absoluteOutputFile);
  const portraitBook=XLSX.utils.book_new(),seenCaptures=new Set(),portraitRows=[];
  for(const item of items){if(!item.capture)continue;const signature=JSON.stringify(item.capture.tagCharts);if(seenCaptures.has(signature))continue;seenCaptures.add(signature);portraitRows.push(...buildAudienceRowsFromTagCharts(item.capture));}
  let portraitOutputFile=null;
  if(portraitRows.length){portraitOutputFile=absoluteOutputFile.replace(/\.xlsx$/i,'')+'.客群画像.xlsx';XLSX.utils.book_append_sheet(portraitBook,rowsToSheet(portraitRows),'实际周期客群画像');XLSX.writeFile(portraitBook,portraitOutputFile);}
  return {
    outputFile: absoluteOutputFile,
    sheetNames: workbook.SheetNames,
    mode: "batch_captured_result",
    portraitOutputFile,
  };
}

export async function exportCompetitiveXlsx({
  outputFile,
  result,
}) {
  if (looksLikeCompetePageScrape(result)) {
    return exportFromPageScrape(outputFile, result);
  }
  if (looksLikeBatchCaptureResult(result)) {
    return exportFromBatchCapturedResult(outputFile, result);
  }
  if (looksLikeRawCapturePayload(result)) {
    return exportFromCapturedResult(outputFile, {
      status: "captured",
      capture: result,
    });
  }
  return exportFromCapturedResult(outputFile, result);
}
