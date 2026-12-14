import { withDmpBrowserSession } from "../execution/dmp-browser-session.mjs";
import { findSourceCrowdInListPayload } from "./normalize-source-crowd-from-list.mjs";
import { extractReplacementSlotsFromCrowd } from "./extract-replacement-slots.mjs";
import { loadTagCatalogMap } from "./load-tag-catalog-map.mjs";

const DEFAULT_SOURCE_URL = "https://dmp.taobao.com/index_new.html#!/crowds-new/list";

async function fetchCrowdListPayload({
  buildApiUrl,
  fetchJson,
  pageSize = 100,
  currentPage = 1,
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

export async function readCrowdFromBrowserSession({
  crowdId,
  cdpUrl,
  sourceUrl = DEFAULT_SOURCE_URL,
  maxPages = 8,
  pageSize = 100,
  catalogFile = null,
}) {
  if (!crowdId) {
    throw new Error("Missing required crowdId");
  }

  const catalogMap = await loadTagCatalogMap(catalogFile);

  return withDmpBrowserSession({
    cdpUrl,
    sourceUrl,
    task: async ({ buildApiUrl, fetchJson }) => {
      const scannedPages = [];

      for (let currentPage = 1; currentPage <= maxPages; currentPage += 1) {
        const payload = await fetchCrowdListPayload({
          buildApiUrl,
          fetchJson,
          currentPage,
          pageSize,
        });
        const found = findSourceCrowdInListPayload(payload, crowdId);
        scannedPages.push({
          currentPage,
          pageSize,
          returnedCount: Array.isArray(payload?.data?.list) ? payload.data.list.length : 0,
        });

        if (found) {
          return {
            status: "found",
            source: "crowd_list_api",
            crowd: found,
            replacementSlots: extractReplacementSlotsFromCrowd(found, { catalogMap }),
            scannedPages,
          };
        }

        const totalPages = Number(payload?.data?.pager?.pageNum || 1);
        if (currentPage >= totalPages) break;
      }

      return {
        status: "not_found",
        source: "crowd_list_api",
        crowdId: String(crowdId),
        scannedPages,
      };
    },
  });
}
