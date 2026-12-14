import { mkdir } from "node:fs/promises";
import path from "node:path";

import XLSX from "xlsx";

function formatTimestamp(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${year}${month}${day}-${hour}${minute}`;
}

function sanitizeFilePart(value, fallback = "crowd") {
  const normalized = String(value || "")
    .trim()
    .replace(/[^\p{L}\p{N}_-]+/gu, "_")
    .replace(/^_+|_+$/g, "");
  return normalized || fallback;
}

function buildAutoNameSuffix() {
  // 3 位随机大写字母 = 17576 种组合，300 行碰撞概率 < 3%
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  return chars[Math.floor(Math.random() * 26)]
    + chars[Math.floor(Math.random() * 26)]
    + chars[Math.floor(Math.random() * 26)];
}

/**
 * 自动生成包名：变更值摘要 + 日期 + 随机后缀。
 * 规则：比较每一列与原始值，取变更了的值拼接；都没变更则用原始包名片段。
 */
function sanitizeNamePart(value) {
  // DMP 人群名称只支持：汉字、字母、数字、下划线、半角括号 ()
  return String(value || "")
    .replace(/[^一-龥a-zA-Z0-9_()]/g, "")
    .replace(/[（）]/g, "")  // 全角括号 → 删掉
    .replace(/^[_\s]+|[_\s]+$/g, "")
    .trim();
}

function buildAutoCrowdName(slotLabels, originalValues, newValues) {
  const d = new Date();
  const dateStr = String(d.getFullYear()).slice(2) +
    String(d.getMonth() + 1).padStart(2, "0") +
    String(d.getDate()).padStart(2, "0");
  const changedParts = [];

  for (let i = 0; i < slotLabels.length; i++) {
    const orig = String(originalValues[i] || "").trim();
    const next = String(newValues[i] || "").trim();
    if (next && next !== orig) {
      const first = sanitizeNamePart(next.split(/[,，、]/)[0].trim());
      if (first) {
        changedParts.push(first.length > 8 ? first.slice(0, 8) : first);
      }
    }
  }

  if (changedParts.length === 0) {
    return `copy_${dateStr}_${buildAutoNameSuffix()}`;
  }

  // DMP 限制 20 字符。_YYMMDD 占 7，_XX 后缀占 3，留给变更摘要 10。
  // 太长的摘要只取前两项变更 + "等N项" 后缀
  const suffix = `_${dateStr}_${buildAutoNameSuffix()}`; // _260709_AB = 10 chars
  const maxBase = 20 - suffix.length; // = 10

  let base;
  if (changedParts.length <= 2) {
    base = changedParts.join("_");
  } else {
    // 三项以上：取前两个 + "等"
    base = `${changedParts[0]}_${changedParts[1]}_等${changedParts.length}`;
  }

  const truncated = base.length > maxBase ? base.slice(0, maxBase) : base;
  return `${truncated}${suffix}`;
}

export async function buildCopyBatchTemplate({
  crowdCopyResult,
  outputDir = "exports/copy-existing-batch-templates",
}) {
  const crowd = crowdCopyResult?.crowd || {};
  const replacementSlots = Array.isArray(crowdCopyResult?.replacementSlots)
    ? crowdCopyResult.replacementSlots
    : [];

  if (!replacementSlots.length) {
    throw new Error("该人群包没有可替换的参数槽位，无法生成批量模板。");
  }

  const absoluteOutputDir = path.resolve(outputDir);
  await mkdir(absoluteOutputDir, { recursive: true });

  const timestamp = formatTimestamp();
  const fileName = `copy-existing-${sanitizeFilePart(crowd.crowdId, "crowd")}-${timestamp}.xlsx`;
  const filePath = path.join(absoluteOutputDir, fileName);
  const dataSheetName = "批量新圈包";
  const guideSheetName = "填写说明";

  // 第一列为"人群包名称"，用户可手动命名，空则自动生成
  const NAME_COLUMN = "人群包名称";
  const slotLabels = [NAME_COLUMN, ...replacementSlots.map((s) => s.label)];
  const originalValues = ["（留空自动生成）", ...replacementSlots.map((s) => s.currentValue || "")];

  // ── Sheet 1: 数据 ──
  // 第 1 行 = 表头，第 2 行 = 原始值（灰色底），第 3-5 行 = 空模板行
  const dataRows = [
    slotLabels,                        // 第 1 行 表头
    originalValues,                   // 第 2 行 原始值
    slotLabels.map(() => ""),         // 第 3 行 空模板
    slotLabels.map(() => ""),         // 第 4 行 空模板
    slotLabels.map(() => ""),         // 第 5 行 空模板
  ];

  const dataSheet = XLSX.utils.aoa_to_sheet(dataRows);

  // 第 2 行（原始值）设为灰色底色 + 斜体，表示仅供参考
  const originalRowIndex = 1; // 0-based
  for (let col = 0; col < slotLabels.length; col++) {
    const cellRef = XLSX.utils.encode_cell({ r: originalRowIndex, c: col });
    if (dataSheet[cellRef]) {
      dataSheet[cellRef].s = {
        font: { italic: true, color: { rgb: "808080" } },
        fill: { fgColor: { rgb: "F0F0F0" } },
      };
    }
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, dataSheet, dataSheetName);

  // ── Sheet 2: 填写说明 ──
  const guideRows = [
    ["字段", "原始值", "填写规则"],
    ...replacementSlots.map((slot, i) => [
      slotLabels[i],
      originalValues[i],
      slot.multiple ? "多值列：填写后完全替换原始值，不会追加" : slot.required ? "必填，留空则沿用原始值" : "选填，留空则沿用原始值",
    ]),
    ["", "", ""],
    ["包名规则", "自动生成", "格式：变更值摘要_YYYYMMDD_XX，如 维生素_浏览_20260709_AB"],
    ["行规则", "", "从第 3 行开始填写，一行 = 一个新人群包，空单元格沿用第 2 行原始值"],
    ["模板时间", timestamp, "此模板基于该时间 DMP 快照生成，长时间未使用后建议重新生成"],
  ];
  const guideSheet = XLSX.utils.aoa_to_sheet(guideRows);
  XLSX.utils.book_append_sheet(workbook, guideSheet, guideSheetName);

  // ── Sheet 3: 不可替换项（如有） ──
  const immutableSlots = crowdCopyResult?.immutableSlots || [];
  if (immutableSlots.length) {
    const immutableSheetName = "不可替换项";
    const immutableRows = [
      ["标签名", "说明"],
      ...immutableSlots.map((s) => [s.label || s.tagName || "未知", s.note || ""]),
    ];
    const immutableSheet = XLSX.utils.aoa_to_sheet(immutableRows);
    XLSX.utils.book_append_sheet(workbook, immutableSheet, immutableSheetName);
  }

  XLSX.writeFile(workbook, filePath);

  return {
    filePath,
    fileName,
    sheetName: dataSheetName,
    guideSheetName,
    slotLabels,
    originalValues,
    autoNameSample: buildAutoCrowdName(slotLabels, originalValues, ["维生素", "", "浏览", "", "女性用户", "", ""]),
  };
}

export { buildAutoCrowdName, sanitizeNamePart };
