import { shortenProductName } from "../naming/shorten-product-name.mjs";

function buildBehaviorEntries(config) {
  const presets = config.behaviorPresets?.length
    ? config.behaviorPresets
    : [
        { name: "搜索", behaviors: ["搜索"] },
        { name: "收藏加购", behaviors: ["收藏", "加购"] },
        { name: "购买", behaviors: ["购买"] },
      ];
  return presets;
}

export function buildPlan(config, records) {
  const presets = buildBehaviorEntries(config);
  const dedupeCounter = new Map();
  const normalizedRecords = records.map((record) => {
    const shortName = shortenProductName(record.productName, record.itemId);
    const seen = (dedupeCounter.get(shortName) ?? 0) + 1;
    dedupeCounter.set(shortName, seen);
    return {
      ...record,
      shortName,
      uniqueShortName: seen === 1 ? shortName : `${shortName}_${seen}`,
    };
  });

  const jobs = normalizedRecords.flatMap((record, recordIndex) =>
    presets.map((preset, presetIndex) => ({
      jobId: `${recordIndex + 1}-${presetIndex + 1}`,
      itemId: record.itemId,
      shopId: record.shopId || "",
      competitorShopId: record.competitorShopId || "",
      productName: record.productName,
      shortName: record.shortName,
      uniqueShortName: record.uniqueShortName,
      behaviorLabel: preset.name,
      behaviors: preset.behaviors,
      period: config.period,
      searchKeyword: config.searchKeyword,
      tagName: config.tagName,
      crowdName: `${config.crowdNamePrefix}_${record.uniqueShortName}_${preset.name}`,
    })),
  );

  return {
    generatedAt: new Date().toISOString(),
    input: {
      sourceFile: config.sourceFile,
      sheetName: config.sheetName ?? null,
      searchKeyword: config.searchKeyword,
      tagName: config.tagName,
      period: config.period,
      crowdNamePrefix: config.crowdNamePrefix,
    },
    summary: {
      itemCount: normalizedRecords.length,
      jobCount: jobs.length,
      behaviorsPerItem: presets.length,
    },
    records: normalizedRecords,
    jobs,
  };
}
