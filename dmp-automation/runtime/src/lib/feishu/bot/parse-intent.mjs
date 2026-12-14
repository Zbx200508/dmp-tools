export function parseMessageIntent(text) {
  const value = String(text || "").trim();

  if (!value) {
    return { type: "unknown", rawText: value };
  }

  if (/^(?:\/help|help|帮助|菜单|开始)$/i.test(value)) {
    return { type: "menu" };
  }

  if (/^自定义人群圈包$/i.test(value)) {
    return { type: "workflow_select", workflow: "custom_crowd" };
  }

  if (/^竞争态势圈包$/i.test(value) || /^竞争态势数据抓取$/i.test(value) || /^竞争商品数据抓取$/i.test(value)) {
    return { type: "workflow_select", workflow: "competitive_crowd" };
  }

  if (/^上传竞争态势模版$/i.test(value) || /^上传竞争商品模版$/i.test(value)) {
    return { type: "competitive_entry_select", entry: "upload_template" };
  }

  if (/^抓取当前竞争态势页$/i.test(value) || /^抓取竞争态势数据$/i.test(value)) {
    return { type: "competitive_entry_select", entry: "capture_current" };
  }

  if (/^自然语言描述圈包需求$/i.test(value)) {
    return { type: "custom_crowd_entry_select", entry: "natural_language" };
  }

  if (/^自然语言分类型圈包$/i.test(value)) {
    return { type: "custom_crowd_entry_select", entry: "natural_language" };
  }

  if (/^上传圈包模版$/i.test(value) || /^上传商品ID模版$/i.test(value)) {
    return { type: "custom_crowd_entry_select", entry: "upload_template" };
  }

  if (/^复刻历史人群包$/i.test(value) || /^历史人群包复刻$/i.test(value)) {
    return { type: "custom_crowd_entry_select", entry: "copy_existing" };
  }

  if (/^竞品货品分析$/i.test(value)) {
    return { type: "custom_crowd_scene_select", scene: "competitor_item_analysis" };
  }

  if (/^品类分析$/i.test(value)) {
    return { type: "custom_crowd_scene_select", scene: "category_analysis" };
  }

  if (/^店铺人群分析$/i.test(value)) {
    return { type: "custom_crowd_scene_select", scene: "shop_audience_analysis" };
  }

  if (/^拉新拓量分析$/i.test(value)) {
    return { type: "custom_crowd_scene_select", scene: "prospecting_growth_analysis" };
  }

  if (/^高端\/奢品\/圈层$/i.test(value) || /^高端奢品圈层分析$/i.test(value)) {
    return { type: "custom_crowd_scene_select", scene: "luxury_circle_analysis" };
  }

  if (/^万相回流再营销画像对比$/i.test(value) || /^万相回流再营销$/i.test(value)) {
    return { type: "workflow_select", workflow: "wanxiang_retarget" };
  }

  if (/^返回菜单$/i.test(value)) {
    return { type: "help" };
  }

  const runConfigMatch = value.match(/^(?:运行配置|执行配置|预览配置)\s+(.+)$/);
  if (runConfigMatch) {
    return {
      type: "run_config",
      configPath: runConfigMatch[1].trim(),
      execute: value.startsWith("运行配置") || value.startsWith("执行配置"),
    };
  }

  const suggestMatch = value.match(/^(?:推荐标签|找标签)\s+(.+)$/);
  if (suggestMatch) {
    return {
      type: "suggest_tags",
      query: suggestMatch[1].trim(),
    };
  }

  const resolveMatch = value.match(/^(?:解析圈包|圈包解析|解析)\s+(.+)$/);
  if (resolveMatch) {
    return {
      type: "resolve_query",
      query: resolveMatch[1].trim(),
    };
  }

  return {
    type: "unknown",
    rawText: value,
  };
}
