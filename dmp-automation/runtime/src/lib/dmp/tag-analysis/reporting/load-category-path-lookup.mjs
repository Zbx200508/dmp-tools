import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

function toNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

async function findLatestHydratedCatalogFile() {
  const baseDir = path.resolve("catalog/tags");
  const entries = await readdir(baseDir, { withFileTypes: true }).catch(() => []);
  const dirs = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((left, right) => right.localeCompare(left, "en"));

  for (const dir of dirs) {
    const candidate = path.join(baseDir, dir, "hydrated-all-tags.json");
    try {
      await readFile(candidate, "utf8");
      return candidate;
    } catch {
      // Continue searching newer/older capture directories.
    }
  }

  return null;
}

function buildPathLookupFromOptions(options) {
  const list = Array.isArray(options) ? options : [];
  const byOptionId = new Map();
  const byValue = new Map();

  for (const option of list) {
    const optionId = toNumber(option?.id);
    const optionValue = String(option?.optionValue || "").trim();
    const optionName = String(option?.optionName || "").trim();
    if (optionId === null || !optionValue || !optionName) continue;
    byOptionId.set(optionId, option);
  }

  function buildPath(option) {
    const names = [];
    const seen = new Set();
    let current = option;

    while (current) {
      const optionId = toNumber(current?.id);
      if (optionId === null || seen.has(optionId)) break;
      seen.add(optionId);
      const optionName = String(current?.optionName || "").trim();
      if (optionName) {
        names.unshift(optionName);
      }
      const parentOptionId = toNumber(current?.parentOptionId);
      if (parentOptionId === null || parentOptionId <= 0) break;
      current = byOptionId.get(parentOptionId) || null;
    }

    return names;
  }

  for (const option of list) {
    const optionValue = String(option?.optionValue || "").trim();
    const optionName = String(option?.optionName || "").trim();
    if (!optionValue || !optionName) continue;
    const names = buildPath(option);
    if (!names.length) continue;
    byValue.set(optionValue, {
      optionValue,
      optionName,
      names,
      path: names.join(" > "),
      depth: names.length,
      isLeaf: String(option?.isHaveSubOption || "").toLowerCase() !== "true",
    });
  }

  return byValue;
}

export async function loadCategoryPathLookup() {
  const catalogFile = await findLatestHydratedCatalogFile();
  if (!catalogFile) {
    return new Map();
  }

  const tags = JSON.parse(await readFile(catalogFile, "utf8"));
  const categoryTag = (Array.isArray(tags) ? tags : []).find((tag) =>
    String(tag?.tagName || "").trim() === "类目行为人群",
  );
  if (!categoryTag) {
    return new Map();
  }

  const options = categoryTag?.raw?.detailSnapshot?.options || [];
  return buildPathLookupFromOptions(options);
}
