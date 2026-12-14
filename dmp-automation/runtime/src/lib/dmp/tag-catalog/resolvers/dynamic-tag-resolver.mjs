/**
 * 动态标签 resolver — 对任意标签通过 CDP 获取字段定义后自动建包
 *
 * 流程：
 * 1. 调 /api_2/tag/{tagId} 获取 optionGroups
 * 2. 调 Option API 获取每个 group 的可选值
 * 3. 用第一个可选值构造 selectTagOptionSet
 * 4. 返回可执行的 compiledDraft
 */

import {
  buildCompiledDraft,
  buildSimpleTagLogicTree,
} from "./tag-execution-utils.mjs";
import { matchFieldValueWithLLM } from "./match-field-value-with-llm.mjs";

function getParentUxGroupId(group) {
  return group?.ext?.uxQueryDependency?.parentOptionGroupId || null;
}

// 条件显示依赖：仅当父字段选中特定值时，该 group 才生效（如 date_type=1 才显示 DATE_DYNAMIC）
function getDisplayDependency(group) {
  return group?.ext?.uxDisplayDependency || null;
}

function getDynamicRangeRule(group) {
  const rules = group?.ext?.uxRuleDependency || [];
  for (const r of rules) {
    const rule = (r.rules || []).find(x => x.ruleType === "DATE_DYNAMIC");
    if (rule?.ruleExpression) return rule.ruleExpression; // e.g. "0~90"
  }
  return null;
}

function sortByDependency(optionGroups) {
  // uxOptionGroupId -> group，用于解析依赖关系
  const byUxId = new Map(optionGroups.map(g => [g?.ext?.uxOptionGroupId, g]));
  const resolved = [];
  const seen = new Set();

  function visit(group) {
    if (seen.has(group.id)) return;
    const parentUxId = getParentUxGroupId(group) || getDisplayDependency(group)?.parentOptionGroupId;
    const parent = parentUxId ? byUxId.get(parentUxId) : null;
    if (parent && !seen.has(parent.id)) visit(parent);
    seen.add(group.id);
    resolved.push(group);
  }

  for (const g of optionGroups) visit(g);
  return { sorted: resolved, byUxId };
}

export async function resolveDynamicTag({ query, tagRecord, buildApiUrl, fetchJson, llmConfig = null }) {
  // 1. 获取标签详情
  const tagUrl = buildApiUrl(`/api_2/tag/${tagRecord.tagId}`);
  const tagDetail = await fetchJson({ url: tagUrl });
  const rawOptionGroups = tagDetail?.data?.tag?.optionGroups || [];
  const options = tagDetail?.data?.tag?.options || [];

  if (rawOptionGroups.length === 0) {
    return { status: "unresolvable", reason: "标签没有字段定义" };
  }

  // 按依赖关系排序：父字段先于子字段处理
  const { sorted: optionGroups, byUxId } = sortByDependency(rawOptionGroups);

  // 2. 对每个 optionGroup 找匹配值
  const selects = [];
  const groupIds = [];
  const resolvedValueByGroupId = new Map(); // groupId -> 已选中的 optionValue

  for (const group of optionGroups) {
    const groupId = group.id;
    const type = group.type || "CHECKBOX";

    // 条件显示依赖：仅当父字段选中了特定值时，该字段才生效（例如 date_type=1 才需要 DATE_DYNAMIC）
    const displayDep = getDisplayDependency(group);
    if (displayDep) {
      const depParentGroup = byUxId.get(displayDep.parentOptionGroupId);
      const depParentValue = depParentGroup ? resolvedValueByGroupId.get(depParentGroup.id) : null;
      if (String(depParentValue) !== String(displayDep.parentOptionGroupValue)) {
        continue; // 父字段选的不是激活这个字段的值，跳过
      }
    }

    // DATE_DYNAMIC 类型：值是数值区间（如 "0~90"），不走 Option API
    if (type === "DATE_DYNAMIC") {
      const rangeRule = getDynamicRangeRule(group); // e.g. "0~90"
      const match = String(rangeRule || "0~30").match(/(-?\d+)~(-?\d+)/);
      const maxDays = match ? Math.max(1, Math.min(30, parseInt(match[2], 10))) : 30;
      const value = `1~${maxDays}`;
      resolvedValueByGroupId.set(groupId, value);
      selects.push({
        tagName: tagRecord.tagName, tagId: tagRecord.tagId,
        optionGroupId: groupId, values: value, names: `最近${maxDays}天`, adapterType: null,
      });
      groupIds.push(groupId);
      continue;
    }

    // 检查是否依赖父字段（级联查询依赖，如关键词依赖类目）
    const parentUxId = getParentUxGroupId(group);
    const parentGroup = parentUxId ? byUxId.get(parentUxId) : null;
    const parentValue = parentGroup ? resolvedValueByGroupId.get(parentGroup.id) : null;

    // 从 tagDetail.options 中筛选属于这个 group 的值（仅无依赖字段可用）
    let groupOptions = parentGroup ? [] : options.filter(o => o.optionGroupId === groupId);

    // 调 Option API：有父字段依赖时带上 parentOptionValue
    if (groupOptions.length === 0 && groupId) {
      // 如果依赖父字段但父字段还没有解出值，跳过（等待父字段先成功后再重试一次）
      if (parentGroup && !parentValue) continue;
      try {
        const params = { optionGroupId: groupId, pageSize: 5 };
        if (parentValue) params.parentOptionValue = parentValue;
        const optsR = await fetchJson({ url: buildApiUrl(`/api_2/tag/${tagRecord.tagId}/option`, params) });
        groupOptions = (optsR.data?.list || optsR.list || []);
      } catch { continue; }
    }

    if (groupOptions.length === 0) {
      // 该字段没有可选值列表 — 需要用户手动提供具体对象（商品/店铺/关键词等）
      // 覆盖：INPUT 文本框、COMPETITOR_SHOP 竞店搜索、以及其他任何查不到选项的类型
      selects.push({
        tagName: tagRecord.tagName,
        tagId: tagRecord.tagId,
        optionGroupId: groupId,
        values: "__USER_INPUT__",
        names: "__USER_INPUT__",
        adapterType: null,
        _inputField: { optionGroupId: groupId, groupName: group.groupName || "", fieldName: group.fieldName || "", type },
      });
      continue;
    }

    // 从 query 中尝试匹配
    const q = String(query || "");
    let matched = groupOptions.find(o => q.includes(o.optionName || o.label || ""));

    // 规则匹配失败时，让 LLM 描述用户对这个字段的意图，再用意图去真实候选里模糊匹配。
    // LLM 不直接输出候选值——避免它编造一个不存在的选项。
    if (!matched && llmConfig) {
      const llmCandidates = groupOptions
        .map(o => ({ label: o.optionName || o.label || "", value: String(o.optionValue ?? o.value ?? ""), _raw: o }))
        .filter(c => c.label);
      try {
        const llmMatch = await matchFieldValueWithLLM({
          query: q,
          fieldLabel: group.groupName || group.fieldName || tagRecord.tagName,
          candidates: llmCandidates,
          llmConfig,
        });
        if (llmMatch) matched = llmMatch._raw;
      } catch { /* LLM 匹配失败按未匹配处理 */ }
    }

    if (!matched) {
      // 规则匹配和 LLM 匹配都没找到 —— 不再硬选候选列表第一项去凑一个建包请求，
      // 之前"建包"这种毫无信息量的输入就是这样被硬凑成 DMP 不认可的参数组合、
      // 触发系统异常的。改为跟"无选项列表"字段一样，转成需要用户澄清的输入项。
      selects.push({
        tagName: tagRecord.tagName,
        tagId: tagRecord.tagId,
        optionGroupId: groupId,
        values: "__USER_INPUT__",
        names: "__USER_INPUT__",
        adapterType: null,
        _inputField: { optionGroupId: groupId, groupName: group.groupName || "", fieldName: group.fieldName || "", type },
      });
      continue;
    }

    const value = String(matched.optionValue ?? matched.value ?? "");
    const name = matched.optionName || matched.label || group.groupName || "";

    resolvedValueByGroupId.set(groupId, value);

    selects.push({
      tagName: tagRecord.tagName,
      tagId: tagRecord.tagId,
      optionGroupId: groupId,
      values: value,
      names: name,
      adapterType: null,
    });

    groupIds.push(groupId);
  }

  // 检测是否有 INPUT 占位字段
  const inputFields = selects.filter(s => s._inputField).map(s => s._inputField);
  if (inputFields.length > 0) {
    return {
      status: "needs_input",
      resolverId: "dynamic_v1",
      candidateTag: { tagId: tagRecord.tagId, tagName: tagRecord.tagName },
      inputFields,
      selects: selects.filter(s => !s._inputField),  // 去掉占位，只返回已完成的 selects
    };
  }

  if (selects.length === 0) {
    return { status: "unresolvable", reason: "无法解析字段值" };
  }

  // 3. 编译
  const logicTree = buildSimpleTagLogicTree({ tagRecord, selects });
  const compiledDraft = buildCompiledDraft({ tagRecord, logicTree, unresolvedGroups: [] });

  return {
    status: "draft_ready",
    resolverId: "dynamic_v1",
    candidateTag: { tagId: tagRecord.tagId, tagName: tagRecord.tagName },
    logicTree,
    compiledDraft,
    selects,
  };
}
