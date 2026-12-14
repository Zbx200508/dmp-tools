import { readFile } from "node:fs/promises";
import path from "node:path";

const DEFAULT_BEHAVIOR_PRESETS = [
  {
    name: "搜索",
    behaviors: ["搜索"],
  },
  {
    name: "收藏加购",
    behaviors: ["收藏", "加购"],
  },
  {
    name: "购买",
    behaviors: ["购买"],
  },
];

export async function loadCompetitiveConfig(configPath) {
  const absolutePath = path.resolve(configPath);
  const raw = await readFile(absolutePath, "utf8");
  const parsed = JSON.parse(raw);
  const configDir = path.dirname(absolutePath);

  const buildEnabled = parsed?.build?.enabled !== false && Boolean(parsed.sourceFile);
  const captureEnabled = parsed?.capture?.enabled !== false;

  if (!buildEnabled && !captureEnabled) {
    throw new Error("Competitive config must enable at least build or capture");
  }

  return {
    ...parsed,
    scenarioKey: parsed.scenarioKey || "competitor_item",
    searchKeyword: parsed.searchKeyword || "同行",
    tagName: parsed.tagName || "同行宝贝行为人群",
    period: parsed.period || "最近90天",
    crowdNamePrefix: parsed.crowdNamePrefix || "competitive",
    behaviorPresets: Array.isArray(parsed.behaviorPresets) && parsed.behaviorPresets.length
      ? parsed.behaviorPresets
      : DEFAULT_BEHAVIOR_PRESETS,
    build: {
      enabled: buildEnabled,
      ...(parsed.build || {}),
    },
    capture: {
      enabled: captureEnabled,
      sourceUrl:
        parsed?.capture?.sourceUrl ||
        "https://dmp.taobao.com/index_new.html#!/compete/compete-situation",
      selectionFromSource: parsed?.capture?.selectionFromSource === true,
      waitAfterGotoMs: Number(parsed?.capture?.waitAfterGotoMs || 12000),
      idleMs: Number(parsed?.capture?.idleMs || 5000),
      timeoutMs: Number(parsed?.capture?.timeoutMs || 35000),
      ...(parsed.capture || {}),
    },
    __meta: {
      configPath: absolutePath,
      configDir,
    },
  };
}
