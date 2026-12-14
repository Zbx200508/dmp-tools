function safeJsonParse(value) {
  if (!value || typeof value !== "string") return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function collectLeafSelects(node, bucket = []) {
  if (!node || typeof node !== "object") return bucket;

  const selects = asArray(node.selects);
  if (selects.length > 0) {
    bucket.push({
      operator: node.operator ?? null,
      selects,
      tagFrom: node.tagFrom ?? null,
    });
  }

  for (const child of asArray(node.selectTagOptionSet || node.selectTagOptionSetDTO)) {
    collectLeafSelects(child, bucket);
  }

  return bucket;
}

function uniqueTagNames(leafGroups) {
  return [
    ...new Set(
      leafGroups
        .flatMap((group) => asArray(group.selects))
        .map((item) => item?.tagName)
        .filter(Boolean),
    ),
  ];
}

function buildLogicSummary(selectTagOptionSet, userExpressionObject) {
  const sourceTree = selectTagOptionSet || userExpressionObject || null;
  const leafGroups = collectLeafSelects(sourceTree, []);
  return {
    operator: sourceTree?.operator ?? null,
    leafGroupCount: leafGroups.length,
    selectCount: leafGroups.reduce((sum, group) => sum + asArray(group.selects).length, 0),
    tagNames: uniqueTagNames(leafGroups),
    leafGroups,
  };
}

export function normalizeSourceCrowdFromListEntry(entry) {
  if (!entry || typeof entry !== "object") {
    throw new Error("Missing crowd list entry");
  }

  const userExpressionObject = safeJsonParse(entry.userExpression);
  const selectTagOptionSet = entry.selectTagOptionSet || null;

  return {
    crowdId: entry.crowdId ? String(entry.crowdId) : null,
    crowdName: entry.crowdName || null,
    providerName: entry.providerName || null,
    businessType: entry.businessType ?? null,
    groupId: entry.groupId ?? null,
    status: entry.status ?? null,
    validDate: entry.validDate || null,
    coverage: entry.coverage ?? entry.highCoverage ?? null,
    hintDataSecurity: Boolean(entry.hintDataSecurity),
    hintDataSecurityInfo: entry.hintDataSecurityInfo || null,
    source: {
      kind: "crowd_list_embedded_logic",
      hasSelectTagOptionSet: Boolean(selectTagOptionSet),
      hasUserExpression: Boolean(userExpressionObject),
    },
    capabilities: {
      canEdit: String(entry?.extra?.isEnableEdit || "") === "true",
      canDuplicate: String(entry?.extra?.isEnableDuplicate || "") === "true",
      canDelete: String(entry?.extra?.isEnableDelete || "") === "true",
      canDeliver: String(entry?.extra?.isEnableDeliver || "") === "true",
      canAnalysis: String(entry?.extra?.isEnableAnalysis || "") === "true",
    },
    selectTagOptionSet,
    userExpressionRaw: entry.userExpression || null,
    userExpressionObject,
    logicSummary: buildLogicSummary(selectTagOptionSet, userExpressionObject),
    rawEntry: entry,
  };
}

export function extractCrowdsFromListPayload(payload) {
  const list = asArray(payload?.data?.list);
  return list.map((entry) => normalizeSourceCrowdFromListEntry(entry));
}

export function findSourceCrowdInListPayload(payload, crowdId) {
  const targetId = String(crowdId || "").trim();
  if (!targetId) return null;
  return extractCrowdsFromListPayload(payload).find((item) => item.crowdId === targetId) || null;
}
