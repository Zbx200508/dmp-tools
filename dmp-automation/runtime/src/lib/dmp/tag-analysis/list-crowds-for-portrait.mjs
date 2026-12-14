import { withDmpBrowserSession } from "../execution/dmp-browser-session.mjs";
import { fetchAllCrowds } from "../execution/fetch-crowd-list.mjs";

const DEFAULT_LIMIT = 50;

// 不做"是否支持画像透视"的资格过滤——DMP人群包列表接口本身不返回覆盖人数，
// extra.isEnableAnalysis是否存在/准确未经真实数据验证过，过滤逻辑一旦判断错
// 会导致列表漏掉本来能用的包。直接列出前N条，能不能透视交给后续实际抓取时
// 用已经验证过的规则(detectUnsupportedInsightMessage)去判断，失败的在结果
// 汇报里说明，不在列表阶段猜测。
export async function listCrowdsForPortrait({ cdpUrl, limit = DEFAULT_LIMIT }) {
  return withDmpBrowserSession({
    cdpUrl,
    task: async ({ buildApiUrl, fetchJson }) => {
      const crowds = await fetchAllCrowds({
        buildApiUrl,
        fetchJson,
        maxPages: 1,
        pageSize: limit,
      });
      return crowds
        .slice(0, limit)
        .map((entry) => ({
          crowdId: entry?.crowdId ? String(entry.crowdId) : null,
          crowdName: entry?.crowdName || null,
        }))
        .filter((item) => item.crowdId);
    },
  });
}
