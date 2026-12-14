import { readFile } from "node:fs/promises";

function normalizeTarget(target) {
  if (typeof target === "string") {
    const crowdName = String(target).trim() || null;
    if (!crowdName) return null;
    return {
      crowdId: null,
      crowdName,
    };
  }

  const crowdId = String(target?.crowdId || target?.crowd_id || "").trim() || null;
  const crowdName =
    String(target?.crowdName || target?.crowd_name || "").trim() || null;

  if (!crowdId && !crowdName) return null;

  return {
    crowdId,
    crowdName,
  };
}

function mergeTargets(targets) {
  const byId = new Map();
  const byName = new Map();
  const result = [];

  for (const candidate of targets || []) {
    const target = normalizeTarget(candidate);
    if (!target) continue;

    let existing = target.crowdId ? byId.get(target.crowdId) || null : null;
    const nameMatch = target.crowdName ? byName.get(target.crowdName) || null : null;

    if (!existing && nameMatch) {
      const canEnrichNameOnly =
        !target.crowdId || !nameMatch.crowdId || nameMatch.crowdId === target.crowdId;
      if (canEnrichNameOnly) {
        existing = nameMatch;
      }
    }

    if (!existing) {
      existing = {
        crowdId: target.crowdId,
        crowdName: target.crowdName,
      };
      result.push(existing);
    } else {
      existing.crowdId = existing.crowdId || target.crowdId;
      existing.crowdName = existing.crowdName || target.crowdName;
    }

    if (existing.crowdId) byId.set(existing.crowdId, existing);
    if (existing.crowdName) byName.set(existing.crowdName, existing);
  }

  return result;
}

function digCrowdTargets(value, bucket = []) {
  if (!value) return bucket;

  if (Array.isArray(value)) {
    for (const item of value) {
      digCrowdTargets(item, bucket);
    }
    return bucket;
  }

  if (typeof value === "string") {
    const candidate = normalizeTarget(value);
    if (candidate) {
      bucket.push(candidate);
    }
    return bucket;
  }

  if (typeof value !== "object") {
    return bucket;
  }

  const candidate = normalizeTarget(value);
  if (candidate) {
    bucket.push(candidate);
  }

  for (const nested of Object.values(value)) {
    if (nested && typeof nested === "object") {
      digCrowdTargets(nested, bucket);
    }
  }

  return bucket;
}

function getValueAtPath(payload, pathExpression) {
  const segments = String(pathExpression || "")
    .trim()
    .replace(/\[(\d+)\]/g, ".$1")
    .split(".")
    .map((segment) => segment.trim())
    .filter(Boolean);

  let current = payload;
  for (const segment of segments) {
    if (current === null || current === undefined) return undefined;
    current = current[segment];
  }
  return current;
}

export async function loadCrowdTargets(config) {
  const explicit = (config.crowdIds || []).map((crowdId) => ({
    crowdId,
    crowdName: null,
  }));
  const explicitNames = (config.crowdNames || []).map((crowdName) => ({
    crowdId: null,
    crowdName,
  }));

  if (!config.sourceReportFile) {
    return mergeTargets([...explicit, ...explicitNames]);
  }

  const payload = JSON.parse(await readFile(config.sourceReportFile, "utf8"));
  const reportScope = config.sourceReportCrowdPath
    ? getValueAtPath(payload, config.sourceReportCrowdPath)
    : payload;
  const discovered = digCrowdTargets(reportScope, []);

  return mergeTargets([...explicit, ...explicitNames, ...discovered]);
}
