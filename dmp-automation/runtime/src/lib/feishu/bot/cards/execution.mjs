// Auto-split from cards.mjs
import { buildBaseCard, buildPortraitPreviewElement, buildPortraitActionElements, normalizeText, truncateText, formatArray, formatExecutionCrowdPreview, buildCandidateMarkdown, buildCandidateOptions, buildScenarioText, buildInputModeText, buildPeriodText, buildBehaviorText, summarizeResolution, collectExecutionCrowdNames, cleanScenarioText, buildTagHint, toMarketTypeLabel, getTopCategory } from "./base.mjs";

export function buildStatusCard({
  title = "处理状态",
  template = "blue",
  lines = [],
}) {
  const content = Array.isArray(lines)
    ? lines.filter(Boolean).join("\n")
    : String(lines || "").trim();
  return buildBaseCard({
    title,
    template,
    elements: [
      {
        tag: "markdown",
        content: content || "状态已更新。",
      },
    ],
  });
}


export function buildSuggestionCard(session) {
  const candidates = session.suggestions?.candidates?.slice(0, 12) || [];
  const quickCandidates = candidates.slice(0, 3);
  return buildBaseCard({
    title: "标签候选确认",
    elements: [
      {
        tag: "markdown",
        content: `查询：${session.query}\n会话：\`${session.id}\``,
      },
      ...quickCandidates.flatMap((candidate, index) => [
        {
          tag: "markdown",
          content: buildCandidateMarkdown(candidate, index),
        },
        {
          tag: "action",
          actions: [
            {
              tag: "button",
              type: index === 0 ? "primary" : "default",
              text: {
                tag: "plain_text",
                content: `选择候选 ${index + 1}`,
              },
              value: {
                action: "resolve_candidate",
                sessionId: session.id,
                tagId: candidate.tagId,
              },
            },
          ],
        },
      ]),
      ...(candidates.length > 3
        ? [
            {
              tag: "markdown",
              content: "更多候选标签可以通过下拉菜单选择。",
            },
            {
              tag: "action",
              actions: [
                {
                  tag: "select_static",
                  placeholder: {
                    tag: "plain_text",
                    content: "选择更多候选标签",
                  },
                  value: {
                    action: "resolve_candidate_select",
                    sessionId: session.id,
                  },
                  options: buildCandidateOptions(candidates),
                },
              ],
            },
          ]
        : []),
    ],
  });
}


export function buildResolutionCard(session) {
  const executable = session?.resolution?.resolution?.resolverId === "custom_crowd_expression_v1"
    || session?.resolution?.resolution?.resolverId === "keyword_behavior_v1"
    || Boolean(session?.resolution?.resolution?.compiledDraft?.createRequestPreview)
    // 未命中传统 resolver 但已选中标签 — 交给动态 resolver 兜底（点击后触发 CDP 探测）
    || Boolean(session?.selectedTagId);
  const unresolved = session?.resolution?.resolution?.unresolved || [];
  return buildBaseCard({
    title: "解析结果",
    template: "wathet",
    elements: [
      {
        tag: "markdown",
        content: [
          `查询：${session.query}`,
          `已选标签：\`${session.resolution?.selectedTag?.tagName || "未选中"}\``,
          summarizeResolution(session.resolution),
        ].join("\n"),
      },
      ...(unresolved.length
        ? [{
            tag: "markdown",
            content: [
              "**待确认项**",
              unresolved.map((item) => `- ${item}`).join("\n"),
            ].join("\n"),
          }]
        : []),
      {
        tag: "markdown",
        content: (() => {
          if (session?.resolution?.resolution?.reason === "high_complexity_skip_regex") {
            return "该查询不含明确的品类/类目标记，已跳过规则匹配，将由AI智能解析。点击下方按钮开始。";
          }
          return executable
            ? "当前结果已编译为可执行圈包逻辑，可直接开始圈包。"
            : "当前结果仅完成解析展示，尚不能直接执行圈包。";
        })(),
      },
      ...(executable
        ? [{
            tag: "action",
            actions: [
              {
                tag: "button",
                type: "primary",
                text: {
                  tag: "plain_text",
                  content: "开始圈包",
                },
                value: {
                  action: "execute_resolution",
                  sessionId: session.id,
                },
              },
            ],
          }]
        : []),
    ],
  });
}


export function buildPendingInputCard(session, prompt) {
  return buildBaseCard({
    title: "需要补充圈选信息",
    template: "orange",
    elements: [
      {
        tag: "markdown",
        content: [
          `已选标签：\`${session.resolution?.selectedTag?.tagName || session.selectedTagId || "未识别"}\``,
          prompt?.summary || "当前标签还需要补充必要信息后，才能继续解析。",
          prompt?.example ? `回复示例：${prompt.example}` : null,
        ]
          .filter(Boolean)
          .join("\n"),
      },
    ],
  });
}


export function buildRunPreviewCard(session) {
  const result = session.runPreview;
  return buildBaseCard({
    title: "配置预览",
    template: "orange",
    elements: [
      {
        tag: "markdown",
        content: [
          `配置：\`${session.configPath}\``,
          `状态：${result.status}`,
          `商品数：${result.planSummary?.itemCount || 0}`,
          `人群包数：${result.planSummary?.jobCount || 0}`,
          `待执行包数：${result.planSummary?.runnableJobCount || 0}`,
          `圈包逻辑：${result.audienceResolution?.selectedTag?.tagName || "未绑定"}`,
        ].join("\n"),
      },
      {
        tag: "action",
        actions: [
          {
            tag: "button",
            type: "primary",
            text: {
              tag: "plain_text",
              content: "开始执行",
            },
            value: {
              action: "execute_config",
              sessionId: session.id,
            },
          },
        ],
      },
    ],
  });
}


export function buildExecutionResultCard(session) {
  const execution = session.executionResult?.execution || {};
  const verification = execution.finalVerification || execution.verification || {};
  return buildBaseCard({
    title: "配置执行结果",
    template: verification.missing?.length || verification.duplicates?.length ? "orange" : "green",
    elements: [
      {
        tag: "markdown",
        content: [
          `配置：\`${session.configPath}\``,
          `已创建：${execution.createdCount || 0}`,
          `已跳过已存在：${execution.skippedExistingJobs?.length || 0}`,
          `命中校验：${(verification.found || []).length || 0}`,
          `漏建：${formatArray(verification.missing || []) || "无"}`,
          `重复：${formatArray(verification.duplicates || []) || "无"}`,
        ].join("\n"),
      },
      buildPortraitPreviewElement(session),
      ...buildPortraitActionElements(session, "execution_result"),
    ],
  });
}
