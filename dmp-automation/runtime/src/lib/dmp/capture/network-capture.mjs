import { appendJsonLine } from "./jsonl-writer.mjs";
import { connectOverCdpWithLocalProxyBypass, loadPlaywright } from "./playwright-loader.mjs";

function sanitizeHeaders(headers) {
  const allowlist = new Set([
    "content-type",
    "accept",
    "x-requested-with",
    "origin",
    "referer",
    "sec-fetch-site",
    "sec-fetch-mode",
    "sec-fetch-dest",
  ]);

  return Object.fromEntries(
    Object.entries(headers || {}).filter(([key]) => allowlist.has(String(key).toLowerCase())),
  );
}

function matchesRequest(url, includePattern) {
  if (!url) return false;
  if (!includePattern) return true;
  return url.includes(includePattern);
}

async function choosePage(browser, sourceUrl) {
  for (const context of browser.contexts()) {
    for (const page of context.pages()) {
      const url = page.url();
      if (sourceUrl && url.includes(sourceUrl)) return page;
      if (url.includes("dmp.taobao.com")) return page;
    }
  }

  const [firstContext] = browser.contexts();
  if (firstContext) {
    const page = await firstContext.newPage();
    if (sourceUrl) {
      await page.goto(sourceUrl, { waitUntil: "domcontentloaded" }).catch(() => {});
    }
    return page;
  }

  throw new Error("No browser context available after CDP connect");
}

function getFramePageUrl(targetPage, requestOrResponse) {
  try {
    const frame = requestOrResponse.frame?.();
    const page = frame?.page?.();
    return page?.url?.() || targetPage?.url?.() || null;
  } catch {
    return targetPage?.url?.() || null;
  }
}

export async function captureNetworkTraffic({
  cdpUrl,
  durationMs,
  sourceUrl,
  requestFile,
  responseFile,
  includePattern,
  reloadPage = false,
}) {
  const { chromium } = await loadPlaywright();
  const browser = await connectOverCdpWithLocalProxyBypass(chromium, cdpUrl);

  try {
    const startedAt = new Date().toISOString();
    let requestCount = 0;
    let responseCount = 0;
    const trackedPages = new WeakSet();
    let focusedPage = await choosePage(browser, sourceUrl);

    const trackPage = (page) => {
      if (!page || trackedPages.has(page)) return;
      trackedPages.add(page);

      page.on("request", async (request) => {
        const url = request.url();
        if (!matchesRequest(url, includePattern)) return;
        requestCount += 1;
        const payload = {
          capturedAt: new Date().toISOString(),
          source: "playwright_cdp",
          kind: "request",
          frameUrl: getFramePageUrl(page, request),
          method: request.method(),
          resourceType: request.resourceType(),
          url,
          headers: sanitizeHeaders(request.headers()),
          postData: request.postData() || null,
        };
        await appendJsonLine(requestFile, payload);
      });

      page.on("response", async (response) => {
        const url = response.url();
        if (!matchesRequest(url, includePattern)) return;
        responseCount += 1;
        let bodyPreview = null;
        let bodyText = null;
        const contentType = response.headers()["content-type"] || "";
        if (contentType.includes("json") || contentType.includes("text")) {
          try {
            const text = await response.text();
            bodyText = text;
            bodyPreview = text.slice(0, 4000);
          } catch {
            bodyPreview = null;
            bodyText = null;
          }
        }
        const payload = {
          capturedAt: new Date().toISOString(),
          source: "playwright_cdp",
          kind: "response",
          frameUrl: getFramePageUrl(page, response),
          url,
          status: response.status(),
          ok: response.ok(),
          headers: sanitizeHeaders(response.headers()),
          bodyPreview,
          bodyText,
        };
        await appendJsonLine(responseFile, payload);
      });
    };

    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        trackPage(page);
      }
      context.on("page", trackPage);
    }

    await focusedPage.bringToFront().catch(() => {});
    if (reloadPage) {
      await focusedPage.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
      await focusedPage.waitForTimeout(1500);
    }
    await focusedPage.waitForTimeout(durationMs);

    return {
      startedAt,
      endedAt: new Date().toISOString(),
      pageUrl: focusedPage.url(),
      requestCount,
      responseCount,
      durationMs,
      reloadPage,
    };
  } finally {
    await browser.close().catch(() => {});
  }
}
