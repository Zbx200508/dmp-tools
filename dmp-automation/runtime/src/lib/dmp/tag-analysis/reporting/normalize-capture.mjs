function toNumberOrNull(value) {
  if (value === undefined || value === null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function stringify(value) {
  return value === undefined || value === null ? "" : String(value);
}

function extractChartRows(response) {
  return [
    ...(Array.isArray(response?.data?.chartDataFull) ? response.data.chartDataFull : []),
    ...(Array.isArray(response?.data?.chartData) ? response.data.chartData : []),
  ];
}

function buildTagTabMap(tagGroupsByTab) {
  const map = new Map();
  for (const [tabName, tags] of Object.entries(tagGroupsByTab || {})) {
    for (const tag of tags || []) {
      const tagId = stringify(tag?.id).trim();
      if (!tagId) continue;
      if (!map.has(tagId)) {
        map.set(tagId, tabName);
      }
    }
  }
  return map;
}

function summarizeMultiGroupOptions(multiGroupOptions) {
  const groups = Array.isArray(multiGroupOptions) ? multiGroupOptions : [];
  return groups
    .map((group) => {
      const groupName = group?.groupName || group?.tagName || group?.optionGroupId || "UNKNOWN_GROUP";
      const names = stringify(group?.names).trim();
      const values = stringify(group?.values).trim();
      if (names) return `${groupName}:${names}`;
      if (values) return `${groupName}:${values}`;
      return `${groupName}:ALL`;
    })
    .join(" | ");
}

function pickReportEntries(entries, captureCrowdId) {
  const list = Array.isArray(entries) ? entries : [];
  const targetCrowdId = stringify(captureCrowdId).trim();
  if (!targetCrowdId) return list;

  return list.filter(
    (entry) => stringify(entry?.request?.bodyJson?.crowdId).trim() === targetCrowdId,
  );
}

export function normalizeCaptureRows(capture, captureIndex = 0) {
  const tagTabMap = buildTagTabMap(capture?.tagGroupsByTab || {});
  const rows = [];
  const captures = capture?.tagAnalysisByTagId || {};

  for (const [tagId, entries] of Object.entries(captures)) {
    const reportEntries = pickReportEntries(entries, capture?.crowdId);

    for (const [entryIndex, entry] of reportEntries.entries()) {
      const requestBody = entry?.request?.bodyJson || {};
      const chartRows = extractChartRows(entry?.response);
      const tagNameFromResponse =
        chartRows.find((item) => item?.tagName)?.tagName ||
        stringify(entry?.request?.bodyJson?.multiGroupOptions?.[0]?.tagName) ||
        "";
      const tabName = tagTabMap.get(String(tagId)) || "";
      const filterSummary = summarizeMultiGroupOptions(requestBody?.multiGroupOptions);

      if (chartRows.length === 0) {
        rows.push({
          captureIndex,
          crowdId: stringify(capture?.crowdId),
          crowdName: capture?.crowdName || capture?.expectedCrowdName || "",
          crowdCount: toNumberOrNull(capture?.crowdCount),
          tabName,
          tagId: stringify(tagId),
          tagName: tagNameFromResponse,
          entryIndex,
          optionName: "",
          optionValue: "",
          optionNum: null,
          rate: null,
          ctrIndex: "",
          ppcIndex: "",
          isHaveSubOption: false,
          filterSummary,
          rowScope: stringify(requestBody?.crowdId).trim() === stringify(capture?.crowdId).trim()
            ? "analysis_crowd"
            : "fallback_or_compare",
        });
        continue;
      }

      for (const chartRow of chartRows) {
        rows.push({
          captureIndex,
          crowdId: stringify(capture?.crowdId),
          crowdName: capture?.crowdName || capture?.expectedCrowdName || "",
          crowdCount: toNumberOrNull(capture?.crowdCount),
          tabName,
          tagId: stringify(chartRow?.tagId || tagId),
          tagName: chartRow?.tagName || tagNameFromResponse,
          entryIndex,
          optionName: chartRow?.optionName || "",
          optionValue: stringify(chartRow?.optionValue),
          optionNum: toNumberOrNull(chartRow?.optionNum),
          rate: toNumberOrNull(chartRow?.rate),
          ctrIndex: chartRow?.ctrIndex || "",
          ppcIndex: chartRow?.ppcIndex || "",
          isHaveSubOption: String(chartRow?.isHaveSubOption || "").toLowerCase() === "true",
          filterSummary,
          rowScope: stringify(requestBody?.crowdId).trim() === stringify(capture?.crowdId).trim()
            ? "analysis_crowd"
            : "fallback_or_compare",
        });
      }
    }
  }

  return rows;
}

export function normalizeTagAnalysisReport(reportPayload) {
  const execution = reportPayload?.execution || {};
  const captures = Array.isArray(execution?.captures) ? execution.captures : [];
  const detailRows = captures.flatMap((capture, index) => normalizeCaptureRows(capture, index));

  return {
    captures,
    detailRows,
    resolution: execution?.resolution || null,
  };
}
