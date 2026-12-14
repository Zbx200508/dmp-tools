import { readFile } from "node:fs/promises";
import path from "node:path";

export async function loadConfig(configPath) {
  const absolutePath = path.resolve(configPath);
  const raw = await readFile(absolutePath, "utf8");
  const parsed = JSON.parse(raw);

  if (!parsed.sourceFile) {
    throw new Error("Config is missing sourceFile");
  }

  return {
    ...parsed,
    __meta: {
      configPath: absolutePath,
      configDir: path.dirname(absolutePath),
    },
  };
}
