import { connectOverCdpWithLocalProxyBypass, loadPlaywright } from "../capture/playwright-loader.mjs";

const DEFAULT_SOURCE_URL = "https://dmp.taobao.com/index_new.html#!/crowds-new/create";

function parseRequestTokens(requestUrl) {
  try {
    const url = new URL(requestUrl);
    if (url.hostname !== "dmp.taobao.com") return null;
    if (!url.pathname.startsWith("/api_2/")) return null;
    const tbToken = url.searchParams.get("_tb_token_");
    const csrf = url.searchParams.get("_csrf");
    const csrfId = url.searchParams.get("csrfId");
    if (!tbToken || !csrf || !csrfId) return null;
    return {
      origin: url.origin,
      tbToken,
      csrf,
      csrfId,
    };
  } catch {
    return null;
  }
}

function buildReferer(page) {
  try {
    const currentUrl = new URL(page.url() || DEFAULT_SOURCE_URL);
    currentUrl.hash = "";
    currentUrl.search = "";
    return currentUrl.toString();
  } catch {
    return "https://dmp.taobao.com/index_new.html";
  }
}

async function choosePage(browser, sourceUrl) {
  const normalizedSource = String(sourceUrl || "");
  for (const context of browser.contexts()) {
    for (const page of context.pages()) {
      const url = page.url();
      if (sourceUrl && url.includes(sourceUrl)) return page;
      if (normalizedSource.includes("#!/compete/compete-situation") && url.includes("#!/compete/compete-situation")) {
        return page;
      }
      if (normalizedSource.includes("#!/crowds-new/create") && url.includes("#!/crowds-new/create")) {
        return page;
      }
      if (url.includes("dmp.taobao.com")) return page;
    }
  }

  const [firstContext] = browser.contexts();
  if (!firstContext) {
    throw new Error("No browser context available after CDP connect");
  }

  const page = await firstContext.newPage();
  await page.setViewportSize({ width: 1920, height: 1080 }).catch(() => {});
  await page.goto(sourceUrl || DEFAULT_SOURCE_URL, { waitUntil: "domcontentloaded" });
  return page;
}

/** 从 DMP 页面的 localStorage 自动提取当前账号的广告主 ID */
async function detectDmpShopId(page) {
  try {
    const shopId = await page.evaluate(() => {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        const m = key?.match(/shop-insight_(\d+)/);
        if (m) return m[1];
      }
      return null;
    });
    return shopId;
  } catch {
    return null;
  }
}

function buildApiUrl(pathname, runtimeTokens, extraParams = {}) {
  const url = new URL(pathname, runtimeTokens.origin);
  url.searchParams.set("bizCode", "dmp");
  url.searchParams.set("_tb_token_", runtimeTokens.tbToken);
  url.searchParams.set("_csrf", runtimeTokens.csrf);
  url.searchParams.set("csrfId", runtimeTokens.csrfId);

  for (const [key, value] of Object.entries(extraParams || {})) {
    if (value === undefined || value === null) continue;
    url.searchParams.set(key, String(value));
  }

  return url.toString();
}

// socket hang up / ECONNRESET 之类的连接层瞬时错误，跟请求内容无关，
// 大概率是短时间内连续发大量请求把DMP连接打断了(实测批量建包刚跑完
// 紧接着发起画像分析的人群包列表查询，第一个请求就socket hang up)。
// 单纯重试通常就能过，不需要用户重新跑一遍整个流程。
function isTransientNetworkError(error) {
  const message = String(error?.message || "");
  return /socket hang up|ECONNRESET|ECONNREFUSED|ETIMEDOUT|network error|net::ERR_/i.test(message);
}

async function withNetworkRetry(fn, { attempts = 3, delayMs = 1500 } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !isTransientNetworkError(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
    }
  }
  throw lastError;
}

async function fetchJsonInPage(page, { url, method = "GET", body = null }) {
  const headers = {
    accept: "application/json, text/javascript, */*; q=0.01",
    referer: buildReferer(page),
    "x-requested-with": "XMLHttpRequest",
  };
  if (body !== null) {
    headers["content-type"] = "application/json";
  }

  const response = await withNetworkRetry(() =>
    page.context().request.fetch(url, {
      method,
      headers,
      timeout: 120000,
      data: body !== null ? JSON.stringify(body) : undefined,
    }),
    { attempts: method === "GET" ? 3 : 1 });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }

  const result = {
    status: response.status(),
    ok: response.ok(),
    text,
    json,
  };

  if (!result.ok) {
    throw new Error(`HTTP ${result.status} for ${method} ${url}: ${result.text.slice(0, 500)}`);
  }

  if (!result.json) {
    throw new Error(`Expected JSON from ${method} ${url}: ${result.text.slice(0, 500)}`);
  }

  return result.json;
}

async function fetchJsonViaWindow(page, { url, method = "GET", body = null }) {
  const result = await withNetworkRetry(() =>
    page.evaluate(async ({ requestUrl, requestMethod, requestBody }) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 120000);
      const headers = {
        accept: "application/json, text/javascript, */*; q=0.01",
        "x-requested-with": "XMLHttpRequest",
      };
      if (requestBody !== null) {
        headers["content-type"] = "application/json";
      }

      try {
        const response = await fetch(requestUrl, {
          method: requestMethod,
          headers,
          credentials: "include",
          body: requestBody !== null ? JSON.stringify(requestBody) : undefined,
          signal: controller.signal,
        });
        const text = await response.text();
        return {
          status: response.status,
          ok: response.ok,
          text,
        };
      } finally {
        clearTimeout(timer);
      }
    }, {
      requestUrl: url,
      requestMethod: method,
      requestBody: body,
    }),
    { attempts: method === "GET" ? 3 : 1 });

  let json = null;
  try {
    json = JSON.parse(result.text);
  } catch {
    json = null;
  }

  if (!result.ok) {
    throw new Error(`HTTP ${result.status} for ${method} ${url}: ${result.text.slice(0, 500)}`);
  }

  if (!json) {
    throw new Error(`Expected JSON from ${method} ${url}: ${result.text.slice(0, 500)}`);
  }

  return json;
}

function buildPageRuntime(page, runtimeTokens) {
  return {
    page,
    runtimeTokens,
    buildApiUrl: (pathname, extraParams) => buildApiUrl(pathname, runtimeTokens, extraParams),
    fetchJson: (args) => fetchJsonInPage(page, args),
    fetchJsonViaPage: (args) => fetchJsonViaWindow(page, args),
  };
}

export async function withDmpBrowserSession({
  cdpUrl,
  sourceUrl = DEFAULT_SOURCE_URL,
  bootstrapRuntimeTokens = true,
  preserveCurrentPage = false,
  task,
}) {
  const { chromium } = await loadPlaywright();
  const browser = await connectOverCdpWithLocalProxyBypass(chromium, cdpUrl);

  try {
    const page = await choosePage(browser, sourceUrl);
    page.setDefaultTimeout(10000);
    page.setDefaultNavigationTimeout(30000);
    let runtimeTokens = null;

    if (bootstrapRuntimeTokens) {
      runtimeTokens = await new Promise(async (resolve, reject) => {
        const timeout = setTimeout(() => {
          page.off("request", onRequest);
          reject(new Error("Timed out extracting runtime DMP tokens from browser session"));
        }, 15000);

        const onRequest = (request) => {
          const tokens = parseRequestTokens(request.url());
          if (!tokens) return;
          clearTimeout(timeout);
          page.off("request", onRequest);
          resolve(tokens);
        };

        page.on("request", onRequest);
        try {
          if (!preserveCurrentPage) {
            await page.goto(sourceUrl, { waitUntil: "domcontentloaded" });
            await page.reload({ waitUntil: "domcontentloaded" });
          }
        } catch (error) {
          clearTimeout(timeout);
          page.off("request", onRequest);
          reject(error);
        }
      });
      await page.waitForLoadState("domcontentloaded").catch(() => {});
    } else if (!preserveCurrentPage) {
      await page.goto(sourceUrl, { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("domcontentloaded").catch(() => {});
    }

    const primaryRuntime = buildPageRuntime(page, runtimeTokens);
    return await task({
      ...primaryRuntime,
      createWorkerRuntime: async () => {
        const workerPage = await page.context().newPage();
        // 强制设宽屏视口：窗口太小会触发 DMP 响应式布局，弹窗组件结构变化导致选择器失效
        await workerPage.setViewportSize({ width: 1920, height: 1080 }).catch(() => {});
        return {
          ...buildPageRuntime(workerPage, runtimeTokens),
          close: async () => {
            await workerPage.close().catch(() => {});
          },
        };
      },
    });
  } finally {
    // For a connectOverCDP client close() disconnects this connection and leaves
    // the user's externally launched Chrome running.
    await browser.close().catch(() => {});
  }
}
