import { readFile } from "node:fs/promises";

import { exportCompetitiveXlsx } from "../../lib/dmp/competitive/reporting/export-competitive-xlsx.mjs";

export async function runCompetitiveReport(options) {
  if (!options.input) {
    throw new Error("Missing required --input report path");
  }

  const outputFile = options.output || options["output-file"];
  if (!outputFile) {
    throw new Error("Missing required --output report path");
  }

  const report = JSON.parse(await readFile(options.input, "utf8"));
  const exported = await exportCompetitiveXlsx({
    outputFile,
    result: report,
  });
  console.log(JSON.stringify(exported, null, 2));
}
