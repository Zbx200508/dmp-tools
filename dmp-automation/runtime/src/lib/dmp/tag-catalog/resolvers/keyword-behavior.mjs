import path from "node:path";

import { loadNdjson } from "../load-ndjson.mjs";
import {
  compileDmpSelectTagOptionSet,
  createTagLogicNode,
} from "../../audience/compile-dmp-logic-tree.mjs";
import {
  splitMultiValue,
  isViableKeywordResidual,
} from "./nl-parsing-utils.mjs";
import { shouldSkipRegexForLLM } from "./complexity-scorer.mjs";

// 类目候选打分的最低门槛。当句子里没有明确的"XX品类/类目"结构时，
// 只能拿整句去弱匹配，此时必须提高门槛，否则长句里任意重叠字符
// 都可能让一个完全无关的类目"碰巧"打出正分（例如"保健品浏览搜索30天"
// 曾误配到"自用闲置转让"）。
const CATEGORY_MIN_SCORE_WITH_SCOPE = 10;
const CATEGORY_MIN_SCORE_FALLBACK = 60;

const TAG_ID = "289122";
const CATEGORY_GROUP_ID = 334676;
const KEYWORD_GROUP_ID = 330483;
const BEHAVIOR_GROUP_ID = 330484;
const PERIOD_GROUP_ID = 330485;

function uniqueBy(items, keyFn) {
  const seen = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (!seen.has(key)) {
      seen.set(key, item);
    }
  }
  return [...seen.values()];
}

function normalizeText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/关键词|关键字|品类|类目|最近|近|天/g, " ")
    .replace(/保健品/g, "保健食品")
    .replace(/搜索词/g, "搜索")
    .replace(/[()（）/_,，、:+\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(value) {
  return normalizeText(value)
    .split(/\s+/)
    .filter(Boolean);
}

function scoreOption(query, optionName) {
  const normalizedQuery = normalizeText(query);
  const normalizedOption = normalizeText(optionName);
  if (!normalizedQuery || !normalizedOption) return 0;
  if (normalizedQuery === normalizedOption) return 200;
  if (normalizedOption.includes(normalizedQuery)) return 140;
  if (normalizedQuery.includes(normalizedOption)) return 120;

  const queryTokens = tokenize(normalizedQuery);
  const optionTokens = tokenize(normalizedOption);
  let score = 0;

  for (const token of queryTokens) {
    if (normalizedOption.includes(token)) score += 30;
  }
  for (const token of optionTokens) {
    if (normalizedQuery.includes(token)) score += 10;
  }

  return score;
}

function extractTagDetail(responses) {
  const row = responses.find(
    (item) => item.url?.includes(`/api_2/tag/${TAG_ID}?`) && !item.url.includes("/option"),
  );
  if (!row?.bodyText) {
    throw new Error(`Missing tag detail response for tag ${TAG_ID}`);
  }
  return JSON.parse(row.bodyText).data?.tag;
}

function buildOptionPools(detailTag, responses) {
  const detailOptions = Array.isArray(detailTag?.options) ? detailTag.options : [];
  const categoryOptions = detailOptions.filter((item) => item.optionGroupId === CATEGORY_GROUP_ID);
  const behaviorOptions = detailOptions.filter((item) => item.optionGroupId === BEHAVIOR_GROUP_ID);
  const periodOptions = detailOptions.filter((item) => item.optionGroupId === PERIOD_GROUP_ID);

  const keywordRows = responses.filter((item) => item.url?.includes(`/api_2/tag/${TAG_ID}/option?`));
  const keywordPoolByParent = new Map();

  for (const row of keywordRows) {
    const url = new URL(row.url);
    const optionGroupId = Number(url.searchParams.get("optionGroupId"));
    const parentOptionValue = url.searchParams.get("parentOptionValue") || "";
    const payload = row.bodyText ? JSON.parse(row.bodyText) : null;
    const list = Array.isArray(payload?.data?.list) ? payload.data.list : [];

    if (optionGroupId === CATEGORY_GROUP_ID) {
      categoryOptions.push(...list);
      continue;
    }

    if (optionGroupId === KEYWORD_GROUP_ID) {
      const current = keywordPoolByParent.get(parentOptionValue) || [];
      current.push(...list);
      keywordPoolByParent.set(parentOptionValue, current);
    }
  }

  return {
    categoryOptions: uniqueBy(categoryOptions, (item) => `${item.optionName}::${item.optionValue}`),
    behaviorOptions: uniqueBy(behaviorOptions, (item) => `${item.optionName}::${item.optionValue}`),
    periodOptions: uniqueBy(periodOptions, (item) => `${item.optionName}::${item.optionValue}`),
    keywordPoolByParent: new Map(
      [...keywordPoolByParent.entries()].map(([parentValue, items]) => [
        parentValue,
        uniqueBy(items, (item) => `${item.optionName}::${item.optionValue}`),
      ]),
    ),
  };
}

function findTopCandidates(query, options, { limit = 5, minScore = 0 } = {}) {
  return options
    .map((option) => ({
      label: option.optionName,
      value: String(option.optionValue),
      score: scoreOption(query, option.optionName),
    }))
    .filter((option) => option.score > minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

function parseBehaviorQuery(query) {
  const text = String(query || "");
  if (text.includes("互动") || text.includes("浏览")) {
    return { label: "互动（搜索+浏览）", value: "interactive" };
  }
  return { label: "搜索", value: "search" };
}

function parsePeriodQuery(query) {
  const match = String(query || "").match(/(?:近|最近)?\s*(15|30|90|180)\s*天/);
  const value = match?.[1] || "90";
  return { label: `近${value}天`, value };
}

function parseCategoryQuery(query) {
  const text = String(query || "").trim();
  const direct = text.match(/(.+?)(?:品类|类目)(?:里|下|中)?/);
  if (direct?.[1]) return direct[1].trim();

  const scoped = text.match(/(.+?)(?:里的|类目下|品类下)(.+?)(?:关键词|关键字|词)/);
  if (scoped?.[1]) return scoped[1].trim();
  return "";
}

function parseKeywordQueries(query, categoryQuery) {
  const text = String(query || "").trim();
  let raw = "";

  const scoped = text.match(/(?:里的|类目下|品类下)(.+?)(?:关键词|关键字|词)/);
  if (scoped?.[1]) {
    raw = scoped[1];
  } else {
    const trailing = text.match(/关键词[:：]?\s*(.+)$/);
    raw = trailing?.[1] || "";
  }

  const explicit = splitMultiValue(raw);
  if (explicit.length > 0) return explicit;

  // 兜底：日常口语不会用"关键词："这种明确标记。
  // 把已识别的类目词、行为词、时间词从原句剥离，剩下的文字当作关键词候选去匹配标签库。
  let stripped = text;
  if (categoryQuery) stripped = stripped.replace(categoryQuery, " ");
  stripped = stripped
    .replace(/(?:近|最近)?\s*(?:15|30|90|180)\s*天/g, " ")
    .replace(/互动|浏览|搜索|加购|收藏|购买/g, " ")
    .replace(/品类|类目|里的|里|下|中|关键词|关键字|词/g, " ")
    .replace(/[()（）/_,，、:+\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // 剥离后文本太短/是停用词时，不勉强当作关键词，避免噪音匹配到无关选项
  return isViableKeywordResidual(stripped) ? [stripped] : [];
}

function buildCompiledPayload({
  category,
  keywords,
  behavior,
  period,
  tagName,
}) {
  const selects = [
    {
      tagName,
      tagId: TAG_ID,
      optionGroupId: CATEGORY_GROUP_ID,
      values: category.value,
      names: category.label,
      adapterType: null,
    },
    {
      tagName,
      tagId: TAG_ID,
      optionGroupId: KEYWORD_GROUP_ID,
      values: keywords.map((item) => item.value).join(","),
      names: keywords.map((item) => item.label).join(","),
      adapterType: null,
    },
    {
      tagName,
      tagId: TAG_ID,
      optionGroupId: BEHAVIOR_GROUP_ID,
      values: behavior.value,
      names: behavior.label,
      adapterType: null,
    },
    {
      tagName,
      tagId: TAG_ID,
      optionGroupId: PERIOD_GROUP_ID,
      values: period.value,
      names: period.label,
      adapterType: null,
    },
  ];

  const logicTree = {
    operator: "AND",
    children: [
      createTagLogicNode({
        tagId: TAG_ID,
        tagName,
        category,
        keywords,
        behavior,
        period,
        selects,
      }),
    ],
  };

  return {
    logicTree,
    selectTagOptionSet: compileDmpSelectTagOptionSet(logicTree),
  };
}

export async function resolveKeywordBehaviorQuery({
  query,
  captureSessionDir,
  tagRecord,
}) {
  // 复杂度前置检查：如果查询缺少"品类/类目"等正则依赖的结构标记，
  // 直接跳过正则路径，让 service.mjs 的 LLM 兜底来理解语义。
  // 避免正则用整句模糊匹配硬猜出一个看似合理但语义完全无关的结果。
  if (shouldSkipRegexForLLM(query)) {
    return {
      status: "needs_confirmation",
      resolverId: "keyword_behavior_v1",
      reason: "high_complexity_skip_regex",
      candidateTag: {
        tagId: TAG_ID,
        tagName: tagRecord?.tagName || "关键词行为人群",
      },
      note: "查询缺少正则可可靠解析的结构标记（如'品类/类目'），已跳过正则直接交由 LLM 理解。",
    };
  }

  const responses = await loadNdjson(path.join(captureSessionDir, "responses.ndjson"));
  const detailTag = extractTagDetail(responses);
  const pools = buildOptionPools(detailTag, responses);
  const categoryQuery = parseCategoryQuery(query);
  const keywordQueries = parseKeywordQueries(query, categoryQuery);
  const behavior = parseBehaviorQuery(query);
  const period = parsePeriodQuery(query);

  // 有明确的"XX品类/类目"结构时门槛较低（信号本身就是可信的）；
  // 退化到用整句弱匹配时门槛必须提高，否则长句里任意重叠字符都可能碰巧命中一个无关类目
  const categoryMinScore = categoryQuery ? CATEGORY_MIN_SCORE_WITH_SCOPE : CATEGORY_MIN_SCORE_FALLBACK;
  const categoryCandidates = findTopCandidates(categoryQuery || query, pools.categoryOptions, { minScore: categoryMinScore });
  if (categoryCandidates.length === 0) {
    return {
      status: "needs_confirmation",
      // resolverId 必须显式标注，否则 service.mjs 的动态兜底逻辑会把这次"主动判定信息不足"
      // 误当成"该标签完全没有专门 resolver"，绕过关键词行为的正规判断去暴力硬猜一个结果
      resolverId: "keyword_behavior_v1",
      reason: "category_not_found",
      parsedQuery: {
        categoryQuery,
        keywordQueries,
        behavior,
        period,
      },
      candidateTag: {
        tagId: TAG_ID,
        tagName: tagRecord?.tagName || "关键词行为人群",
      },
      categoryCandidates: [],
    };
  }

  const selectedCategory = categoryCandidates[0];
  const keywordPool = pools.keywordPoolByParent.get(selectedCategory.value) || [];
  const resolvedKeywords = keywordQueries.map((keywordQuery) => {
    const candidates = findTopCandidates(keywordQuery, keywordPool);
    return {
      query: keywordQuery,
      selected: candidates[0] || null,
      candidates,
    };
  });

  // 查询里一个关键词都没提取到时，resolvedKeywords 是空数组，
  // 空数组的 .find() 永远返回 undefined，必须单独判断，否则会误判为“已解析完成”
  const missingKeyword = resolvedKeywords.length === 0 || resolvedKeywords.find((item) => !item.selected);
  if (missingKeyword) {
    return {
      status: "needs_confirmation",
      // 同上：显式标注 resolverId，防止动态兜底绕过关键词缺失检查硬猜结果
      resolverId: "keyword_behavior_v1",
      reason: "keyword_not_found",
      parsedQuery: {
        categoryQuery,
        keywordQueries,
        behavior,
        period,
      },
      candidateTag: {
        tagId: TAG_ID,
        tagName: tagRecord?.tagName || "关键词行为人群",
      },
      category: selectedCategory,
      keywordResolutions: resolvedKeywords,
    };
  }

  const selectedBehavior =
    pools.behaviorOptions
      .map((item) => ({
        label: item.optionName,
        value: String(item.optionValue),
      }))
      .find((item) => item.value === behavior.value) || behavior;

  const selectedPeriod =
    pools.periodOptions
      .map((item) => ({
        label: item.optionName,
        value: String(item.optionValue),
      }))
      .find((item) => item.value === period.value) || period;

  const compiled = buildCompiledPayload({
    category: selectedCategory,
    keywords: resolvedKeywords.map((item) => item.selected),
    behavior: selectedBehavior,
    period: selectedPeriod,
    tagName: tagRecord?.tagName || "关键词行为人群",
  });

  return {
    status: "resolved",
    resolverId: "keyword_behavior_v1",
    parsedQuery: {
      categoryQuery,
      keywordQueries,
      behavior: selectedBehavior,
      period: selectedPeriod,
    },
    candidateTag: {
      tagId: TAG_ID,
      tagName: tagRecord?.tagName || "关键词行为人群",
    },
    category: {
      selected: selectedCategory,
      candidates: categoryCandidates,
    },
    keywordResolutions: resolvedKeywords,
    compiled,
  };
}
