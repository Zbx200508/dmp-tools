import { fetchAllCrowds } from "./fetch-crowd-list.mjs";

function countByName(crowds) {
  const counts = new Map();
  for (const crowd of crowds) {
    const name = crowd?.crowdName;
    if (!name) continue;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return counts;
}

export async function fetchCrowdNameCounts({
  buildApiUrl,
  fetchJson,
  expectedNames,
  maxPages = 5,
  pageSize = 200,
}) {
  const allCrowds = await fetchAllCrowds({
    buildApiUrl,
    fetchJson,
    maxPages,
    pageSize,
  });
  const counts = countByName(allCrowds);
  const names = expectedNames?.length ? [...new Set(expectedNames)] : [...counts.keys()];

  return {
    scannedCrowdCount: allCrowds.length,
    counts: Object.fromEntries(names.map((name) => [name, counts.get(name) || 0])),
  };
}

export async function verifyCrowdNames({
  buildApiUrl,
  fetchJson,
  expectedNames,
  maxPages = 5,
  pageSize = 200,
}) {
  const allCrowds = await fetchAllCrowds({
    buildApiUrl,
    fetchJson,
    maxPages,
    pageSize,
  });
  const counts = countByName(allCrowds);
  const uniqueExpected = [...new Set(expectedNames)];
  const missing = uniqueExpected.filter((name) => !counts.get(name));
  const duplicates = uniqueExpected.filter((name) => (counts.get(name) || 0) > 1);
  const found = uniqueExpected.filter((name) => (counts.get(name) || 0) === 1);

  return {
    scannedCrowdCount: allCrowds.length,
    found,
    missing,
    duplicates,
    counts: Object.fromEntries(
      uniqueExpected.map((name) => [name, counts.get(name) || 0]),
    ),
  };
}
