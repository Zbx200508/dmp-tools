import { mkdir, appendFile } from "node:fs/promises";
import path from "node:path";

export async function appendJsonLine(filePath, value) {
  const absolute = path.resolve(filePath);
  await mkdir(path.dirname(absolute), { recursive: true });
  await appendFile(absolute, `${JSON.stringify(value)}\n`, "utf8");
}
