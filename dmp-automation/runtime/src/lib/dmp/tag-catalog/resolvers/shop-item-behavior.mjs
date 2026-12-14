import {
  behaviorLabelToCode,
  buildCompiledDraft,
  buildSimpleTagLogicTree,
  findResolverGroup,
  toPeriodValue,
} from "./tag-execution-utils.mjs";

function buildSelectPreview({ tagRecord, itemIds, behaviors, periodValue }) {
  const itemGroup = tagRecord.resolverMeta?.groups?.["选择宝贝"] || findResolverGroup(tagRecord, "item_input");
  const behaviorGroup = tagRecord.resolverMeta?.groups?.["宝贝行为"] || findResolverGroup(tagRecord, "behavior");
  const periodGroup =
    tagRecord.resolverMeta?.groups?.["最近天数"] ||
    tagRecord.resolverMeta?.groups?.["最近n天"] ||
    tagRecord.resolverMeta?.groups?.["最近N天"] ||
    findResolverGroup(tagRecord, "period");

  return [
    {
      tagName: tagRecord.tagName,
      tagId: tagRecord.tagId,
      optionGroupId: itemGroup?.optionGroupId ?? null,
      values: itemIds.join(","),
      names: itemIds.join(","),
      adapterType: null,
    },
    {
      tagName: tagRecord.tagName,
      tagId: tagRecord.tagId,
      optionGroupId: behaviorGroup?.optionGroupId ?? null,
      values: behaviors.map((behavior) => behaviorLabelToCode(tagRecord, behavior)).join(","),
      names: behaviors.join(","),
      adapterType: null,
    },
    {
      tagName: tagRecord.tagName,
      tagId: tagRecord.tagId,
      optionGroupId: periodGroup?.optionGroupId ?? null,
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
      message: "宝贝行为人群 currently requires a numeric item_id for execution.",
    }));

  return [
    {
      role: "item_input",
      field: tagRecord.resolverMeta?.inputField || "item_id",
      label: tagRecord.resolverMeta?.inputLabel || "选择宝贝",
      optionGroupId:
        tagRecord.resolverMeta?.groups?.["选择宝贝"]?.optionGroupId ??
        findResolverGroup(tagRecord, "item_input")?.optionGroupId ??
        null,
      values: itemIds,
      unresolved: unresolvedItemRefs,
    },
    {
      role: "behavior",
      optionGroupId:
        tagRecord.resolverMeta?.groups?.["宝贝行为"]?.optionGroupId ??
        findResolverGroup(tagRecord, "behavior")?.optionGroupId ??
        null,
      values: behaviors.map((behavior) => ({
        label: behavior,
        value: behaviorLabelToCode(tagRecord, behavior),
      })),
      unresolved: [],
    },
    {
      role: "period",
      optionGroupId:
        tagRecord.resolverMeta?.groups?.["最近天数"]?.optionGroupId ??
        tagRecord.resolverMeta?.groups?.["最近n天"]?.optionGroupId ??
        tagRecord.resolverMeta?.groups?.["最近N天"]?.optionGroupId ??
        findResolverGroup(tagRecord, "period")?.optionGroupId ??
        null,
      value: periodValue,
      label: `最近${periodValue}天`,
      unresolved: [],
    },
  ];
}

export function buildShopItemBehaviorDraft({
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
  const logicTree = buildLogicTree({
    tagRecord,
    itemIds: normalizedItemIds,
    behaviors: normalizedBehaviors,
    periodValue,
  });

  return {
    status: hasUnresolvedItemRefs ? "needs_confirmation" : "draft_ready",
    resolverId: tagRecord.valueResolver?.resolverId || "shop_item_behavior_v1",
    candidateTag: {
      tagId: tagRecord.tagId,
      tagName: tagRecord.tagName,
    },
    logicTree,
    compiledDraft: buildCompiledDraft({
      tagRecord,
      logicTree,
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
      requestStatus: tagRecord.resolverMeta?.requestStatus || "resolver_pending",
    },
    note:
      hasUnresolvedItemRefs
        ? "The tag structure is resolved, but executable item_id values are still required."
        : "A request-first draft is compiled for this shop item crowd tag. Execution should be validated with a dry run before production use.",
  };
}
