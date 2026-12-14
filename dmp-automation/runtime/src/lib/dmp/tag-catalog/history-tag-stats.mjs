import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

async function loadJsonIfExists(filePath) {
  if (!filePath) return null;
  try {
    const absolute = path.resolve(filePath);
    const raw = await readFile(absolute, "utf8");
    return JSON.parse(raw);
  } catch (error) {
    if (error && error.code === "ENOENT") return null;
    throw error;
  }
}

function createCounterMap() {
  return new Map();
}

function incrementCounter(map, key, amount = 1) {
  if (!key) return;
  map.set(String(key), (map.get(String(key)) || 0) + amount);
}

function createStats(source = null, scenarioKey = null) {
  return {
    source,
    scenarioKey,
    globalCounts: createCounterMap(),
    scenarioCounts: createCounterMap(),
  };
}

function collectTagIdsFromReport(report) {
  const tagIds = [];
  const audienceSelected = report?.result?.audienceResolution?.selectedTag?.tagId;
  if (audienceSelected) tagIds.push(String(audienceSelected));

  for (const job of report?.result?.compiledJobs || []) {
    const tagId = job?.audience?.candidateTag?.tagId;
    if (tagId) tagIds.push(String(tagId));
  }

  return [...new Set(tagIds)];
}

function getScenarioKeyFromReport(report) {
  return (
    report?.result?.context?.scenarioKey ||
    report?.result?.scenarioKey ||
    report?.plan?.input?.scenarioKey ||
    null
  );
}

function applyReportToStats(stats, report, activeScenarioKey) {
  const tagIds = collectTagIdsFromReport(report);
  if (tagIds.length === 0) return;

  for (const tagId of tagIds) {
    incrementCounter(stats.globalCounts, tagId, 1);
  }

  const reportScenarioKey = getScenarioKeyFromReport(report);
  if (activeScenarioKey && reportScenarioKey && activeScenarioKey === reportScenarioKey) {
    for (const tagId of tagIds) {
      incrementCounter(stats.scenarioCounts, tagId, 1);
    }
  }
}

async function loadStatsFromReportsDir(historyReportsDir, scenarioKey) {
  const absolute = path.resolve(historyReportsDir);
  const stats = createStats(absolute, scenarioKey);
  const entries = await readdir(absolute, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => path.join(absolute, entry.name));

  for (const file of files) {
    try {
      const raw = await readFile(file, "utf8");
      const parsed = JSON.parse(raw);
      applyReportToStats(stats, parsed, scenarioKey);
    } catch {
      // Ignore malformed report snapshots and continue with the rest.
    }
  }

  return stats;
}

function loadStatsFromSnapshot(payload, source, scenarioKey) {
  const stats = createStats(source, scenarioKey);

  for (const [tagId, count] of Object.entries(payload?.globalCounts || {})) {
    incrementCounter(stats.globalCounts, tagId, Number(count) || 0);
  }

  if (scenarioKey) {
    for (const [tagId, count] of Object.entries(payload?.scenarioCounts?.[scenarioKey] || {})) {
      incrementCounter(stats.scenarioCounts, tagId, Number(count) || 0);
    }
  }

  return stats;
}

export async function loadHistoryTagStats({
  historyTagStatsFile = null,
  historyReportsDir = null,
  scenarioKey = null,
}) {
  if (historyTagStatsFile) {
    const absolute = path.resolve(historyTagStatsFile);
    const payload = await loadJsonIfExists(historyTagStatsFile);
    if (!payload) return createStats(absolute, scenarioKey);
    return loadStatsFromSnapshot(payload, absolute, scenarioKey);
  }

  if (historyReportsDir) {
    return loadStatsFromReportsDir(historyReportsDir, scenarioKey);
  }

  return createStats(null, scenarioKey);
}

export function getHistoryTagCount(tag, historyStats) {
  if (!tag || !historyStats) return 0;
  return historyStats.globalCounts.get(String(tag.tagId || "")) || 0;
}

export function getScenarioHistoryTagCount(tag, historyStats) {
  if (!tag || !historyStats) return 0;
  return historyStats.scenarioCounts.get(String(tag.tagId || "")) || 0;
}
