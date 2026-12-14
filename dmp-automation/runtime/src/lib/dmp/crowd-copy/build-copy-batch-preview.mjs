function truncateText(value, max = 48) {
  const text = String(value || "").trim().replace(/\s+/g, " ");
  if (!text) return "";
  if (text.length <= max) return text;
  return text.slice(0, max - 1) + "…";
}

export function buildCopyBatchPreview({
  crowdCopyResult,
  parsedTemplate,
  executableRows = null,
  blockedRows = null,
}) {
  const crowd = crowdCopyResult?.crowd || {};
  const validRows = Array.isArray(parsedTemplate?.validRows) ? parsedTemplate.validRows : [];
  const allRows = Array.isArray(parsedTemplate?.rows) ? parsedTemplate.rows : [];

  return {
    sourceCrowdId: crowd.crowdId || null,
    sourceCrowdName: crowd.crowdName || null,
    totalDataRows: parsedTemplate?.totalDataRows || 0,
    filledRows: parsedTemplate?.filledRows || 0,
    validRowCount: validRows.length,
    invalidRowCount: (parsedTemplate?.totalDataRows || 0) - validRows.length,
    executableRowCount: Array.isArray(executableRows) ? executableRows.length : null,
    blockedExecutionRowCount: Array.isArray(blockedRows) ? blockedRows.length : null,
    previewRows: validRows.slice(0, 8).map((row) => ({
      rowNumber: row.rowNumber,
      crowdName: row.crowdName || row.targetCrowdName || "",
      changedFieldCount: (row.changedFields || []).filter((f) => f.changed).length,
      changedSummary: (row.changedFields || [])
        .filter((f) => f.changed)
        .slice(0, 3)
        .map((f) => `${f.label}: ${truncateText(f.newValue)}`),
    })),
    blockedRows: Array.isArray(blockedRows)
      ? blockedRows.slice(0, 6).map((row) => ({
          rowNumber: row.rowNumber,
          crowdName: row.targetCrowdName || row.crowdName || "",
          issues: row.issues,
        }))
      : [],
  };
}
