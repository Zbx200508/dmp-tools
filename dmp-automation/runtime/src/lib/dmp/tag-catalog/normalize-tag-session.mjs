import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { enrichKnownTagRecord } from "./resolver-registry.mjs";

function safeJsonParse(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function toLines(text) {
  return String(text || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function normalizeValueOptions(tag) {
  const options = [];

  if (Array.isArray(tag.enumValues)) {
    for (const item of tag.enumValues) {
      if (!item) continue;
      options.push({
        label: item.label ?? item.name ?? item.valueName ?? "",
        value: String(item.value ?? item.id ?? item.code ?? ""),
      });
    }
  }

  if (Array.isArray(tag.values)) {
    for (const item of tag.values) {
      if (!item) continue;
      options.push({
        label: item.label ?? item.name ?? item.valueName ?? "",
        value: String(item.value ?? item.id ?? item.code ?? ""),
      });
    }
  }

  return options.filter((option) => option.label || option.value);
}

function normalizePeriodOptions(tag) {
  const source = tag.periodOptions || tag.periods || tag.cycleOptions || [];
  if (!Array.isArray(source)) return [];
  return source
    .map((item) => ({
      label: item?.label ?? item?.name ?? "",
      value: String(item?.value ?? item?.id ?? item?.code ?? ""),
    }))
    .filter((item) => item.label || item.value);
}

function buildTagRecord(group, tag) {
  const valueOptions = normalizeValueOptions(tag);
  const resolverType = valueOptions.length > 0 ? "enum" : "unknown";
  return enrichKnownTagRecord({
    tagId: String(tag.id ?? ""),
    tagName: tag.name ?? tag.tagName ?? "",
    tagDescription: tag.description ?? tag.desc ?? tag.tagDesc ?? "",
    categoryPath: [group.parentTagGroupName, group.tagGroupName].filter(Boolean),
    sourcePage: "crowds-new/create",
    valueResolver: {
      type: resolverType,
    },
    operatorSupport: {
      and: true,
      or: true,
      not: true,
    },
    valueType: Array.isArray(tag.values) || Array.isArray(tag.enumValues) ? "enum" : "unknown",
    valueOptions,
    periodOptions: normalizePeriodOptions(tag),
    behaviorOptions: [],
    aliases: [],
    supportsMultipleValues: Boolean(
      tag.multiSelect ??
        tag.supportMulti ??
        String(tag.tagType || "")
          .toUpperCase()
          .includes("MULTIPLE"),
    ),
    resolverMeta: {},
    raw: tag,
  });
}

function dedupeTags(records) {
  const seen = new Map();
  for (const record of records) {
    const key = record.tagId || `${record.tagName}::${record.categoryPath.join("/")}`;
    if (!seen.has(key)) {
      seen.set(key, record);
    }
  }
  return [...seen.values()];
}

export async function normalizeTagSession({ sessionDir }) {
  const absoluteDir = path.resolve(sessionDir);
  const responsesFile = path.join(absoluteDir, "responses.ndjson");
  const tagRecordsFile = path.join(absoluteDir, "tag-records.ndjson");
  const normalizedTagsFile = path.join(absoluteDir, "normalized-tags.json");
  const unresolvedFieldsFile = path.join(absoluteDir, "unresolved-fields.json");

  const text = await readFile(responsesFile, "utf8");
  const responseRows = toLines(text)
    .map((line) => safeJsonParse(line))
    .filter(Boolean);

  const tagGroupRows = responseRows.filter((row) => row.url?.includes("/api_2/tag/group"));
  const records = [];
  const unresolved = [];

  for (const row of tagGroupRows) {
    const payload = safeJsonParse(row.bodyText || row.bodyPreview || "");
    const groups = payload?.data?.groups;
    if (!Array.isArray(groups)) {
      unresolved.push({
        url: row.url,
        reason: "tag_group_response_missing_groups",
      });
      continue;
    }

    for (const group of groups) {
      const tags = Array.isArray(group.tags) ? group.tags : [];
      for (const tag of tags) {
        records.push(buildTagRecord(group, tag));
      }
    }
  }

  const deduped = dedupeTags(records);

  await mkdir(absoluteDir, { recursive: true });
  await writeFile(
    tagRecordsFile,
    `${deduped.map((record) => JSON.stringify(record)).join("\n")}\n`,
    "utf8",
  );
  await writeFile(normalizedTagsFile, `${JSON.stringify(deduped, null, 2)}\n`, "utf8");
  await writeFile(unresolvedFieldsFile, `${JSON.stringify(unresolved, null, 2)}\n`, "utf8");

  return {
    sessionDir: absoluteDir,
    totalResponses: responseRows.length,
    tagGroupResponses: tagGroupRows.length,
    extractedTagRecords: records.length,
    normalizedTagRecords: deduped.length,
    unresolvedCount: unresolved.length,
    files: {
      tagRecordsFile,
      normalizedTagsFile,
      unresolvedFieldsFile,
    },
  };
}
