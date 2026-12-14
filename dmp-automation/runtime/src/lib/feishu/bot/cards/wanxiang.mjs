import { buildBaseCard } from "./base.mjs";

export function buildWanxiangCrowdIdInputCard(session) {
  return buildBaseCard({
    title: "万相回流再营销画像对比 — 输入人群包ID",
    template: "purple",
    elements: [
      {
        tag: "markdown",
        content: [
          "请输入要在万相平台查找的 DMP 人群包 ID。",
          "",
          "bot 将查找该人群包关联了哪些万相投放计划。",
          "",
          "**发送示例**",
          "`53365553`",
          "",
          "发送 `菜单` 可退出。",
        ].join("\n"),
      },
    ],
  });
}

const SCENE_OPTIONS = [
  { label: "全站推广", value: "435" },
  { label: "关键词推广", value: "371" },
  { label: "人群推广", value: "372" },
  { label: "内容营销", value: "379" },
];

const SUB_SCENES = {
  "435": [{ label: "货品全站推广", value: "436" }],
  "371": [{ label: "关键词推广", value: "371" }],
  "372": [{ label: "人群推广", value: "372" }],
  "379": [
    { label: "短直联动", value: "400" },
    { label: "超级直播", value: "386" },
    { label: "超级短视频", value: "387" },
  ],
};

const BEHAVIOR_OPTIONS = [
  { label: "曝光", value: "1" },
  { label: "点击", value: "2" },
  { label: "收藏", value: "3" },
  { label: "加购", value: "4" },
  { label: "购买", value: "5" },
  { label: "旺咨", value: "7" },
  { label: "观看", value: "6" },
  { label: "留资", value: "8" },
];

const PERIOD_OPTIONS = [
  { label: "近7天", value: "7" },
  { label: "近15天", value: "15" },
  { label: "近30天", value: "30" },
  { label: "近90天", value: "90" },
  { label: "近180天", value: "180" },
];

// ─── 卡片2：匹配计划选择 ─────────────────────────────────────────────

export function buildWanxiangPlanSelectCard(session) {
  const plans = session.wanxiangMatchedPlans || [];
  const crowdId = session.wanxiangCrowdId || "";

  if (!plans.length) {
    return buildBaseCard({
      title: "未找到匹配计划",
      template: "red",
      elements: [
        {
          tag: "markdown",
          content: `人群包 ID \`${crowdId}\` 未在任何万相投放计划中找到关联。\n\n请确认 ID 正确，或该包尚未加入投放计划。`,
        },
        {
          tag: "action",
          actions: [{
            tag: "button",
            type: "default",
            text: { tag: "plain_text", content: "重新输入" },
            value: { action: "wanxiang_restart", sessionId: session.id },
          }],
        },
      ],
    });
  }

  // 默认全部选中；已选集合从 session 读取（首次为空则全选）
  const selectedIds = new Set(
    (session.wanxiangSelectedPlanIds || "").split(",").filter(Boolean),
  );
  // 首次进入，默认全选
  if (selectedIds.size === 0) {
    plans.forEach(p => selectedIds.add(p.campaignId));
  }
  const selectedCount = selectedIds.size;

  const planActionBlocks = [];
  // 计划按钮，每行最多 2 个
  for (let i = 0; i < plans.length; i += 2) {
    const actions = [];
    for (let j = i; j < Math.min(i + 2, plans.length); j++) {
      const p = plans[j];
      actions.push({
        tag: "button",
        type: selectedIds.has(p.campaignId) ? "primary" : "default",
        text: { tag: "plain_text", content: (selectedIds.has(p.campaignId) ? "✅ " : "") + p.campaignName },
        value: { action: "wanxiang_toggle_plan", sessionId: session.id, planId: p.campaignId },
      });
    }
    planActionBlocks.push({ tag: "action", actions });
  }

  return buildBaseCard({
    title: "选择投放计划",
    template: "purple",
    elements: [
      {
        tag: "markdown",
        content: [
          `人群包 ID：\`${crowdId}\``,
          "",
          `找到 ${plans.length} 个关联计划，已选 ${selectedCount} 个（点击切换）`,
        ].join("\n"),
      },
      ...planActionBlocks,
      {
        tag: "action",
        actions: [{
          tag: "button",
          type: "primary",
          text: { tag: "plain_text", content: `确认（${selectedCount}个计划）` },
          value: { action: "wanxiang_select_plan", sessionId: session.id, _phase: "plan_select" },
        }],
      },
    ],
  });
}

// ─── 卡片3：场景选择（多选toggle） ────────────────────────────────────

export function buildWanxiangSceneCard(session) {
  const selected = new Set(
    String(session.wanxiangSelectedScenes || "435,371,372,379").split(",").filter(Boolean),
  );

  return buildBaseCard({
    title: "选择一级场景（多选，可点击切换）",
    template: "purple",
    elements: [
      {
        tag: "markdown",
        content: `已选 ${selected.size} 个场景（点击按钮切换选中/取消）`,
      },
      {
        tag: "action",
        actions: SCENE_OPTIONS.map(s => ({
          tag: "button",
          type: selected.has(s.value) ? "primary" : "default",
          text: { tag: "plain_text", content: (selected.has(s.value) ? "✅ " : "") + s.label },
          value: {
            action: "wanxiang_toggle_scene",
            sessionId: session.id,
            sceneValue: s.value,
          },
        })),
      },
      { tag: "hr" },
      {
        tag: "action",
        actions: [{
          tag: "button",
          type: "primary",
          text: { tag: "plain_text", content: `下一步（${selected.size}个场景）` },
          value: { action: "wanxiang_select_scene", sessionId: session.id, _phase: "scene_select" },
        }],
      },
    ],
  });
}

// ─── 卡片4：参数配置（行为多选toggle + 频次 + 时间） ──────────────────

export function buildWanxiangParamCard({ session, prevAction }) {
  const scenesStr = String(session.wanxiangSelectedScenes || "435,371,372,379");
  const selectedScenes = scenesStr.split(",").filter(Boolean);

  const behStr = String(session.wanxiangSelectedBehaviors ?? "5");
  const selectedBehaviors = new Set(behStr.split(",").filter(Boolean));

  const subSceneLines = [];
  selectedScenes.forEach(sv => {
    const subs = SUB_SCENES[sv] || [];
    subs.forEach(s => subSceneLines.push(`• ${s.label}`));
  });

  const behaviorCount = selectedBehaviors.size;

  return buildBaseCard({
    title: "配置复刻参数",
    template: "purple",
    elements: [
      {
        tag: "markdown",
        content: [
          "**二级场景**",
          ...subSceneLines,
          "",
          `**用户行为**（已选 ${behaviorCount} 个，点击切换）`,
        ].join("\n"),
      },
      {
        tag: "action",
        actions: BEHAVIOR_OPTIONS.map(b => ({
          tag: "button",
          type: selectedBehaviors.has(b.value) ? "primary" : "default",
          text: { tag: "plain_text", content: (selectedBehaviors.has(b.value) ? "✅ " : "") + b.label },
          value: {
            action: "wanxiang_toggle_behavior",
            sessionId: session.id,
            behaviorValue: b.value,
          },
        })),
      },
      {
        tag: "markdown",
        content: "**频次**（统一对所有行为生效）",
      },
      {
        tag: "action",
        actions: [{
          tag: "button",
          type: ((session.wanxiangFreqMode || "once") === "once") ? "primary" : "default",
          text: { tag: "plain_text", content: ((session.wanxiangFreqMode || "once") === "once" ? "✅ " : "") + "一次" },
          value: { action: "wanxiang_toggle_freq_mode", sessionId: session.id, mode: "once" },
        }, {
          tag: "button",
          type: ((session.wanxiangFreqMode || "once") === "infinite") ? "primary" : "default",
          text: { tag: "plain_text", content: ((session.wanxiangFreqMode || "once") === "infinite" ? "✅ " : "") + "无穷次" },
          value: { action: "wanxiang_toggle_freq_mode", sessionId: session.id, mode: "infinite" },
        }],
      },
      {
        tag: "markdown",
        content: "**时间**（点击选择周期）",
      },
      {
        tag: "action",
        actions: PERIOD_OPTIONS.map(p => {
          const currPeriod = session.wanxiangPeriodDays || "90";
          return {
            tag: "button",
            type: currPeriod === p.value ? "primary" : "default",
            text: { tag: "plain_text", content: (currPeriod === p.value ? "✅ " : "") + p.label },
            value: { action: "wanxiang_toggle_period", sessionId: session.id, periodDays: p.value },
          };
        }),
      },
      { tag: "hr" },
      {
        tag: "action",
        actions: [
          {
            tag: "button",
            type: "primary",
            text: { tag: "plain_text", content: "预览确认" },
            value: {
              action: "wanxiang_param_confirm",
              sessionId: session.id,
              scenes: selectedScenes.join(","),
              behaviors: [...selectedBehaviors].join(","),
              periodDays: session.wanxiangPeriodDays || "90",
              _phase: "param_confirm",
            },
          },
          {
            tag: "button",
            type: "default",
            text: { tag: "plain_text", content: "返回" },
            value: { action: "wanxiang_back", sessionId: session.id, _phase: "back" },
          },
        ],
      },
    ],
  });
}

// ─── 卡片5：预览确认 ────────────────────────────────────────────────

export function buildWanxiangPreviewCard({ session, prevAction }) {
  const scenesStr = String(prevAction?.scenes || "");
  const behaviorsStr = String(prevAction?.behaviors || "");
  const periodDays = String(prevAction?.periodDays || "90");
  const plans = session.wanxiangSelectedPlans || [];
  const planCount = plans.length;
  const dmpCrowdId = session.wanxiangCrowdId || "";

  const sceneCount = scenesStr ? scenesStr.split(",").length : 0;
  const subSceneCount = scenesStr
    ? scenesStr.split(",").reduce((sum, sv) => sum + (SUB_SCENES[sv] || []).length, 0)
    : 0;
  const behaviorCount = behaviorsStr ? behaviorsStr.split(",").length : 0;
  const totalCrowds = subSceneCount * behaviorCount * planCount;

  const buildButton = (action, text, type) => ({
    tag: "button",
    type: type || "default",
    text: { tag: "plain_text", content: text },
    value: {
      action,
      sessionId: session.id,
      scenes: scenesStr,
      behaviors: behaviorsStr,
      periodDays,
    },
  });

  const buttons = [buildButton("wanxiang_execute", "确认执行", "primary")];
  if (totalCrowds <= 30) {
  }

  buttons.push({
    tag: "button",
    type: "default",
    text: { tag: "plain_text", content: "返回修改" },
    value: { action: "wanxiang_back", sessionId: session.id },
  });

  const warnLines = [];
  if (totalCrowds > 30 && totalCrowds <= 60) {
    warnLines.push(`当前组合将创建 ${totalCrowds} 个包，预计需要15-30分钟，建议减少勾选`);
  } else if (totalCrowds > 60) {
    warnLines.push(`当前组合将创建 ${totalCrowds} 个包，预计耗时较长，强烈建议先小批量测试验证效果`);
  }

  return buildBaseCard({
    title: "执行预览",
    template: totalCrowds > 30 ? "orange" : "purple",
    elements: [
      {
        tag: "markdown",
        content: [
          `**原始包**：DMP ID \`${dmpCrowdId}\``,
          `**计划**：${planCount} 个`,
          ...plans.slice(0, 5).map(p => `  • ${p.campaignName}`),
          plans.length > 5 ? `  ... 等${plans.length}个` : "",
          "",
          `一级场景：${sceneCount} 个`,
          `二级场景：${subSceneCount} 个`,
          `用户行为：${behaviorCount} 个`,
          `周期：近${periodDays}天`,
          "",
          ...warnLines,
          totalCrowds > 0 ? "" : "",
          "",
        ].join("\n"),
      },
      { tag: "action", actions: buttons },
    ],
  });
}

// ─── 卡片6：结果卡 ──────────────────────────────────────────────────

export function buildWanxiangResultCard(session) {
  const exec = session.wanxiangExecution || {};
  const success = exec.createdCount || 0;
  const failed = exec.failedCount || 0;
  const skipped = exec.skippedCount || 0;

  const failedList = (exec.failedCrowds || []).slice(0, 10).map(f => `• ${f.scene}-${f.behavior}：${f.error}`);
  const zeroList = (exec.skippedZeroCrowds || []).slice(0, 10).map(f => `• ${f.scene}-${f.behavior}：覆盖人数为0`);
  const hasSuccess = success > 0;

  return buildBaseCard({
    title: "执行结果",
    template: failed > 0 ? "orange" : "green",
    elements: [
      {
        tag: "markdown",
        content: [
          `成功：${success} 个`,
          `失败：${failed} 个`,
          `已跳过：${skipped} 个`,
          ...(zeroList.length ? ["", "**覆盖人数为0（已跳过）**", ...zeroList] : []),
          ...(failedList.length ? ["", "**失败详情**", ...failedList] : []),
        ].join("\n"),
      },
      {
        tag: "action",
        actions: [
          ...(hasSuccess ? [{
            tag: "button",
            type: "primary",
            text: { tag: "plain_text", content: "下载画像 Excel" },
            value: { action: "wanxiang_download", sessionId: session.id },
          }] : []),
          {
            tag: "button",
            type: "default",
            text: { tag: "plain_text", content: "重新开始" },
            value: { action: "wanxiang_restart", sessionId: session.id },
          },
        ],
      },
    ],
  });
}
