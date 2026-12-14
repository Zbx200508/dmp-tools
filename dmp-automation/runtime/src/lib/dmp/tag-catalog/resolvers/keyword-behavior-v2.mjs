import {
  buildCompiledDraft,
  buildSimpleTagLogicTree,
} from "./tag-execution-utils.mjs";
import { extractPeriodDays } from "./nl-parsing-utils.mjs";

const CATEGORY_GROUP_ID = 334676;
const KEYWORD_GROUP_ID = 330483;
const BEHAVIOR_GROUP_ID = 330484;
const PERIOD_GROUP_ID = 330485;

const DEFAULT_BEHAVIOR = { label: "搜索", value: "search" };
const DEFAULT_PERIOD = { label: "近15天", value: "15" };

function detectBehavior(query, behaviorOptions) {
  const q = String(query || "");
  const found = (behaviorOptions || []).find(b => q.includes(b.label));
  return found || DEFAULT_BEHAVIOR;
}

function detectPeriodDays(query, periodOptions) {
  const days = extractPeriodDays(query);
  if (days) {
    const found = (periodOptions || []).find(p => p.value === days);
    return found || { label: `近${days}天`, value: days };
  }
  return (periodOptions || []).find(p => p.value === "15") || DEFAULT_PERIOD;
}

export function buildKeywordBehaviorDraft(query, tagRecord, keywordOptions, { crowdName, validDate } = {}) {
  if (!keywordOptions || keywordOptions.length === 0) {
    return {
      status: "needs_confirmation",
      resolverId: "keyword_behavior_v1",
      candidateTag: { tagId: tagRecord.tagId, tagName: tagRecord.tagName },
      draft: { objectField: "keyword", objectLabel: "关键词", objectQuery: query, objectCandidates: [] },
      note: "需要先选择类目和关键词",
    };
  }

  const behavior = detectBehavior(query, tagRecord.behaviorOptions);
  const period = detectPeriodDays(query, tagRecord.periodOptions);

  // Use first matched keyword or all provided
  const kwValues = keywordOptions.map(k => k.value).join(",");
  const kwNames = keywordOptions.map(k => k.label).join(",");

  const catId = keywordOptions[0]?.categoryId;
  const catName = keywordOptions[0]?.categoryName || "保健食品";

  const selects = [
    { tagName: tagRecord.tagName, tagId: tagRecord.tagId, optionGroupId: CATEGORY_GROUP_ID, values: catId, names: catName, adapterType: null },
    { tagName: tagRecord.tagName, tagId: tagRecord.tagId, optionGroupId: KEYWORD_GROUP_ID, values: kwValues, names: kwNames, adapterType: null },
    { tagName: tagRecord.tagName, tagId: tagRecord.tagId, optionGroupId: BEHAVIOR_GROUP_ID, values: behavior.value, names: behavior.label, adapterType: null },
    { tagName: tagRecord.tagName, tagId: tagRecord.tagId, optionGroupId: PERIOD_GROUP_ID, values: period.value, names: period.label, adapterType: null },
  ];

  const logicTree = buildSimpleTagLogicTree({ tagRecord, selects });
  const compiledDraft = buildCompiledDraft({ tagRecord, logicTree, crowdName, validDate, unresolvedGroups: [] });

  return {
    status: "draft_ready",
    resolverId: "keyword_behavior_v1",
    candidateTag: { tagId: tagRecord.tagId, tagName: tagRecord.tagName },
    logicTree,
    compiledDraft,
    verificationHints: { expectedCrowdName: crowdName || null, requestStatus: "request_template_ready" },
    draft: { category: { id: catId, name: catName }, keywords: keywordOptions, behavior, period },
  };
}

export async function resolveKeywordBehaviorWithCDP({ query, tagRecord, buildApiUrl, fetchJson }) {
  // 1. 搜索类目
  const catOpts = await (async () => {
    const r = await fetchJson({ url: buildApiUrl(`/api_2/tag/${tagRecord.tagId}/option`, { optionGroupId: CATEGORY_GROUP_ID, pageSize: 50, optionName: "保健" }) });
    return (r.data?.list || r.list || []).map(c => ({ label: c.optionName, value: String(c.optionValue) }));
  })();

  // 优先选保健食品
  const cat = catOpts.find(c => c.label?.includes("保健食品")) || catOpts[0];
  if (!cat) return null;

  // 2. 搜索关键词
  const kwTokens = String(query || "").match(/[一-龥a-zA-Z0-9]{2,}/g) || ["维生素"];
  let kwOpts = [];
  for (const term of kwTokens) {
    const r = await fetchJson({ url: buildApiUrl(`/api_2/tag/${tagRecord.tagId}/option`, { optionGroupId: KEYWORD_GROUP_ID, parentOptionValue: cat.value, optionName: term, pageSize: 5 }) });
    const list = (r.data?.list || r.list || []).map(k => ({ label: k.optionName, value: String(k.optionValue), categoryId: cat.value, categoryName: cat.label }));
    kwOpts.push(...list);
    if (kwOpts.length >= 5) break;
  }

  if (kwOpts.length === 0) return null;

  return buildKeywordBehaviorDraft(query, tagRecord, kwOpts.slice(0, 5));
}
