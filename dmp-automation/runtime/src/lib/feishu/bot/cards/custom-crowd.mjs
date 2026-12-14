// Auto-split from cards.mjs
import { buildBaseCard, buildPortraitPreviewElement, buildPortraitActionElements, normalizeText, truncateText, formatArray, formatExecutionCrowdPreview, buildCandidateMarkdown, buildCandidateOptions, buildScenarioText, buildInputModeText, buildPeriodText, buildBehaviorText, summarizeResolution, collectExecutionCrowdNames, cleanScenarioText, buildTagHint, toMarketTypeLabel, getTopCategory } from "./base.mjs";

export function buildCustomCrowdWorkflowCard() {
  return buildBaseCard({
    title: "自定义人群圈包",
    template: "blue",
    elements: [
      {
        tag: "markdown",
        content: [
          "**欢迎进入自定义人群圈包**",
          "",
          "这里分成 3 条独立链路，分别解决不同问题。",
          "",
          "**A. 自然语言分类型圈包**",
          "适合按业务场景描述需求，由机器人推荐标签和规则。",
          "",
          "**B. 上传商品ID模版**",
          "适合用 Excel 批量创建 `item_id + behavior` 的简单圈包。",
          "",
          "**C. 复刻历史人群包**",
          "适合先读取已有 crowdId 的历史逻辑，再确认哪些字段需要替换。",
        ].join("\n"),
      },
      {
        tag: "markdown",
        content: [
          "**建议选择**",
          "",
          "如果你想先试菜单效果，优先点击 `自然语言分类型圈包`。",
        ].join("\n"),
      },
      {
        tag: "action",
        actions: [
          {
            tag: "button",
            type: "primary",
            text: { tag: "plain_text", content: "🧠 自然语言分类型圈包" },
            value: { action: "select_custom_crowd_entry", entry: "natural_language" },
          },
          {
            tag: "button",
            type: "default",
            text: { tag: "plain_text", content: "📄 上传商品ID模版" },
            value: { action: "select_custom_crowd_entry", entry: "upload_template" },
          },
          {
            tag: "button",
            type: "default",
            text: { tag: "plain_text", content: "🧬 复刻历史人群包" },
            value: { action: "select_custom_crowd_entry", entry: "copy_existing" },
          },
        ],
      },
    ],
  });
}


export function buildCustomCrowdCopyCard() {
  return buildBaseCard({
    title: "复刻历史人群包",
    template: "carmine",
    elements: [
      {
        tag: "markdown",
        content: [
          "**复刻历史人群包**",
          "",
          "发送一个已有的人群包 ID，我会读取这条历史包的标签逻辑，并整理出后续可调整字段。",
          "",
          "**你会看到**",
          "",
          "1. 历史人群包名称",
          "2. 当前使用的标签",
          "3. 后续适合替换的字段槽位",
          "",
          "**发送示例**",
          "`52383614`",
        ].join("\n"),
      },
    ],
  });
}


export function buildCustomCrowdNaturalLanguageCard() {
  return buildBaseCard({
    title: "自然语言圈包分类",
    template: "turquoise",
    elements: [
      {
        tag: "markdown",
        content: [
          "**请选择圈包类型**",
          "",
          "为了帮助你更快进入合适的规则范围，先选择最接近的圈包类型。",
          "",
          "先按当前需求选择最接近的一类，后续我会继续引导你细化圈包条件。",
        ].join("\n"),
      },
      {
        tag: "markdown",
        content: [
          "**常用分类说明**",
          "",
          "`竞品货品分析`：竞品宝贝、竞品品牌、竞品店铺相关",
          "`品类分析`：类目行为 + 核心TA 的标准品类圈包",
          "`店铺人群分析`：店铺已购、老客、回流、店铺行为相关",
          "`拉新拓量分析`：显著标签、兴趣拓量、排老客、新客获取",
          "`高端/奢品/圈层`：高客单、奢品、L5、88VIP、圈层方向",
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
              content: "🛍️ 竞品货品分析",
            },
            value: {
              action: "select_custom_crowd_scene",
              scene: "competitor_item_analysis",
            },
          },
          {
            tag: "button",
            type: "default",
            text: {
              tag: "plain_text",
              content: "📚 品类分析",
            },
            value: {
              action: "select_custom_crowd_scene",
              scene: "category_analysis",
            },
          },
          {
            tag: "button",
            type: "default",
            text: {
              tag: "plain_text",
              content: "🏪 店铺人群分析",
            },
            value: {
              action: "select_custom_crowd_scene",
              scene: "shop_audience_analysis",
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
              content: "🚀 拉新拓量分析",
            },
            value: {
              action: "select_custom_crowd_scene",
              scene: "prospecting_growth_analysis",
            },
          },
          {
            tag: "button",
            type: "default",
            text: {
              tag: "plain_text",
              content: "💎 高端/奢品/圈层",
            },
            value: {
              action: "select_custom_crowd_scene",
              scene: "luxury_circle_analysis",
            },
          },
        ],
      },
    ],
  });
}

function getCustomCrowdSceneMeta(scene) {
  if (scene === "competitor_item_analysis") {
    return {
      title: "竞品货品分析",
      summary: "适合描述竞品宝贝、竞品店铺、竞品品牌相关圈包。",
      example: "`同行宝贝行为人群(商品A, 搜索, 90天) 交 用户年龄(25-39岁) 交 消费能力等级(L5)`",
    };
  }

  if (scene === "category_analysis") {
    return {
      title: "品类分析",
      summary: "适合做类目行为 + 核心TA，或加策略标签的标准品类圈包。",
      example: "`类目行为人群(衬衫, 浏览+加购, 30天) 交 用户年龄(25-39岁) 交 消费能力等级(L4-L5)`",
    };
  }

  if (scene === "shop_audience_analysis") {
    return {
      title: "店铺人群分析",
      summary: "适合描述店铺老客、已购、回流、店铺策略或店铺行为相关圈包。",
      example: "`店铺行为人群(浏览, 30天) 交 用户年龄(25-39岁) 差 店铺已购人群`",
    };
  }

  if (scene === "prospecting_growth_analysis") {
    return {
      title: "拉新拓量分析",
      summary: "适合描述拉新、排老客、显著标签拓量、兴趣拓量等圈包。",
      example: "`健身兴趣 交 类目行为人群(运动T恤, 浏览+搜索, 30天) 差 近期类目购买 交 核心TA`",
    };
  }

  if (scene === "luxury_circle_analysis") {
    return {
      title: "高端/奢品/圈层",
      summary: "适合描述高客单、奢品、圈层、88VIP 等高净值方向圈包。",
      example: "`追奢一族场景人群 交 最高客单购买人群 交 用户年龄(25-39岁) 交 消费能力等级(L5)`",
    };
  }

  return {
    title: "自然语言圈包",
    summary: "请直接描述你的圈包需求。",
    example: "`类目行为人群(...) 交 用户年龄(...)`",
  };
}


export function buildCustomCrowdSceneCard(scene) {
  const meta = getCustomCrowdSceneMeta(scene);
  return buildBaseCard({
    title: meta.title,
    template: "turquoise",
    elements: [
      {
        tag: "markdown",
        content: [
          `**已进入 ${meta.title}**`,
          "",
          meta.summary,
          "",
          "**描述示例**",
          meta.example,
          "",
          "直接发送你的圈包需求即可；如需切换分类，再发送 `菜单`。",
        ].join("\n"),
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

export function buildCustomCrowdTemplateCard({ selectedPeriod = "90", sessionId } = {}) {
  const selectedLabel = PERIOD_OPTIONS.find((p) => p.value === selectedPeriod)?.label || "近90天";
  return buildBaseCard({
    title: "上传商品ID模版",
    template: "indigo",
    elements: [
      {
        tag: "markdown",
        content: [
          "**上传商品ID模版**",
          "",
          "这个入口用于 `item_id + behavior` 批量圈包。",
          "上传 Excel 前，先选择分析周期：",
          "",
          `**当前周期：${selectedLabel}**`,
          "",
          "如果你暂时没有上传文件，也可以发送 `菜单` 切回其他入口。",
        ].join("\n"),
      },
      {
        tag: "action",
        actions: PERIOD_OPTIONS.map((opt) =>
          buildPeriodButton({ ...opt, selected: selectedPeriod, sessionId }),
        ),
      },
    ],
  });
}


export function buildAttachmentReceivedCard({ fileName, workflowTitle = "商品ID批量圈包" }) {
  return buildBaseCard({
    title: "已接收附件",
    template: "green",
    elements: [
      {
        tag: "markdown",
        content: [
          `**已收到附件，开始进入 ${workflowTitle}**`,
          "",
          `附件文件：\`${fileName || "未命名文件"}\``,
          "当前状态：附件已接收，正在下载并准备执行后续流程。",
        ].join("\n"),
      },
    ],
  });
}


export function buildCustomCrowdRetryCard({
  title = "等待继续执行",
  template = "orange",
  fileName,
  lines = [],
  sessionId,
}) {
  return buildBaseCard({
    title,
    template,
    elements: [
      {
        tag: "markdown",
        content: [
          fileName ? `附件文件：\`${fileName}\`` : null,
          ...lines,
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
            text: {
              tag: "plain_text",
              content: "继续执行圈包",
            },
            value: {
              action: "retry_custom_crowd_execution",
              sessionId,
            },
          },
        ],
      },
    ],
  });
}
