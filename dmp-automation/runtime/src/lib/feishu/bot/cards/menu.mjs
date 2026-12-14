// Auto-split from cards.mjs
import { buildBaseCard, buildPortraitPreviewElement, buildPortraitActionElements, normalizeText, truncateText, formatArray, formatExecutionCrowdPreview, buildCandidateMarkdown, buildCandidateOptions, buildScenarioText, buildInputModeText, buildPeriodText, buildBehaviorText, summarizeResolution, collectExecutionCrowdNames, cleanScenarioText, buildTagHint, toMarketTypeLabel, getTopCategory } from "./base.mjs";

export function buildHelpCard() {
  return buildWorkflowMenuCard();
}


export function buildWorkflowMenuCard() {
  return buildBaseCard({
    title: "DMP 业务导航",
    template: "green",
    elements: [
      {
        tag: "markdown",
        content: [
          "**业务入口**",
          "",
          "按你的当前目标，选择要进入的工作流。",
          "",
          "**1. 自定义人群圈包**",
          "适合日常圈包、商品ID批量建包、自然语言规则圈包。",
          "",
          "**2. 竞争态势数据抓取**",
          "适合上传竞争态势模版后，按商品清单批量抓取结果数据。",
          "",
          "**3. 画像获取**",
          "适合查看可用人群包列表，或上传人群包ID模版批量获取画像。",
          "",
          "**4. 万相回流再营销画像对比**",
          "适合对比万相投放计划中的原始包与复刻包的画像差异。",
        ].join("\n"),
      },
      {
        tag: "markdown",
        content: [
          "**当前建议**",
          "",
          "如果你现在要做的是常规 DMP 圈包，请优先进入 `自定义人群圈包`。",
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
              content: "🎯 自定义人群圈包",
            },
            value: {
              action: "select_workflow",
              workflow: "custom_crowd",
            },
          },
          {
            tag: "button",
            type: "default",
            text: {
              tag: "plain_text",
              content: "📈 竞争态势数据抓取",
            },
            value: {
              action: "select_workflow",
              workflow: "competitive_crowd",
            },
          },
          {
            tag: "button",
            type: "default",
            text: {
              tag: "plain_text",
              content: "🖼️ 画像获取",
            },
            value: {
              action: "select_workflow",
              workflow: "portrait_insight",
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
              content: "🔄 万相回流再营销画像对比",
            },
            value: {
              action: "select_workflow",
              workflow: "wanxiang_retarget",
            },
          },
        ],
      },
    ],
  });
}
