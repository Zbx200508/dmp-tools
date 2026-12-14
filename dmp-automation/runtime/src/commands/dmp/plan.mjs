import { loadConfig } from "../../lib/dmp/config/load-config.mjs";
import { loadItems } from "../../lib/dmp/parser/load-items.mjs";
import { buildPlan } from "../../lib/dmp/planning/build-plan.mjs";
import { writeJsonReport } from "../../lib/dmp/report/write-json-report.mjs";

export async function runPlan(options) {
  if (!options.config) {
    throw new Error("Missing required --config path");
  }

  const config = await loadConfig(options.config);
  const source = await loadItems(config);
  const plan = buildPlan(config, source.records);

  if (config.output?.reportFile) {
    await writeJsonReport(config.output.reportFile, plan);
  }

  console.log(JSON.stringify(plan, null, 2));
}
