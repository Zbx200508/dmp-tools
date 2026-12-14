import { resolveAudienceQuery } from "../../lib/dmp/audience/resolve-audience-query.mjs";

export async function runResolveQuery(options) {
  if (!options["catalog-file"]) {
    throw new Error("Missing required --catalog-file path");
  }
  if (!options.query) {
    throw new Error("Missing required --query text");
  }

  const result = await resolveAudienceQuery({
    catalogFile: options["catalog-file"],
    query: options.query,
    preferredTagId: options["tag-id"],
    preferredTagPoolFile: options["preferred-tags-file"] || null,
    scenarioKey: options["scenario-key"] || null,
    historyTagStatsFile: options["history-tag-stats-file"] || null,
    historyReportsDir: options["history-reports-dir"] || null,
  });

  console.log(JSON.stringify(result, null, 2));
}
