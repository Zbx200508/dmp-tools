import { suggestTags } from "../../lib/dmp/tag-catalog/suggest-tags.mjs";

export async function runSuggestTags(options) {
  if (!options["catalog-file"]) {
    throw new Error("Missing required --catalog-file path");
  }
  if (!options.query) {
    throw new Error("Missing required --query text");
  }

  const result = await suggestTags({
    catalogFile: options["catalog-file"],
    query: options.query,
    limit: Number(options.limit || 10),
    preferredTagPoolFile: options["preferred-tags-file"] || null,
    scenarioKey: options["scenario-key"] || null,
    historyTagStatsFile: options["history-tag-stats-file"] || null,
    historyReportsDir: options["history-reports-dir"] || null,
  });

  console.log(JSON.stringify(result, null, 2));
}
