import { normalizeTagSession } from "../../lib/dmp/tag-catalog/normalize-tag-session.mjs";

export async function runNormalizeTags(options) {
  if (!options["session-dir"]) {
    throw new Error("Missing required --session-dir path");
  }

  const result = await normalizeTagSession({
    sessionDir: options["session-dir"],
  });

  console.log(JSON.stringify(result, null, 2));
}
