import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { connectOverCdpWithLocalProxyBypass, loadPlaywright } from "../src/lib/dmp/capture/playwright-loader.mjs";

const DEFAULT_OUTPUT_FILE = path.resolve("reports/tag-analysis/category-interaction-debug.json");

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const value = argv[index + 1] && !argv[index + 1].startsWith("--")
      ? argv[++index]
      : "true";
    args[key] = value;
  }
  return args;
}

async function installRequestInterceptor(page) {
  await page.evaluate(() => {
    if (window.__codexCategoryDebugInstalled) {
      window.__codexCapturedRequests = [];
      return;
    }

    const toText = (value) => {
      if (value === undefined || value === null) return null;
      if (typeof value === "string") return value;
      try {
        return JSON.stringify(value);
      } catch {
        return String(value);
      }
    };

    window.__codexCapturedRequests = [];

    const pushRecord = (record) => {
      try {
        window.__codexCapturedRequests.push({
          capturedAt: new Date().toISOString(),
          ...record,
        });
      } catch {
        // Ignore capture errors in page context.
      }
    };

    const originalFetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const [input, init] = args;
      const url = typeof input === "string" ? input : input?.url || "";
      const method = init?.method || (typeof input === "object" && input?.method) || "GET";
      const body = init?.body || null;
      const response = await originalFetch(...args);
      if (url.includes("/api_2/analysis/tag/") || url.includes("/api_2/category/tags")) {
        const clone = response.clone();
        let responseText = null;
        try {
          responseText = await clone.text();
        } catch {
          responseText = null;
        }
        pushRecord({
          source: "fetch",
          url,
          method,
          requestBody: toText(body),
          responseText,
          status: response.status,
        });
      }
      return response;
    };

    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSend = XMLHttpRequest.prototype.send;
    const originalSetRequestHeader = XMLHttpRequest.prototype.setRequestHeader;

    XMLHttpRequest.prototype.open = function patchedOpen(method, url, ...rest) {
      this.__codexMeta = {
        method,
        url,
        headers: {},
      };
      return originalOpen.call(this, method, url, ...rest);
    };

    XMLHttpRequest.prototype.setRequestHeader = function patchedSetRequestHeader(name, value) {
      if (this.__codexMeta) {
        this.__codexMeta.headers[name] = value;
      }
      return originalSetRequestHeader.call(this, name, value);
    };

    XMLHttpRequest.prototype.send = function patchedSend(body) {
      const meta = this.__codexMeta || {};
      const url = meta.url || "";

      if (url.includes("/api_2/analysis/tag/") || url.includes("/api_2/category/tags")) {
        this.addEventListener("loadend", function onLoadEnd() {
          pushRecord({
            source: "xhr",
            url,
            method: meta.method || "GET",
            headers: meta.headers || {},
            requestBody: toText(body),
            responseText: typeof this.responseText === "string" ? this.responseText : null,
            status: this.status,
          });
        }, { once: true });
      }

      return originalSend.call(this, body);
    };

    window.__codexCategoryDebugInstalled = true;
  });
}

async function getTabDescriptors(page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('div[mxv="tabs,currentTab"] a'))
      .map((node, index) => ({
        index,
        name: node.textContent?.trim() || "",
        className: node.className || "",
      }))
      .filter((item) => item.name),
  );
}

async function clickTabByName(page, tabName) {
  const descriptors = await getTabDescriptors(page);
  const match = descriptors.find((item) => item.name === tabName);
  if (!match) return false;

  const locator = page.locator('div[mxv="tabs,currentTab"] a').nth(match.index);
  await locator.click({ force: true }).catch(async () => {
    await page.evaluate((payload) => {
      const tabs = Array.from(document.querySelectorAll('div[mxv="tabs,currentTab"] a'));
      const node = tabs[payload.index] || tabs.find((item) => item.textContent?.trim() === payload.name);
      node?.click();
    }, { index: match.index, name: tabName });
  });
  await page.waitForTimeout(1800);
  return true;
}

async function collectPageDebugInfo(page) {
  return page.evaluate(() => {
    const buttonTexts = Array.from(document.querySelectorAll("button"))
      .map((node) => node.textContent?.trim())
      .filter(Boolean);
    const folderText = Array.from(document.querySelectorAll("body *"))
      .map((node) => node.textContent?.trim())
      .find((text) => /^标签夹\s*\d+/.test(text || ""));
    return {
      title: document.title,
      url: location.href,
      buttonTexts,
      folderText: folderText || null,
      canvasCount: document.querySelectorAll("canvas").length,
    };
  });
}

async function findCategoryChartTargets(page) {
  return page.evaluate(() => {
    return Array.from(document.querySelectorAll("canvas"))
      .map((canvas, index) => {
        const rect = canvas.getBoundingClientRect();
        const parent = canvas.parentElement;
        return {
          index,
          width: rect.width,
          height: rect.height,
          top: rect.top,
          left: rect.left,
          className: canvas.className || "",
          parentClassName: parent?.className || "",
          parentText: (parent?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120),
        };
      })
      .filter((item) => item.width > 200 && item.height > 120)
      .sort((left, right) => (right.width * right.height) - (left.width * left.height));
  });
}

async function getCapturedRequests(page) {
  return page.evaluate(() => window.__codexCapturedRequests || []);
}

async function collectChartSummaries(page) {
  return page.evaluate(() => {
    const charts = [];
    const echartsGlobal = window.echarts;
    if (!echartsGlobal?.getInstanceByDom) return charts;

    for (const [index, canvas] of Array.from(document.querySelectorAll("canvas")).entries()) {
      const dom = canvas.parentElement || canvas;
      const instance = echartsGlobal.getInstanceByDom(dom) || echartsGlobal.getInstanceByDom(canvas);
      if (!instance) continue;
      const option = instance.getOption?.() || {};
      charts.push({
        index,
        title: option?.title?.[0]?.text || "",
        seriesTypes: (option?.series || []).map((item) => item?.type).filter(Boolean),
        dataSizes: (option?.series || []).map((item) => Array.isArray(item?.data) ? item.data.length : 0),
      });
    }

    return charts;
  });
}

async function clickCategoryChart(page) {
  const targets = await findCategoryChartTargets(page);
  if (!targets.length) {
    return {
      clicked: false,
      reason: "no_canvas_target",
    };
  }

  const attempts = [];
  const xFractions = [0.18, 0.32, 0.46, 0.6, 0.74];
  const yFractions = [0.28, 0.42, 0.56, 0.7];

  for (const target of targets.slice(0, 3)) {
    for (const xFraction of xFractions) {
      for (const yFraction of yFractions) {
        const x = target.left + Math.max(target.width * xFraction, 24);
        const y = target.top + Math.max(target.height * yFraction, 24);
        await page.mouse.click(x, y);
        await page.waitForTimeout(900);
        const capturedRequests = await getCapturedRequests(page);
        const pageInfo = await collectPageDebugInfo(page);
        const attempt = {
          target,
          point: { x, y, xFraction, yFraction },
          capturedRequestCount: capturedRequests.length,
          buttonTexts: pageInfo.buttonTexts,
          folderText: pageInfo.folderText,
        };
        attempts.push(attempt);
        if (capturedRequests.length > 0) {
          return {
            clicked: true,
            attempts,
            matchedAttempt: attempt,
          };
        }
      }
    }
  }

  return {
    clicked: false,
    reason: "no_request_triggered",
    attempts,
  };
}

async function clickUpdateButton(page) {
  const labels = ["更新洞察方案", "保存洞察方案"];
  let button = null;

  for (const label of labels) {
    const candidate = page.locator("button", { hasText: label }).first();
    if (await candidate.count()) {
      button = candidate;
      break;
    }
  }

  if (!button) {
    return {
      clicked: false,
      reason: "button_not_found",
    };
  }

  await button.click({ force: true }).catch(async () => {
    await page.evaluate(() => {
      const node = Array.from(document.querySelectorAll("button"))
        .find((item) => item.textContent?.includes("更新洞察方案"));
      node?.click();
    });
  });
  await page.waitForTimeout(1800);

  return {
    clicked: true,
  };
}

async function chooseExistingPage(browser, pageUrlContains = "", pageIndex = null) {
  const pages = browser.contexts().flatMap((context) => context.pages());
  const pageSummaries = [];

  for (const [index, page] of pages.entries()) {
    const url = page.url();
    const title = await page.title().catch(() => "");
    pageSummaries.push({ index, url, title });
  }

  if (pageIndex !== null) {
    const selected = pages[pageIndex];
    if (!selected) {
      throw new Error(`Invalid pageIndex ${pageIndex}. Candidates: ${JSON.stringify(pageSummaries)}`);
    }
    return {
      page: selected,
      pageSummaries,
    };
  }

  const preferredMatchers = [
    (page) => page.url().includes(pageUrlContains),
    (page) => page.url().includes("dmp.taobao.com/index_new.html#!/insight-new/perspective?crowdId="),
    (page) => page.url().includes("dmp.taobao.com/index_new.html#!/insight-new/perspective"),
    (page) => page.url().includes("dmp.taobao.com"),
  ].filter((matcher, index) => index === 0 ? pageUrlContains : true);

  for (const matcher of preferredMatchers) {
    const match = pages.find((page) => {
      try {
        return matcher(page);
      } catch {
        return false;
      }
    });
    if (match) {
      return {
        page: match,
        pageSummaries,
      };
    }
  }

  throw new Error(`No matching Chrome tab found. Candidates: ${JSON.stringify(pageSummaries)}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cdpUrl = args["cdp-url"] || "http://127.0.0.1:9222";
  const outputFile = path.resolve(args["output-file"] || DEFAULT_OUTPUT_FILE);
  const pageUrlContains = args["page-url-contains"] || "";
  const pageIndex = args["page-index"] !== undefined ? Number(args["page-index"]) : null;
  const tabName = args["tab-name"] || "";
  const screenshotFile = path.resolve(
    args["screenshot-file"] || "reports/tag-analysis/category-interaction-debug.png",
  );

  const { chromium } = await loadPlaywright();
  const browser = await connectOverCdpWithLocalProxyBypass(chromium, cdpUrl);

  const result = await (async () => {
    const { page, pageSummaries } = await chooseExistingPage(browser, pageUrlContains, pageIndex);
    const browserSideEvents = [];
    const onRequest = (request) => {
      const url = request.url();
      if (!url.includes("dmp.taobao.com")) return;
      browserSideEvents.push({
        source: "playwright_request",
        method: request.method(),
        resourceType: request.resourceType(),
        url,
        postData: request.postData() || null,
      });
    };
    const onResponse = async (response) => {
      const url = response.url();
      if (!url.includes("dmp.taobao.com")) return;
      browserSideEvents.push({
        source: "playwright_response",
        status: response.status(),
        url,
      });
    };
    page.on("request", onRequest);
    page.on("response", onResponse);
    await page.bringToFront().catch(() => {});
    await page.waitForLoadState("domcontentloaded").catch(() => {});
    await page.waitForTimeout(2000);
    const initialTabs = await getTabDescriptors(page);
    if (tabName) {
      await clickTabByName(page, tabName);
    }
    await installRequestInterceptor(page);
    await mkdir(path.dirname(screenshotFile), { recursive: true });
    await page.screenshot({ path: screenshotFile, fullPage: true });

    const before = await collectPageDebugInfo(page);
    const chartSummaries = await collectChartSummaries(page);
    const chartTargets = await findCategoryChartTargets(page);
    const categoryClick = await clickCategoryChart(page);
    const afterClick = await collectPageDebugInfo(page);
    const updateClick = await clickUpdateButton(page);
    const afterUpdate = await collectPageDebugInfo(page);
    const capturedRequests = await page.evaluate(() => window.__codexCapturedRequests || []);

    return {
      pageSummaries,
      selectedPageUrl: page.url(),
      screenshotFile,
      initialTabs,
      before,
      chartSummaries,
      chartTargets,
      categoryClick,
      afterClick,
      updateClick,
      afterUpdate,
      browserSideEventCount: browserSideEvents.length,
      browserSideEvents,
      capturedRequestCount: capturedRequests.length,
      capturedRequests,
    };
  })();

  await mkdir(path.dirname(outputFile), { recursive: true });
  await writeFile(outputFile, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ outputFile, capturedRequestCount: result.capturedRequestCount }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
