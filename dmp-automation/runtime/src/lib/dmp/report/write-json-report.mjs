import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

export async function writeJsonReport(reportPath, payload) {
  const absolutePath = path.resolve(reportPath);
  await mkdir(path.dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, JSON.stringify(payload, null, 2), "utf8");
  return absolutePath;
}
