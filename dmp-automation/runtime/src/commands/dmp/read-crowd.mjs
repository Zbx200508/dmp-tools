import { writeJsonReport } from "../../lib/dmp/report/write-json-report.mjs";
import { readCrowdFromBrowserSession } from "../../lib/dmp/crowd-copy/read-crowd-from-browser.mjs";

const DEFAULT_CDP_URL = "http://127.0.0.1:9222";

export async function runReadCrowd(options) {
  if (!options["crowd-id"]) {
    throw new Error("Missing required --crowd-id");
  }

  const result = await readCrowdFromBrowserSession({
    crowdId: options["crowd-id"],
    cdpUrl: options["cdp-url"] || DEFAULT_CDP_URL,
    sourceUrl: options["source-url"] || "https://dmp.taobao.com/index_new.html#!/crowds-new/list",
    maxPages: options["max-pages"] ? Number(options["max-pages"]) : 8,
    pageSize: options["page-size"] ? Number(options["page-size"]) : 100,
    catalogFile: options["catalog-file"] || null,
  });

  if (options["report-file"]) {
    await writeJsonReport(options["report-file"], result);
  }

  console.log(JSON.stringify(result, null, 2));
}
