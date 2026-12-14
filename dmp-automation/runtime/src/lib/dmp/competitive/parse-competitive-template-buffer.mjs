import XLSX from "xlsx";

const ITEM_ID_HEADERS = new Set(["item_id", "itemid", "商品id", "商品 id", "宝贝id", "货品id"]);
const PRODUCT_NAME_HEADERS = new Set(["商品名称", "商品名", "货品名称", "title", "product_name"]);
const SHOP_ID_HEADERS = new Set(["shop_id", "shopid", "店铺id", "店铺编号"]);
const COMPETITOR_SHOP_ID_HEADERS = new Set([
  "competitor_shop_id",
  "competitor_shopid",
  "竞店id",
  "竞店编号",
  "target_shop_id",
]);

function normalizeHeader(value) {
  return String(value || "").trim();
}

function findHeaderIndex(headers, candidates) {
  const lowered = headers.map((item) => item.toLowerCase());
  for (let index = 0; index < lowered.length; index += 1) {
    if (candidates.has(lowered[index])) {
      return index;
    }
  }
  return -1;
}

function selectSheet(workbook, requestedSheetName = "") {
  if (requestedSheetName && !workbook.SheetNames.includes(requestedSheetName)) throw new Error("表单不存在：" + requestedSheetName);
  if (requestedSheetName && workbook.SheetNames.includes(requestedSheetName)) {
    const sheet = workbook.Sheets[requestedSheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      raw: false,
      defval: "",
      blankrows: false,
    });
    const headerRowIndex = rows.findIndex((row) => {
      const headers = (row || []).map(normalizeHeader);
      return findHeaderIndex(headers, ITEM_ID_HEADERS) >= 0;
    });
    return {
      sheetName: requestedSheetName,
      rows: headerRowIndex >= 0 ? rows.slice(headerRowIndex) : rows,
    };
  }

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      raw: false,
      defval: "",
      blankrows: false,
    });
    const headerRowIndex = rows.findIndex((row) => {
      const headers = (row || []).map(normalizeHeader);
      return findHeaderIndex(headers, ITEM_ID_HEADERS) >= 0;
    });
    if (headerRowIndex >= 0) {
      return {
        sheetName,
        rows: rows.slice(headerRowIndex),
      };
    }
  }

  const fallbackSheetName = workbook.SheetNames[0];
  return {
    sheetName: fallbackSheetName,
    rows: XLSX.utils.sheet_to_json(workbook.Sheets[fallbackSheetName], {
      header: 1,
      raw: false,
      defval: "",
      blankrows: false,
    }),
  };
}

export function parseCompetitiveTemplateBuffer({ buffer, fileName = "competitive-template.xlsx", sheetName = "" }) {
  const workbook = XLSX.read(buffer, { type: "buffer" });
  const selected = selectSheet(workbook, sheetName);
  const selectedSheetName = selected.sheetName;
  const rows = selected.rows;
  const headers = (rows[0] || []).map(normalizeHeader);
  const itemIndex = findHeaderIndex(headers, ITEM_ID_HEADERS);
  const nameIndex = findHeaderIndex(headers, new Set([...PRODUCT_NAME_HEADERS].map((item) => item.toLowerCase())));
  const shopIndex = findHeaderIndex(headers, new Set([...SHOP_ID_HEADERS].map((item) => item.toLowerCase())));
  const competitorShopIndex = findHeaderIndex(
    headers,
    new Set([...COMPETITOR_SHOP_ID_HEADERS].map((item) => item.toLowerCase())),
  );

  if (itemIndex < 0) {
    throw new Error(`上传文件 ${fileName} 中未找到 item_id 列`);
  }

  const records = rows.slice(1).map((row) => {
    const itemId = String(row[itemIndex] || "").trim();
    if (!itemId) return null;
    return {
      itemId,
      productName: String(row[nameIndex] || "").trim(),
      shopId: String(row[shopIndex] || "").trim(),
      competitorShopId: String(row[competitorShopIndex] || "").trim(),
      raw: Object.fromEntries(headers.map((header, index) => [header, row[index] ?? ""])),
    };
  }).filter(Boolean);

  return {
    fileName,
    sheetName: selectedSheetName,
    headers,
    records,
  };
}
