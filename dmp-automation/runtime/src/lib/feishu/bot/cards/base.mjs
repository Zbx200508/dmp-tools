// Internal card helpers

function buildBaseCard({ title, template = "blue", elements }) {
  return {
    config: {
      wide_screen_mode: true,
      enable_forward: true,
    },
    header: {
      template,
      title: {
        tag: "plain_text",
        content: title,
      },
    },
    elements,
  };
}

function toMarketTypeLabel(candidate) {
  const resolverType = candidate?.valueResolver?.type || candidate?.classification || "";
  if (resolverType === "item_bound" || resolverType === "item_bound_tag") return "宝贝圈选标签";
  if (resolverType === "search" || resolverType === "dynamic_search_tag") return "动态搜索标签";
  if (resolverType === "enum" || resolverType === "fixed_enum_tag") return "枚举选择标签";
  if (resolverType === "text" || resolverType === "text_input_tag") return "文本输入标签";
  return "待确认标签类型";
}

function getTopCategory(candidate) {
  const categoryPath = Array.isArray(candidate?.categoryPath) ? candidate.categoryPath : [];
  return categoryPath[0] || "未识别一级分类";
}

function buildTagHint(candidate) {
  const hints = [];
  if (candidate?.supportsMultipleValues) {
    hints.push("支持多值");
  }
  if (Array.isArray(candidate?.periodOptions) && candidate.periodOptions.length > 0) {
    hints.push(`周期${candidate.periodOptions.length}档`);
  }
  if (Array.isArray(candidate?.behaviorOptions) && candidate.behaviorOptions.length > 0) {
    hints.push(`行为${candidate.behaviorOptions.length}项`);
  }
  return hints.join(" ｜ ");
}

function formatArray(items, max = 5) {
  const values = Array.isArray(items) ? items.filter(Boolean) : [];
  if (values.length <= max) return values.join("、");
  return `${values.slice(0, max).join("、")} 等${values.length}项`;
}

function truncateText(value, max = 80) {
  const text = normalizeText(value);
  if (!text) return "";
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

function normalizeText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}
function collectExecutionCrowdNames(session) {
  const execution = session.executionResult?.execution || {};
  const verification = execution.finalVerification || execution.verification || {};
  const found = Array.isArray(verification.found) ? verification.found : [];
  if (found.length) return found;
  const expected = session.executionResult?.planSummary?.expectedCrowdNames || [];
  if (Array.isArray(expected) && expected.length) return expected;

  const copyBatchExecution = session.copyBatchExecution || {};
  const batchVerification = copyBatchExecution.finalVerification || copyBatchExecution.verification || {};
  const batchFound = Array.isArray(batchVerification.found) ? batchVerification.found : [];
  if (batchFound.length) return batchFound;
  const batchResults = Array.isArray(copyBatchExecution.results)
    ? copyBatchExecution.results.map((item) => item?.crowdName).filter(Boolean)
    : [];
  return batchResults;
}

function formatExecutionCrowdPreview(session, limit = 8) {
  const names = collectExecutionCrowdNames(session);
  if (!names.length) {
    return "暂未拿到可分析的人群包清单";
  }

  return names
    .slice(0, limit)
    .map((name, index) => `${index + 1}. ${name}`)
    .join("\n");
}
function buildPortraitPreviewElement(session, { limit = 8 } = {}) {
  const availableCrowdNames = collectExecutionCrowdNames(session);
  return {
    tag: "markdown",
    content: [
      "**可获取画像的人群包预览**",
      `共 ${availableCrowdNames.length} 个`,
      "全量或部分获取，最终都会输出 1 份对应人群包数量的画像 Excel 集合。",
      formatExecutionCrowdPreview(session, limit),
      availableCrowdNames.length > limit ? "更多人群包可在“选择部分获取画像”后按序号或关键词筛选。" : null,
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

function buildPortraitActionElements(session, returnCard) {
  return [
    {
      tag: "action",
      actions: [
        {
          tag: "button",
          type: "primary",
          text: {
            tag: "plain_text",
            content: "全量获取画像",
          },
          value: {
            action: "execute_tag_analysis_full",
            sessionId: session.id,
          },
        },
      ],
    },
    {
      tag: "action",
      actions: [
        {
          tag: "button",
          type: "default",
          text: {
            tag: "plain_text",
            content: "选择部分获取画像",
          },
          value: {
            action: "start_tag_analysis_partial",
            sessionId: session.id,
          },
        },
        {
          tag: "button",
          type: "default",
          text: {
            tag: "plain_text",
            content: "暂不获取画像",
          },
          value: {
            action: "skip_tag_analysis",
            sessionId: session.id,
          },
        },
      ],
    },
  ];
}

function cleanScenarioText(value) {
  return normalizeText(value)
    .replace(/如有疑问可进群[^。；;]*[。；;]?/g, "")
    .replace(/如需添加新词[^。；;]*[。；;]?/g, "")
    .replace(/请加钉钉群[^。；;]*[。；;]?/g, "")
    .replace(/钉钉搜索[:：]?\s*\d+/g, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function buildCandidateMarkdown(candidate, index) {
  const topCategory = getTopCategory(candidate);
  const marketType = toMarketTypeLabel(candidate);
  const scenario = buildScenarioText(candidate);
  const inputMode = buildInputModeText(candidate);
  const periodText = buildPeriodText(candidate);
  const behaviorText = buildBehaviorText(candidate);
  return [
    `**候选 ${index + 1}**  \`${candidate.tagName}\``,
    `上级分类：${topCategory}`,
    `标签类型：${marketType}`,
    scenario ? `适用场景：${scenario}` : null,
    inputMode ? `输入方式：${inputMode}` : null,
    periodText ? `可选周期：${periodText}` : null,
    behaviorText ? `行为维度：${behaviorText}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

function buildCandidateOptions(candidates) {
  return candidates.map((candidate, index) => ({
    text: {
      tag: "plain_text",
      content: `${index + 1}. ${candidate.tagName}（${getTopCategory(candidate)}）`,
    },
    value: candidate.tagId,
  }));
}

function buildScenarioText(candidate) {
  const description = cleanScenarioText(candidate?.tagDescription);
  if (description) {
    const firstSentence = description.split(/[。；;]/)[0]?.trim();
    if (firstSentence) return firstSentence;
  }
  const topCategory = getTopCategory(candidate);
  return topCategory === "未识别一级分类" ? "" : `适合 ${topCategory} 相关圈选场景`;
}

function buildInputModeText(candidate) {
  const resolverType = candidate?.valueResolver?.type || candidate?.classification || "";
  if (resolverType === "item_bound" || resolverType === "item_bound_tag") {
    return "输入宝贝ID后，选择行为和周期";
  }
  if (resolverType === "search" || resolverType === "dynamic_search_tag") {
    return "先搜索关键词/类目结果，再完成选择";
  }
  if (resolverType === "enum" || resolverType === "fixed_enum_tag") {
    return "直接勾选标签值";
  }
  if (resolverType === "text" || resolverType === "text_input_tag") {
    return "直接输入文本值";
  }
  return "需进入标签详情后确认";
}

function buildPeriodText(candidate) {
  const labels = (candidate?.periodOptions || []).map((item) => item.label).filter(Boolean);
  return labels.length ? formatArray(labels, 6) : "";
}

function buildBehaviorText(candidate) {
  const labels = (candidate?.behaviorOptions || []).map((item) => item.label).filter(Boolean);
  return labels.length ? formatArray(labels, 6) : "";
}

function summarizeResolution(resolutionPayload) {
  const resolution = resolutionPayload?.resolution;
  if (!resolution) {
    return "暂未解析出可执行草案。";
  }

  if (resolution.resolverId === "peer_item_behavior_v1") {
    const unresolvedGroups = resolution.compiledDraft?.selectPreview?.unresolvedGroups || [];
    const itemGroup = unresolvedGroups.find((group) => group.role === "item_input");
    const behaviorGroup = unresolvedGroups.find((group) => group.role === "behavior");
    const periodGroup = unresolvedGroups.find((group) => group.role === "period");
    const itemValues = itemGroup?.values || [];
    const behaviorValues = (behaviorGroup?.values || []).map((item) => item.label);
    return [
      `状态：${resolution.status}`,
      `宝贝：${formatArray(itemValues) || "未识别"}`,
      `行为：${formatArray(behaviorValues) || "未识别"}`,
      `周期：${periodGroup?.label || "未识别"}`,
    ].join("\n");
  }

  if (resolution.resolverId === "keyword_behavior_v1") {
    // 复杂度评分跳过了正则 → 还没开始解析，点击执行按钮后 LLM 会接手
    if (resolution.reason === "high_complexity_skip_regex") {
      return [
        "状态：待AI理解",
        "类目：点击下方按钮自动识别",
        "关键词：点击下方按钮自动识别",
        "行为：点击下方按钮自动识别",
        "周期：点击下方按钮自动识别",
      ].join("\n");
    }
    return [
      `状态：${resolution.status}`,
      `类目：${resolution.category?.selected?.label || "未识别"}`,
      `关键词：${formatArray((resolution.keywordResolutions || []).map((item) => item.selected?.label)) || "未识别"}`,
      `行为：${resolution.parsedQuery?.behavior?.label || "未识别"}`,
      `周期：${resolution.parsedQuery?.period?.label || "未识别"}`,
    ].join("\n");
  }

  if (resolution.resolverId === "custom_crowd_expression_v1") {
    return [
      `状态：${resolution.status}`,
      `逻辑：${resolution.summaryText || resolution.draft?.summary || "未识别"}`,
      `人群名：${resolution.draft?.crowdName || "未生成"}`,
    ].join("\n");
  }

  if (resolution.draft?.objectLabel || resolution.draft?.objectField) {
    return [
      `状态：${resolution.status}`,
      `${resolution.draft.objectLabel || "对象"}：${resolution.draft.objectQuery || "未识别"}`,
      `行为：${formatArray((resolution.draft.behaviors || []).map((item) => item.label || item.value)) || "未识别"}`,
      `周期：${resolution.draft?.period?.label || "未识别"}`,
    ].join("\n");
  }

  if (resolution.draft?.selectedValues) {
    return [
      `状态：${resolution.status}`,
      `已选值：${formatArray((resolution.draft.selectedValues || []).map((item) => item.label || item.value)) || "未识别"}`,
      `周期：${resolution.draft?.period?.label || "未识别"}`,
    ].join("\n");
  }

  return `状态：${resolution.status || "unknown"}`;
}


export { buildBaseCard, buildPortraitPreviewElement, buildPortraitActionElements, normalizeText, truncateText, formatArray, formatExecutionCrowdPreview, buildCandidateMarkdown, buildCandidateOptions, buildScenarioText, buildInputModeText, buildPeriodText, buildBehaviorText, summarizeResolution, collectExecutionCrowdNames, cleanScenarioText, buildTagHint, toMarketTypeLabel, getTopCategory };
