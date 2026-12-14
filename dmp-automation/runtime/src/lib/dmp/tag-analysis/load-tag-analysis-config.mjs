import { readFile } from "node:fs/promises";
import path from "node:path";

export async function loadTagAnalysisConfig(configPath) {
  const absolutePath = path.resolve(configPath);
  const raw = await readFile(absolutePath, "utf8");
  const parsed = JSON.parse(raw);

  const crowdIds = Array.isArray(parsed.crowdIds)
    ? parsed.crowdIds.filter(Boolean).map((value) => String(value))
    : [];
  const crowdNames = Array.isArray(parsed.crowdNames)
    ? parsed.crowdNames.filter(Boolean).map((value) => String(value).trim()).filter(Boolean)
    : [];
  const sourceReportFile = parsed.sourceReportFile
    ? path.resolve(path.dirname(absolutePath), parsed.sourceReportFile)
    : null;
  if (!crowdIds.length && !crowdNames.length && !sourceReportFile) {
    throw new Error("Tag-analysis config must provide crowdIds, crowdNames, or sourceReportFile");
  }

  return {
    mode: parsed.mode || "crowd_perspective",
    crowdIds,
    crowdNames,
    sourceReportFile,
    sourceReportCrowdPath: parsed.sourceReportCrowdPath || null,
    output: parsed.output || {},
    runtime: parsed.runtime || {},
    __meta: {
      configPath: absolutePath,
      configDir: path.dirname(absolutePath),
    },
  };
}
