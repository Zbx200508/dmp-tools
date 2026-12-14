import XLSX from "xlsx";

const CROWD_ID_HEADERS = new Set(["crowd_id", "crowdid", "人群包id", "人群id", "id"]);
const CROWD_NAME_HEADERS = new Set(["crowd_name", "crowdname", "人群包名称", "人群名称", "name"]);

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

function selectSheet(workbook) {
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      raw: false,
      defval: "",
      blankrows: false,
    });
    const headers = (rows[0] || []).map(normalizeHeader);
    if (findHeaderIndex(headers, CROWD_ID_HEADERS) >= 0) {
      return {
        sheetName,
        rows,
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

export function parseCrowdIdTemplateBuffer({ buffer, fileName = "crowd-id-template.xlsx" }) {
  const workbook = XLSX.read(buffer, { type: "buffer" });
  const { sheetName, rows } = selectSheet(workbook);
  const headers = (rows[0] || []).map(normalizeHeader);
  const idIndex = findHeaderIndex(headers, CROWD_ID_HEADERS);
  const nameIndex = findHeaderIndex(headers, CROWD_NAME_HEADERS);

  if (idIndex < 0) {
    throw new Error(`上传文件 ${fileName} 中未找到 crowd_id 列`);
  }

  const records = rows.slice(1).map((row) => {
    const crowdId = String(row[idIndex] || "").trim();
    if (!crowdId) return null;
    return {
      crowdId,
      crowdName: nameIndex >= 0 ? String(row[nameIndex] || "").trim() : "",
    };
  }).filter(Boolean);

  return {
    fileName,
    sheetName,
    headers,
    records,
  };
}
