// Auto-split from cards.mjs
import { buildBaseCard, buildPortraitPreviewElement, buildPortraitActionElements, normalizeText, truncateText, formatArray, formatExecutionCrowdPreview, buildCandidateMarkdown, buildCandidateOptions, buildScenarioText, buildInputModeText, buildPeriodText, buildBehaviorText, summarizeResolution, collectExecutionCrowdNames, cleanScenarioText, buildTagHint, toMarketTypeLabel, getTopCategory } from "./base.mjs";

export function buildCompetitiveWorkflowCard() {
  return buildBaseCard({
    title: "竞争态势数据抓取",
    template: "orange",
    elements: [
      {
        tag: "markdown",
        content: [
          "**请直接上传竞争态势模版**",
          "",
          "上传后会按商品清单批量生成前置对象，并继续抓取竞争态势结果数据。",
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
              content: "📄 上传竞争态势模版",
            },
            value: {
              action: "select_competitive_entry",
              entry: "upload_template",
            },
          },
        ],
      },
    ],
  });
}


const PERIOD_OPTIONS = [
  { label: "近7天", value: "7" },
  { label: "近15天", value: "15" },
  { label: "近30天", value: "30" },
  { label: "近90天", value: "90" },
];

function buildPeriodButton({ label, value, selected, sessionId }) {
  return {
    tag: "button",
    type: value === selected ? "primary" : "default",
    text: { tag: "plain_text", content: label },
    value: { action: "set_crowd_period", period: value, sessionId },
  };
}

export function buildCompetitiveTemplateCard({ selectedPeriod = "90", sessionId, dateRangeLabel } = {}) {
  const isCustom = selectedPeriod === "custom";
  const selectedLabel = isCustom
    ? `自定义（${dateRangeLabel || "未设置"}）`
    : PERIOD_OPTIONS.find((p) => p.value === selectedPeriod)?.label || "近90天";
  return buildBaseCard({
    title: "上传竞争态势模版",
    template: "orange",
    elements: [
      {
        tag: "markdown",
        content: [
          "**请直接上传 Excel 模版**",
          "",
          "我会先读取模版内容，生成一份可执行预览，再由你确认是否开始批量处理和抓取。",
          "",
          `**当前周期：${selectedLabel}**`,
          "",
          "**当前建议字段**",
          "`item_id`：必填",
          "`商品名称`：建议填写，用来辅助命名和回看",
          "`competitor_shop_id`：可选，先保留，后续可扩展店铺向竞争态势分析",
          "",
          "上传后会先按清单生成前置分析对象，再继续抓取竞争态势结果数据。",
        ].join("\n"),
      },
      {
        tag: "action",
        actions: [
          ...PERIOD_OPTIONS.map((opt) =>
            buildPeriodButton({ ...opt, selected: selectedPeriod, sessionId }),
          ),
          {
            tag: "button",
            type: "default",
            text: { tag: "plain_text", content: "自定义时间" },
            value: { action: "competitive_custom_date_range", sessionId },
          },
        ],
      },
    ],
  });
}


export function buildCompetitiveDateRangePromptCard() {
  return buildBaseCard({
    title: "输入分析时间范围",
    template: "orange",
    elements: [
      {
        tag: "markdown",
        content: [
          "请输入分析时间范围。",
          "",
          "**示例**",
          "`2026-07-01 至 2026-07-28`",
          "`7.1 至 7.28`（年份默认今年）",
          "",
          "**规则**",
          "- 结束日期不能早于开始日期",
          "- 结束日期不能超过今天",
          "- 跨度不超过 180 天",
          "",
          "发送 `退出` 可取消。",
        ].join("\n"),
      },
    ],
  });
}

export function buildCompetitiveCaptureCurrentCard({ dateRange, sessionId } = {}) {
  const rangeText = dateRange
    ? `\n\n**已选时间范围**\n${dateRange.beginDate} 至 ${dateRange.endDate}`
    : "";
  return buildBaseCard({
    title: "抓取当前竞争态势页",
    template: "orange",
    elements: [
      {
        tag: "markdown",
        content: [
          "**抓取当前竞争态势页**",
          "",
          "请先确认已在 DMP `compete-situation` 页面配置好分析条件。",
          rangeText,
          "",
          "点击按钮后直接抓取并返回 Excel。",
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
              content: "开始抓取当前页",
            },
            value: {
              action: "execute_competitive_current_capture",
              sessionId: sessionId || "",
            },
          },
        ],
      },
    ],
  });
}


export function buildCompetitiveRunPreviewCard(session) {
  const preview = session.competitiveRunPreview || {};
  const build = preview.build || {};
  const selectionPlan = preview.selectionPlan || {};
  return buildBaseCard({
    title: "竞争态势执行预览",
    template: "orange",
    elements: [
      {
        tag: "markdown",
        content: [
          `配置：\`${session.configPath}\``,
          `模版文件：\`${session.uploadFileName || "未记录"}\``,
          `商品数：${build?.planSummary?.itemCount || selectionPlan?.itemCount || 0}`,
          `执行模式：${preview.capturePlan?.selectionFromSource ? "逐个输入商品ID并抓取" : "前置对象处理后抓取"}`,
          `待执行数：${build?.planSummary?.runnableJobCount || selectionPlan?.itemCount || 0}`,
          preview.capturePlan?.selectionFromSource
            ? "对象设置方式：打开设置分析对象弹窗，搜索商品ID并逐个添加"
            : `前置对象逻辑：${build?.audienceResolution?.selectedTag?.tagName || "同行宝贝行为人群"}`,
          `竞争态势抓取：${preview.captureEnabled ? "开启" : "关闭"}`,
          `抓取页面：${preview.capturePlan?.sourceUrl || "未设置"}`,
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
              content: "开始处理并抓取",
            },
            value: {
              action: "execute_competitive_config",
              sessionId: session.id,
            },
          },
        ],
      },
    ],
  });
}


export function buildCompetitiveExecutionResultCard(session) {
  const result = session.competitiveExecutionResult || {};
  const build = result.build || {};
  const execution = build.execution || {};
  const verification = execution.finalVerification || execution.verification || {};
  const capture = result.capture || {};
  const captureBatch = result.captureBatch || {};
  const reportExport = result.reportExport || {};
  const primaryUrl = reportExport.sheetUrl || reportExport.downloadUrl || "";
  const primaryLabel = reportExport.sheetUrl ? "查看竞争态势表格" : "下载竞争态势 Excel";
  const buildMode = captureBatch?.summary?.itemCount
    ? "批量商品ID抓取"
    : build.status === "skipped"
      ? "直接抓取当前页"
      : "先建前置对象再抓取";
  const failedItems = (captureBatch?.results || [])
    .filter(r => r.status === "failed")
    .map(r => r.input?.itemId || "?");
  const failedItemsText = failedItems.length
    ? `\n失败商品ID：${failedItems.join("、")}`
    : "";
  return buildBaseCard({
    title: "竞争态势执行结果",
    template: verification.missing?.length || verification.duplicates?.length ? "orange" : "green",
    elements: [
      {
        tag: "markdown",
        content: [
          `执行模式：${buildMode}`,
          `配置：\`${session.configPath || "临时配置"}\``,
          captureBatch?.summary?.itemCount
            ? `模版商品数：${captureBatch.summary.itemCount || 0}`
            : build.status === "skipped"
              ? null
              : `模版商品数：${build?.planSummary?.itemCount || 0}`,
          build.status === "skipped" ? null : `预期人群包数：${build?.planSummary?.jobCount || 0}`,
          captureBatch?.summary?.itemCount ? `成功抓取数：${captureBatch.summary.capturedCount || 0}` : null,
          captureBatch?.summary?.itemCount ? `失败数：${captureBatch.summary.failedCount || 0}${failedItemsText}` : null,
          `实际创建包数：${execution.createdCount || 0}`,
          `已跳过已存在：${execution.skippedExistingJobs?.length || 0}`,
          `命中校验：${(verification.found || []).length || 0}`,
          `漏建：${formatArray(verification.missing || []) || "无"}`,
          `重复：${formatArray(verification.duplicates || []) || "无"}`,
          `抓取页面：${capture.pageUrl || capture.sourceUrl || "未抓取"}`,
          `抓取分桶：${formatArray(capture.summary?.capturedBuckets || []) || "未命中"}`,
          `抓取响应数：${capture.summary?.totalCaptureCount || 0}`,
          reportExport.sheetNames?.length ? `导出Sheet：${reportExport.sheetNames.slice(0, 10).join(" / ")}` : null,
        ]
          .filter(Boolean)
          .join("\n"),
      },
      ...(primaryUrl
        ? [
            {
              tag: "action",
              actions: [
                {
                  tag: "button",
                  type: "primary",
                  text: {
                    tag: "plain_text",
                    content: primaryLabel,
                  },
                  multi_url: {
                    url: primaryUrl,
                    pc_url: primaryUrl,
                    android_url: primaryUrl,
                    ios_url: primaryUrl,
                  },
                },
              ],
            },
          ]
        : []),
    ],
  });
}
