import { mkdir } from "node:fs/promises";
import path from "node:path";
import XLSX from "xlsx";
import { buildCategoryDrilldownRows } from "./build-category-drilldown.mjs";
import { loadCategoryPathLookup } from "./load-category-path-lookup.mjs";
import { normalizeTagAnalysisReport } from "./normalize-capture.mjs";

const EXCLUDED_PORTRAIT_TAG_NAMES = new Set([
  "广告渠道活跃分层",
  "内容渠道活跃分层",
  "推荐渠道活跃分层",
  "店铺会员分层",
  "教育程度",
]);

function withAutoFilterAndWidths(sheet, columns, rows) {
  sheet["!autofilter"] = {
    ref: XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: Math.max(rows.length, 1), c: Math.max(columns.length - 1, 0) },
    }),
  };
  sheet["!cols"] = columns.map((key) => {
    const maxWidth = Math.max(
      key.length,
      ...rows.slice(0, 200).map((row) => String(row?.[key] ?? "").length),
    );
    return {
      wch: Math.min(Math.max(maxWidth + 2, 10), 40),
    };
  });
  return sheet;
}

function rowsToSheet(rows, { columns, percentColumns = [] } = {}) {
  const safeColumns = columns?.length
    ? columns
    : Object.keys(rows[0] || { note: "No data" });
  const safeRows = rows.length > 0
    ? rows
    : [Object.fromEntries(safeColumns.map((column) => [column, null]))];
  const aoa = [
    safeColumns,
    ...safeRows.map((row) => safeColumns.map((column) => row?.[column] ?? null)),
  ];
  const sheet = XLSX.utils.aoa_to_sheet(aoa);

  for (let rowIndex = 0; rowIndex < safeRows.length; rowIndex += 1) {
    for (const columnName of percentColumns) {
      const columnIndex = safeColumns.indexOf(columnName);
      if (columnIndex < 0) continue;
      const cellRef = XLSX.utils.encode_cell({ r: rowIndex + 1, c: columnIndex });
      if (sheet[cellRef] && typeof safeRows[rowIndex]?.[columnName] === "number") {
        sheet[cellRef].z = "0.0%";
      }
    }
  }

  return withAutoFilterAndWidths(sheet, safeColumns, safeRows);
}

function toNumberOrNull(value) {
  if (value === undefined || value === null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function collectCrowdColumns(captures) {
  return (captures || []).map((capture) => ({
    crowdId: String(capture?.crowdId || ""),
    crowdName: capture?.crowdName || capture?.expectedCrowdName || String(capture?.crowdId || ""),
    crowdCount: toNumberOrNull(capture?.crowdCount),
    role: capture?._role || "",
    planId: capture?._planId || "",
    scene: capture?._scene || "",
    behavior: capture?._behavior || "",
  }));
}

function crowdColumnKey(crowd) {
  const name = crowd?.crowdName || crowd?.crowdId || "UNKNOWN";
  const parts = [];
  if (crowd?.role) parts.push(`[${crowd.role}]`);
  if (crowd?.planId) parts.push(`[计划${crowd.planId}]`);
  if (crowd?.scene && crowd?.behavior) parts.push(`[${crowd.scene}-${crowd.behavior}]`);
  else if (crowd?.scene) parts.push(`[${crowd.scene}]`);
  parts.push(name);
  return parts.join(" ");
}

function getNumericCrowdValues(row, crowdColumns) {
  return crowdColumns
    .map((crowd) => {
      const columnKey = crowdColumnKey(crowd);
      const value = row?.[columnKey];
      return typeof value === "number"
        ? {
          crowdName: crowd.crowdName,
          crowdId: crowd.crowdId,
          value,
        }
        : null;
    })
    .filter(Boolean);
}

function getCrowdSpread(row, crowdColumns) {
  const numericValues = getNumericCrowdValues(row, crowdColumns);
  if (numericValues.length === 0) {
    return {
      maxEntry: null,
      minEntry: null,
      gap: null,
    };
  }

  const sorted = numericValues.slice().sort((left, right) => right.value - left.value);
  const maxEntry = sorted[0];
  const minEntry = sorted[sorted.length - 1];

  return {
    maxEntry,
    minEntry,
    gap: maxEntry && minEntry ? maxEntry.value - minEntry.value : null,
  };
}

function buildUserFeatureRows(detailRows, crowdColumns) {
  const rows = (detailRows || []).filter((row) =>
    row?.tagName !== "类目行为人群" &&
    !EXCLUDED_PORTRAIT_TAG_NAMES.has(String(row?.tagName || "").trim()) &&
    String(row?.optionName || "").trim() !== ""
  );
  const grouped = new Map();

  for (const row of rows) {
    const key = `${row.tabName}||${row.tagName}||${row.optionName}`;
    const bucket = grouped.get(key) || {
      标签分组: row.tabName || "未分组",
      标签名称: row.tagName || "",
      分层名称: row.optionName || "",
    };
    const col = crowdColumns.find((c) => c.crowdId === row.crowdId) || {};
    bucket[crowdColumnKey(col)] = toNumberOrNull(row.rate);
    grouped.set(key, bucket);
  }

  const result = [...grouped.values()].sort((left, right) => {
    const tabCompare = String(left.标签分组).localeCompare(String(right.标签分组), "zh-CN");
    if (tabCompare !== 0) return tabCompare;
    const tagCompare = String(left.标签名称).localeCompare(String(right.标签名称), "zh-CN");
    if (tagCompare !== 0) return tagCompare;
    const gapCompare = (getCrowdSpread(right, crowdColumns).gap || 0) - (getCrowdSpread(left, crowdColumns).gap || 0);
    if (gapCompare !== 0) return gapCompare;
    return String(left.分层名称).localeCompare(String(right.分层名称), "zh-CN");
  });

  for (const row of result) {
    for (const crowd of crowdColumns) {
      const columnKey = crowdColumnKey(crowd);
      if (!(columnKey in row)) {
        row[columnKey] = null;
      }
    }
  }

  return result;
}

function resolveCategoryPath({ row, categoryPathLookup }) {
  const lookup = categoryPathLookup.get(String(row?.optionValue || "").trim()) || null;
  const rawPath = String(row?.path || row?.optionName || "").trim();
  const path = lookup?.path || rawPath;
  const levels = lookup?.names || (path
    ? path.split(" > ").map((item) => item.trim()).filter(Boolean)
    : []);

  return {
    path,
    levels,
    depth: lookup?.depth || Number(row?.depth || levels.length || 0),
    leafName: lookup?.optionName || row?.optionName || levels[levels.length - 1] || "",
  };
}

function buildTopLevelCategoryBehaviorRows(detailRows, crowdColumns, categoryPathLookup) {
  const tagName = "类目行为人群";
  const sourceRows = (detailRows || []).filter((row) => row?.tagName === tagName);
  const grouped = new Map();

  for (const row of sourceRows) {
    const resolved = resolveCategoryPath({ row, categoryPathLookup });
    const level1 = resolved.levels[0] || resolved.leafName || row.optionName || "";
    if (!level1) continue;
    const key = `${tagName}||${level1}`;
    const bucket = grouped.get(key) || {
      标签名称: tagName,
      层级1: level1,
      层级路径: level1,
      深度: 1,
      末级名称: level1,
    };
    const col = crowdColumns.find((c) => c.crowdId === row.crowdId) || {};
    bucket[crowdColumnKey(col)] = toNumberOrNull(row.rate);
    grouped.set(key, bucket);
  }

  const result = [...grouped.values()].sort((left, right) =>
    String(left.层级路径).localeCompare(String(right.层级路径), "zh-CN"),
  );

  for (const row of result) {
    for (const crowd of crowdColumns) {
      const columnKey = crowdColumnKey(crowd);
      if (!(columnKey in row)) {
        row[columnKey] = null;
      }
    }
  }

  return result;
}

function buildDeepCategoryBehaviorRows(detailRows, drilldownRows, crowdColumns, categoryPathLookup) {
  const tagName = "类目行为人群";
  const expandedRows = (drilldownRows || []).filter((row) => row?.tagName === tagName);

  if (expandedRows.length > 0) {
    const maxDepth = expandedRows.reduce((max, row) => {
      const resolved = resolveCategoryPath({ row, categoryPathLookup });
      return Math.max(max, resolved.depth);
    }, 0);
    const grouped = new Map();

    for (const row of expandedRows) {
      const resolved = resolveCategoryPath({ row, categoryPathLookup });
      const path = resolved.path;
      const key = `${tagName}||${path}`;
      const bucket = grouped.get(key) || {
        标签名称: tagName,
        层级路径: path,
        深度: resolved.depth,
        末级名称: resolved.leafName,
      };

      for (let index = 0; index < maxDepth; index += 1) {
        bucket[`层级${index + 1}`] = resolved.levels[index] || "";
      }

      const col = crowdColumns.find((c) => c.crowdId === row.crowdId) || {};
    bucket[crowdColumnKey(col)] = toNumberOrNull(row.rate);
      grouped.set(key, bucket);
    }

    const result = [...grouped.values()].sort((left, right) =>
      String(left.层级路径).localeCompare(String(right.层级路径), "zh-CN"),
    );

    for (const row of result) {
      for (const crowd of crowdColumns) {
        const columnKey = crowdColumnKey(crowd);
        if (!(columnKey in row)) {
          row[columnKey] = null;
        }
      }
    }

    return result;
  }

  const fallbackRows = (detailRows || []).filter((row) => row?.tagName === tagName);
  const grouped = new Map();

  for (const row of fallbackRows) {
    const resolved = resolveCategoryPath({ row, categoryPathLookup });
    const key = `${row.tagName}||${resolved.path}`;
    const bucket = grouped.get(key) || {
      标签名称: row.tagName || "",
      层级路径: resolved.path,
      深度: resolved.depth,
      末级名称: resolved.leafName,
    };
    for (let index = 0; index < resolved.levels.length; index += 1) {
      bucket[`层级${index + 1}`] = resolved.levels[index] || "";
    }
    const col = crowdColumns.find((c) => c.crowdId === row.crowdId) || {};
    bucket[crowdColumnKey(col)] = toNumberOrNull(row.rate);
    grouped.set(key, bucket);
  }

  const result = [...grouped.values()].sort((left, right) =>
    String(left.层级路径).localeCompare(String(right.层级路径), "zh-CN"),
  );

  for (const row of result) {
    for (const crowd of crowdColumns) {
      const columnKey = crowdColumnKey(crowd);
      if (!(columnKey in row)) {
        row[columnKey] = null;
      }
    }
  }

  return result;
}

function buildUserFeatureColumns(crowdColumns) {
  return [
    "标签分组",
    "标签名称",
    "分层名称",
    ...crowdColumns.map((crowd) => crowdColumnKey(crowd)),
  ];
}

function buildCategoryBehaviorColumns(categoryBehaviorRows, crowdColumns) {
  const maxDepth = categoryBehaviorRows.reduce((max, row) => {
    const depth = Object.keys(row).filter((key) => /^层级\d+$/.test(key)).length;
    return Math.max(max, depth);
  }, 0);

  return [
    "标签名称",
    ...Array.from({ length: maxDepth }, (_, index) => `层级${index + 1}`),
    "层级路径",
    "深度",
    "末级名称",
    ...crowdColumns.map((crowd) => crowdColumnKey(crowd)),
  ];
}

export async function exportTagAnalysisXlsx({
  reportPayload,
  outputFile,
}) {
  const normalized = normalizeTagAnalysisReport(reportPayload);
  const captures = normalized.captures || [];
  const detailRows = normalized.detailRows;
  const categoryPathLookup = await loadCategoryPathLookup();
  const crowdColumns = collectCrowdColumns(captures).sort((a, b) => {
    // 原始包永远排第一列
    if (a.role === "原始" && b.role !== "原始") return -1;
    if (b.role === "原始" && a.role !== "原始") return 1;
    // 复刻包按场景→行为排序
    const sceneCmp = String(a.scene || "").localeCompare(String(b.scene || ""), "zh-CN");
    if (sceneCmp !== 0) return sceneCmp;
    return String(a.behavior || "").localeCompare(String(b.behavior || ""), "zh-CN");
  });
  const userFeatureRows = buildUserFeatureRows(detailRows, crowdColumns);
  const categoryBehaviorRows = buildTopLevelCategoryBehaviorRows(
    detailRows,
    crowdColumns,
    categoryPathLookup,
  );
  const userFeatureColumns = buildUserFeatureColumns(crowdColumns);
  const categoryBehaviorColumns = buildCategoryBehaviorColumns(categoryBehaviorRows, crowdColumns);
  const percentColumns = crowdColumns.map((crowd) => crowdColumnKey(crowd));

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    rowsToSheet(userFeatureRows, {
      columns: userFeatureColumns,
      percentColumns,
    }),
    "用户特征",
  );
  XLSX.utils.book_append_sheet(
    workbook,
    rowsToSheet(categoryBehaviorRows, {
      columns: categoryBehaviorColumns,
      percentColumns,
    }),
    "类目行为",
  );

  const absoluteOutput = path.resolve(outputFile);
  await mkdir(path.dirname(absoluteOutput), { recursive: true });
  XLSX.writeFile(workbook, absoluteOutput);

  return {
    outputFile: absoluteOutput,
    sheetNames: workbook.SheetNames,
    rowCounts: {
      userFeatureRows: userFeatureRows.length,
      categoryBehaviorRows: categoryBehaviorRows.length,
      detailRows: detailRows.length,
    },
    profile: "fast",
  };
}
