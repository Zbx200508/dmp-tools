import path from "node:path";

import { captureNetworkTraffic } from "../../lib/dmp/capture/network-capture.mjs";
import { createTagCaptureSession } from "../../lib/dmp/tag-catalog/create-tag-capture-session.mjs";

export async function runCaptureTags(options) {
  const session = await createTagCaptureSession({
    outputDir: options["output-dir"] || "catalog/tags/latest",
    scope: options.scope || "accessible_market",
    sourceUrl:
      options.url ||
      "https://dmp.taobao.com/index_new.html#!/crowds-new/create",
    dryRun: Boolean(options["dry-run"]),
  });

  let capture = null;
  if (!options["dry-run"] && options["cdp-url"]) {
    capture = await captureNetworkTraffic({
      cdpUrl: options["cdp-url"],
      durationMs: Number(options["duration-ms"] || 30000),
      sourceUrl: options.url || "dmp.taobao.com",
      requestFile: session.files.requests,
      responseFile: session.files.responses,
      includePattern: options["include-pattern"] || "dmp.taobao.com",
      reloadPage: Boolean(options["reload-page"]),
    });
  }

  console.log(JSON.stringify({
    status: options["dry-run"]
      ? "dry_run"
      : options["cdp-url"]
        ? "captured"
        : "initialized",
    outputDir: path.resolve(session.outputDir),
    capture,
    session,
  }, null, 2));
}
