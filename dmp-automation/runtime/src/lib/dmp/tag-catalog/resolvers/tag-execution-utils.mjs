import {
  compileDmpSelectTagOptionSet,
  createTagLogicNode,
} from "../../audience/compile-dmp-logic-tree.mjs";

export function toPeriodValue(period) {
  const match = String(period || "").match(/(\d+)/);
  return match?.[1] || String(period || "");
}

export function buildDefaultValidDate() {
  const target = new Date();
  target.setDate(target.getDate() + 29);
  return target.toISOString().slice(0, 10);
}

export function findResolverGroup(tagRecord, role) {
  const optionGroups = Array.isArray(tagRecord?.resolverMeta?.optionGroups)
    ? tagRecord.resolverMeta.optionGroups
    : [];
  const exact = optionGroups.find((group) => group.role === role);
  if (exact) return exact;

  const groups = tagRecord?.resolverMeta?.groups || {};
  return Object.values(groups).find((group) => group?.role === role) || null;
}

const KNOWN_BEHAVIOR_CODE_OVERRIDES = {
  "283736": {
    "浏览": "1",
    "搜索": "5",
    "收藏": "2",
    "加购": "3",
    "购买": "4",
  },
};

export function behaviorLabelToCode(tagRecord, label) {
  const normalizedLabel = String(label || "").trim();
  const tagId = String(tagRecord?.tagId || "");
  const overrideValue = KNOWN_BEHAVIOR_CODE_OVERRIDES[tagId]?.[normalizedLabel];
  if (overrideValue) {
    return overrideValue;
  }

  const exactMatches = (tagRecord?.behaviorOptions || []).filter(
    (item) => String(item?.label || "").trim() === normalizedLabel,
  );
  const preferredMatch =
    exactMatches.find((item) => /^\d+$/.test(String(item?.value || "").trim())) ||
    exactMatches[0];
  if (
    preferredMatch?.value !== undefined &&
    preferredMatch?.value !== null &&
    preferredMatch?.value !== ""
  ) {
    return String(preferredMatch.value);
  }
  return normalizedLabel;
}

export function buildSimpleTagLogicTree({
  tagRecord,
  selects,
  extra = {},
}) {
  return {
    operator: "AND",
    children: [
      createTagLogicNode({
        tagId: tagRecord.tagId,
        tagName: tagRecord.tagName,
        selects,
        ...extra,
      }),
    ],
  };
}

export function buildCompiledDraft({
  tagRecord,
  logicTree,
  crowdName,
  validDate,
  unresolvedGroups,
}) {
  return {
    coverageRequestPreview: {
      selectTagOptionSet: compileDmpSelectTagOptionSet(logicTree),
    },
    selectPreview: {
      tagRecord,
      selects: logicTree.children?.[0]?.selects || [],
      unresolvedGroups,
    },
    createRequestPreview: {
      crowdNew: 1,
      crowdName: crowdName || "UNRESOLVED_CROWD_NAME",
      groupId: "0",
      validDate: validDate || buildDefaultValidDate(),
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
    },
    placeholders: {
      finalCoverageRequestBody: true,
      finalCreateRequestBody: true,
      pageDurationMs: "UNRESOLVED_PAGE_DURATION_MS",
    },
  };
}
