import { readFile } from "node:fs/promises";
import path from "node:path";
import { exportTagAnalysisXlsx } from "../../lib/dmp/tag-analysis/reporting/export-tag-analysis-xlsx.mjs";

function deriveOutputFile(inputFile, explicitOutputFile = null) {
  if (explicitOutputFile) return path.resolve(explicitOutputFile);
  const absoluteInput = path.resolve(inputFile);
  const extension = path.extname(absoluteInput);
  if (extension) {
    return absoluteInput.slice(0, -extension.length) + ".xlsx";
  }
  return absoluteInput + ".xlsx";
}

export async function runTagAnalysisReport(options) {
  const inputFile = options.input || options["input-file"] || "reports/tag-analysis/latest.json";
  const outputFile = deriveOutputFile(inputFile, options.output || options["output-file"] || null);
  const raw = await readFile(path.resolve(inputFile), "utf8");
  const reportPayload = JSON.parse(raw);
  const result = await exportTagAnalysisXlsx({
    reportPayload,
    outputFile,
  });
  console.log(JSON.stringify(result, null, 2));
}
