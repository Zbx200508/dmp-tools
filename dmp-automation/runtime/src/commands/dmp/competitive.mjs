import { executeCompetitiveWorkflow } from "../../lib/dmp/competitive/run-competitive-workflow.mjs";

export async function runCompetitiveWorkflow(options) {
  const result = await executeCompetitiveWorkflow(options);
  console.log(JSON.stringify(result, null, 2));
}
