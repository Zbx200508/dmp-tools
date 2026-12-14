export async function fetchCrowdListPage({
  buildApiUrl,
  fetchJson,
  pageSize,
  currentPage,
}) {
  return fetchJson({
    url: buildApiUrl("/api_2/crowd/", {
      pageSize,
      listType: 7,
      currentPage,
    }),
    method: "GET",
  });
}

export async function fetchAllCrowds({
  buildApiUrl,
  fetchJson,
  maxPages = 5,
  pageSize = 200,
}) {
  const allCrowds = [];

  for (let currentPage = 1; currentPage <= maxPages; currentPage += 1) {
    const payload = await fetchCrowdListPage({
      buildApiUrl,
      fetchJson,
      pageSize,
      currentPage,
    });
    const list = Array.isArray(payload?.data?.list) ? payload.data.list : [];
    allCrowds.push(...list);

    const pageNum = Number(payload?.data?.pager?.pageNum || 1);
    if (currentPage >= pageNum || list.length === 0) break;
  }

  return allCrowds;
}
