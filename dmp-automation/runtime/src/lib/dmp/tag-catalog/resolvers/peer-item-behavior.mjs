import {
  behaviorLabelToCode,
  buildCompiledDraft,
  buildSimpleTagLogicTree,
  toPeriodValue,
} from "./tag-execution-utils.mjs";

function buildSelectPreview({ tagRecord, itemIds, behaviors, periodValue }) {
  const groups = tagRecord.resolverMeta?.groups || {};
  return [
    {
      tagName: tagRecord.tagName,
      tagId: tagRecord.tagId,
      optionGroupId: groups.itemInput?.optionGroupId ?? null,
      values: itemIds.join(","),
      names: itemIds.join(","),
      adapterType: null,
    },
    {
      tagName: tagRecord.tagName,
      tagId: tagRecord.tagId,
      optionGroupId: groups.behavior?.optionGroupId ?? null,
      values: behaviors.map((behavior) => behaviorLabelToCode(tagRecord, behavior)).join(","),
      names: behaviors.join(","),
      adapterType: null,
    },
    {
      tagName: tagRecord.tagName,
      tagId: tagRecord.tagId,
      optionGroupId: groups.period?.optionGroupId ?? null,
      values: periodValue,
      names: `最近${periodValue}天`,
      adapterType: null,
    },
  ];
}

function buildLogicTree({ tagRecord, itemIds, behaviors, periodValue }) {
  return buildSimpleTagLogicTree({
    tagRecord,
    extra: {
      itemIds,
      behaviors,
      period: periodValue,
    },
    selects: buildSelectPreview({
      tagRecord,
      itemIds,
      behaviors,
      periodValue,
    }),
  });
}

function buildUnresolvedGroups({ tagRecord, itemIds, behaviors, periodValue }) {
  const unresolvedItemRefs = itemIds
    .filter((value) => !/^\d{8,20}$/.test(String(value || "").trim()))
    .map((value) => ({
      kind: "item_ref",
      input: String(value || "").trim(),
      reason: "item_id_required",
      message: "同行宝贝行为人群 currently requires a numeric item_id for execution.",
    }));

  return [
    {
      role: "item_input",
      field: tagRecord.resolverMeta?.inputField || "item_id",
      label: tagRecord.resolverMeta?.inputLabel || "选择宝贝ID",
      optionGroupId: tagRecord.resolverMeta?.groups?.itemInput?.optionGroupId ?? null,
      values: itemIds,
      unresolved: unresolvedItemRefs,
    },
    {
      role: "behavior",
      optionGroupId: tagRecord.resolverMeta?.groups?.behavior?.optionGroupId ?? null,
      values: behaviors.map((behavior) => ({
        label: behavior,
        value: behaviorLabelToCode(tagRecord, behavior),
      })),
      unresolved: [],
    },
    {
      role: "period",
      optionGroupId: tagRecord.resolverMeta?.groups?.period?.optionGroupId ?? null,
      value: periodValue,
      label: `最近${periodValue}天`,
      unresolved: [],
    },
  ];
}

export function buildPeerItemBehaviorDraft({
  tagRecord,
  itemIds,
  behaviors,
  period,
  crowdName,
  validDate,
}) {
  const normalizedItemIds = [...new Set((itemIds || []).map((itemId) => String(itemId).trim()).filter(Boolean))];
  const normalizedBehaviors = [...new Set((behaviors || []).map((behavior) => String(behavior).trim()).filter(Boolean))];
  const periodValue = toPeriodValue(period || "90");
  // .some() 在空数组上永远返回 false —— 没提取到任何商品ID时必须显式判定为未解析，
  // 否则会误判为 draft_ready，把空商品ID列表发给 DMP 触发系统异常
  const hasUnresolvedItemRefs = normalizedItemIds.length === 0
    || normalizedItemIds.some((value) => !/^\d{8,20}$/.test(String(value || "").trim()));

  return {
    status: hasUnresolvedItemRefs ? "needs_confirmation" : "draft_ready",
    resolverId: tagRecord.valueResolver?.resolverId || "peer_item_behavior_v1",
    candidateTag: {
      tagId: tagRecord.tagId,
      tagName: tagRecord.tagName,
    },
    logicTree: buildLogicTree({
      tagRecord,
      itemIds: normalizedItemIds,
      behaviors: normalizedBehaviors,
      periodValue,
    }),
    compiledDraft: buildCompiledDraft({
      tagRecord,
      logicTree: buildLogicTree({
        tagRecord,
        itemIds: normalizedItemIds,
        behaviors: normalizedBehaviors,
        periodValue,
      }),
      crowdName,
      validDate,
      unresolvedGroups: buildUnresolvedGroups({
        tagRecord,
        itemIds: normalizedItemIds,
        behaviors: normalizedBehaviors,
        periodValue,
      }),
    }),
    verificationHints: {
      expectedCrowdName: crowdName || null,
      requestStatus: tagRecord.resolverMeta?.requestStatus || "capture_needed",
    },
    note:
      hasUnresolvedItemRefs
        ? "The tag structure is resolved, but item references still need to be mapped to executable numeric item_id values."
        : "Coverage and create request templates are now derived from captured traffic. Remaining runtime placeholders are crowd-specific values such as pageDuration.",
  };
}
