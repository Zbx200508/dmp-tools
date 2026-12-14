import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { withDmpBrowserSession } from "../execution/dmp-browser-session.mjs";
import { enrichKnownTagRecord } from "./resolver-registry.mjs";

function normalizeOption(item) {
  if (!item) return null;
  const label = item.optionName ?? item.label ?? item.name ?? "";
  const value = item.optionValue ?? item.value ?? item.id ?? "";
  if (!label && value === "") return null;
  return {
    label: String(label),
    value: String(value),
  };
}

function dedupeOptions(options) {
  const seen = new Map();
  for (const option of options || []) {
    if (!option) continue;
    const key = `${option.label || ""}::${option.value || ""}`;
    if (!seen.has(key)) seen.set(key, option);
  }
  return [...seen.values()];
}

function normalizeGroupName(value) {
  return String(value || "").replace(/\s+/g, "").trim();
}

function detectGroupRole(group, groupOptions = []) {
  const groupName = String(group.groupName || "");
  const fieldName = String(group.fieldName || "");
  const type = String(group.type || "").toUpperCase();
  const text = `${groupName} ${fieldName}`.toLowerCase();
  const optionCount = Array.isArray(groupOptions) ? groupOptions.length : 0;

  if (/item_id|商品id/.test(text) || (/宝贝/.test(groupName) && /(SEARCH|TEXTAREA)/.test(type))) {
    return "item_input";
  }

  if (
    /behavior|行为/.test(text) ||
    /behavior/.test(fieldName) ||
    fieldName === "behavior_type"
  ) {
    return "behavior";
  }

  if (
    /period|周期/.test(text) ||
    ((fieldName === "ds" || /date|period/.test(fieldName)) &&
      ["DATE", "DATE_DYNAMIC", "RADIO", "DROPDOWN", "DROPDOWN_MULTI"].includes(type)) ||
    (/时间类型|时间周期|时间选择/.test(groupName))
  ) {
    return "period";
  }

  if (/时间段/.test(groupName) && optionCount > 0) {
    return "value";
  }

  return "value";
}

function detectResolverType(tag, detailTag, allGroups, primaryGroups) {
  const groupText = allGroups
    .map((group) => `${group.groupName || ""} ${group.fieldName || ""} ${group.type || ""} ${group.routeKey || ""}`)
    .join(" ")
    .toLowerCase();

  if (
    String(tag.raw?.garudaField || "").toLowerCase() === "item_id" ||
    /item_id/.test(groupText) ||
    allGroups.some((group) => group.role === "item_input")
  ) {
    return "item_bound";
  }

  if (
    primaryGroups.some((group) =>
      ["SEARCH", "MULTI_LEVEL"].includes(String(group.type || "").toUpperCase()) ||
      String(group.routeKey || "").toUpperCase() === "PG_DYNAMIC_OPTION"
    )
  ) {
    return "search";
  }

  if (Array.isArray(detailTag?.options) && detailTag.options.length > 0) {
    return "enum";
  }

  if (primaryGroups.some((group) => String(group.type || "").toUpperCase().includes("INPUT"))) {
    return "text";
  }

  return tag.valueResolver?.type || "unknown";
}

function buildSearchResolver(group, tagId) {
  if (!group) return {};
  return {
    searchApi: `/api_2/tag/${tagId}/option`,
    queryParam: "optionName",
    resultLabelField: "optionName",
    resultValueField: "optionValue",
  };
}

function choosePreferredValueGroup(primaryGroups) {
  const ranked = [...(primaryGroups || [])].sort((left, right) => {
    const score = (group) => {
      let total = 0;
      if ((group.optionCount || 0) > 1) total += 50;
      if (String(group.fieldName || "").toLowerCase() === "shop_id") total -= 40;
      if (String(group.type || "").toUpperCase() === "SHOP") total -= 40;
      if (String(group.type || "").toUpperCase() === "COMPETITOR_SHOP") total -= 40;
      if (String(group.type || "").toUpperCase() === "INPUT") total -= 25;
      if (String(group.type || "").toUpperCase() === "DATE") total -= 20;
      if (String(group.type || "").toUpperCase() === "DATE_DYNAMIC") total -= 20;
      total += Math.min(group.optionCount || 0, 20);
      return total;
    };
    return score(right) - score(left);
  });
  return ranked[0] || null;
}

function inferPrimaryValueOptions(primaryGroups, groupOptionsById) {
  const preferredGroup = choosePreferredValueGroup(primaryGroups);
  if (!preferredGroup) return [];
  const options = groupOptionsById.get(preferredGroup.optionGroupId) || [];
  return dedupeOptions(options.map(normalizeOption).filter(Boolean));
}

function parseMaxSelectValueCount(group) {
  const raw = group?.ext?.maxSelectValueCount;
  if (raw === undefined || raw === null || raw === "") return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

async function fetchDetailTag(fetchJson, buildApiUrl, tagId) {
  const payload = await fetchJson({
    url: buildApiUrl(`/api_2/tag/${tagId}`, { appCode: "dmpBase" }),
  });
  return payload?.data?.tag || null;
}

async function fetchDynamicGroupOptions(fetchJson, buildApiUrl, tagId, group, parentOptionValue = null) {
  const params = {
    appCode: "dmpBase",
    pageSize: 200,
    optionName: "",
    optionGroupId: group.id,
  };
  if (parentOptionValue) {
    params.parentOptionValue = parentOptionValue;
  }
  const payload = await fetchJson({
    url: buildApiUrl(`/api_2/tag/${tagId}/option`, params),
  });
  return Array.isArray(payload?.data?.list) ? payload.data.list : [];
}

function resolveParentGroupId(group, groupByUxOptionId) {
  const dependency = group?.ext?.uxQueryDependency;
  if (!dependency?.parentOptionGroupId) return null;
  const parent = groupByUxOptionId.get(String(dependency.parentOptionGroupId));
  return parent?.id ?? null;
}

function buildGroupMeta(group, groupOptions, parentGroupId) {
  const optionCount = Array.isArray(groupOptions) ? groupOptions.length : 0;
  return {
    optionGroupId: group.id,
    groupName: group.groupName || "",
    fieldName: group.fieldName || "",
    type: group.type || "",
    routeKey: group.routeKey || "",
    parentGroupId,
    role: detectGroupRole(group, groupOptions),
    optionCount,
    maxSelectValueCount: parseMaxSelectValueCount(group),
    supportsMultipleValues: (parseMaxSelectValueCount(group) || 0) > 1,
  };
}

function mergeResolverMeta(existingMeta, nextMeta) {
  return {
    ...(existingMeta || {}),
    ...(nextMeta || {}),
  };
}

export async function hydrateTagDetails({
  catalogFile,
  outputFile,
  detailFile,
  summaryFile,
  cdpUrl,
  sourceUrl,
  tagIds = [],
  tagNames = [],
  limit = null,
}) {
  const catalogPath = path.resolve(catalogFile);
  const outputPath = path.resolve(
    outputFile || path.join(path.dirname(catalogPath), "hydrated-tags.json"),
  );
  const detailPath = path.resolve(
    detailFile || path.join(path.dirname(outputPath), "tag-detail-snapshots.json"),
  );
  const summaryPath = path.resolve(
    summaryFile || path.join(path.dirname(outputPath), "tag-hydration-summary.json"),
  );

  const rawCatalog = JSON.parse(await readFile(catalogPath, "utf8"));
  const allTags = Array.isArray(rawCatalog) ? rawCatalog : [];
  const wantedIds = new Set((tagIds || []).map((item) => String(item).trim()).filter(Boolean));
  const wantedNames = new Set((tagNames || []).map((item) => String(item).trim()).filter(Boolean));

  let selectedTags = allTags.filter((tag) => {
    if (wantedIds.size > 0 && wantedIds.has(String(tag.tagId || ""))) return true;
    if (wantedNames.size > 0 && wantedNames.has(String(tag.tagName || ""))) return true;
    return wantedIds.size === 0 && wantedNames.size === 0;
  });

  if (Number.isFinite(limit) && limit > 0) {
    selectedTags = selectedTags.slice(0, limit);
  }

  const details = [];
  const detailByTagId = new Map();

  await withDmpBrowserSession({
    cdpUrl,
    sourceUrl,
    async task({ fetchJson, buildApiUrl }) {
      for (const tag of selectedTags) {
        const tagId = String(tag.tagId || "");
        if (!tagId) continue;
        try {
          const detailTag = await fetchDetailTag(fetchJson, buildApiUrl, tagId);
          if (!detailTag) {
            details.push({
              tagId,
              tagName: tag.tagName || "",
              status: "missing_detail",
            });
            continue;
          }

          const optionGroups = Array.isArray(detailTag.optionGroups) ? detailTag.optionGroups : [];
          const options = Array.isArray(detailTag.options) ? detailTag.options : [];
          const groupById = new Map(optionGroups.map((group) => [group.id, group]));
          const groupByUxOptionId = new Map(
            optionGroups
              .filter((group) => group?.ext?.uxOptionGroupId)
              .map((group) => [String(group.ext.uxOptionGroupId), group]),
          );

          const groupOptionsById = new Map();
          for (const option of options) {
            const current = groupOptionsById.get(option.optionGroupId) || [];
            current.push(option);
            groupOptionsById.set(option.optionGroupId, current);
          }

          for (const group of optionGroups) {
            const isSearch = String(group.type || "").toUpperCase() === "SEARCH";
            if (!isSearch) continue;
            const hasParent = Boolean(resolveParentGroupId(group, groupByUxOptionId));
            if (hasParent) continue;
            const fetched = await fetchDynamicGroupOptions(fetchJson, buildApiUrl, tagId, group)
              .catch(() => []);
            const current = groupOptionsById.get(group.id) || [];
            groupOptionsById.set(group.id, [...current, ...fetched]);
          }

          const normalizedGroups = optionGroups.map((group) =>
            buildGroupMeta(
              group,
              groupOptionsById.get(group.id) || [],
              resolveParentGroupId(group, groupByUxOptionId),
            )
          );

          detailByTagId.set(tagId, {
            detailTag,
            normalizedGroups,
            groupOptionsById,
          });

          details.push({
            tagId,
            tagName: tag.tagName || "",
            status: "ok",
            optionGroupCount: optionGroups.length,
            optionCount: [...groupOptionsById.values()].reduce((sum, list) => sum + list.length, 0),
            groups: normalizedGroups,
          });
        } catch (error) {
          details.push({
            tagId,
            tagName: tag.tagName || "",
            status: "error",
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    },
  });

  const hydratedTags = allTags.map((tag) => {
    const tagId = String(tag.tagId || "");
    const detail = detailByTagId.get(tagId);
    if (!detail) return tag;

    const primaryGroups = detail.normalizedGroups.filter((group) => group.role === "value");
    const behaviorGroup = detail.normalizedGroups.find((group) => group.role === "behavior") || null;
    const periodGroup = detail.normalizedGroups.find((group) => group.role === "period") || null;
    const valueOptions = inferPrimaryValueOptions(primaryGroups, detail.groupOptionsById);
    const behaviorOptions = dedupeOptions(
      (behaviorGroup ? detail.groupOptionsById.get(behaviorGroup.optionGroupId) || [] : [])
        .map(normalizeOption)
        .filter(Boolean),
    );
    const periodOptions = dedupeOptions(
      (periodGroup ? detail.groupOptionsById.get(periodGroup.optionGroupId) || [] : [])
        .map(normalizeOption)
        .filter(Boolean),
    );

    const preferredValueGroup = choosePreferredValueGroup(primaryGroups);
    const groupsByName = Object.fromEntries(
      detail.normalizedGroups.map((group) => [
        normalizeGroupName(group.groupName || group.fieldName || `group_${group.optionGroupId}`),
        {
          optionGroupId: group.optionGroupId,
          fieldName: group.fieldName,
          groupName: group.groupName,
          role: group.role,
          parentGroupId: group.parentGroupId,
          maxSelectValueCount: group.maxSelectValueCount,
        },
      ]),
    );

    const resolverType = detectResolverType(
      tag,
      detail.detailTag,
      detail.normalizedGroups,
      primaryGroups,
    );
    const resolverValue = {
      ...(tag.valueResolver || {}),
      type: resolverType,
      ...(resolverType === "search"
        ? buildSearchResolver(preferredValueGroup || primaryGroups[0], tagId)
        : {}),
    };

    const merged = enrichKnownTagRecord({
      ...tag,
      valueResolver: resolverValue,
      valueType:
        resolverType === "item_bound"
          ? "item-bound"
          : resolverType === "text"
            ? "text"
            : valueOptions.length > 0
              ? "enum"
              : resolverType === "search"
                ? "text"
              : tag.valueType || "unknown",
      valueOptions: valueOptions.length > 0 ? valueOptions : tag.valueOptions || [],
      behaviorOptions: behaviorOptions.length > 0 ? behaviorOptions : tag.behaviorOptions || [],
      periodOptions: periodOptions.length > 0 ? periodOptions : tag.periodOptions || [],
      supportsMultipleValues:
        detail.normalizedGroups.some((group) => group.supportsMultipleValues) ||
        tag.supportsMultipleValues,
      resolverMeta: mergeResolverMeta(tag.resolverMeta, {
        detailFetchedAt: new Date().toISOString(),
        optionGroups: detail.normalizedGroups,
        preferredValueGroupId: preferredValueGroup?.optionGroupId || null,
        groups: {
          ...(tag.resolverMeta?.groups || {}),
          ...groupsByName,
        },
      }),
      raw: {
        ...(tag.raw || {}),
        detailSnapshot: {
          optionGroups: detail.detailTag.optionGroups || [],
          options: detail.detailTag.options || [],
        },
      },
    });

    return merged;
  });

  const summary = {
    catalogFile: catalogPath,
    outputFile: outputPath,
    totalCatalogTags: allTags.length,
    selectedTagCount: selectedTags.length,
    hydratedCount: details.filter((item) => item.status === "ok").length,
    errorCount: details.filter((item) => item.status === "error").length,
    missingDetailCount: details.filter((item) => item.status === "missing_detail").length,
    resolverTypeBreakdown: hydratedTags.reduce((acc, tag) => {
      const key = tag.valueResolver?.type || "unknown";
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {}),
    valueOptionsReadyCount: hydratedTags.filter((tag) => Array.isArray(tag.valueOptions) && tag.valueOptions.length > 0).length,
    behaviorOptionsReadyCount: hydratedTags.filter((tag) => Array.isArray(tag.behaviorOptions) && tag.behaviorOptions.length > 0).length,
    periodOptionsReadyCount: hydratedTags.filter((tag) => Array.isArray(tag.periodOptions) && tag.periodOptions.length > 0).length,
  };

  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(hydratedTags, null, 2)}\n`, "utf8");
  await writeFile(detailPath, `${JSON.stringify(details, null, 2)}\n`, "utf8");
  await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");

  return {
    ...summary,
    detailFile: detailPath,
    summaryFile: summaryPath,
  };
}
