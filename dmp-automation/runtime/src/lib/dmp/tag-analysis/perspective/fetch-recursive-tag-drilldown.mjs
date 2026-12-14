function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function asChartRows(responseJson) {
  return [
    ...(Array.isArray(responseJson?.data?.chartDataFull) ? responseJson.data.chartDataFull : []),
    ...(Array.isArray(responseJson?.data?.chartData) ? responseJson.data.chartData : []),
  ];
}

function normalizeNode(row, depth) {
  return {
    key: String(row?.optionValue || ""),
    optionValue: String(row?.optionValue || ""),
    optionName: row?.optionName || "",
    optionNum: row?.optionNum || null,
    rate: row?.rate || null,
    ctrIndex: row?.ctrIndex || null,
    ppcIndex: row?.ppcIndex || null,
    tagId: row?.tagId ? String(row.tagId) : null,
    tagName: row?.tagName || null,
    tagOptionGroupId: row?.tagOptionGroupId ? String(row.tagOptionGroupId) : null,
    isHaveSubOption: String(row?.isHaveSubOption || "").toLowerCase() === "true",
    depth,
    children: [],
  };
}

function findDrilldownGroup(templateBody) {
  const groups = Array.isArray(templateBody?.multiGroupOptions) ? templateBody.multiGroupOptions : [];
  return groups.find((group) => Number(group?.optionType) === 1) || null;
}

function buildPathKey(path) {
  return path.map((node) => String(node?.optionValue || "")).filter(Boolean).join(">");
}

function buildOptionSetSignature(rows) {
  return rows
    .map((row) => `${row.optionValue}:${row.optionName}`)
    .sort()
    .join("|");
}

function buildRequestBody(templateBody, group, path, strategy) {
  const body = deepClone(templateBody);
  const groups = Array.isArray(body?.multiGroupOptions) ? body.multiGroupOptions : [];
  const target = groups.find((item) => String(item?.optionGroupId) === String(group.optionGroupId));
  if (!target) {
    throw new Error(`Missing drilldown group ${group.optionGroupId}`);
  }

  const pathValues = path.map((node) => String(node.optionValue || "")).filter(Boolean);
  const pathNames = path.map((node) => String(node.optionName || "")).filter(Boolean);
  const leafValue = pathValues[pathValues.length - 1] || "";
  const leafName = pathNames[pathNames.length - 1] || "";

  if (strategy === "leaf_only") {
    target.values = leafValue;
    target.names = leafName;
  } else {
    target.values = pathValues.join(",");
    target.names = pathNames.join(",");
  }

  return body;
}

async function fetchLevel({
  requestTemplate,
  templateBody,
  group,
  path,
  strategy,
  fetchJson,
}) {
  const body = buildRequestBody(templateBody, group, path, strategy);
  const responseJson = await fetchJson({
    url: requestTemplate.url,
    method: requestTemplate.method || "POST",
    body,
  });
  const rows = asChartRows(responseJson).map((row) => normalizeNode(row, path.length + 1));

  return {
    strategy,
    requestBody: body,
    responseJson,
    rows,
  };
}

async function fetchChildLevel({
  requestTemplate,
  templateBody,
  group,
  path,
  parentRows,
  fetchJson,
}) {
  const attempts = [];

  for (const strategy of ["path_csv", "leaf_only"]) {
    const result = await fetchLevel({
      requestTemplate,
      templateBody,
      group,
      path,
      strategy,
      fetchJson,
    });
    attempts.push(result);

    const childSignature = buildOptionSetSignature(result.rows);
    const parentSignature = buildOptionSetSignature(parentRows);
    if (result.rows.length > 0 && childSignature !== parentSignature) {
      return {
        accepted: result,
        attempts,
      };
    }
  }

  return {
    accepted: null,
    attempts,
  };
}

function summarizeTree(roots) {
  let nodeCount = 0;
  let leafCount = 0;
  let maxDepth = 0;

  const walk = (node) => {
    nodeCount += 1;
    maxDepth = Math.max(maxDepth, Number(node.depth || 0));
    if (!Array.isArray(node.children) || node.children.length === 0) {
      leafCount += 1;
      return;
    }
    for (const child of node.children) {
      walk(child);
    }
  };

  for (const root of roots || []) {
    walk(root);
  }

  return {
    nodeCount,
    leafCount,
    maxDepth,
  };
}

function pickRecursiveRequestTemplate(tagCaptureEntries, crowdId = null) {
  const list = Array.isArray(tagCaptureEntries) ? tagCaptureEntries : [];
  return (
    list.find((entry) => {
      const body = entry?.request?.bodyJson;
      return (
        Array.isArray(body?.multiGroupOptions) &&
        body.multiGroupOptions.length > 0 &&
        (crowdId === null || String(body?.crowdId || "") === String(crowdId))
      );
    }) ||
    list.find((entry) => Array.isArray(entry?.request?.bodyJson?.multiGroupOptions)) ||
    null
  );
}

export async function fetchRecursiveTagDrilldown({
  tagId,
  tagCaptureEntries,
  crowdId = null,
  fetchJson,
  maxDepth = 8,
  maxRequests = 500,
  onProgress = null,
}) {
  const templateEntry = pickRecursiveRequestTemplate(tagCaptureEntries, crowdId);
  if (!templateEntry?.request?.bodyJson) {
    return {
      tagId: String(tagId),
      status: "missing_request_template",
      warnings: ["Missing request template with multiGroupOptions"],
    };
  }

  const templateBody = templateEntry.request.bodyJson;
  const group = findDrilldownGroup(templateBody);
  if (!group) {
    return {
      tagId: String(tagId),
      status: "unsupported",
      warnings: ["No drilldown-capable multiGroupOptions group found"],
    };
  }

  const rootRows = asChartRows(templateEntry.response).map((row) => normalizeNode(row, 1));
  const roots = rootRows;
  const queue = rootRows.filter((row) => row.isHaveSubOption).map((row) => [row]);
  const visited = new Set();
  const warnings = [];
  let requestCount = 0;
  let truncated = false;

  onProgress?.({
    phase: "drilldown_start",
    tagId: String(tagId),
    tagName: group.tagName || null,
    rootCount: roots.length,
  });

  while (queue.length > 0) {
    const path = queue.shift();
    const currentNode = path[path.length - 1];
    const pathKey = buildPathKey(path);

    if (!pathKey || visited.has(pathKey)) continue;
    visited.add(pathKey);

    if (path.length >= maxDepth) {
      warnings.push(`Reached maxDepth ${maxDepth} at ${pathKey}`);
      continue;
    }
    if (requestCount >= maxRequests) {
      truncated = true;
      warnings.push(`Reached maxRequests ${maxRequests}`);
      break;
    }

    requestCount += 1;
    const parentRows = path.length === 1 ? rootRows : currentNode.children || [];
    const result = await fetchChildLevel({
      requestTemplate: templateEntry.request,
      templateBody,
      group,
      path,
      parentRows,
      fetchJson,
    });

    if (!result.accepted) {
      warnings.push(`No deeper drilldown accepted for ${pathKey}`);
      continue;
    }

    currentNode.children = result.accepted.rows;
    currentNode.drilldownRequest = {
      strategy: result.accepted.strategy,
      values: path.map((item) => item.optionValue).join(","),
      names: path.map((item) => item.optionName).join(","),
    };

    onProgress?.({
      phase: "drilldown_level",
      tagId: String(tagId),
      pathKey,
      childCount: currentNode.children.length,
      strategy: result.accepted.strategy,
    });

    for (const child of currentNode.children) {
      if (child.isHaveSubOption) {
        queue.push([...path, child]);
      }
    }
  }

  const summary = summarizeTree(roots);
  onProgress?.({
    phase: "drilldown_done",
    tagId: String(tagId),
    requestCount,
    nodeCount: summary.nodeCount,
    maxDepth: summary.maxDepth,
  });

  return {
    tagId: String(tagId),
    tagName: group.tagName || null,
    status: "executed",
    rootOptionGroupId: String(group.optionGroupId || ""),
    requestCount,
    truncated,
    summary,
    warnings,
    roots,
  };
}
