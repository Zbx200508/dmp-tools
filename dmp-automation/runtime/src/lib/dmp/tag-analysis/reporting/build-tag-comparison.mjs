function summarizeTopOptions(rows, limit = 5) {
  return rows
    .slice()
    .sort((left, right) => (Number(right.optionNum || 0) - Number(left.optionNum || 0)))
    .slice(0, limit)
    .map((row) => `${row.optionName}(${row.optionNum ?? ""})`)
    .join(" | ");
}

export function buildTagComparisonRows(detailRows) {
  const groups = new Map();

  for (const row of detailRows || []) {
    const key = [
      row.crowdId,
      row.crowdName,
      row.tabName,
      row.tagId,
      row.tagName,
      row.filterSummary,
    ].join("||");
    const bucket = groups.get(key) || [];
    bucket.push(row);
    groups.set(key, bucket);
  }

  return [...groups.entries()].map(([key, rows]) => {
    const [crowdId, crowdName, tabName, tagId, tagName, filterSummary] = key.split("||");
    const optionCount = rows.filter((row) => row.optionName).length;
    const optionNumTotal = rows.reduce((sum, row) => sum + Number(row.optionNum || 0), 0);
    const maxRate = rows.reduce((max, row) => Math.max(max, Number(row.rate || 0)), 0);

    return {
      crowdId,
      crowdName,
      tabName,
      tagId,
      tagName,
      optionCount,
      optionNumTotal,
      maxRate,
      hasDrilldownOption: rows.some((row) => row.isHaveSubOption),
      topOptions: summarizeTopOptions(rows),
      filterSummary,
    };
  });
}
