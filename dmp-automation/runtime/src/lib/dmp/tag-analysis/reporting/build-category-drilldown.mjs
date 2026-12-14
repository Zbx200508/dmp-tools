function flattenNode({
  rows,
  node,
  pathNames,
  crowdId,
  crowdName,
  tagId,
  tagName,
}) {
  const currentPath = [...pathNames, node.optionName].filter(Boolean);
  rows.push({
    crowdId,
    crowdName,
    tagId,
    tagName,
    depth: Number(node.depth || currentPath.length || 0),
    path: currentPath.join(" > "),
    optionName: node.optionName || "",
    optionValue: node.optionValue || "",
    optionNum: node.optionNum ?? null,
    rate: node.rate ?? null,
    ctrIndex: node.ctrIndex || "",
    ppcIndex: node.ppcIndex || "",
    hasChildren: Array.isArray(node.children) && node.children.length > 0,
    isLeaf: !Array.isArray(node.children) || node.children.length === 0,
  });

  for (const child of node.children || []) {
    flattenNode({
      rows,
      node: child,
      pathNames: currentPath,
      crowdId,
      crowdName,
      tagId,
      tagName,
    });
  }
}

export function buildCategoryDrilldownRows(reportPayload) {
  const execution = reportPayload?.execution || {};
  const captures = Array.isArray(execution?.captures) ? execution.captures : [];
  const rows = [];

  for (const capture of captures) {
    for (const [tagId, drilldown] of Object.entries(capture?.drilldownByTagId || {})) {
      const tagName = drilldown?.tagName || "";
      for (const root of drilldown?.roots || []) {
        flattenNode({
          rows,
          node: root,
          pathNames: [],
          crowdId: String(capture?.crowdId || ""),
          crowdName: capture?.crowdName || capture?.expectedCrowdName || "",
          tagId,
          tagName,
        });
      }
    }
  }

  return rows;
}
