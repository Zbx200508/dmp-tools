import { fetchAllCrowds } from "../execution/fetch-crowd-list.mjs";

function normalizeListEntry(entry) {
  return {
    crowdId: entry?.crowdId ? String(entry.crowdId).trim() : null,
    crowdName: entry?.crowdName ? String(entry.crowdName).trim() : null,
  };
}

function buildNameIndex(crowds) {
  const byName = new Map();

  for (const crowd of crowds) {
    if (!crowd.crowdName) continue;
    const list = byName.get(crowd.crowdName) || [];
    list.push(crowd);
    byName.set(crowd.crowdName, list);
  }

  return byName;
}

export async function resolveCrowdTargets({
  targets,
  buildApiUrl,
  fetchJson,
  maxPages = 5,
  pageSize = 200,
}) {
  const listEntries = await fetchAllCrowds({
    buildApiUrl,
    fetchJson,
    maxPages,
    pageSize,
  });
  const crowds = listEntries
    .map((entry) => normalizeListEntry(entry))
    .filter((entry) => entry.crowdId || entry.crowdName);
  const byId = new Map(crowds.filter((item) => item.crowdId).map((item) => [item.crowdId, item]));
  const byName = buildNameIndex(crowds);
  const resolvedTargets = [];
  const unresolvedTargets = [];
  const duplicateNameTargets = [];

  for (const target of targets || []) {
    const crowdId = target?.crowdId ? String(target.crowdId).trim() : null;
    const crowdName = target?.crowdName ? String(target.crowdName).trim() : null;

    if (crowdId) {
      const match = byId.get(crowdId) || null;
      resolvedTargets.push({
        crowdId,
        crowdName: crowdName || match?.crowdName || null,
        resolutionSource: match ? "direct_id_enriched_from_list" : "direct_id",
      });
      continue;
    }

    const matches = crowdName ? byName.get(crowdName) || [] : [];
    if (matches.length === 1) {
      resolvedTargets.push({
        crowdId: matches[0].crowdId,
        crowdName,
        resolutionSource: "crowd_name_exact_match",
      });
      continue;
    }

    if (matches.length > 1) {
      duplicateNameTargets.push({
        crowdId: null,
        crowdName,
        duplicateCount: matches.length,
        matchedCrowdIds: matches.map((item) => item.crowdId).filter(Boolean),
      });
      continue;
    }

    unresolvedTargets.push({
      crowdId: null,
      crowdName,
    });
  }

  return {
    scannedCrowdCount: crowds.length,
    resolvedTargets,
    unresolvedTargets,
    duplicateNameTargets,
    summary: {
      requestedCount: Array.isArray(targets) ? targets.length : 0,
      resolvedCount: resolvedTargets.length,
      unresolvedCount: unresolvedTargets.length,
      duplicateNameCount: duplicateNameTargets.length,
    },
  };
}
