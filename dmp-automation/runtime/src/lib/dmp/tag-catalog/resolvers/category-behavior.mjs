import {
  buildCompiledDraft,
  buildSimpleTagLogicTree,
  findResolverGroup,
} from "./tag-execution-utils.mjs";
import {
  extractPeriodDays,
  findConfidentSubstringMatch,
} from "./nl-parsing-utils.mjs";

// Behavior label → { code, countGroupId }
const BEHAVIOR_MAP = {
  "浏览": { code: "pv", countGroupId: 171472 },
  "收藏": { code: "clt", countGroupId: 171473 },
  "搜索点击": { code: "se_clk", countGroupId: 171474 },
  "搜索": { code: "se_clk", countGroupId: 171474 },
  "购买": { code: "trd", countGroupId: 171476 },
  "加购": { code: "cart", countGroupId: 171479 },
};

const DEFAULT_BEHAVIOR = { label: "浏览", code: "pv", countGroupId: 171472 };
const DEFAULT_COUNT_RANGE = "1~30";
const PERIOD_GROUP_TYPE_ID = 171480;
const PERIOD_GROUP_DAYS_ID = 171481;
const CATEGORY_GROUP_ID = 171470;
const BEHAVIOR_GROUP_ID = 171471;

function detectBehavior(query) {
  const q = String(query || "");
  for (const [label, meta] of Object.entries(BEHAVIOR_MAP)) {
    if (q.includes(label)) return { label, ...meta };
  }
  return { label: DEFAULT_BEHAVIOR.label, ...DEFAULT_BEHAVIOR };
}

function detectPeriodDays(query) {
  return extractPeriodDays(query) || "30";
}

function detectCategory(query, valueOptions) {
  if (!Array.isArray(valueOptions) || valueOptions.length === 0) return null;
  // 带最低置信度门槛的暴力匹配：命中的类目名太短/是停用词时不接受，
  // 避免长句里偶然命中一个无关短类目名（例如之前出现过的"自用闲置转让"误配问题）
  const match = findConfidentSubstringMatch(query, valueOptions, { labelKey: "label" });
  if (!match) return null;
  return { id: String(match.value), name: match.label };
}

function buildSelects(tagRecord, { categoryId, categoryName, behaviorCode, behaviorLabel, countGroupId, periodDays }) {
  return [
    { tagName: tagRecord.tagName, tagId: tagRecord.tagId, optionGroupId: CATEGORY_GROUP_ID, values: categoryId, names: categoryName, adapterType: null },
    { tagName: tagRecord.tagName, tagId: tagRecord.tagId, optionGroupId: BEHAVIOR_GROUP_ID, values: behaviorCode, names: behaviorLabel, adapterType: null },
    { tagName: tagRecord.tagName, tagId: tagRecord.tagId, optionGroupId: countGroupId, values: DEFAULT_COUNT_RANGE, names: DEFAULT_COUNT_RANGE, adapterType: null },
    { tagName: tagRecord.tagName, tagId: tagRecord.tagId, optionGroupId: PERIOD_GROUP_TYPE_ID, values: "1", names: "最近N天", adapterType: null },
    { tagName: tagRecord.tagName, tagId: tagRecord.tagId, optionGroupId: PERIOD_GROUP_DAYS_ID, values: periodDays, names: periodDays, adapterType: null },
  ];
}

export function buildCategoryBehaviorDraft(query, tagRecord, { crowdName, validDate } = {}) {
  const behavior = detectBehavior(query);
  const periodDays = detectPeriodDays(query);
  const category = detectCategory(query, tagRecord.valueOptions);

  if (!category) {
    return {
      status: "needs_confirmation",
      resolverId: "category_behavior_v1",
      candidateTag: { tagId: tagRecord.tagId, tagName: tagRecord.tagName },
      draft: {
        objectField: "category_id",
        objectLabel: "类目",
        objectQuery: query,
        objectCandidates: [],
        behaviors: [{ label: behavior.label, value: behavior.code }],
        period: { label: `近${periodDays}天`, value: periodDays },
      },
      note: "请在补充信息中输入类目名称，例如：女装、保健品、运动T恤",
    };
  }

  const selects = buildSelects(tagRecord, {
    categoryId: category.id,
    categoryName: category.name,
    behaviorCode: behavior.code,
    behaviorLabel: behavior.label,
    countGroupId: behavior.countGroupId,
    periodDays,
  });

  const logicTree = buildSimpleTagLogicTree({ tagRecord, selects });
  const compiledDraft = buildCompiledDraft({ tagRecord, logicTree, crowdName, validDate, unresolvedGroups: [] });

  return {
    status: "draft_ready",
    resolverId: "category_behavior_v1",
    candidateTag: { tagId: tagRecord.tagId, tagName: tagRecord.tagName },
    logicTree,
    compiledDraft,
    verificationHints: {
      expectedCrowdName: crowdName || null,
      requestStatus: "request_template_ready",
    },
    draft: {
      category: { id: category.id, name: category.name },
      behavior: { label: behavior.label, code: behavior.code },
      periodDays,
    },
  };
}
