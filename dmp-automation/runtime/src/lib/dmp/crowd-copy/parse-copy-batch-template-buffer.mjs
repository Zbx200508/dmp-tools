import XLSX from "xlsx";
import { buildAutoCrowdName, sanitizeNamePart } from "./build-copy-batch-template.mjs";

function normalizeCell(value) {
  return String(value ?? "").trim();
}

/**
 * 解析用户回传的批量复刻 Excel。
 *
 * 格式：
 *   第 1 行 = 表头（槽位标签）
 *   第 2 行 = 原始值（灰色底，非必填行，解析时跳过）
 *   第 3 行起 = 用户数据（空单元格 → 继承第 2 行原始值）
 */
export function parseCopyBatchTemplateBuffer({
  buffer,
  crowdCopyResult,
}) {
  const workbook = XLSX.read(buffer, { type: "buffer" });
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) {
    throw new Error("上传的文件没有可读的工作表");
  }

  const rawRows = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: "",
  });

  if (rawRows.length < 3) {
    throw new Error("模板至少需要 3 行（表头 + 原始值 + 至少一行数据）");
  }

  const headerRow = rawRows[0].map((h) => normalizeCell(h));
  const originalRow = rawRows[1].map((v) => normalizeCell(v));
  const dataRows = rawRows.slice(2); // 第 3 行起

  const replacementSlots = Array.isArray(crowdCopyResult?.replacementSlots)
    ? crowdCopyResult.replacementSlots
    : [];

  // 按表头匹配槽位：第 N 列的表头文本 → 找到同 label 的 slot
  const slotByLabel = new Map(replacementSlots.map((s) => [s.label, s]));
  const columnMap = headerRow.map((header) => slotByLabel.get(header) || null);

  const parsedRows = dataRows.map((rawRow, index) => {
    const userRowNumber = index + 3; // Excel 行号（第 3 行 = 用户第 1 行）
    const slotValues = {};
    const changedFields = [];
    const rowNewValues = []; // 用于生成包名

    for (let col = 0; col < headerRow.length; col++) {
      const slot = columnMap[col];
      if (!slot) continue; // 无法识别的列，跳过

      const rawCell = normalizeCell(rawRow[col] || "");
      const originalCell = originalRow[col] || "";
      const effectiveValue = rawCell !== "" ? rawCell : originalCell;

      rowNewValues.push(effectiveValue);

      if (rawCell !== "") {
        // 用户显式填了值
        slotValues[slot.slotKey] = rawCell;
        changedFields.push({
          slotKey: slot.slotKey,
          label: slot.label,
          oldValue: originalCell,
          newValue: rawCell,
          changed: rawCell !== originalCell,
        });
      }
      // 空单元格 → 不存 slotValues（建包时沿用原始 selectTagOptionSet 的值）
    }

    // 包名：用户填了"人群包名称"列就用填的，空则自动生成
    const nameColIdx = headerRow.findIndex(h => h === "人群包名称");
    const userCrowdName = nameColIdx >= 0 ? normalizeCell(rawRow[nameColIdx] || "") : "";
    let crowdName;
    if (userCrowdName) {
      crowdName = sanitizeNamePart(userCrowdName);
      if (!crowdName) crowdName = "copy";
      // 追加日期和后缀确保唯一
      const d = new Date();
      const ds = String(d.getFullYear()).slice(2) + String(d.getMonth()+1).padStart(2,"0") + String(d.getDate()).padStart(2,"0");
      const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
      const suffix = chars[Math.floor(Math.random()*26)] + chars[Math.floor(Math.random()*26)] + chars[Math.floor(Math.random()*26)];
      crowdName = `${crowdName}_${ds}_${suffix}`.slice(0, 20);
    } else {
      const nameLabels = [];
      const nameOrigVals = [];
      const nameNewVals = [];
      for (let col = 0; col < headerRow.length; col++) {
        if (columnMap[col]) {
          nameLabels.push(headerRow[col]);
          nameOrigVals.push(originalRow[col] || "");
          nameNewVals.push(normalizeCell(rawRow[col] || ""));
        }
      }
      crowdName = buildAutoCrowdName(nameLabels, nameOrigVals, nameNewVals);
    }

    return {
      rowNumber: userRowNumber,
      crowdName,
      slotValues,
      changedFields,
      rowNewValues,
      isEmpty: changedFields.length === 0,
    };
  });

  // 过滤空行（用户可能留了空模板行）
  const nonEmptyRows = parsedRows.filter((r) => !r.isEmpty);
  const validRows = nonEmptyRows.filter((r) => r.changedFields.length > 0);
  const emptyRows = parsedRows.filter((r) => r.isEmpty);

  return {
    sheetName,
    totalDataRows: dataRows.length,
    filledRows: nonEmptyRows.length,
    validRows,
    emptyRowCount: emptyRows.length,
    rows: parsedRows,
    slotLabels: headerRow.filter((h) => slotByLabel.has(h)),
    originalValues: headerRow.filter((h) => slotByLabel.has(h)).map((h) => originalRow[headerRow.indexOf(h)] || ""),
  };
}
