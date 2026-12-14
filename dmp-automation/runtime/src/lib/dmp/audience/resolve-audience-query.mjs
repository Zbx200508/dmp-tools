import { readFile } from "node:fs/promises";
import path from "node:path";

import { buildPeerItemBehaviorDraft } from "../tag-catalog/resolvers/peer-item-behavior.mjs";
import { resolveKeywordBehaviorQuery } from "../tag-catalog/resolvers/keyword-behavior.mjs";
import { buildCategoryBehaviorDraft } from "../tag-catalog/resolvers/category-behavior.mjs";
import { suggestTagsWithFallback } from "../tag-catalog/suggest-tags-with-fallback.mjs";

function detectPeriod(query, periodOptions = []) {
  const match = String(query || "").match(/(?:近|最近)?\s*(\d+)\s*天/);
  const matchedValue = match?.[1];
  if (!matchedValue) return periodOptions[0] || null;
  return periodOptions.find((item) => String(item.value) === matchedValue) || {
    label: `近${matchedValue}天`,
    value: matchedValue,
  };
}

function detectBehaviors(query, behaviorOptions = []) {
  const labels = behaviorOptions.map((item) => item.label);
  const selected = behaviorOptions.filter((item) => String(query || "").includes(item.label));
  if (selected.length > 0) return selected;

  if (labels.includes("搜索")) {
    return behaviorOptions.filter((item) => item.label === "搜索");
  }
  return behaviorOptions.slice(0, 1);
}

function detectItemIds(query) {
  return [...new Set(String(query || "").match(/\b\d{8,20}\b/g) || [])];
}

function detectObjectQuery(query, tagRecord) {
  const text = String(query || "").trim();
  const behaviors = (tagRecord.behaviorOptions || []).map((item) => item.label).filter(Boolean);
  let stripped = text;

  for (const behavior of behaviors) {
    stripped = stripped.replaceAll(behavior, " ");
  }

  stripped = stripped
    .replace(/(?:近|最近)?\s*\d+\s*天/g, " ")
    .replace(/[()（）,，、:+\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return stripped;
}

function buildGenericItemBoundDraft(query, tagRecord) {
  if (tagRecord.valueResolver?.resolverId === "peer_item_behavior_v1") {
    return buildPeerItemBehaviorDraft({
      tagRecord,
      itemIds: detectItemIds(query),
      behaviors: detectBehaviors(query, tagRecord.behaviorOptions || []).map((item) => item.label),
      period: detectPeriod(query, tagRecord.periodOptions || [])?.value || "90",
      crowdName: null,
    });
  }

  const itemIds = detectItemIds(query);
  const objectQuery = detectObjectQuery(query, tagRecord);

  return {
    status: itemIds.length > 0 ? "draft_ready" : "needs_confirmation",
    resolverId: tagRecord.valueResolver?.resolverId || "item_bound_generic_v1",
    candidateTag: {
      tagId: tagRecord.tagId,
      tagName: tagRecord.tagName,
    },
    draft: {
      inputField: tagRecord.resolverMeta?.inputField || "item_id",
      inputLabel: tagRecord.resolverMeta?.inputLabel || "对象",
      itemIds,
      objectQuery,
      behaviors: detectBehaviors(query, tagRecord.behaviorOptions || []),
      period: detectPeriod(query, tagRecord.periodOptions || []),
    },
    note:
      tagRecord.resolverMeta?.requestStatus === "capture_needed"
        ? "This tag is structurally understood, but request-level replay still needs a dedicated capture session."
        : "This tag needs a concrete object selection before execution can be completed.",
  };
}

function buildGenericSearchDraft(query, tagRecord) {
  const objectQuery = detectObjectQuery(query, tagRecord);
  const valueOptions = Array.isArray(tagRecord.valueOptions) ? tagRecord.valueOptions : [];
  const optionCandidates = valueOptions
    .filter((item) =>
      objectQuery
        ? String(item.label || "").includes(objectQuery) || objectQuery.includes(String(item.label || ""))
        : false
    )
    .slice(0, 10);

  return {
    status: optionCandidates.length > 0 ? "draft_ready" : "needs_confirmation",
    resolverId: tagRecord.valueResolver?.resolverId || "search_generic_v1",
    candidateTag: {
      tagId: tagRecord.tagId,
      tagName: tagRecord.tagName,
    },
    draft: {
      objectField: tagRecord.resolverMeta?.objectField || tagRecord.resolverMeta?.inputField || "object",
      objectLabel: tagRecord.resolverMeta?.objectLabel || "对象",
      objectType: tagRecord.resolverMeta?.objectType || "search_object",
      objectQuery,
      objectCandidates: optionCandidates,
      behaviors: detectBehaviors(query, tagRecord.behaviorOptions || []),
      period: detectPeriod(query, tagRecord.periodOptions || []),
    },
    note: "This tag still needs a concrete object selection or a captured search-result chain before execution.",
  };
}

function buildGenericEnumDraft(query, tagRecord) {
  const optionCandidates = (tagRecord.valueOptions || [])
    .filter((item) => String(query || "").includes(item.label))
    .slice(0, 10);

  return {
    status: optionCandidates.length > 0 ? "draft_ready" : "needs_confirmation",
    resolverId: tagRecord.valueResolver?.resolverId || "enum_generic_v1",
    candidateTag: {
      tagId: tagRecord.tagId,
      tagName: tagRecord.tagName,
    },
    draft: {
      selectedValues: optionCandidates,
      period: detectPeriod(query, tagRecord.periodOptions || []),
    },
  };
}

export async function resolveAudienceQuery({
  catalogFile,
  query,
  preferredTagId,
  preferredTagPoolFile,
  scenarioKey,
  historyTagStatsFile,
  historyReportsDir,
  llmConfig = null,
}) {
  const absoluteCatalogFile = path.resolve(catalogFile);
  const tags = JSON.parse(await readFile(absoluteCatalogFile, "utf8"));
  const suggestions = await suggestTagsWithFallback({
    catalogFile: absoluteCatalogFile,
    query,
    limit: 5,
    preferredTagPoolFile,
    scenarioKey,
    historyTagStatsFile,
    historyReportsDir,
    llmConfig,
  });

  const selectedTag =
    (preferredTagId && tags.find((item) => item.tagId === String(preferredTagId))) ||
    (suggestions.candidates[0] &&
      tags.find((item) => item.tagId === suggestions.candidates[0].tagId));

  if (!selectedTag) {
    return {
      status: "no_tag_match",
      query,
      suggestions,
    };
  }

  if (selectedTag.tagId === "224472") {
    return {
      query,
      selectedTag: { tagId: selectedTag.tagId, tagName: selectedTag.tagName },
      suggestions,
      resolution: buildCategoryBehaviorDraft(query, selectedTag),
    };
  }

  if (selectedTag.valueResolver?.resolverId === "keyword_behavior_v1") {
    const resolved = await resolveKeywordBehaviorQuery({
      query,
      captureSessionDir: selectedTag.resolverMeta?.captureSessionDir,
      tagRecord: selectedTag,
    });
    return {
      query,
      selectedTag: { tagId: selectedTag.tagId, tagName: selectedTag.tagName },
      suggestions,
      resolution: resolved,
    };
  }

  if (selectedTag.valueResolver?.type === "item_bound") {
    return {
      query,
      selectedTag: {
        tagId: selectedTag.tagId,
        tagName: selectedTag.tagName,
      },
      suggestions,
      resolution: buildGenericItemBoundDraft(query, selectedTag),
    };
  }

  if (selectedTag.valueResolver?.type === "search") {
    return {
      query,
      selectedTag: {
        tagId: selectedTag.tagId,
        tagName: selectedTag.tagName,
      },
      suggestions,
      resolution: buildGenericSearchDraft(query, selectedTag),
    };
  }

  return {
    query,
    selectedTag: {
      tagId: selectedTag.tagId,
      tagName: selectedTag.tagName,
    },
    suggestions,
    resolution: buildGenericEnumDraft(query, selectedTag),
  };
}
