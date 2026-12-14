export function buildTagCaptureManifest({
  outputDir,
  scope,
  sourceUrl,
}) {
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    mode: "browser_backed_request_capture",
    scope,
    outputDir,
    sourceUrl,
    goals: [
      "discover accessible DMP tags",
      "capture request families for tag search and tag values",
      "normalize tags for natural-language resolution",
    ],
    requestFamiliesToDiscover: [
      "bootstrap",
      "tag_search",
      "category_tree",
      "tag_detail",
      "tag_value_options",
      "pagination",
    ],
    nextManualStep:
      "Attach a logged-in browser session, visit the tag market/create page, and capture matching requests into this session directory.",
  };
}
