import { readFile } from "node:fs/promises";
import path from "node:path";

import {
  compileDmpSelectTagOptionSet,
  createTagLogicNode,
} from "./compile-dmp-logic-tree.mjs";
import { buildPeerItemBehaviorDraft } from "../tag-catalog/resolvers/peer-item-behavior.mjs";
import { extractPeriodDays } from "../tag-catalog/resolvers/nl-parsing-utils.mjs";

const TAG_IDS = {
  categoryBehavior: "224472",
  keywordBehavior: "289122",
  age: "114555",
  gender: "114554",
  purchasePower: "163535",
  shopStrategy: "152329",
  peerItemBehavior: "283736",
};

function normalizeText(value) {
  return String(value || "")
    .replace(/[()（）]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function splitTopLevel(query, separator) {
  return String(query || "")
    .split(separator)
    .map((item) => item.trim())
    .filter(Boolean);
}

function formatArray(items) {
  return (Array.isArray(items) ? items : []).filter(Boolean).join("、");
}

function buildDefaultValidDate() {
  const target = new Date();
  target.setDate(target.getDate() + 29);
  return target.toISOString().slice(0, 10);
}

function buildCreateRequestPreview({ crowdName, logicTree }) {
  return {
    crowdNew: 1,
    crowdName: crowdName || "UNRESOLVED_CROWD_NAME",
    groupId: "0",
    validDate: buildDefaultValidDate(),
    extra: {
      solidate: "0",
      APPLICATION_SCENE: "0",
      DMP_PLUS: 1,
      combineRecommendIds: "",
      relateRecommendIds: "",
      autoExtendDate: "true",
      lbsStorageData: "{}",
      DMP_CROWD_NEW_UE: "1",
    },
    selectTagOptionSet: compileDmpSelectTagOptionSet(logicTree),
    lookalikeAlgoType: 0,
    businessType: 1,
    isIter: "0",
    iterTarget: "1",
    deliverAppIdLst: [74, -1],
    lookalikeTargetCoverage: "",
    pageDuration: "UNRESOLVED_PAGE_DURATION_MS",
  };
}

function findTag(tags, tagId) {
  const matches = tags.filter((item) => String(item.tagId) === String(tagId));
  if (!matches.length) return null;
  return matches.sort((a, b) => {
    const aCount = Array.isArray(a?.valueOptions) ? a.valueOptions.length : 0;
    const bCount = Array.isArray(b?.valueOptions) ? b.valueOptions.length : 0;
    if (bCount !== aCount) return bCount - aCount;
    const aGroups = Array.isArray(a?.resolverMeta?.optionGroups) ? a.resolverMeta.optionGroups.length : 0;
    const bGroups = Array.isArray(b?.resolverMeta?.optionGroups) ? b.resolverMeta.optionGroups.length : 0;
    return bGroups - aGroups;
  })[0];
}

function findOptionByLabel(tag, label) {
  const normalized = normalizeText(label).toLowerCase();
  const options = Array.isArray(tag?.valueOptions) ? tag.valueOptions : [];
  return options.find((item) => normalizeText(item.label).toLowerCase() === normalized) || null;
}

function findOptionsByPattern(tag, patterns) {
  const options = Array.isArray(tag?.valueOptions) ? tag.valueOptions : [];
  return patterns
    .map((pattern) => options.find((item) => pattern.test(normalizeText(item.label))))
    .filter(Boolean);
}

function buildLeafNode({ tagRecord, selects, extra = {} }) {
  return createTagLogicNode({
    tagId: tagRecord.tagId,
    tagName: tagRecord.tagName,
    selects,
    ...extra,
  });
}

function getGroupId(tagRecord, role, fallbackFieldName = null) {
  const optionGroups = Array.isArray(tagRecord?.resolverMeta?.optionGroups)
    ? tagRecord.resolverMeta.optionGroups
    : [];
  const byRole = optionGroups.find((item) => item.role === role);
  if (byRole?.optionGroupId !== undefined) return byRole.optionGroupId;
  if (fallbackFieldName) {
    const byField = optionGroups.find((item) => item.fieldName === fallbackFieldName);
    if (byField?.optionGroupId !== undefined) return byField.optionGroupId;
  }
  return null;
}

function parseBehaviorLabels(text) {
  const source = String(text || "");
  const labels = [];
  if (source.includes("浏览")) labels.push("浏览");
  if (source.includes("收藏")) labels.push("收藏");
  if (source.includes("加购")) labels.push("加购");
  if (source.includes("搜索")) labels.push("搜索点击");
  if (source.includes("购买")) labels.push("购买");
  return [...new Set(labels)];
}

function parsePeriodValue(text) {
  const match = String(text || "").match(/(?:近|最近)?\s*(\d+)\s*天/);
  return match?.[1] || "30";
}

function parseAgeLabels(text) {
  const source = String(text || "");
  if (/25\s*-\s*39/.test(source) || /25\s*[到至]\s*39/.test(source)) {
    return ["25-29岁", "30-34岁", "35-39岁"];
  }
  const labels = [];
  for (const value of ["18-24岁", "25-29岁", "30-34岁", "35-39岁", "40-49岁", "50岁以上"]) {
    if (source.includes(value.replace("岁", "")) || source.includes(value)) {
      labels.push(value);
    }
  }
  return [...new Set(labels)];
}

function parsePurchasePowerLabels(text) {
  const normalized = String(text || "").toUpperCase();
  const labels = [];
  if (normalized.includes("L1")) labels.push("购买力L1");
  if (normalized.includes("L2")) labels.push("购买力L2");
  if (normalized.includes("L3")) labels.push("购买力L3");
  if (normalized.includes("L4")) labels.push("购买力L4");
  if (normalized.includes("L5")) labels.push("购买力L5");
  return [...new Set(labels)];
}

function parseGenderLabels(text) {
  const source = String(text || "");
  const labels = [];
  if (source.includes("男")) labels.push("男性用户");
  if (source.includes("女")) labels.push("女性用户");
  return [...new Set(labels)];
}

function extractInnerText(segment) {
  const match = String(segment || "").match(/[(（](.*)[)）]/);
  return match?.[1]?.trim() || "";
}

function findCategoryCandidate(tagRecord, queryText) {
  const options = Array.isArray(tagRecord?.valueOptions) ? tagRecord.valueOptions : [];
  const normalizedQuery = normalizeText(queryText);
  const exact = options.find((item) => normalizeText(item.label) === normalizedQuery);
  if (exact) return exact;
  const contains = options.filter((item) => normalizeText(item.label).includes(normalizedQuery));
  return contains[0] || null;
}

function buildCategoryBehaviorNode({ tagRecord, objectLabel, behaviorLabels, periodValue }) {
  const categoryGroupId = getGroupId(tagRecord, "value", "category_id");
  const behaviorGroupId = getGroupId(tagRecord, "behavior");
  const periodTypeGroupId = tagRecord?.resolverMeta?.groups?.["时间类型"]?.optionGroupId || 171480;
  const periodValueGroupId = tagRecord?.resolverMeta?.groups?.["最近天数"]?.optionGroupId || 171481;
  const behaviorOptions = Array.isArray(tagRecord?.behaviorOptions) ? tagRecord.behaviorOptions : [];
  const selectedBehaviors = behaviorOptions.filter((item) => behaviorLabels.includes(item.label));
  const names = selectedBehaviors.map((item) => item.label).join(",");
  const values = selectedBehaviors.map((item) => item.value).join(",");

  return buildLeafNode({
    tagRecord,
    extra: {
      objectLabel,
      behaviors: behaviorLabels,
      period: periodValue,
    },
    selects: [
      {
        key: `${tagRecord.tagId}_${categoryGroupId}`,
        tagId: tagRecord.tagId,
        tagName: tagRecord.tagName,
        optionGroupId: categoryGroupId,
        names: objectLabel,
        values: objectLabel.value,
      },
      {
        key: `${tagRecord.tagId}_${behaviorGroupId}`,
        tagId: tagRecord.tagId,
        tagName: tagRecord.tagName,
        optionGroupId: behaviorGroupId,
        names,
        values,
      },
      {
        key: `${tagRecord.tagId}_${periodTypeGroupId}`,
        tagId: tagRecord.tagId,
        tagName: tagRecord.tagName,
        optionGroupId: periodTypeGroupId,
        names: "最近N天",
        values: "1",
      },
      {
        key: `${tagRecord.tagId}_${periodValueGroupId}`,
        tagId: tagRecord.tagId,
        tagName: tagRecord.tagName,
        optionGroupId: periodValueGroupId,
        names: `近${periodValue}天`,
        values: String(periodValue),
      },
    ],
  });
}

function buildKeywordBehaviorNode({ resolution }) {
  const compiled = resolution?.compiled;
  const logicTree = compiled?.logicTree;
  if (!logicTree?.children?.[0]) {
    throw new Error("关键词行为主标签缺少已编译逻辑。");
  }
  return logicTree.children[0];
}

function buildEnumNode({ tagRecord, labels }) {
  const groupId = tagRecord?.resolverMeta?.preferredValueGroupId || getGroupId(tagRecord, "value");
  const selected = labels
    .map((label) => findOptionByLabel(tagRecord, label))
    .filter(Boolean);

  if (!selected.length) {
    throw new Error(`${tagRecord?.tagName || "标签"} 未匹配到可执行值。`);
  }

  return buildLeafNode({
    tagRecord,
    extra: {
      labels,
    },
    selects: [
      {
        key: `${tagRecord.tagId}_${groupId}`,
        tagId: tagRecord.tagId,
        tagName: tagRecord.tagName,
        optionGroupId: groupId,
        names: selected.map((item) => item.label).join(","),
        values: selected.map((item) => item.value).join(","),
      },
    ],
  });
}

function buildShopPurchasedExcludeNode(tagRecord) {
  const selected = findOptionsByPattern(tagRecord, [/成交/, /已购/]);
  if (!selected.length) {
    throw new Error("店铺已购排除标签值尚未补齐，暂时无法直接执行差集。");
  }

  return buildLeafNode({
    tagRecord,
    extra: {
      labels: selected.map((item) => item.label),
    },
    selects: [
      {
        key: `${tagRecord.tagId}_${selected[0].optionGroupId || tagRecord?.resolverMeta?.preferredValueGroupId || ""}`,
        tagId: tagRecord.tagId,
        tagName: tagRecord.tagName,
        optionGroupId: selected[0].optionGroupId || tagRecord?.resolverMeta?.preferredValueGroupId || null,
        names: selected.map((item) => item.label).join(","),
        values: selected.map((item) => item.value).join(","),
      },
    ],
  });
}

function extractItemIds(text) {
  return [...new Set((String(text || "").match(/\b\d{8,20}\b/g) || []))];
}

/**
 * 通用"排除买过/搜索过某商品的用户"模式 —— 复用现有的同行宝贝行为 resolver，
 * 不再要求用户按 `标签名(参数)` 括号语法写排除条件，覆盖任意商品ID+行为+周期组合，
 * 而不是像 buildShopPurchasedExcludeNode 那样只认"店铺已购"这一种固定模式。
 */
function buildPeerItemExcludeNode(tagRecord, segment) {
  const itemIds = extractItemIds(segment);
  if (!itemIds.length) return null;

  const behaviorLabels = parseBehaviorLabels(segment);
  const periodValue = extractPeriodDays(segment) || "30";
  const draft = buildPeerItemBehaviorDraft({
    tagRecord,
    itemIds,
    behaviors: behaviorLabels.length ? behaviorLabels : ["购买"],
    period: periodValue,
  });

  if (draft.status !== "draft_ready") {
    throw new Error(`排除条件中的商品ID未能识别为可执行值：${itemIds.join(",")}`);
  }

  return {
    node: draft.logicTree.children[0],
    description: `差 同行宝贝行为人群(${itemIds.join(",")}, ${formatArray(behaviorLabels.length ? behaviorLabels : ["购买"])}, ${periodValue}天)`,
  };
}

function buildSummary(parts) {
  return parts.filter(Boolean).join(" 交 ");
}

export async function resolveCustomCrowdExpression({
  catalogFile,
  hydratedPriorityCatalogFile,
  query,
  resolveKeywordBehaviorQuery,
}) {
  const rawQuery = String(query || "").trim();
  if (!/[交差]/.test(rawQuery)) {
    return null;
  }

  const baseCatalog = JSON.parse(await readFile(path.resolve(catalogFile), "utf8"));
  const priorityCatalog = JSON.parse(await readFile(path.resolve(hydratedPriorityCatalogFile), "utf8"));
  const tags = [...baseCatalog, ...priorityCatalog];

  const includeSegments = splitTopLevel(rawQuery, /\s*交\s*/);
  const positiveSegments = [];
  const negativeSegments = [];

  for (const segment of includeSegments) {
    const negativeParts = splitTopLevel(segment, /\s*差\s*/);
    if (negativeParts.length > 0) {
      positiveSegments.push(negativeParts[0]);
      negativeSegments.push(...negativeParts.slice(1));
    }
  }

  const includeNodes = [];
  const includeDescriptions = [];
  const excludeNodes = [];
  const excludeDescriptions = [];
  const unresolved = [];

  for (const segment of positiveSegments) {
    if (/^类目行为人群/.test(segment)) {
      const tagRecord = findTag(tags, TAG_IDS.categoryBehavior);
      const inner = extractInnerText(segment);
      const objectPart = inner.split(/[，,]/)[0]?.trim() || "";
      const behaviorLabels = parseBehaviorLabels(inner);
      const periodValue = parsePeriodValue(inner);
      const categoryCandidate = findCategoryCandidate(tagRecord, objectPart);
      if (!categoryCandidate) {
        unresolved.push(`类目行为人群未找到可执行类目：${objectPart || "未识别"}`);
        continue;
      }
      includeNodes.push(buildCategoryBehaviorNode({
        tagRecord,
        objectLabel: categoryCandidate,
        behaviorLabels,
        periodValue,
      }));
      includeDescriptions.push(`类目行为人群(${categoryCandidate.label}, ${formatArray(behaviorLabels)}, ${periodValue}天)`);
      continue;
    }

    if (/^关键词行为人群/.test(segment)) {
      const tagRecord = findTag(tags, TAG_IDS.keywordBehavior);
      const inner = extractInnerText(segment);
      const keywordResolution = await resolveKeywordBehaviorQuery({
        query: inner,
        captureSessionDir: tagRecord?.resolverMeta?.captureSessionDir,
        tagRecord,
      });
      if (keywordResolution?.status !== "resolved") {
        unresolved.push("关键词行为人群仍需补充明确的类目/关键词值。");
        continue;
      }
      includeNodes.push(buildKeywordBehaviorNode({ resolution: keywordResolution }));
      includeDescriptions.push(`关键词行为人群(${keywordResolution.category?.selected?.label || ""}, ${formatArray(keywordResolution.keywordResolutions?.map((item) => item.selected?.label))}, ${keywordResolution.parsedQuery?.behavior?.label || ""}, ${keywordResolution.parsedQuery?.period?.label || ""})`);
      continue;
    }

    if (/^用户年龄/.test(segment)) {
      const tagRecord = findTag(tags, TAG_IDS.age);
      const labels = parseAgeLabels(extractInnerText(segment) || segment);
      if (!labels.length) {
        unresolved.push("用户年龄未识别到可执行年龄段。");
        continue;
      }
      includeNodes.push(buildEnumNode({ tagRecord, labels }));
      includeDescriptions.push(`用户年龄(${formatArray(labels)})`);
      continue;
    }

    if (/^用户性别/.test(segment)) {
      const tagRecord = findTag(tags, TAG_IDS.gender);
      const labels = parseGenderLabels(extractInnerText(segment) || segment);
      if (!labels.length) {
        unresolved.push("用户性别未识别到可执行值。");
        continue;
      }
      includeNodes.push(buildEnumNode({ tagRecord, labels }));
      includeDescriptions.push(`用户性别(${formatArray(labels)})`);
      continue;
    }

    if (/^消费能力等级/.test(segment)) {
      const tagRecord = findTag(tags, TAG_IDS.purchasePower);
      const labels = parsePurchasePowerLabels(extractInnerText(segment) || segment);
      if (!labels.length) {
        unresolved.push("消费能力等级未识别到可执行值。");
        continue;
      }
      includeNodes.push(buildEnumNode({ tagRecord, labels }));
      includeDescriptions.push(`消费能力等级(${formatArray(labels)})`);
      continue;
    }

    unresolved.push(`暂未支持自动编译：${segment}`);
  }

  for (const segment of negativeSegments) {
    if (/店铺已购人群|店铺已购|已购人群/.test(segment)) {
      const tagRecord = findTag(tags, TAG_IDS.shopStrategy);
      if (!tagRecord) {
        unresolved.push("缺少店铺策略人群标签，无法编译已购排除。");
        continue;
      }
      try {
        excludeNodes.push(buildShopPurchasedExcludeNode(tagRecord));
        excludeDescriptions.push("差 店铺已购人群");
      } catch (error) {
        unresolved.push(error.message);
      }
      continue;
    }

    // 通用排除模式：排除条件里出现具体商品ID时，走同行宝贝行为 resolver 而非
    // 硬编码只认"店铺已购"这一种情况。覆盖"排除买过/搜索过某商品的用户"这类描述。
    const itemIds = extractItemIds(segment);
    if (itemIds.length > 0) {
      const tagRecord = findTag(tags, TAG_IDS.peerItemBehavior);
      if (!tagRecord) {
        unresolved.push("缺少同行宝贝行为人群标签，无法编译商品排除条件。");
        continue;
      }
      try {
        const result = buildPeerItemExcludeNode(tagRecord, segment);
        if (!result) {
          unresolved.push(`排除条件未能识别出可执行商品ID：${segment}`);
          continue;
        }
        excludeNodes.push(result.node);
        excludeDescriptions.push(result.description);
      } catch (error) {
        unresolved.push(error.message);
      }
      continue;
    }

    unresolved.push(`暂未支持自动编译差集：${segment}`);
  }

  if (!includeNodes.length) {
    return null;
  }

  const logicTree = {
    operator: "AND",
    children: [
      ...includeNodes,
      ...excludeNodes.map((node) => ({
        operator: "NOT",
        children: [node],
      })),
    ],
  };

  const crowdName = [
    "NL",
    includeDescriptions[0]?.replace(/[^0-9a-zA-Z\u4e00-\u9fa5]+/g, "_").slice(0, 24) || "crowd",
    Date.now().toString().slice(-6),
  ].join("_");

  return {
    query,
    selectedTag: {
      tagId: includeNodes[0]?.tagId || "custom_expression",
      tagName: "自然语言复杂圈包",
    },
    suggestions: {
      query,
      candidates: [],
      totalCandidates: 0,
    },
    resolution: {
      status: unresolved.length ? "partially_resolved" : "resolved",
      resolverId: "custom_crowd_expression_v1",
      candidateTag: {
        tagId: "custom_expression_v1",
        tagName: "自然语言复杂圈包",
      },
      logicTree,
      compiledDraft: {
        coverageRequestPreview: {
          selectTagOptionSet: compileDmpSelectTagOptionSet(logicTree),
        },
        createRequestPreview: buildCreateRequestPreview({
          crowdName,
          logicTree,
        }),
      },
      draft: {
        crowdName,
        summary: buildSummary(includeDescriptions.concat(excludeDescriptions)),
      },
      unresolved,
      summaryText: buildSummary(includeDescriptions.concat(excludeDescriptions)),
    },
  };
}
