// Auto-split from cards.mjs
import { buildBaseCard, buildPortraitPreviewElement, buildPortraitActionElements, normalizeText, truncateText, formatArray, formatExecutionCrowdPreview, buildCandidateMarkdown, buildCandidateOptions, buildScenarioText, buildInputModeText, buildPeriodText, buildBehaviorText, summarizeResolution, collectExecutionCrowdNames, cleanScenarioText, buildTagHint, toMarketTypeLabel, getTopCategory } from "./base.mjs";

export function buildTagAnalysisScopePromptCard(session, { hint = "" } = {}) {
  const availableCrowdNames = collectExecutionCrowdNames(session);
  return buildBaseCard({
    title: "选择部分获取画像",
    template: "orange",
    elements: [
      {
        tag: "markdown",
        content: [
          hint ? `**提示**\n${hint}` : null,
          "**请直接回复筛选条件**",
          "",
          "我会按你的筛选结果，输出 1 份对应人群包数量的画像 Excel 集合。",
          "",
          "支持的轻量写法：",
          "序号：1,3,5",
          "关键词：Swisse",
          "排除关键词：购买",
          "",
          "如果只发一个关键词，我会默认按名称关键词筛选。",
          "",
          `当前可分析人群包共 ${availableCrowdNames.length} 个`,
          formatExecutionCrowdPreview(session, 12),
        ].join("\n"),
      },
    ],
  });
}


export function buildPortraitInsightWorkflowCard() {
  return buildBaseCard({
    title: "画像获取",
    template: "purple",
    elements: [
      {
        tag: "markdown",
        content: [
          "**画像获取（独立入口）**",
          "",
          "两种方式获取人群包画像：",
          "",
          "**1. 查看可透视人群包**",
          "列出当前账号最新的前50个人群包名称和ID，供你参考挑选。",
          "",
          "**2. 上传人群包ID模版**",
          "上传Excel（含 `crowd_id` 列），批量获取列表中人群包的画像。",
        ].join("\n"),
      },
      {
        tag: "action",
        actions: [
          {
            tag: "button",
            type: "primary",
            text: { tag: "plain_text", content: "📋 查看可透视人群包" },
            value: { action: "select_portrait_insight_entry", entry: "list_crowds" },
          },
          {
            tag: "button",
            type: "default",
            text: { tag: "plain_text", content: "📄 上传人群包ID模版" },
            value: { action: "select_portrait_insight_entry", entry: "upload_crowd_ids" },
          },
        ],
      },
    ],
  });
}


export function buildPortraitCrowdListCard(crowds) {
  const list = Array.isArray(crowds) ? crowds : [];
  const lines = list.length
    ? list.map((c, idx) => `${idx + 1}. ${c.crowdName || "未命名"}（ID: ${c.crowdId}）`)
    : ["未获取到人群包，请确认账号下是否有已创建的人群包。"];
  return buildBaseCard({
    title: `可透视人群包（前${list.length}条）`,
    template: "purple",
    elements: [
      {
        tag: "markdown",
        content: [
          "以下是当前账号最新的人群包清单，不代表全部支持画像透视——实际能否透视以抓取结果为准。",
          "",
          ...lines,
        ].join("\n"),
      },
    ],
  });
}


export function buildPortraitCrowdIdPreviewCard(session) {
  const preview = session.portraitCrowdIdPreview || {};
  const records = Array.isArray(preview.records) ? preview.records : [];
  const previewLines = records
    .slice(0, 12)
    .map((r) => `${r.crowdId}${r.crowdName ? `（${r.crowdName}）` : ""}`);
  return buildBaseCard({
    title: "人群包ID模版预览",
    template: "purple",
    elements: [
      {
        tag: "markdown",
        content: [
          `模版文件：\`${session.uploadFileName || "未记录"}\``,
          `解析出人群包数：${records.length}`,
          records.length ? `前${Math.min(records.length, 12)}条：` : null,
          ...previewLines,
        ]
          .filter(Boolean)
          .join("\n"),
      },
      {
        tag: "action",
        actions: [
          {
            tag: "button",
            type: "primary",
            text: { tag: "plain_text", content: "开始获取画像" },
            value: { action: "execute_portrait_crowd_id_batch", sessionId: session.id },
          },
        ],
      },
    ],
  });
}


export function buildTagAnalysisResultCard(session) {
  const tagAnalysis = session.tagAnalysisResult || {};
  const reportExport = session.tagAnalysisReportExport || {};
  const resolvedCount = Number(tagAnalysis?.execution?.resolution?.summary?.resolvedCount || 0);
  const captures = Array.isArray(tagAnalysis?.execution?.captures)
    ? tagAnalysis.execution.captures
    : [];
  const captureCount = captures.length;
  const failedCrowds = captures.filter(c => c.errorMessage);
  // 覆盖人数不在200~1亿区间是平台业务规则决定的永久性状态，不是bug也不是网络错误，
  // 单独列出来，不要跟真正的告警(504/网络异常/重试记录等)混在一起，否则用户没法
  // 一眼分清"这个包天生没有画像"还是"抓取过程真的出了问题"。
  const unsupportedCrowds = captures.filter(c => c.unsupportedInsight);
  const warnCrowds = captures.filter(c => !c.errorMessage && !c.unsupportedInsight && c.warnings?.length);
  const localFile = reportExport.localFile || reportExport.outputFile || "";
  return buildBaseCard({
    title: "画像整合完成",
    template: resolvedCount > 0 ? "green" : "orange",
    elements: [
      {
        tag: "markdown",
        content: [
          `画像分析状态：${tagAnalysis.status || "unknown"}`,
          "画像模式：快速画像集合",
          `解析成功人群包：${resolvedCount}`,
          `实际抓取画像包数：${captureCount}`,
          failedCrowds.length ? `失败人群包：${failedCrowds.map(c => c.crowdName || c.expectedCrowdName || "?").join("、")}` : null,
          unsupportedCrowds.length ? `覆盖人数不足200或超1亿(平台不支持洞察)：${unsupportedCrowds.map(c => c.crowdName || c.expectedCrowdName || "?").join("、")}` : null,
          warnCrowds.length ? `部分维度未抓全(用户特征已完整，类目行为等补充维度可能缺失)：${warnCrowds.map(c => `${c.crowdName || c.expectedCrowdName || "?"}(缺${c.warnings.length}项)`).join("、")}` : null,
          localFile ? `本地文件：\`${localFile}\`` : null,
        ]
          .filter(Boolean)
          .join("\n"),
      },
    ],
  });
}
