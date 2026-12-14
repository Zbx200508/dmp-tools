import { withDmpBrowserSession } from "../execution/dmp-browser-session.mjs";

function safeParseJson(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function safeParseBody(postData) {
  if (!postData) return null;
  const parsedJson = safeParseJson(postData);
  if (parsedJson) return parsedJson;

  const params = new URLSearchParams(postData);
  const values = {};
  for (const [key, value] of params.entries()) {
    values[key] = value;
  }
  return Object.keys(values).length ? values : postData;
}

function toRequestSnapshot(request, overrideBody) {
  const url = request.url();
  const parsedUrl = new URL(url);
  return {
    url,
    method: request.method(),
    query: Object.fromEntries(parsedUrl.searchParams.entries()),
    // request.postData()读到的是页面JS最初创建请求时的原始快照，route.continue()
    // 改写发到网络上的内容后，这个访问器不会同步更新——之前排查"周期有没有生效"
    // 时一直看这个字段，其实看的是假象。overrideBody是拦截器里真正塞进去的内容，
    // 优先使用它，才是网络上实际发出去的内容。
    body: overrideBody !== undefined ? overrideBody : safeParseBody(request.postData()),
  };
}

function appendBucket(map, key, entry) {
  const list = map[key] || [];
  list.push(entry);
  map[key] = list;
}

function formatDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// DMP日历面板的"快捷天数"选项被关闭(shortcuts=false)，只能靠点具体日期格子
// 选范围，UI层自动化既麻烦又脆弱。改为在请求发出前直接改写这4个日期字段。
// periodDays 由调用方从飞书卡片选择的周期传入，不再写死为15天。
//
// 锚点不能取系统时钟"昨天"：DMP平台数据本身有滞后，日历组件mx-view属性里的
// max=YYYY-MM-DD才是平台声明的真实数据边界。这里作为多次轮询读取都失败时的
// 最终兜底值——正常情况下应该总能读到真实值，这个常量只在DMP页面结构变化/
// 网络异常等极端情况下才会被用到，不需要跟着平台数据日常更新而手动改。
const HARDCODED_MAX_AVAILABLE_DATE = null; // 不再硬编码，fallback 到昨天

// 之前的实现在装拦截器时/第一次拦截到请求时只读一次mx-view的max=属性，读的
// 时机和日历组件实际渲染完成之间有竞态，撞上了就读到null、永久fallback到
// 不准的锚点。改用waitForFunction在几秒内轮询重试，直到日历组件真的渲染出
// max=属性为止，而不是读一次就认命；超时才返回null交给上层用兜底值。
async function getDmpMaxAvailableDate(page, { timeoutMs = 6000, pollingMs = 200 } = {}) {
  try {
    const handle = await page.waitForFunction(
      () => {
        const nodes = document.querySelectorAll('[mx-view*="mx-calendar"]');
        for (const node of nodes) {
          const view = node.getAttribute("mx-view") || "";
          const match = view.match(/max=(\d{4}-\d{2}-\d{2})/);
          if (match) return match[1];
        }
        return null;
      },
      undefined,
      { timeout: timeoutMs, polling: pollingMs },
    );
    return await handle.jsonValue();
  } catch {
    return null;
  }
}

function buildPeriodOverride(anchorDateStr = HARDCODED_MAX_AVAILABLE_DATE, periodDays = 15) {
  const fallback = new Date(); fallback.setDate(fallback.getDate() - 1);
  const anchor = anchorDateStr ? new Date(anchorDateStr) : fallback;

  const beginDate = new Date(anchor);
  beginDate.setDate(beginDate.getDate() - periodDays + 1);
  const peerEndDate = new Date(beginDate);
  peerEndDate.setDate(peerEndDate.getDate() - 1);
  const peerBeginDate = new Date(peerEndDate);
  peerBeginDate.setDate(peerBeginDate.getDate() - periodDays + 1);

  return {
    beginDate: formatDate(beginDate),
    endDate: formatDate(anchor),
    peerBeginDate: formatDate(peerBeginDate),
    peerEndDate: formatDate(peerEndDate),
  };
}

const COMPETITION_ANALYSIS_URL_PATTERN = /\/api\/competition\/analysis\//;

// request.postData()读到的是页面JS最初创建请求时的原始快照，route.continue()
// 改写发到网络上的内容后不会同步更新它——之前排查靠这个字段判断"有没有生效"，
// 看到的其实是假象。这里记录真正塞进去的内容，键用request对象本身
// (route.request()和response.request()对同一个网络请求返回同一个引用)。
const overriddenBodyByRequest = new WeakMap();

async function installPeriodOverride(page, periodDays = 15, dateRange = null) {
  // dateRange: { beginDate: "2026-07-01", endDate: "2026-07-28" }
  // 传入精确日期范围时，直接用这两个日期；否则按 periodDays 从锚点倒推
  // 不能在装拦截器的这一刻就去读mx-view里的max=日期——这时页面可能还没导航/
  // 还没渲染出日历组件。改为懒加载：推迟到第一次实际拦截到分析请求时才读取，
  // 此时用waitForFunction轮询等待日历组件渲染出max=属性，而不是读一次就认命。
  //
  // cachedPeriod只有在读取成功后才会被赋值；读取失败（超时）不缓存，让下一个
  // 被拦截到的请求有机会重新尝试，避免"第一次没读到就永久钉死在兜底值上"。
  // pendingLookup避免同一批并发到达的多个请求各自触发一次重复的轮询等待。
  let cachedPeriod = null;
  let pendingLookup = null;

  await page.route(COMPETITION_ANALYSIS_URL_PATTERN, async (route) => {
    const request = route.request();
    const postData = request.postData();
    if (!postData) {
      await route.continue();
      return;
    }

    const parsed = safeParseJson(postData);
    if (!parsed || typeof parsed !== "object") {
      await route.continue();
      return;
    }

    const hasDateFields =
      "beginDate" in parsed || "endDate" in parsed || "peerBeginDate" in parsed || "peerEndDate" in parsed;
    if (!hasDateFields) {
      await route.continue();
      return;
    }

    if (!cachedPeriod) {
      if (dateRange?.beginDate && dateRange?.endDate) {
        // 用户指定了精确日期范围：直接用，不走日历锚点计算
        const begin = new Date(dateRange.beginDate);
        const end = new Date(dateRange.endDate);
        if (isNaN(begin.getTime()) || isNaN(end.getTime())) {
          console.error("[competitive-period] Invalid dateRange values, falling back to calendar anchor");
        } else {
        const daySpan = Math.round((end - begin) / 86400000);
        const peerEnd = new Date(begin);
        peerEnd.setDate(peerEnd.getDate() - 1);
        const peerBegin = new Date(peerEnd);
        peerBegin.setDate(peerBegin.getDate() - daySpan);
        cachedPeriod = {
          beginDate: formatDate(begin),
          endDate: formatDate(end),
          peerBeginDate: formatDate(peerBegin),
          peerEndDate: formatDate(peerEnd),
        };
        }
      } else {
        if (!pendingLookup) {
          pendingLookup = getDmpMaxAvailableDate(page).finally(() => {
            pendingLookup = null;
          });
        }
        const maxAvailableDate = await pendingLookup;
        cachedPeriod = buildPeriodOverride(maxAvailableDate || undefined, periodDays);
      }
    }

    const rewritten = {
      ...parsed,
      beginDate: cachedPeriod.beginDate,
      endDate: cachedPeriod.endDate,
      peerBeginDate: cachedPeriod.peerBeginDate,
      peerEndDate: cachedPeriod.peerEndDate,
    };

    overriddenBodyByRequest.set(request, rewritten);
    await route.continue({ postData: JSON.stringify(rewritten) });
  });

  // 返回的是一个访问器：调用时刻cachedPeriod可能还没就绪(第一个请求还没到达)，
  // 调用方(用于回填pageState.visiblePeriods)需要在抓取流程末尾读取，那时早已就绪。
  return () => cachedPeriod;
}

function getCompetitionBucket(prefix, params) {
  return String(params?.competitionType || "") === "1"
    ? `shop_${prefix}`
    : `item_${prefix}`;
}

function matchBucket(url, params) {
  if (url.includes("/api/competition/analysis/base/control/ratio")) {
    return getCompetitionBucket("base_control", params);
  }
  if (url.includes("/api/competition/analysis/base/shop/indicator")) {
    return getCompetitionBucket("manage_indicator", params);
  }
  if (url.includes("/api/competition/analysis/base/indicator")) {
    return getCompetitionBucket("promotion_indicator", params);
  }
  if (url.includes("/api/competition/analysis/flow/indicator")) {
    return getCompetitionBucket("flow_indicator", params);
  }
  if (url.includes("/api/competition/analysis/flow/paid_free/structural")) {
    return getCompetitionBucket("paid_free", params);
  }
  if (url.includes("/api/competition/analysis/flow/investor/structural")) {
    return getCompetitionBucket("investor", params);
  }
  if (url.includes("/api/competition/analysis/crowd/structural")) {
    return getCompetitionBucket("crowd_structural", params);
  }
  if (url.includes("/api/competition/analysis/flow/top/list")) {
    return getCompetitionBucket("flow_top_list", params);
  }
  if (url.includes("/api/shop/benchmark/shoplist")) {
    return "benchmark_shoplist";
  }
  if (url.includes("/api/dmp/insight/tag/chart")) {
    const moduleInstanceId = String(params?.moduleInstanceId || "");
    if (moduleInstanceId === "102") return "tag_chart_102";
    if (moduleInstanceId === "104") return "tag_chart_104";
  }
  return null;
}

function createInitialState(sourceUrl) {
  return {
    startedAt: new Date().toISOString(),
    sourceUrl,
    pageUrl: null,
    pageState: null,
    captures: {},
    tagCharts: {
      tag_chart_102: {},
      tag_chart_104: {},
    },
    warnings: [],
  };
}

async function extractCompetePageState(page) {
  return page.evaluate(() => {
    const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const extractItemId = (href) => {
      const match = String(href || "").match(/item\.htm\?id=(\d+)/);
      return match ? match[1] : "";
    };
    const itemLinks = [...document.querySelectorAll('a[href*="item.htm?id="]')].slice(0, 8);
    const items = itemLinks.map((link, index) => ({
      role: index === 0 ? "self_item" : index === 1 ? "competitor_item" : `item_${index + 1}`,
      itemId: extractItemId(link.getAttribute("href") || ""),
      title: normalize(link.getAttribute("title") || link.textContent || ""),
      href: link.getAttribute("href") || "",
    }));

    const allTexts = [...document.querySelectorAll("body *")]
      .filter((node) => !["SCRIPT", "STYLE", "NOSCRIPT"].includes(node.tagName))
      .filter((node) => node.children.length === 0)
      .map((node) => normalize(node.textContent || ""))
      .filter(Boolean);

    const analysisModeText = allTexts.find((text) => text === "竞争商品分析" || text === "竞争店铺分析") || "";

    const activeTab =
      [...document.querySelectorAll('a[href="javascript:;"], [role="tab"], .active, [class*="tab"]')]
        .map((node) => normalize(node.textContent || ""))
        .find((text) => text === "基础分析" || text === "流量分析" || text === "客群分析") || "";

    const visiblePeriods = [...new Set(
      allTexts
        .filter((text) => text.length <= 32)
        .filter((text) => text === "分析周期" || text === "对比周期" || text === "昨日" || text === "昨天" || /\d{4}-\d{2}-\d{2}/.test(text)),
    )].slice(0, 12);

    const visibleMetrics = [...new Set(
      allTexts
        .filter((text) => text.length <= 64)
        .filter((text) => /点击量控比|加购量控比|成交笔数控比|整体IPV|本品|竞争商品A/.test(text)),
    )].slice(0, 20);

    return {
      analysisMode: analysisModeText || null,
      activeTab: activeTab || null,
      items,
      visiblePeriods,
      visibleMetrics,
    };
  }).catch(() => null);
}

function finalizeState(state) {
  const captureCounts = Object.fromEntries(
    Object.entries(state.captures).map(([key, list]) => [key, Array.isArray(list) ? list.length : 0]),
  );
  const tagChartCounts = Object.fromEntries(
    Object.entries(state.tagCharts).map(([bucketKey, bucket]) => [
      bucketKey,
      Object.values(bucket).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0),
    ]),
  );

  return {
    ...state,
    endedAt: new Date().toISOString(),
    summary: {
      captureCounts,
      tagChartCounts,
      capturedBuckets: [
        ...Object.keys(captureCounts).filter((key) => captureCounts[key] > 0),
        ...Object.keys(tagChartCounts).filter((key) => tagChartCounts[key] > 0),
      ],
      totalCaptureCount:
        Object.values(captureCounts).reduce((sum, value) => sum + value, 0) +
        Object.values(tagChartCounts).reduce((sum, value) => sum + value, 0),
    },
  };
}

async function countVisibleText(page, name) {
  const linkCount = await page.getByRole("link", { name, exact: true }).count().catch(() => 0);
  if (linkCount) return linkCount;

  return page.getByText(name, { exact: true }).count().catch(() => 0);
}

async function clickVisibleText(page, name) {
  const linkLocator = page.getByRole("link", { name, exact: true });
  const linkCount = await linkLocator.count().catch(() => 0);
  if (linkCount === 1) {
    await linkLocator.click().catch(() => {});
    await page.waitForTimeout(1500);
    return true;
  }

  const textLocator = page.getByText(name, { exact: true });
  const textCount = await textLocator.count().catch(() => 0);
  if (textCount === 1) {
    await textLocator.click().catch(() => {});
    await page.waitForTimeout(1500);
    return true;
  }

  const clicked = await page.evaluate((targetName) => {
    const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const isVisible = (node) => {
      if (!(node instanceof HTMLElement)) return false;
      const style = window.getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        rect.width > 0 &&
        rect.height > 0
      );
    };

    const candidates = Array.from(
      document.querySelectorAll('a, button, [role="tab"], [class*="tab"], div, span'),
    ).filter((node) => normalize(node.textContent || "") === targetName && isVisible(node));

    const element = candidates[0];
    if (!element) return false;
    element.click();
    return true;
  }, name).catch(() => false);

  if (clicked) {
    await page.waitForTimeout(1500);
  }
  return clicked;
}

export async function activateCompeteTabs(page, onProgress, { includeAudienceCharts = true, behaviors = ["购买"] } = {}) {
  // An already active base tab does not emit requests. Leave it first so the
  // base metrics are refreshed after the capture/date handlers are installed.
  await clickVisibleText(page, "流量分析");
  const topTabs = includeAudienceCharts
    ? ["基础分析", "流量分析", "客群分析"]
    : ["基础分析", "流量分析"];
  for (const tabName of topTabs) {
    const exists = await countVisibleText(page, tabName);
    if (!exists) continue;
    onProgress?.({
      phase: "activate_tab",
      tabName,
    });
    await clickVisibleText(page, tabName);

    if (tabName === "客群分析") {
      const behaviorSelector = 'input[type="checkbox"][name*="_analysis"]';
      await page.locator(behaviorSelector).first().waitFor({state:'visible',timeout:15000});
      const groups = await page.locator(behaviorSelector).evaluateAll((inputs) =>
        [...new Set(inputs.map((input) => input.name))],
      );
      if (!groups.length) throw new Error("客群行为控件未找到，已停止以免使用默认行为。");
      for (const name of groups) {
        const inputs = page.locator(`input[type="checkbox"][name="${name}"]`);
        const labels = await inputs.evaluateAll(nodes => nodes.map(n => n.parentElement.textContent.trim()));
        for (const behavior of behaviors) if (!labels.includes(behavior)) throw new Error("客群面板不支持行为 " + behavior);
        // Use the label rather than numeric codes: the purchase value differs
        // between the competitor audience form and the Wanxiang form.
        for (let index = 0; index < await inputs.count(); index++) {
          const input = inputs.nth(index);
          const label = await input.evaluate((node) => node.parentElement.textContent.trim());
          if (behaviors.includes(label)) await input.check();
        }
        for (let index = 0; index < await inputs.count(); index++) {
          const input = inputs.nth(index);
          const label = await input.evaluate((node) => node.parentElement.textContent.trim());
          if (!behaviors.includes(label) && await input.isChecked()) await input.uncheck();
          if (await input.isChecked() !== behaviors.includes(label)) throw new Error("行为选择未生效：" + label);
        }
      }
    }

    if (tabName === "流量分析") {
      for (const subTabName of ["付免流量结构", "无界投资结构"]) {
        const subExists = await countVisibleText(page, subTabName);
        if (!subExists) continue;
        onProgress?.({
          phase: "activate_subtab",
          tabName,
          subTabName,
        });
        await clickVisibleText(page, subTabName);
      }
    }
  }
}

async function waitForIdle({ page, timeoutMs, idleMs, hasCapturedRef }) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (hasCapturedRef.lastCapturedAt && Date.now() - hasCapturedRef.lastCapturedAt >= idleMs) {
      return;
    }
    await page.waitForTimeout(500);
  }
}

export async function captureCompeteSituationOnPage({
  page,
  sourceUrl = "https://dmp.taobao.com/index_new.html#!/compete/compete-situation",
  timeoutMs = 35000,
  waitAfterGotoMs = 12000,
  // 3000ms内没有新请求就判定"抓完了"，如果DMP接口响应慢会提前收尾导致漏抓，适当放宽
  idleMs = 5000,
  periodDays = 15,
  dateRange = null,
  includeAudienceCharts = true,
  behaviors = ["购买"],
  preserveCurrentPage = true,
  onProgress = null,
}) {
  const state = createInitialState(sourceUrl);
  const lastEvent = {
    lastCapturedAt: 0,
  };

  const onResponse = async (response) => {
    const url = response.url();
    if (!url.includes("dmp.taobao.com") && !url.includes("dmp.advgateway.taobao.com")) return;

    const request = response.request();
    const requestSnapshot = toRequestSnapshot(request, overriddenBodyByRequest.get(request));
    const bucketKey = matchBucket(url, requestSnapshot.query);
    if (!bucketKey) return;

    const responseText = await response.text().catch(() => null);
    const responseJson = safeParseJson(responseText);
    const entry = {
      capturedAt: new Date().toISOString(),
      request: requestSnapshot,
      response: responseJson,
    };

    lastEvent.lastCapturedAt = Date.now();
    state.pageUrl = page.url();

    if (bucketKey === "tag_chart_102" || bucketKey === "tag_chart_104") {
      const tagId = String(requestSnapshot.query.tagId || "unknown");
      appendBucket(state.tagCharts[bucketKey], tagId, entry);
      onProgress?.({
        phase: "capture_bucket",
        bucketKey,
        tagId,
      });
      return;
    }

    appendBucket(state.captures, bucketKey, entry);
    onProgress?.({
      phase: "capture_bucket",
      bucketKey,
    });
  };

  page.on("response", onResponse);

  // 周期覆盖是本次抓取能按用户选择的周期（而非 DMP 页面默认值）出数据的
  // 核心机制。installPeriodOverride 偶尔会因页面尚未就绪而失败，失败时
  // 抓取走的是 DMP 页面自身的默认周期——之前静默降级，用户选了近15天但
  // 实际拿到的数据是近7天的。加一次重试降低偶发失败率，重试后仍失败则
  // 直接报错，不再偷偷用默认周期跑完整次抓取。
  let getPeriodOverride = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      getPeriodOverride = await installPeriodOverride(page, periodDays, dateRange);
      break;
    } catch (error) {
      console.error(
        `[competitive-period-override] installPeriodOverride attempt ${attempt}/2 failed: ${error.message}`,
      );
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
  }
  if (!getPeriodOverride) {
    page.off("response", onResponse);
    throw new Error(
      `周期覆盖安装失败（已重试），本次抓取无法保证使用用户选择的${periodDays}天周期，已中止。请重试或检查 Chrome CDP 连接是否正常。`,
    );
  }

  try {
    onProgress?.({
      phase: "capture_start",
      sourceUrl,
      periodOverrideInstalled: true,
    });
    if (!preserveCurrentPage) {
      await page.goto(sourceUrl, { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("domcontentloaded").catch(() => {});
      await page.waitForTimeout(waitAfterGotoMs);
    } else {
      // 批量抓取切换竞品后走这个分支。之前固定等1200ms就开始抓，
      // 如果DMP还没把新竞品的对比数据渲染/发完请求，会漏抓导致导出里出现空值。
      await page.waitForLoadState("domcontentloaded").catch(() => {});
      await page.waitForTimeout(3000);
    }

    await activateCompeteTabs(page, onProgress, { includeAudienceCharts, behaviors });
    state.requestedBehaviors = [...behaviors];
    state.audiencePeriodVerified = false;
    state.pageState = await extractCompetePageState(page);
    await waitForIdle({
      page,
      timeoutMs,
      idleMs,
      hasCapturedRef: lastEvent,
    });

    // 拦截器是懒加载的：实际日期锚点要等第一个分析请求被拦截到时才会算出来。
    // 抓取流程走到这里，所有分析请求应该都已经发完，此刻读取才是可靠的最终值。
    const periodOverride = getPeriodOverride();
    state.requestPeriod = periodOverride || dateRange || null;
    if (periodOverride && state.pageState) {
      // 请求参数已被改写为近15天口径，但页面DOM上显示的仍是原本的默认周期文字。
      // 覆盖掉抓到的周期标签，避免导出报告里"分析周期"文字和实际抓到的数据日期范围不一致。
      state.pageState.visiblePeriods = [
        "分析周期",
        periodOverride.beginDate,
        periodOverride.endDate,
        "对比周期",
        periodOverride.peerBeginDate,
        periodOverride.peerEndDate,
      ];
    }

    if (!lastEvent.lastCapturedAt) {
      state.warnings.push("未捕获到 compete-situation 相关接口，请确认页面已正常加载并有可见分析数据。");
    }
    return finalizeState(state);
  } finally {
    page.off("response", onResponse);
    await page.unroute(COMPETITION_ANALYSIS_URL_PATTERN).catch(() => {});
  }
}

export async function captureCompeteSituation({
  cdpUrl,
  sourceUrl = "https://dmp.taobao.com/index_new.html#!/compete/compete-situation",
  timeoutMs = 35000,
  waitAfterGotoMs = 12000,
  idleMs = 5000,
  periodDays = 15,
  dateRange = null,
  includeAudienceCharts = true,
  behaviors = ["购买"],
  preserveCurrentPage = true,
  onProgress = null,
}) {
  return withDmpBrowserSession({
    cdpUrl,
    sourceUrl,
    bootstrapRuntimeTokens: false,
    preserveCurrentPage,
    task: async ({ page }) => captureCompeteSituationOnPage({
      page,
      sourceUrl,
      timeoutMs,
      waitAfterGotoMs,
      idleMs,
      periodDays,
      dateRange,
      includeAudienceCharts,
      behaviors,
      preserveCurrentPage,
      onProgress,
    }),
  });
}
