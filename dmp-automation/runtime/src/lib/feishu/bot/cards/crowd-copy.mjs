// Auto-split from cards.mjs
import { buildBaseCard, buildPortraitPreviewElement, buildPortraitActionElements, normalizeText, truncateText, formatArray, formatExecutionCrowdPreview, buildCandidateMarkdown, buildCandidateOptions, buildScenarioText, buildInputModeText, buildPeriodText, buildBehaviorText, summarizeResolution, collectExecutionCrowdNames, cleanScenarioText, buildTagHint, toMarketTypeLabel, getTopCategory } from "./base.mjs";

export function buildCrowdCopyBatchTemplateCard(session) {
  const crowd = session.crowdCopyResult?.crowd || {};
  const template = session.copyBatchTemplate || {};
  return buildBaseCard({
    title: "批量复刻模板",
    template: "orange",
    elements: [
      {
        tag: "markdown",
        content: [
          `来源人群包：\`${crowd.crowdName || session.crowdId || "未识别"}\``,
          `模板文件：\`${template.fileName || "未生成"}\``,
          "",
          "我已经根据这条历史人群包逻辑生成了一份专属批量模板。",
          "",
          "下一步请直接在群里回传这份 Excel，我会先做批量预览，不会直接执行创建。",
          "",
          "**模板核心列**",
          "`source_crowd_id`：历史包 ID",
          "`target_crowd_name`：新建人群包名称",
          "其余列：这条历史逻辑允许调整的字段",
        ].join("\n"),
      },
    ],
  });
}


export function buildCrowdCopyResultCard(session) {
  const result = session.crowdCopyResult || {};
  const crowd = result.crowd || {};
  const logicSummary = crowd.logicSummary || {};
  const replacementSlots = Array.isArray(result.replacementSlots) ? result.replacementSlots : [];

  if (result.status !== "found") {
    return buildBaseCard({
      title: "未找到历史人群包",
      template: "red",
      elements: [
        {
          tag: "markdown",
          content: [
            `查询 ID：\`${session.crowdId || result.crowdId || "未提供"}\``,
            "当前在列表接口里没有找到这条历史人群包。",
            "请确认 crowdId 是否正确，或先在 DMP 人群列表页搜索后再发送一次。",
          ].join("\n"),
        },
      ],
    });
  }

  const tagsText = formatArray(logicSummary.tagNames || [], 8) || "未识别";
  const slotLines = replacementSlots.length
    ? replacementSlots.slice(0, 8).map((slot, index) => (
      `${index + 1}. ${slot.label}：${truncateText(slot.currentValue || "未识别", 60)}`
    ))
    : ["暂未整理出可调整字段"];

  return buildBaseCard({
    title: "历史人群包解析结果",
    template: "green",
    elements: [
      {
        tag: "markdown",
        content: [
          `人群包名称：\`${crowd.crowdName || "未识别"}\``,
          `人群包 ID：\`${crowd.crowdId || session.crowdId || "未识别"}\``,
          `标签数量：${(logicSummary.tagNames || []).length || 0}`,
          `标签摘要：${tagsText}`,
          "",
          "**可调整字段**",
          ...slotLines,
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
              content: "批量复刻",
            },
            value: {
              action: "start_copy_batch",
              sessionId: session.id,
            },
          },
        ],
      },
    ],
  });
}


export function buildCrowdCopyBatchPreviewCard(session) {
  const preview = session.copyBatchPreview || {};
  const rowName = (row) => row.crowdName || row.targetCrowdName || "";
  const previewRows = preview.previewRows?.length
    ? preview.previewRows.map((row) => (
      `${row.rowNumber}. ${rowName(row)}（${row.changedFieldCount} 项变更：${(row.changedSummary || []).join("；") || "无"}）`
    ))
    : ["暂无可预览的有效行"];
  const blockedRows = preview.blockedRows?.length
    ? preview.blockedRows.map((row) => (
      `${row.rowNumber}. ${rowName(row)}：${(row.issues || []).join("；")}`
    ))
    : [];

  return buildBaseCard({
    title: "批量复刻预览",
    template: (preview.blockedExecutionRowCount || blockedRows.length) ? "orange" : "green",
    elements: [
      {
        tag: "markdown",
        content: [
          `来源包：\`${preview.sourceCrowdName || "未识别"}\``,
          `数据行：${preview.filledRows || preview.totalDataRows || 0}`,
          `可执行：${preview.validRowCount || 0}`,
          `编译阻塞：${preview.blockedExecutionRowCount || 0}`,
          ...(preview.blockedExecutionRowCount !== null ? [`待补映射行：${preview.blockedExecutionRowCount || 0}`] : []),
          ...(blockedRows.length
            ? ["", "**编译阻塞行**", ...blockedRows]
            : []),
          "",
          "确认无误后点击执行。",
        ].join("\n"),
      },
      ...((preview.executableRowCount ?? preview.validRowCount)
        ? [
            {
              tag: "action",
              actions: [
                {
                  tag: "button",
                  type: "primary",
                  text: {
                    tag: "plain_text",
                    content: "确认执行有效行",
                  },
                  value: {
                    action: "execute_copy_batch",
                    sessionId: session.id,
                  },
                },
              ],
            },
          ]
        : []),
    ],
  });
}


export function buildCrowdCopyBatchExecutionCard(session) {
  const execution = session.copyBatchExecution || {};
  const verification = execution.finalVerification || {};
  const MAX_SHOW = 6;
  const createdLines = execution.results?.length
    ? execution.results.slice(0, MAX_SHOW).map((row) => (
      `${row.rowNumber}. ${row.crowdName} → ID \`${row.crowdId || "?"}\``
    ))
    : [];
  const createdOverflow = execution.createdCount > MAX_SHOW ? [`...还有 ${execution.createdCount - MAX_SHOW} 个`] : [];
  const failedLines = execution.failedResults?.length
    ? execution.failedResults.slice(0, MAX_SHOW).map((row) => (
      `${row.rowNumber}. ${row.crowdName || "?"}：${truncateText(row.error || "", 80)}`
    ))
    : [];
  const failedOverflow = (execution.failedCount || 0) > MAX_SHOW ? [`...还有 ${execution.failedCount - MAX_SHOW} 个失败行`] : [];
  const blockedLines = execution.blockedRows?.length
    ? execution.blockedRows.slice(0, MAX_SHOW).map((row) => (
      `${row.rowNumber}. ${row.crowdName || row.targetCrowdName || "未命名"}：${(row.issues || []).join("；")}`
    ))
    : [];

  const totalFailures = (execution.failedCount || 0) + (execution.blockedRows?.length || 0);
  const chunkInfo = execution.totalChunks
    ? `分块：${execution.totalChunks}块×${execution.chunkSize || 10}行，${execution.maxConcurrentChunks || 3}并发`
    : "";

  return buildBaseCard({
    title: "批量复刻执行结果",
    template: totalFailures ? "orange" : "green",
    elements: [
      {
        tag: "markdown",
        content: [
          `来源包：\`${execution.sourceCrowdName || "?"}\``,
          chunkInfo,
          `成功：${execution.createdCount || 0} | 失败：${execution.failedCount || 0} | 跳过已存在：${execution.skippedExistingRows?.length || 0} | 编译阻塞：${execution.blockedRows?.length || 0}`,
          ...(verification.missing?.length || verification.duplicates?.length
            ? [`校验：漏建${verification.missing?.length || 0} 重复${verification.duplicates?.length || 0}`]
            : []),
          "",
          ...(createdLines.length ? ["**已创建**", ...createdLines, ...createdOverflow] : ["**已创建**", "无"]),
          ...(failedLines.length ? ["", "**失败行**", ...failedLines, ...failedOverflow] : []),
          ...(blockedLines.length ? ["", "**编译阻塞**", ...blockedLines] : []),
        ].filter(Boolean).join("\n"),
      },
      ...(execution.failedResults?.length
        ? [{
            tag: "action",
            actions: [{
              tag: "button",
              type: "default",
              text: { tag: "plain_text", content: "重试失败行" },
              value: { action: "retry_copy_batch_failed", sessionId: session.id },
            }],
          }]
        : []),
      buildPortraitPreviewElement(session),
      ...buildPortraitActionElements(session, "copy_batch_execution_result"),
    ],
  });
}
