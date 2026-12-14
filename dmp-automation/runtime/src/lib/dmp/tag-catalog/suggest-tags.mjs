import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  getPreferredTagWeight,
  isPreferredTag,
  resolvePreferredTagPool,
} from "./preferred-tag-pool.mjs";
import {
  getHistoryTagCount,
  getScenarioHistoryTagCount,
  loadHistoryTagStats,
} from "./history-tag-stats.mjs";

function tokenize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^0-9a-z\u4e00-\u9fa5]+/gi, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function shouldIgnoreTag(tag) {
  return String(tag?.tagName || "").includes("需求分层");
}

function expandQueryTokens(query) {
  const tokens = tokenize(query);
  const expanded = new Set(tokens);
  const raw = String(query || "");

  if (raw.includes("类目")) {
    expanded.add("类目");
    expanded.add("品类");
  }
  if (raw.includes("保健")) {
    expanded.add("关键词");
    expanded.add("保健");
    expanded.add("品类");
  }
  if (raw.includes("收加") || raw.includes("收藏加购")) {
    expanded.add("收藏");
    expanded.add("加购");
  }
  if (raw.includes("拉新")) {
    expanded.add("新客");
    expanded.add("潜客");
    expanded.add("拓量");
    expanded.add("访问新客");
    expanded.add("兴趣新客");
    expanded.add("优质拉新");
  }
  if (raw.includes("已购") || raw.includes("老客")) {
    expanded.add("购买");
    expanded.add("成交");
    expanded.add("复购");
    expanded.add("首购老客");
    expanded.add("复购老客");
    expanded.add("店铺潜新老客");
  }
  if (raw.includes("排已购") || raw.includes("差已购")) {
    expanded.add("店铺已购");
    expanded.add("已购买人群");
    expanded.add("店铺行为");
  }
  if (raw.includes("复购")) {
    expanded.add("复购老客");
    expanded.add("已购");
  }
  if (raw.includes("核心ta") || raw.includes("核心TA")) {
    expanded.add("年龄");
    expanded.add("性别");
    expanded.add("消费");
    expanded.add("购买力");
  }
  if (raw.includes("同行")) {
    expanded.add("宝贝");
    expanded.add("竞品");
    expanded.add("竞店");
    expanded.add("品牌");
  }
  if (raw.includes("关键词")) {
    expanded.add("搜索");
  }
  if (raw.includes("宝贝")) {
    expanded.add("item");
  }
  if (raw.includes("店铺")) {
    expanded.add("店铺");
    expanded.add("回流");
  }
  if (raw.includes("圈层") || raw.includes("高端") || raw.includes("奢品")) {
    expanded.add("圈层");
    expanded.add("奢品");
    expanded.add("高客单");
    expanded.add("88vip");
  }

  return [...expanded];
}

function computeBusinessBoost(query, tag) {
  const raw = String(query || "");
  const tagName = String(tag.tagName || "");
  const aliases = Array.isArray(tag.aliases) ? tag.aliases.join(" ") : "";
  const text = `${tagName} ${aliases} ${tag.tagDescription || ""}`;
  let boost = 0;

  if (raw.includes("拉新")) {
    if (/潜新老客|访问新客|兴趣新客/.test(text)) boost += 20;
    if (/优质拉新|会员拉新|高潜拉新/.test(text)) boost += 14;
  }

  if (raw.includes("老客") || raw.includes("复购")) {
    if (/复购老客|首购老客|店铺潜新老客/.test(text)) boost += 18;
    if (/老客复购/.test(text)) boost += 10;
  }

  if (raw.includes("已购") || raw.includes("排已购") || raw.includes("差已购")) {
    if (/店铺行为人群|店铺已购|已购买人群|购买/.test(text)) boost += 18;
    if (/店铺潜新老客/.test(text)) boost += 10;
  }

  if (raw.includes("同行店铺")) {
    if (/同行店铺行为人群/.test(text)) boost += 24;
  }

  if (raw.includes("同行宝贝")) {
    if (/同行宝贝行为人群/.test(text)) boost += 24;
  }

  if (raw.includes("淘积木")) {
    if (/淘积木/.test(text)) boost += 20;
  }

  return boost;
}

function collectSearchText(tag) {
  const fields = [
    tag.tagName || "",
    tag.tagDescription || "",
    Array.isArray(tag.categoryPath) ? tag.categoryPath.join(" ") : "",
    Array.isArray(tag.aliases) ? tag.aliases.join(" ") : "",
    Array.isArray(tag.behaviorOptions)
      ? tag.behaviorOptions.map((item) => item.label || item.value || "").join(" ")
      : "",
    Array.isArray(tag.periodOptions)
      ? tag.periodOptions.map((item) => item.label || item.value || "").join(" ")
      : "",
  ];

  const groups = tag.resolverMeta?.groups || {};
  for (const group of Object.values(groups)) {
    fields.push(group?.groupName || "", group?.fieldName || "", group?.role || "");
  }

  const valueOptions = Array.isArray(tag.valueOptions) ? tag.valueOptions : [];
  const valueOptionLimit = valueOptions.length <= 200 ? valueOptions.length : 80;
  for (const item of valueOptions.slice(0, valueOptionLimit)) {
    fields.push(item?.label || "", item?.value || "");
  }

  return fields.join(" ").toLowerCase();
}

function scoreTag(query, tag, preferredPool) {
  const queryTokens = expandQueryTokens(query);
  const haystack = collectSearchText(tag);
  let score = 0;
  const tagName = String(tag.tagName || "").toLowerCase();
  const description = String(tag.tagDescription || "").toLowerCase();
  const groupText = Object.values(tag.resolverMeta?.groups || {})
    .map((group) => `${group?.groupName || ""} ${group?.fieldName || ""} ${group?.role || ""}`.toLowerCase())
    .join(" ");
  const behaviorText = Array.isArray(tag.behaviorOptions)
    ? tag.behaviorOptions.map((item) => item.label || item.value || "").join(" ").toLowerCase()
    : "";
  const periodText = Array.isArray(tag.periodOptions)
    ? tag.periodOptions.map((item) => item.label || item.value || "").join(" ").toLowerCase()
    : "";
  const valueOptions = Array.isArray(tag.valueOptions) ? tag.valueOptions : [];
  const exactValueHit = valueOptions.some((item) => String(query || "").includes(String(item?.label || "")));

  for (const token of queryTokens) {
    if (tagName.includes(token)) score += 12;
    if (description.includes(token)) score += 3;
    if (groupText.includes(token)) score += 6;
    if (behaviorText.includes(token)) score += 5;
    if (periodText.includes(token)) score += 4;
    if (haystack.includes(token)) score += 2;
  }

  if (exactValueHit) score += 18;
  if ((tag.valueResolver?.type || "") === "search") score += 1;
  if ((tag.valueResolver?.type || "") === "enum") score += 2;
  if ((tag.valueResolver?.type || "") === "item_bound") score += 1;
  if (isPreferredTag(tag, preferredPool)) score += 20;
  score += getPreferredTagWeight(tag, preferredPool);
  score += computeBusinessBoost(query, tag);

  return score;
}

function classifyCandidate(tag) {
  const resolverType = tag.valueResolver?.type || "unknown";
  if (resolverType === "search") return "dynamic_search_tag";
  if (resolverType === "enum") return "fixed_enum_tag";
  if (resolverType === "text") return "text_input_tag";
  if (resolverType === "item_bound") return "item_bound_tag";
  return "ambiguous_or_unknown";
}

function buildReasonSummary({
  tag,
  preferredPool,
  historyStats,
}) {
  const reasons = [];
  if (isPreferredTag(tag, preferredPool)) {
    reasons.push(`preferred_pool:${(preferredPool.scopes || []).join(",") || "matched"}`);
  }
  const scenarioCount = getScenarioHistoryTagCount(tag, historyStats);
  if (scenarioCount > 0) {
    reasons.push(`scenario_history:${scenarioCount}`);
  }
  const historyCount = getHistoryTagCount(tag, historyStats);
  if (historyCount > 0) {
    reasons.push(`history:${historyCount}`);
  }
  return reasons;
}

export async function suggestTags({
  catalogFile,
  query,
  limit = 10,
  preferredTagPoolFile = null,
  scenarioKey = null,
  historyTagStatsFile = null,
  historyReportsDir = null,
}) {
  const absolute = path.resolve(catalogFile);
  const text = await readFile(absolute, "utf8");
  const tags = JSON.parse(text);
  const preferredPool = await resolvePreferredTagPool({
    preferredTagPoolFile,
    scenarioKey,
  });
  const historyStats = await loadHistoryTagStats({
    historyTagStatsFile,
    historyReportsDir,
    scenarioKey,
  });

  const ranked = tags
    .filter((tag) => !shouldIgnoreTag(tag))
    .map((tag) => ({
      tag,
      score:
        scoreTag(query, tag, preferredPool) +
        getHistoryTagCount(tag, historyStats) * 2 +
        getScenarioHistoryTagCount(tag, historyStats) * 5,
      classification: classifyCandidate(tag),
      preferred: isPreferredTag(tag, preferredPool),
      historyCount: getHistoryTagCount(tag, historyStats),
      scenarioHistoryCount: getScenarioHistoryTagCount(tag, historyStats),
      reasonSummary: buildReasonSummary({
        tag,
        preferredPool,
        historyStats,
      }),
    }))
    .filter((row) => row.score > 0)
    .sort((a, b) => {
      if (b.preferred !== a.preferred) return Number(b.preferred) - Number(a.preferred);
      return b.score - a.score;
    });

  const preferredCandidates = ranked
    .filter((row) => row.preferred)
    .slice(0, limit)
    .map((row) => ({
      score: row.score,
      preferred: row.preferred,
      candidateSource: "preferred_pool",
      historyCount: row.historyCount,
      scenarioHistoryCount: row.scenarioHistoryCount,
      reasonSummary: row.reasonSummary,
      classification: row.classification,
      tagId: row.tag.tagId,
      tagName: row.tag.tagName,
      tagDescription: row.tag.tagDescription,
      categoryPath: row.tag.categoryPath,
      aliases: row.tag.aliases,
      valueResolver: row.tag.valueResolver,
      supportsMultipleValues: row.tag.supportsMultipleValues,
      periodOptions: row.tag.periodOptions,
      behaviorOptions: row.tag.behaviorOptions,
      resolverMeta: row.tag.resolverMeta,
      valueOptionsPreview: Array.isArray(row.tag.valueOptions)
        ? row.tag.valueOptions.slice(0, 5)
        : [],
    }));
  const fallbackCandidates = ranked
    .filter((row) => !row.preferred)
    .slice(0, limit)
    .map((row) => ({
      score: row.score,
      preferred: row.preferred,
      candidateSource: "catalog_fallback",
      historyCount: row.historyCount,
      scenarioHistoryCount: row.scenarioHistoryCount,
      reasonSummary: row.reasonSummary,
      classification: row.classification,
      tagId: row.tag.tagId,
      tagName: row.tag.tagName,
      tagDescription: row.tag.tagDescription,
      categoryPath: row.tag.categoryPath,
      aliases: row.tag.aliases,
      valueResolver: row.tag.valueResolver,
      supportsMultipleValues: row.tag.supportsMultipleValues,
      periodOptions: row.tag.periodOptions,
      behaviorOptions: row.tag.behaviorOptions,
      resolverMeta: row.tag.resolverMeta,
      valueOptionsPreview: Array.isArray(row.tag.valueOptions)
        ? row.tag.valueOptions.slice(0, 5)
        : [],
    }));
  const merged = [...preferredCandidates, ...fallbackCandidates].slice(0, limit);

  return {
    query,
    preferredTagPoolFile: preferredPool.source,
    scenarioKey,
    historyTagStatsFile: historyStats.source,
    totalCandidates: ranked.length,
    preferredCandidateCount: preferredCandidates.length,
    fallbackCandidateCount: fallbackCandidates.length,
    preferredCandidates,
    fallbackCandidates,
    candidates: merged,
  };
}
