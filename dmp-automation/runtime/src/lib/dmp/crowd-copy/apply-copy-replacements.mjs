function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function splitValues(value) {
  return String(value || "")
    .split(/[，,、]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * 模糊打分：用户填的值 vs 候选标签名。
 * 跟 llm-param-extractor.mjs 的 scoreFuzzy 同原理：
 * 完全相等 200 → 子串包含 140/120 → 单字重叠累加 30。
 */
function scoreFuzzy(intent, candidateLabel) {
  const ni = String(intent || "").toLowerCase().replace(/[()（）/_,，、:+\-]+/g, " ").replace(/\s+/g, " ").trim();
  const nc = String(candidateLabel || "").toLowerCase().replace(/[()（）/_,，、:+\-]+/g, " ").replace(/\s+/g, " ").trim();
  if (!ni || !nc) return 0;
  if (ni === nc) return 200;
  if (nc.includes(ni)) return 140;
  if (ni.includes(nc)) return 120;
  const intentChars = [...ni].filter(ch => /[一-鿿a-z0-9]/.test(ch));
  if (intentChars.length === 0) return 0;
  let score = 0;
  for (const ch of intentChars) {
    if (nc.includes(ch)) score += 30;
  }
  return score;
}

/**
 * 在候选中找用户输入值的最佳模糊匹配。
 * 返回 { label, value, _score } 或 null。
 */
function findFuzzyMatch(token, candidates) {
  if (!candidates?.length) return null;
  const scored = candidates
    .map(c => ({ label: c.label, value: c.value, _score: scoreFuzzy(token, c.label) }))
    .filter(c => c._score >= 30)
    .sort((a, b) => b._score - a._score);
  return scored[0] || null;
}

function collectSelectNodes(node, bucket = []) {
  if (!node || typeof node !== "object") return bucket;
  const selects = asArray(node.selects);
  for (const select of selects) {
    bucket.push(select);
  }
  for (const child of asArray(node.selectTagOptionSet || node.selectTagOptionSetDTO)) {
    collectSelectNodes(child, bucket);
  }
  return bucket;
}

function buildSourcePairMap(select) {
  const names = splitValues(select?.names);
  const values = splitValues(select?.values);
  if (names.length !== values.length) return new Map();
  return new Map(names.map((name, index) => [name, values[index]]));
}

function buildCatalogPairMap(tagRecord, slot) {
  const optionGroups = asArray(tagRecord?.resolverMeta?.optionGroups);
  const preferredGroupId = String(tagRecord?.resolverMeta?.preferredValueGroupId || "");
  const slotGroupId = String(slot?.sourceOptionGroupId || "");
  const targetGroup = optionGroups.find((group) => String(group.optionGroupId) === slotGroupId) || null;
  const isDirectValueGroup =
    optionGroups.length <= 1 ||
    slotGroupId === preferredGroupId ||
    targetGroup?.fieldName === "layer";

  if (!isDirectValueGroup) return new Map();
  return new Map(
    asArray(tagRecord?.valueOptions).map((item) => [String(item.label || "").trim(), String(item.value || "").trim()]),
  );
}

function resolveReplacement({ tagRecord, slot, select, inputValue }) {
  const rawValue = String(inputValue || "").trim();
  if (!rawValue) {
    return {
      ok: false,
      issues: [`${slot.label} 缺少新值`],
    };
  }

  const resolverType = tagRecord?.valueResolver?.type || tagRecord?.classification || "";
  if (resolverType === "text") {
    return {
      ok: true,
      names: rawValue,
      values: rawValue,
    };
  }

  const tokens = splitValues(rawValue);
  if (!tokens.length) {
    return {
      ok: false,
      issues: [`${slot.label} 缺少可解析的新值`],
    };
  }

  const sourcePairMap = buildSourcePairMap(select);
  const catalogPairMap = buildCatalogPairMap(tagRecord, slot);
  const resolved = [];
  const unresolved = [];

  for (const token of tokens) {
    const mapped =
      catalogPairMap.get(token) ||
      sourcePairMap.get(token) ||
      null;
    if (mapped) {
      resolved.push({
        label: token,
        value: mapped,
      });
      continue;
    }

    // \u7cbe\u786e\u5339\u914d\u5931\u8d25 \u2192 \u6a21\u7cca\u5339\u914d\u515c\u5e95\u3002
    // \u7528\u6237\u5199"\u4fdd\u5065"\u2192\u6253\u6210"\u4fdd\u5065\u98df\u54c1/\u81b3\u98df\u8425\u517b\u8865\u5145\u98df\u54c1"\uff0c"L4"\u2192"\u8d2d\u4e70\u529bL4"
    const catalogCandidates = asArray(tagRecord?.valueOptions).map(o => ({
      label: String(o.label || "").trim(),
      value: String(o.value || "").trim(),
    }));
    const fuzzyMatch = findFuzzyMatch(token, catalogCandidates);
    if (fuzzyMatch) {
      resolved.push({
        label: fuzzyMatch.label,
        value: fuzzyMatch.value,
        _fuzzy: true,
      });
      continue;
    }

    if (/^[0-9A-Z_-]+$/i.test(token) && !/[\u4e00-\u9fa5]/.test(token)) {
      resolved.push({
        label: token,
        value: token,
      });
      continue;
    }

    if (resolverType === "search" && !catalogPairMap.size && !sourcePairMap.size) {
      resolved.push({
        label: token,
        value: token,
      });
      continue;
    }

    unresolved.push(token);
  }

  if (unresolved.length) {
    return {
      ok: false,
      issues: [`${slot.label} 存在暂不支持自动映射的值：${unresolved.join("、")}`],
    };
  }

  return {
    ok: true,
    names: resolved.map((item) => item.label).join(","),
    values: resolved.map((item) => item.value).join(","),
  };
}

function buildValidDate(sourceCrowd) {
  if (sourceCrowd?.validDate) return sourceCrowd.validDate;
  const target = new Date();
  target.setDate(target.getDate() + 29);
  return target.toISOString().slice(0, 10);
}

function buildCreateRequestBody({ sourceCrowd, crowdName, selectTagOptionSet, pageDuration }) {
  return {
    crowdNew: 1,
    crowdName,
    groupId: String(sourceCrowd?.groupId ?? 0),
    validDate: buildValidDate(sourceCrowd),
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
    selectTagOptionSet,
    lookalikeAlgoType: 0,
    businessType: Number(sourceCrowd?.businessType ?? 1),
    isIter: "0",
    iterTarget: "1",
    deliverAppIdLst: [74, -1],
    lookalikeTargetCoverage: "",
    pageDuration,
  };
}

export function applyCopyReplacements({
  crowdCopyResult,
  slotValues,
  targetCrowdName,
  catalogMap,
}) {
  const sourceCrowd = crowdCopyResult?.crowd || {};
  const replacementSlots = asArray(crowdCopyResult?.replacementSlots);
  const nextTree = deepClone(sourceCrowd.selectTagOptionSet);
  const selectNodes = collectSelectNodes(nextTree);
  const issues = [];
  const appliedChanges = [];

  for (const slot of replacementSlots) {
    const nextValue = slotValues?.[slot.slotKey];
    if (nextValue === undefined || nextValue === null || String(nextValue).trim() === "") {
      continue;
    }

    const select = selectNodes.find((item) => (
      String(item.tagId) === String(slot.sourceTagId) &&
      String(item.optionGroupId) === String(slot.sourceOptionGroupId)
    ));
    if (!select) {
      issues.push(`${slot.label} 未找到可替换的源逻辑节点`);
      continue;
    }

    const tagRecord = catalogMap?.get?.(String(slot.sourceTagId)) || null;
    const resolved = resolveReplacement({
      tagRecord,
      slot,
      select,
      inputValue: nextValue,
    });
    if (!resolved.ok) {
      issues.push(...resolved.issues);
      continue;
    }

    select.names = resolved.names;
    select.values = resolved.values;
    appliedChanges.push({
      slotKey: slot.slotKey,
      label: slot.label,
      newNames: resolved.names,
      newValues: resolved.values,
    });
  }

  if (!targetCrowdName) {
    issues.push("缺少 target_crowd_name");
  }

  const coverageRequestBody = {
    selectTagOptionSet: nextTree,
  };

  return {
    ok: issues.length === 0,
    issues,
    appliedChanges,
    coverageRequestBody,
    createRequestBody: targetCrowdName
      ? buildCreateRequestBody({
          sourceCrowd,
          crowdName: targetCrowdName,
          selectTagOptionSet: nextTree,
          pageDuration: "UNRESOLVED_PAGE_DURATION_MS",
        })
      : null,
  };
}
