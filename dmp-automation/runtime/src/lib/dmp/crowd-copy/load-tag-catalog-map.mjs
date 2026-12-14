import { readFile } from "node:fs/promises";
import path from "node:path";

export async function loadTagCatalogMap(catalogFile) {
  if (!catalogFile) return null;
  const absolutePath = path.resolve(catalogFile);
  const tags = JSON.parse(await readFile(absolutePath, "utf8"));
  return new Map(tags.map((tag) => [String(tag.tagId), tag]));
}
