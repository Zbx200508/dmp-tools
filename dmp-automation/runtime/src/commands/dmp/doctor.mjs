import { getRuntimePaths } from "../../lib/runtime-paths.mjs";

export async function runDoctor() {
  const runtime = getRuntimePaths();
  console.log(JSON.stringify({
    ok: true,
    project: "dmp-pseudo-request-automation",
    runtime,
  }, null, 2));
}
