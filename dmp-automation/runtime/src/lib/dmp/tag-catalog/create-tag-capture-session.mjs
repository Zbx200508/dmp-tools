import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { buildTagCaptureManifest } from "./manifest.mjs";
import { getTagCatalogSchema } from "./schema.mjs";

async function writeFileIfNeeded(filePath, contents, dryRun) {
  if (dryRun) return;
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, contents, "utf8");
}

export async function createTagCaptureSession({
  outputDir,
  scope,
  sourceUrl,
  dryRun = false,
}) {
  const absoluteOutputDir = path.resolve(outputDir);
  const manifest = buildTagCaptureManifest({
    outputDir: absoluteOutputDir,
    scope,
    sourceUrl,
  });
  const schema = getTagCatalogSchema();

  const files = {
    manifest: path.join(absoluteOutputDir, "capture-session.json"),
    requests: path.join(absoluteOutputDir, "requests.ndjson"),
    responses: path.join(absoluteOutputDir, "responses.ndjson"),
    tagRecords: path.join(absoluteOutputDir, "tag-records.ndjson"),
    normalizedTags: path.join(absoluteOutputDir, "normalized-tags.json"),
    unresolvedFields: path.join(absoluteOutputDir, "unresolved-fields.json"),
    schema: path.join(absoluteOutputDir, "tag-record.schema.json"),
  };

  await writeFileIfNeeded(files.manifest, `${JSON.stringify(manifest, null, 2)}\n`, dryRun);
  await writeFileIfNeeded(files.requests, "", dryRun);
  await writeFileIfNeeded(files.responses, "", dryRun);
  await writeFileIfNeeded(files.tagRecords, "", dryRun);
  await writeFileIfNeeded(files.normalizedTags, "[]\n", dryRun);
  await writeFileIfNeeded(files.unresolvedFields, "[]\n", dryRun);
  await writeFileIfNeeded(files.schema, `${JSON.stringify(schema, null, 2)}\n`, dryRun);

  return {
    ...manifest,
    outputDir: absoluteOutputDir,
    files,
  };
}
