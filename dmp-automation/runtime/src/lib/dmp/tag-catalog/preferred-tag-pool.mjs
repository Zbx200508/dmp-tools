import { readFile } from "node:fs/promises";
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

function toStringSet(values = []) {
  return new Set((values || []).map((item) => String(item)));
}

function toWeightsMap(values = {}) {
  return new Map(
    Object.entries(values || {}).map(([key, value]) => [String(key), Number(value) || 0]),
  );
}

function normalizePoolSection(payload = {}) {
  const tagIds = toStringSet(payload.tagIds);
  const tagNames = toStringSet(payload.tagNames);
  const aliases = toStringSet(payload.aliases);
  const weightsByTagId = toWeightsMap(payload.weightsByTagId);

  for (const entry of payload.tags || []) {
    if (entry?.tagId) tagIds.add(String(entry.tagId));
    if (entry?.tagName) tagNames.add(String(entry.tagName));
    for (const alias of entry?.aliases || []) aliases.add(String(alias));
    if (entry?.tagId && entry?.weight !== undefined) {
      weightsByTagId.set(String(entry.tagId), Number(entry.weight) || 0);
    }
  }

  return {
    tagIds,
    tagNames,
    aliases,
    weightsByTagId,
  };
}

function mergePools(basePool, extraPool, scopeLabel) {
  const merged = {
    tagIds: new Set(basePool.tagIds),
    tagNames: new Set(basePool.tagNames),
    aliases: new Set(basePool.aliases),
    weightsByTagId: new Map(basePool.weightsByTagId),
    scopes: [...(basePool.scopes || [])],
  };

  for (const value of extraPool.tagIds) merged.tagIds.add(value);
  for (const value of extraPool.tagNames) merged.tagNames.add(value);
  for (const value of extraPool.aliases) merged.aliases.add(value);
  for (const [key, value] of extraPool.weightsByTagId.entries()) {
    merged.weightsByTagId.set(key, (merged.weightsByTagId.get(key) || 0) + value);
  }
  if (scopeLabel) merged.scopes.push(scopeLabel);

  return merged;
}

function createEmptyPool(source = null) {
  return {
    source,
    scenarioKey: null,
    tagIds: new Set(),
    tagNames: new Set(),
    aliases: new Set(),
    weightsByTagId: new Map(),
    scopes: [],
  };
}

function isScopedPoolPayload(payload) {
  return Boolean(payload && (payload.global || payload.scenarios));
}

export async function resolvePreferredTagPool({
  preferredTagPoolFile,
  scenarioKey = null,
}) {
  const source = preferredTagPoolFile ? path.resolve(preferredTagPoolFile) : null;
  const payload = await loadJsonIfExists(preferredTagPoolFile);
  if (!payload) {
    return createEmptyPool(source);
  }

  if (!isScopedPoolPayload(payload)) {
    return {
      source,
      scenarioKey,
      ...normalizePoolSection(payload),
      scopes: ["legacy_root"],
    };
  }

  const globalPool = normalizePoolSection(payload.global || {});
  const scenarioPool = scenarioKey ? normalizePoolSection(payload.scenarios?.[scenarioKey] || {}) : normalizePoolSection({});
  const merged = mergePools(
    {
      ...globalPool,
      scopes: ["global"],
    },
    scenarioPool,
    scenarioKey ? `scenario:${scenarioKey}` : null,
  );

  return {
    source,
    scenarioKey,
    tagIds: merged.tagIds,
    tagNames: merged.tagNames,
    aliases: merged.aliases,
    weightsByTagId: merged.weightsByTagId,
    scopes: merged.scopes,
  };
}

export function isPreferredTag(tag, preferredPool) {
  if (!tag || !preferredPool) return false;
  if (preferredPool.tagIds.has(String(tag.tagId || ""))) return true;
  if (preferredPool.tagNames.has(String(tag.tagName || ""))) return true;

  const allAliases = [tag.tagName, ...(tag.aliases || [])].map((item) => String(item || ""));
  return allAliases.some((alias) => preferredPool.aliases.has(alias));
}

export function getPreferredTagWeight(tag, preferredPool) {
  if (!tag || !preferredPool) return 0;
  return preferredPool.weightsByTagId.get(String(tag.tagId || "")) || 0;
}
