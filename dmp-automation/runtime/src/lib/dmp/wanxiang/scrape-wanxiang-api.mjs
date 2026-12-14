import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { withWanxiangBrowserSession } from "./wanxiang-browser-session.mjs";

const CACHE_DIR = path.resolve("state/lark-bot");
const CACHE_FILE = path.join(CACHE_DIR, "wanxiang-crowd-cache.json");

async function loadCache() {
  try {
    const raw = await readFile(CACHE_FILE, "utf8");
    return JSON.parse(raw);
  } catch {
    return {}; // { "shopId_value": { "entries": { "crowdId": [ {..., _ts: Date} ] } } }
  }
}

async function saveCache(cache) {
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(CACHE_FILE, JSON.stringify(cache, null, 2), "utf8");
}

function getCacheStore(cache, shopId) {
  const key = String(shopId || "unknown");
  if (!cache[key]) cache[key] = { entries: {} };
  return cache[key];
}

/**
 * 从万相平台获取当前账号下所有"投放中/暂停"的计划列表。
 * 返回 { campaignId, campaignName, displayStatus } 数组。
 */
export async function fetchWanxiangCampaignList({ cdpUrl }) {
  return withWanxiangBrowserSession({
    cdpUrl,
    task: async ({ fetchJson, buildApiUrl }) => {
      const result = await fetchJson({
        url: buildApiUrl("/campaign/findList.json", { pageSource: "simplifyQueryList" }),
        method: "POST",
        body: {
          statusList: ["start", "pause"],
          bizCode: "onebpDisplay",
          pageSource: "simplifyQueryList",
        },
      });

      const list = result?.data?.list || [];
      return list.map((item) => ({
        campaignId: String(item?.campaignId || ""),
        campaignName: item?.campaignName || item?.name || `计划_${item?.campaignId || "?"}`,
        displayStatus: item?.displayStatus || item?.status || "unknown",
      }));
    },
  });
}

/**
 * 获取指定计划下关联的 DMP 人群包列表。
 */
export async function fetchWanxiangCampaignCrowds({ cdpUrl, campaignIdList }) {
  return withWanxiangBrowserSession({
    cdpUrl,
    task: async ({ fetchJson, buildApiUrl }) => {
      const allCrowds = [];
      const pageSize = 50;
      let offset = 0;
      let total = 0;

      do {
        const result = await fetchJson({
          url: buildApiUrl("/crowd/horizontal/findPage.json"),
          method: "POST",
          body: {
            offset,
            pageSize,
            campaignIdList: campaignIdList.map(String),
            bizCode: "onebpDisplay",
          },
        });

        const data = result?.data || {};
        const list = data.list || [];
        total = data.count || 0;
        offset += list.length;

        for (const item of list) {
          const dmpCrowdId =
            item?.crowd?.subCrowdList?.[0]?.subcrowdValue || "";
          allCrowds.push({
            wanxiangCrowdId: String(item?.crowdId || ""),
            dmpCrowdId: String(dmpCrowdId),
            crowdName: item?.crowd?.crowdName || item?.crowd?.subCrowdList?.[0]?.subcrowdName || "",
            campaignId: String(item?.campaignId || ""),
            labelName: item?.crowd?.label?.labelName || "",
          });
        }
      } while (offset < total);

      return allCrowds;
    },
  });
}

/**
 * 根据 DMP 人群包 ID 查找该包参与了哪些万相投放计划。
 * 先在本地缓存查，命中直接返回。未命中则遍历计划，找到后写入缓存。
 * @param dmpCrowdId - DMP 人群包 ID，如 "53365553"
 * @param cdpUrl - Chrome CDP 地址
 * @param onProgress - 可选进度回调 ({ scanned, total, campaignName })
 * @returns [{ campaignId, campaignName, crowdName, wanxiangCrowdId }] 数组
 */
export async function findWanxiangPlansByCrowdId({ dmpCrowdId, cdpUrl, onProgress }) {
  const id = String(dmpCrowdId || "").trim();
  if (!id) return [];

  // 1. 获取当前账号标识
  let shopId = "unknown";

  // 2. 查本地缓存（按 shopId 分片，24h 过期）
  const cache = await loadCache();

  // 3. 遍历计划，找到即止（同时拿到 shopId）
  return withWanxiangBrowserSession({
    cdpUrl,
    task: async ({ fetchJson, buildApiUrl }) => {
      // 获取全部计划
      const plansResult = await fetchJson({
        url: buildApiUrl("/campaign/findList.json", { pageSource: "simplifyQueryList" }),
        method: "POST",
        body: { statusList: ["start", "pause"], bizCode: "onebpDisplay", pageSource: "simplifyQueryList" },
      });
      const plans = plansResult?.data?.list || [];

      // 从第一个计划的返回中尝试提取 shopId（或从 plans 里的 campaign 属性）
      const total = plans.length;

      // 先决定 shopId — 用 findList 响应里的隐式账号信息，或者第一个 campaign 的属性
      // 万相 API 不显式返回 shopId，改用 stateDir 隔离（每个 bot 实例有独立 state/ 目录）
      const store = getCacheStore(cache, "default"); // shopId 由 state/lark-bot 目录隔离

      // 查缓存 — 永久有效
      const list = store.entries[id];
      if (list?.length && list.some(e => e.campaignId)) return list;

      // 逐个计划查人群——每个计划的所有 DMP 人群全部写入缓存，
      // 找到目标 ID 立即停止，不继续全量遍历
      const matched = [];
      for (let i = 0; i < total; i++) {
        const plan = plans[i];
        const campaignId = String(plan?.campaignId || "");
        const campaignName = plan?.campaignName || plan?.name || `计划_${campaignId}`;

        try {
          const crowdResult = await fetchJson({
            url: buildApiUrl("/crowd/horizontal/findPage.json"),
            method: "POST",
            body: { offset: 0, pageSize: 50, campaignIdList: [campaignId], bizCode: "onebpDisplay" },
          });

          const crowds = crowdResult?.data?.list || [];

          // 该计划下的全部 DMP 人群都写入缓存（增量积累，不只是目标 ID）
          for (const crowd of crowds) {
            const foundDmpId = crowd?.crowd?.subCrowdList?.[0]?.subcrowdValue || "";
            if (!foundDmpId) continue;

            const entry = {
              campaignId,
              campaignName,
              crowdName: crowd?.crowd?.crowdName || crowd?.crowd?.subCrowdList?.[0]?.subcrowdName || "",
              wanxiangCrowdId: String(crowd?.crowdId || ""),
              _ts: Date.now(),
            };

            // 相同 crowdId 的多条去重：用 campaignId 区分
            const existing = store.entries[foundDmpId] || [];
            if (!existing.some(e => e.campaignId === campaignId)) {
              existing.push(entry);
            }
            store.entries[foundDmpId] = existing;

            // 目标 ID 命中 → 收集
            if (String(foundDmpId) === id) {
              matched.push(entry);
            }
          }

          // 每扫完一个计划就写一次缓存（防止中途中断丢失）
          await saveCache(cache);

          // 找到了目标 → 立即停止，不继续扫剩余计划
          if (matched.length > 0) {
            return matched;
          }
        } catch (e) {
          // 单个计划查不到人群，继续下一个
        }
      }

      // 扫完所有计划都没找到 → 不缓存（下次重扫）
      await saveCache(cache);
      return matched;
    },
  });
}
