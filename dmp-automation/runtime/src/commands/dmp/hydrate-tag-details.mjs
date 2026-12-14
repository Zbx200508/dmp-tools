import { hydrateTagDetails } from "../../lib/dmp/tag-catalog/hydrate-tag-details.mjs";

function splitList(value) {
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export async function runHydrateTagDetails(options) {
  if (!options["catalog-file"]) {
    throw new Error("Missing required --catalog-file path");
  }
  if (!options["cdp-url"]) {
    throw new Error("Missing required --cdp-url");
  }

  const result = await hydrateTagDetails({
    catalogFile: options["catalog-file"],
    outputFile: options["output-file"],
    detailFile: options["detail-file"],
    summaryFile: options["summary-file"],
    cdpUrl: options["cdp-url"],
    sourceUrl: options.url,
    tagIds: splitList(options["tag-ids"]),
    tagNames: splitList(options["tag-names"]),
    limit: options.limit ? Number(options.limit) : null,
  });

  console.log(JSON.stringify(result, null, 2));
}
