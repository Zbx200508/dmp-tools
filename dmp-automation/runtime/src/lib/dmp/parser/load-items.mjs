import { readFileSync } from "node:fs";
import path from "node:path";
import XLSX from "xlsx";

const ITEM_ID_HEADERS = new Set([
  "item_id", "itemid", "宝贝id", "商品id", "货品id",
]);
const PRODUCT_NAME_HEADERS = new Set([
  "商品名称", "商品名", "货品名称", "宝贝名称", "title", "product_name",
]);
const SHOP_ID_HEADERS = new Set([
  "shop_id", "shopid", "店铺id", "店铺编号",
]);
const COMPETITOR_SHOP_ID_HEADERS = new Set([
  "competitor_shop_id", "competitor_shopid", "竞店id", "竞店编号", "target_shop_id",
]);

function normalizeHeader(value) {
  return String(value ?? "").trim();
}

function findHeaderIndex(headers, candidates) {
  const lowered = headers.map((h) => h.toLowerCase());
  for (let i = 0; i < lowered.length; i++) {
    if (candidates.has(lowered[i])) return i;
  }
  return -1;
}

function rowToRecord(row, headers, itemIdx, nameIdx) {
  if (itemIdx < 0 || itemIdx >= row.length) return null;
  const itemId = String(row[itemIdx] ?? "").trim();
  if (!itemId) return null;

  let productName = "";
  if (nameIdx >= 0 && nameIdx < row.length) {
    productName = String(row[nameIdx] ?? "").trim();
  }

  const lowered = headers.map((h) => h.toLowerCase());
  const shopIdx = findHeaderIndex(lowered, SHOP_ID_HEADERS);
  const competitorShopIdx = findHeaderIndex(lowered, COMPETITOR_SHOP_ID_HEADERS);
  const shopId = (shopIdx >= 0 && shopIdx < row.length) ? String(row[shopIdx] ?? "").trim() : "";
  const competitorShopId = (competitorShopIdx >= 0 && competitorShopIdx < row.length) ? String(row[competitorShopIdx] ?? "").trim() : "";

  const raw = {};
  for (let i = 0; i < headers.length; i++) {
    raw[headers[i]] = (i >= row.length || row[i] == null) ? "" : String(row[i]);
  }

  return { itemId, productName, shopId, competitorShopId, raw };
}

function sheetToRecords(sheet, sheetName) {
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });
  if (!rows.length) return { sheetName, records: [], headers: [] };

  const headers = rows[0].map(normalizeHeader);
  const itemIdx = findHeaderIndex(headers, ITEM_ID_HEADERS);
  const nameIdx = findHeaderIndex(headers, PRODUCT_NAME_HEADERS);

  const records = [];
  for (let i = 1; i < rows.length; i++) {
    const record = rowToRecord(rows[i], headers, itemIdx, nameIdx);
    if (record) records.push(record);
  }

  return { sheetName, records, headers };
}

export async function loadItems(config) {
  const sourceFile = path.resolve(config.sourceFile);
  const buf = readFileSync(sourceFile);
  const workbook = XLSX.read(buf, { type: "buffer" });

  let sheetName = config.sheetName || null;

  // Auto-detect sheet with item_id column
  if (!sheetName) {
    for (const name of workbook.SheetNames) {
      const sheet = workbook.Sheets[name];
      const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });
      if (!rows.length) continue;
      const headers = rows[0].map(normalizeHeader);
      if (findHeaderIndex(headers, ITEM_ID_HEADERS) >= 0) {
        sheetName = name;
        break;
      }
    }
  }

  if (!sheetName) sheetName = workbook.SheetNames[0];
  const result = sheetToRecords(workbook.Sheets[sheetName], sheetName);

  return {
    sourceFile,
    ...result,
  };
}
