import { executeTagAnalysis } from "../../lib/dmp/tag-analysis/run-tag-analysis.mjs";

export async function runTagAnalysis(options) {
  const result = await executeTagAnalysis(options);
  console.log(JSON.stringify(result, null, 2));
}
