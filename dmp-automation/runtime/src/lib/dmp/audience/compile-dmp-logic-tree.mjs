function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function normalizeOperator(value) {
  return String(value || "").trim().toUpperCase();
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function isTagNode(node) {
  return node?.type === "tag";
}

function isOperatorNode(node, operator) {
  return normalizeOperator(node?.operator) === operator;
}

function toTagClause(node) {
  const selects = asArray(node?.selects);
  if (selects.length === 0) {
    throw new Error(`Tag node ${node?.tagName || node?.tagId || "UNKNOWN"} is missing compiled selects`);
  }

  return {
    operator: 1,
    selects: cloneJson(selects),
    tagFrom: node?.tagFrom ?? 1,
  };
}

function unwrapNotNode(node) {
  const children = asArray(node?.children);
  if (children.length !== 1) {
    throw new Error("NOT nodes must contain exactly one child");
  }
  return children[0];
}

function partitionRootChildren(logicTree) {
  if (!logicTree) {
    throw new Error("Missing logicTree");
  }

  if (isTagNode(logicTree)) {
    return {
      includeChildren: [logicTree],
      excludeChildren: [],
    };
  }

  if (!isOperatorNode(logicTree, "AND")) {
    throw new Error(
      `Top-level operator ${logicTree?.operator || "UNKNOWN"} is not supported yet. Root must currently be AND.`
    );
  }

  const includeChildren = [];
  const excludeChildren = [];

  for (const child of asArray(logicTree.children)) {
    if (isOperatorNode(child, "NOT")) {
      excludeChildren.push(unwrapNotNode(child));
      continue;
    }
    includeChildren.push(child);
  }

  return {
    includeChildren,
    excludeChildren,
  };
}

function compilePositiveNode(node) {
  if (isTagNode(node)) {
    return toTagClause(node);
  }

  const operator = normalizeOperator(node?.operator);
  if (operator === "AND") {
    return {
      operator: 1,
      selectTagOptionSet: asArray(node.children).map((child) => compilePositiveNode(child)),
    };
  }

  if (operator === "NOT") {
    throw new Error("NOT nodes are only supported as direct children of the root AND node");
  }

  if (operator === "OR") {
    throw new Error("OR logic is not compiled to request payload yet. A captured union-case request is still needed.");
  }

  throw new Error(`Unsupported logic operator: ${node?.operator || "UNKNOWN"}`);
}

function compileNegativeBucket(excludeChildren) {
  return {
    operator: 2,
    selectTagOptionSet: excludeChildren.map((child) => compilePositiveNode(child)),
  };
}

function compilePositiveBucket(includeChildren) {
  if (includeChildren.length === 1) {
    return {
      operator: 1,
      selectTagOptionSet: [compilePositiveNode(includeChildren[0])],
    };
  }

  return {
    operator: 1,
    selectTagOptionSet: includeChildren.map((child) => compilePositiveNode(child)),
  };
}

export function createTagLogicNode({
  tagId,
  tagName,
  selects,
  tagFrom = 1,
  ...rest
}) {
  return {
    type: "tag",
    tagId,
    tagName,
    tagFrom,
    selects: cloneJson(selects || []),
    ...rest,
  };
}

export function compileDmpSelectTagOptionSet(logicTree) {
  const { includeChildren, excludeChildren } = partitionRootChildren(logicTree);
  if (includeChildren.length === 0) {
    throw new Error("At least one positive tag condition is required");
  }

  return {
    operator: 1,
    selectTagOptionSet: [
      compilePositiveBucket(includeChildren),
      compileNegativeBucket(excludeChildren),
    ],
  };
}
