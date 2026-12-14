function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function safeParseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function buildRequestSnapshotFromFetch({ url, method = "GET", body = null }) {
  const urlObject = new URL(url);
  return {
    method,
    url,
    query: Object.fromEntries(urlObject.searchParams.entries()),
    bodyText: body === null ? null : JSON.stringify(body),
    bodyJson: body === null ? null : deepClone(body),
  };
}

function toRequestSnapshot(request) {
  const url = request.url();
  const bodyText = request.postData() || null;
  const urlObject = new URL(url);
  const query = Object.fromEntries(urlObject.searchParams.entries());

  return {
    method: request.method(),
    url,
    query,
    bodyText,
    bodyJson: bodyText ? safeParseJson(bodyText) : null,
  };
}

function createEmptyPerspectiveState(target) {
  return {
    crowdId: String(target.crowdId),
    expectedCrowdName: target.crowdName || null,
    initialActiveTabName: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    crowdName: null,
    crowdCount: null,
    pageUrl: null,
    tabs: [],
    tagGroupsByTab: {},
    tagAnalysisByTagId: {},
    drilldownByTagId: {},
    unresolvedTagsByTab: {},
    tabCaptureSummary: {},
    warnings: [],
    // 覆盖人数不在200~1亿区间时，DMP在#main_app_message里直接渲染"人群不支持洞察"
    // 提示(不是弹窗，是固定提示区块)，此时页面上没有任何标签数据可抓，是平台的
    // 业务规则决定的、永久性的"没有画像"，跟"覆盖人数统计还没跑完"是两种性质
    // 完全不同的情况——后者等一下重试就好，前者重试再多次也不会有数据。
    unsupportedInsight: false,
    rawCaptureSummary: {
      tagListEvents: 0,
      categoryTagEvents: 0,
      tagAnalysisEvents: 0,
    },
  };
}

async function detectUnsupportedInsightMessage(page) {
  return page.evaluate(() => {
    const el = document.querySelector("#main_app_message");
    if (!el) return false;
    const text = el.innerText || el.textContent || "";
    return /人群不支持洞察/.test(text);
  }).catch(() => false);
}

function collectMappedTagIds(state) {
  return new Set(
    Object.values(state.tagGroupsByTab || {})
      .flat()
      .map((item) => String(item?.id || "").trim())
      .filter(Boolean),
  );
}

function recordTabCapture(state, tabName, key) {
  if (!tabName) return;
  const bucket = state.tabCaptureSummary[tabName] || {
    tagListEvents: 0,
    categoryTagEvents: 0,
    tagAnalysisEvents: 0,
    derivedTags: 0,
  };
  bucket[key] = (bucket[key] || 0) + 1;
  state.tabCaptureSummary[tabName] = bucket;
}

function upsertTagGroup(state, tabName, tag) {
  if (!tabName || !tag?.id) return false;
  const normalized = {
    id: String(tag.id),
    tagName: tag.tagName || "",
  };
  const bucket = state.tagGroupsByTab[tabName] || [];
  const existing = bucket.find((item) => item.id === normalized.id);
  if (existing) {
    existing.tagName = existing.tagName || normalized.tagName;
    state.tagGroupsByTab[tabName] = bucket;
    return false;
  }
  state.tagGroupsByTab[tabName] = [...bucket, normalized];
  return true;
}

function deriveTagGroupFromAnalysisResponse(tagId, responseJson) {
  const candidates = [
    ...extractChartRows(responseJson),
    ...(Array.isArray(responseJson?.data?.list) ? responseJson.data.list : []),
  ];
  const sample = candidates.find((item) => item?.tagId || item?.tagName || item?.name) || null;
  return {
    id: String(sample?.tagId || tagId || "").trim(),
    tagName: sample?.tagName || sample?.name || "",
  };
}

function extractChartRows(responseJson) {
  return [
    ...(Array.isArray(responseJson?.data?.chartDataFull) ? responseJson.data.chartDataFull : []),
    ...(Array.isArray(responseJson?.data?.chartData) ? responseJson.data.chartData : []),
  ];
}

function backfillUnmappedTagsToTab(state, tabName) {
  if (!tabName) return 0;
  const mappedIds = collectMappedTagIds(state);
  let added = 0;

  for (const [tagId, list] of Object.entries(state.tagAnalysisByTagId || {})) {
    if (mappedIds.has(String(tagId))) continue;
    const derived = deriveTagGroupFromAnalysisResponse(tagId, list?.[0]?.response || null);
    if (upsertTagGroup(state, tabName, derived)) {
      mappedIds.add(String(tagId));
      recordTabCapture(state, tabName, "derivedTags");
      added += 1;
    }
  }

  return added;
}

async function getPageCrowdSummary(page, expectedCrowdName = null) {
  return page.evaluate((expectedName) => {
    const crowdNameCandidates = [
      document.querySelector('.ib[data-guide-id="insight-new-perspective-change-crowd"] span')
        ?.textContent,
      document.querySelector('[data-guide-id="insight-new-perspective-change-crowd"] span')
        ?.textContent,
      document.querySelector("#main_app_analyseWrap .ib span")?.textContent,
    ]
      .map((value) => value?.trim())
      .filter(Boolean);
    const bodyText = document.body?.innerText || "";
    const coverageMatch = bodyText.match(/覆盖人数\s*([0-9,]+(?:~[0-9,]+)?)/);
    const fallbackExpectedName =
      expectedName && bodyText.includes(expectedName) ? expectedName : null;
    const countText =
      document.querySelector("#main_app_analyseWrap strong")?.textContent?.trim() ||
      Array.from(document.querySelectorAll("#main_app_analyseWrap div"))
        .find((node) => node.textContent?.includes("覆盖人数"))
        ?.nextElementSibling?.textContent?.trim() ||
      coverageMatch?.[1] ||
      null;

    return {
      crowdName: crowdNameCandidates[0] || fallbackExpectedName || null,
      crowdCount: countText ? countText.replace(/,/g, "").split("~")[0] : null,
      pageUrl: location.href,
    };
  }, expectedCrowdName);
}

async function getTabDescriptors(page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('div[mxv="tabs,currentTab"] a'))
      .map((node, index) => ({
        index,
        name: node.textContent?.trim() || "",
        className: node.className || "",
      }))
      .filter((item) => item.name)
      .map((item) => ({
        ...item,
        active: item.className.trim().length > 1,
      })),
  );
}

async function clickTabByName(page, tabName) {
  const descriptors = await getTabDescriptors(page);
  const match = descriptors.find((item) => item.name === tabName);
  if (!match) return false;

  const locator = page.locator('div[mxv="tabs,currentTab"] a').nth(match.index);
  try {
    await locator.click({ force: true, timeout: 5000 });
    return true;
  } catch {
    return page.evaluate((payload) => {
      const tabs = Array.from(document.querySelectorAll('div[mxv="tabs,currentTab"] a'));
      const node = tabs[payload.index] || tabs.find((item) => item.textContent?.trim() === payload.name);
      if (!node) return false;
      node.click();
      return true;
    }, { index: match.index, name: tabName });
  }
}

async function getActiveTabName(page) {
  return page.evaluate(() => {
    const tabs = Array.from(document.querySelectorAll('div[mxv="tabs,currentTab"] a'));
    const active = tabs.find((node) => {
      const className = (node.className || "").trim();
      const ariaSelected = node.getAttribute("aria-selected");
      const dataSelected = node.getAttribute("data-selected");
      return (
        ariaSelected === "true" ||
        dataSelected === "true" ||
        /(active|current|selected|special)/i.test(className)
      );
    });
    return active?.textContent?.trim() || null;
  });
}

async function waitForActiveTabName(page, expectedTabName, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const activeTabName = await getActiveTabName(page);
    if (activeTabName === expectedTabName) {
      return activeTabName;
    }
    await page.waitForTimeout(200);
  }

  return (await getActiveTabName(page)) || null;
}

async function waitForPerspectiveReady(page, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const snapshot = await page.evaluate(() => {
      const tabs = Array.from(document.querySelectorAll('div[mxv="tabs,currentTab"] a'))
        .map((node) => node.textContent?.trim())
        .filter(Boolean);
      const hasCustomTagButton = Array.from(document.querySelectorAll("button"))
        .some((node) => /自定义画像标签|自定义标签/.test(node.textContent || ""));
      const crowdName = document.querySelector('.ib[data-guide-id="insight-new-perspective-change-crowd"] span')
        ?.textContent
        ?.trim() || null;
      const bodyText = document.body?.innerText || "";
      const hasCoverage = /覆盖人数/.test(bodyText);

      return {
        tabs,
        hasCustomTagButton,
        crowdName,
        hasCoverage,
      };
    }).catch(() => ({
      tabs: [],
      hasCustomTagButton: false,
      crowdName: null,
      hasCoverage: false,
    }));

    if (snapshot.tabs.length > 0 || (snapshot.hasCustomTagButton && snapshot.hasCoverage)) {
      return snapshot;
    }

    await page.waitForTimeout(500);
  }

  return {
    tabs: [],
    hasCustomTagButton: false,
    crowdName: null,
    hasCoverage: false,
  };
}

async function enableAllCustomTagsInner(page) {
  const button = page
    .locator('button:has-text("自定义画像标签"), button:has-text("自定义标签")')
    .first();
  if (!(await button.count())) return [];

  await button.click().catch(() => {});

  // 优先匹配真正的弹窗容器（role=dialog / class 含 modal），避免文本匹配
  // 抓到过大的祖先节点导致后面 checkbox 遍历失控
  let dialog = page.locator('[role="dialog"], [class*="modal"], [class*="Modal"], [class*="dialog"]')
    .filter({ hasText: "自定义标签" })
    .first();
  if (!(await dialog.count().catch(() => 0))) {
    dialog = page.locator("div").filter({ hasText: "自定义标签 - 用户特征" }).first();
  }
  if (!(await dialog.count().catch(() => 0))) return [];

  await dialog.waitFor({ state: "visible", timeout: 8000 }).catch(() => {});
  const selectedTags = await dialog.evaluate((root) =>
    Array.from(root.querySelectorAll('input[type="checkbox"]'))
      .map((input) => {
        const label = input.closest("label");
        const tagName = (label?.textContent || input.parentElement?.textContent || "")
          .replace(/\s+/g, " ")
          .trim();
        const tagId = String(input.getAttribute("value") || "").trim();
        return {
          tagId,
          tagName,
          checked: Boolean(input.checked),
        };
      })
      .filter((item) => item.checked && item.tagId && item.tagName),
  ).catch(() => []);
  const checkboxes = dialog.locator('input[type="checkbox"]');
  const rawCheckboxCount = await checkboxes.count().catch(() => 0);
  // 匹配到异常大的容器时（正常弹窗内标签数不会超过这个量级），
  // 说明选择器抓错了范围，放弃勾选避免长时间挂住
  const MAX_REASONABLE_CHECKBOXES = 200;
  const checkboxCount = Math.min(rawCheckboxCount, MAX_REASONABLE_CHECKBOXES);
  if (rawCheckboxCount > MAX_REASONABLE_CHECKBOXES) {
    return selectedTags;
  }

  for (let index = 0; index < checkboxCount; index += 1) {
    const checkbox = checkboxes.nth(index);
    const checked = await checkbox.isChecked().catch(() => true);
    if (!checked) {
      await checkbox.check({ force: true }).catch(() => {});
      await sleep(150);
    }
  }

  const confirmButton = dialog.locator('button:has-text("确定")').first();
  if (await confirmButton.count()) {
    await confirmButton.click().catch(() => {});
  }

  return selectedTags;
}

async function enableAllCustomTags(page, timeoutMs = 20000) {
  // 整体硬超时兜底：任何一步挂住都不能拖住整个画像抓取流程
  return await Promise.race([
    enableAllCustomTagsInner(page),
    new Promise((resolve) => setTimeout(() => resolve([]), timeoutMs)),
  ]).catch(() => []);
}

function mergeCustomTagLists(...lists) {
  const merged = new Map();

  for (const item of lists.flatMap((list) => Array.isArray(list) ? list : [])) {
    const tagId = String(item?.tagId || "").trim();
    if (!tagId) continue;
    const existing = merged.get(tagId) || {};
    merged.set(tagId, {
      tagId,
      tagName: String(item?.tagName || "").trim() || existing.tagName || "",
      tabName: String(item?.tabName || "").trim() || existing.tabName || "用户特征",
      requestBodyPatch: item?.requestBodyPatch || existing.requestBodyPatch || null,
    });
  }

  return [...merged.values()];
}

async function waitForTagSettle({
  page,
  state,
  tabName,
  tabStartedAt,
  settleMs,
  timeoutMs,
  onProgress = null,
}) {
  const deadline = Date.now() + timeoutMs;
  let lastResolvedCount = -1;
  let stableSince = Date.now();

  while (Date.now() < deadline) {
    const tagGroups = state.tagGroupsByTab[tabName] || [];
    const resolvedCount = tagGroups.filter((tag) => state.tagAnalysisByTagId[tag.id]?.length).length;

    if (resolvedCount !== lastResolvedCount) {
      lastResolvedCount = resolvedCount;
      stableSince = Date.now();
      onProgress?.({
        phase: "tab_progress",
        tabName,
        resolvedCount,
        discoveredTagCount: tagGroups.length,
      });
    }

    if (
      tagGroups.length > 0 &&
      resolvedCount === tagGroups.length &&
      Date.now() - stableSince >= settleMs
    ) {
      return;
    }

    // tab 下无标签时不等到超时
    if (tagGroups.length === 0 && Date.now() - tabStartedAt >= settleMs) {
      return;
    }

    if (Date.now() - tabStartedAt > timeoutMs) {
      return;
    }

    await page.waitForTimeout(500);
  }
}

function pickReplayRequestTemplate(state) {
  const targetCrowdId = String(state?.crowdId || "").trim();

  if (targetCrowdId) {
    for (const entries of Object.values(state.tagAnalysisByTagId || {})) {
      for (const entry of entries || []) {
        if (
          entry?.request?.bodyJson &&
          entry?.request?.url &&
          String(entry.request.bodyJson?.crowdId || "").trim() === targetCrowdId
        ) {
          return entry;
        }
      }
    }
  }

  for (const entries of Object.values(state.tagAnalysisByTagId || {})) {
    for (const entry of entries || []) {
      if (entry?.request?.bodyJson && entry?.request?.url) {
        return entry;
      }
    }
  }
  return null;
}

async function captureSupplementalCustomTags({
  state,
  page = null,
  fetchJson,
  fetchJsonViaPage = null,
  buildApiUrl,
  supplementalCustomTags = [],
  onProgress = null,
}) {
  const normalizedTags = (supplementalCustomTags || [])
    .map((item) => ({
      tagId: String(item?.tagId || "").trim(),
      tagName: String(item?.tagName || "").trim() || "",
      tabName: String(item?.tabName || "").trim() || "用户特征",
      requestBodyPatch: item?.requestBodyPatch || null,
    }))
    .filter((item) => item.tagId);

  if (!normalizedTags.length) {
    return;
  }

  const template = pickReplayRequestTemplate(state);
  if (!template?.request?.bodyJson) {
    state.warnings.push("Missing replay template for supplemental custom tags");
    return;
  }

  for (const tag of normalizedTags) {
    // 页面自动发的请求可能不带 crowdId（通用数据），必须补发一次带 crowdId 的
    const existing = state.tagAnalysisByTagId[tag.tagId];
    if (existing?.length && existing.some(e => /^\d+$/.test(String(e?.request?.bodyJson?.crowdId || "")))) continue;

    const tabName = tag.tabName || "用户特征";
    upsertTagGroup(state, tabName, {
      id: tag.tagId,
      tagName: tag.tagName,
    });

    try {
      // 有 requestBodyPatch 的 tag（如 150384）直接用 patch 自建请求体，不从模板克隆
      const hasPatch = tag.requestBodyPatch && typeof tag.requestBodyPatch === "object";
      const requestBody = hasPatch
        ? {
            version: "2.0",
            needUnknown: false,
            ext: {},
            crowdId: /^\d+$/.test(String(state.crowdId || "")) ? Number(state.crowdId) : String(state.crowdId || ""),
          }
        : deepClone(template.request.bodyJson);
      if (!hasPatch) {
        requestBody.crowdId = /^\d+$/.test(String(state.crowdId || ""))
          ? Number(state.crowdId)
          : String(state.crowdId || "");
      }
      let usedPageRetry = false;
      if (hasPatch) {
        if (tag.requestBodyPatch.effectQuery && typeof tag.requestBodyPatch.effectQuery === "object") {
          requestBody.effectQuery = {
            ...(requestBody.effectQuery || {}),
            ...deepClone(tag.requestBodyPatch.effectQuery),
          };
        }
        if (tag.requestBodyPatch.ext && typeof tag.requestBodyPatch.ext === "object") {
          requestBody.ext = {
            ...(requestBody.ext || {}),
            ...deepClone(tag.requestBodyPatch.ext),
          };
        }
        if (Array.isArray(tag.requestBodyPatch.multiGroupOptions)) {
          requestBody.multiGroupOptions = deepClone(tag.requestBodyPatch.multiGroupOptions);
        }
        for (const [key, value] of Object.entries(tag.requestBodyPatch)) {
          if (key === "effectQuery" || key === "ext" || key === "multiGroupOptions") continue;
          requestBody[key] = deepClone(value);
        }
      }
      const requestUrl = buildApiUrl(`/api_2/analysis/tag/${encodeURIComponent(tag.tagId)}`);
      let responseJson;
      try {
        // 硬超时 20s，防止复杂 tag（如 150384 类目行为）挂死
        responseJson = await Promise.race([
          fetchJson({ url: requestUrl, method: template.request.method || "POST", body: requestBody }),
          new Promise((_, reject) => setTimeout(() => reject(new Error("Supplemental tag request timeout after 20s")), 20000)),
        ]);
      } catch (primaryError) {
        const message = primaryError?.message || String(primaryError);
        const shouldRetryInPage =
          typeof fetchJsonViaPage === "function" &&
          /HTTP 504|Timeout/i.test(message);
        if (!shouldRetryInPage) {
          throw primaryError;
        }
        usedPageRetry = true;
        try {
          responseJson = await fetchJsonViaPage({
            url: requestUrl,
            method: template.request.method || "POST",
            body: requestBody,
          });
        } catch (pageRetryError) {
          // 两次尝试(context.request + 页面内fetch)都504——不确定根因是服务端
          // 处理慢/过载，还是页面/会话状态陈旧。刷新页面重新导航能拿到全新的
          // session状态，如果504跟陈旧状态有关，这样能绕开；如果504是服务端
          // 或风控层面的问题，刷新也不会让情况变差，顶多多花几秒。这是最后
          // 一次机会，之后再失败就正常记为该标签抓取失败。
          const pageRetryMessage = pageRetryError?.message || String(pageRetryError);
          const shouldRetryAfterReload = /HTTP 504|Timeout/i.test(pageRetryMessage) && page;
          if (!shouldRetryAfterReload) {
            throw pageRetryError;
          }
          state.warnings.push(
            `Supplemental tag ${tag.tagId} still 504 after page-context retry, reloading page for one more attempt`,
          );
          await page.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
          await page.waitForTimeout(2000);
          responseJson = await fetchJsonViaPage({
            url: requestUrl,
            method: template.request.method || "POST",
            body: requestBody,
          });
        }
      }

      if (
        tag.tabName === "品类特征" &&
        extractChartRows(responseJson).length === 0 &&
        !usedPageRetry &&
        typeof fetchJsonViaPage === "function"
      ) {
        state.warnings.push(
          `Empty category response for supplemental tag ${tag.tagId}, retrying via page context`,
        );
        responseJson = await fetchJsonViaPage({
          url: requestUrl,
          method: template.request.method || "POST",
          body: requestBody,
        });
        usedPageRetry = true;
      }

      state.rawCaptureSummary.tagAnalysisEvents += 1;
      recordTabCapture(state, tabName, "tagAnalysisEvents");

      state.tagAnalysisByTagId[tag.tagId] = [
        {
          capturedAt: new Date().toISOString(),
          request: buildRequestSnapshotFromFetch({
            url: requestUrl,
            method: template.request.method || "POST",
            body: requestBody,
          }),
          response: responseJson,
          captureSource: "supplemental_custom_tag_replay",
        },
      ];
      if (tag.tabName === "品类特征" && extractChartRows(responseJson).length === 0) {
        state.warnings.push(
          `Category supplemental tag ${tag.tagId} returned no rows after validation`,
        );
      }

      onProgress?.({
        phase: "supplemental_tag_done",
        crowdId: state.crowdId,
        crowdName: state.crowdName || state.expectedCrowdName,
        tagId: tag.tagId,
        tagName: tag.tagName || null,
        tabName,
      });
    } catch (error) {
      state.warnings.push(
        `Failed supplemental custom tag ${tag.tagId}: ${error?.message || String(error)}`,
      );
      onProgress?.({
        phase: "supplemental_tag_failed",
        crowdId: state.crowdId,
        crowdName: state.crowdName || state.expectedCrowdName,
        tagId: tag.tagId,
        tagName: tag.tagName || null,
        tabName,
      });
    }
  }
}

// 覆盖人数没算完时页面上"覆盖人数"这一栏显示的是占位符"--"而不是空——刚建完
// 包立刻去抓画像，DMP后台统计还没跑完，此时抓到的必然是空标签+"--"覆盖人数。
// 不是真的抓取失败，是抓早了，重试几次通常就好。
//
// 但覆盖人数不在200~1亿区间时也会显示同样的"--"+0标签(unsupportedInsight=true)，
// 这是平台业务规则决定的永久性状态，跟"统计没跑完"表面症状一样、性质完全不同——
// 重试多少次结果都不会变，必须优先排除，否则会对天生没有画像的包做无意义的等待。
function isCaptureIncomplete(state) {
  if (state.unsupportedInsight) return false;
  const hasNoTags = Object.keys(state.tagAnalysisByTagId || {}).length === 0;
  const coverageNotReady = !state.crowdCount || state.crowdCount === "--";
  return hasNoTags && coverageNotReady;
}

const COVERAGE_RETRY_DELAYS_MS = [5000, 10000, 15000];

export async function captureCrowdPerspectiveAnalysis(options) {
  let state = await captureCrowdPerspectiveAnalysisOnce(options);
  const accumulatedWarnings = [];

  for (let attempt = 0; attempt < COVERAGE_RETRY_DELAYS_MS.length; attempt += 1) {
    if (!isCaptureIncomplete(state)) {
      state.warnings = [...accumulatedWarnings, ...state.warnings];
      return state;
    }

    const delayMs = COVERAGE_RETRY_DELAYS_MS[attempt];
    // state每次重试都会被captureCrowdPerspectiveAnalysisOnce整个替换成新对象
    // (createEmptyPerspectiveState重新初始化)，push进旧state的警告会跟着旧对象
    // 一起丢弃。改为单独攒在accumulatedWarnings里，最后统一合并回最终返回的state。
    accumulatedWarnings.push(
      `Coverage not ready yet, retrying in ${delayMs}ms (attempt ${attempt + 1}/${COVERAGE_RETRY_DELAYS_MS.length})`,
    );
    options.onProgress?.({
      phase: "crowd_coverage_retry",
      crowdId: options.target.crowdId,
      crowdName: options.target.crowdName,
      attempt: attempt + 1,
      delayMs,
    });
    await sleep(delayMs);
    state = await captureCrowdPerspectiveAnalysisOnce(options);
  }

  // 重试次数耗尽仍未就绪：把之前几次攒下的重试记录一并合并回最终state，
  // 不能让这些诊断信息随着中间态的state对象一起被丢弃。
  state.warnings = [...accumulatedWarnings, ...state.warnings];
  return state;
}

async function captureCrowdPerspectiveAnalysisOnce({
  page,
  target,
  includeCustomTags = true,
  supplementalCustomTags = [],
  includedTabs = null,
  tabSettleMs = 2000,
  perCrowdTimeoutMs = 45000,
  fetchJson = null,
  fetchJsonViaPage = null,
  buildApiUrl = null,
  onProgress = null,
}) {
  const state = createEmptyPerspectiveState(target);
  let activeTabName = null;
  let effectiveSupplementalCustomTags = mergeCustomTagLists(supplementalCustomTags);

  const onResponse = async (response) => {
    const url = response.url();
    if (!url.includes("dmp.taobao.com")) return;

    const request = response.request();
    const requestSnapshot = toRequestSnapshot(request);
    const responseText = await response.text().catch(() => null);
    const responseJson = responseText ? safeParseJson(responseText) : null;

    const effectiveTabName = activeTabName || state.initialActiveTabName || state.tabs[0] || null;

    if (url.includes("/api_2/analysis/insight/tag/list")) {
      state.rawCaptureSummary.tagListEvents += 1;
      recordTabCapture(state, effectiveTabName, "tagListEvents");
      const crowdId =
        String(requestSnapshot.query.crowdId || requestSnapshot.bodyJson?.crowdId || "") || "";
      if (crowdId && crowdId !== state.crowdId) {
        state.warnings.push(`Captured crowdId ${crowdId} while expecting ${state.crowdId}`);
      }
      return;
    }

    if (url.includes("/api_2/category/tags")) {
      state.rawCaptureSummary.categoryTagEvents += 1;
      recordTabCapture(state, effectiveTabName, "categoryTagEvents");
      if (effectiveTabName && Array.isArray(responseJson?.data)) {
        state.tagGroupsByTab[effectiveTabName] = [];
        for (const tag of responseJson.data
          .map((item) => item?.tags || [])
          .flat()
          .map((item) => ({
            id: String(item?.id || item?.tagId || ""),
            tagName: item?.tagName || item?.name || "",
          }))
          .filter((item) => item.id)) {
          upsertTagGroup(state, effectiveTabName, tag);
        }
      }
      return;
    }

    if (url.includes("/api_2/analysis/tag")) {
      state.rawCaptureSummary.tagAnalysisEvents += 1;
      recordTabCapture(state, effectiveTabName, "tagAnalysisEvents");
      const tagId = url.split("?")[0].split("/").pop();
      if (!/^\d+$/.test(tagId || "")) return;
      const derivedTag = deriveTagGroupFromAnalysisResponse(tagId, responseJson);
      if (upsertTagGroup(state, effectiveTabName, derivedTag)) {
        recordTabCapture(state, effectiveTabName, "derivedTags");
      }
      const list = state.tagAnalysisByTagId[tagId] || [];
      list.push({
        capturedAt: new Date().toISOString(),
        request: requestSnapshot,
        response: responseJson,
      });
      state.tagAnalysisByTagId[tagId] = list;
    }
  };

  page.on("response", onResponse);

  try {
    const url = `https://dmp.taobao.com/index_new.html#!/insight-new/perspective?crowdId=${encodeURIComponent(
      state.crowdId,
    )}`;
    onProgress?.({
      phase: "crowd_start",
      crowdId: state.crowdId,
      crowdName: state.expectedCrowdName,
      url,
    });
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForLoadState("domcontentloaded").catch(() => {});
    await waitForPerspectiveReady(page, 15000);
    await page.waitForTimeout(1000);

    const summary = await getPageCrowdSummary(page, state.expectedCrowdName);
    state.crowdName = summary.crowdName;
    state.crowdCount = summary.crowdCount;
    state.pageUrl = summary.pageUrl;

    // 覆盖人数不在200~1亿区间时，页面上根本没有标签/tab可抓——不用再走
    // 自定义标签/切tab/等待标签结算这一整套流程，那些操作在这种页面上
    // 注定拿不到东西，白白浪费几十秒。直接判定完成，跳过重试。
    state.unsupportedInsight = await detectUnsupportedInsightMessage(page);
    if (state.unsupportedInsight) {
      state.warnings.push("覆盖人数不在200~1亿区间，平台不支持该人群洞察");
      state.finishedAt = new Date().toISOString();
      onProgress?.({
        phase: "crowd_done",
        crowdId: state.crowdId,
        crowdName: state.crowdName || state.expectedCrowdName,
        tagIdCount: 0,
        unsupportedInsight: true,
      });
      return state;
    }

    state.initialActiveTabName = (await getActiveTabName(page)) || null;
    activeTabName = state.initialActiveTabName;

    if (includeCustomTags) {
      onProgress?.({
        phase: "custom_tags",
        crowdId: state.crowdId,
        crowdName: state.expectedCrowdName,
      });
      const selectedCustomTags = await enableAllCustomTags(page).catch(() => []);
      effectiveSupplementalCustomTags = mergeCustomTagLists(
        selectedCustomTags,
        supplementalCustomTags,
      );
      await page.waitForTimeout(1500);
    }

    const allTabs = (await getTabDescriptors(page)).map((item) => item.name);
    const preferredTabs = Array.isArray(includedTabs)
      ? includedTabs.map((item) => String(item || "").trim()).filter(Boolean)
      : [];
    const tabs = preferredTabs.length
      ? allTabs.filter((tabName) => preferredTabs.includes(tabName))
      : allTabs;
    state.tabs = tabs;
    if (!state.initialActiveTabName && tabs.length > 0) {
      state.initialActiveTabName = tabs[0];
      activeTabName = tabs[0];
    }
    backfillUnmappedTagsToTab(state, state.initialActiveTabName);
    onProgress?.({
      phase: "tabs_discovered",
      crowdId: state.crowdId,
      tabs,
    });

    for (const tabName of tabs) {
      onProgress?.({
        phase: "tab_start",
        crowdId: state.crowdId,
        tabName,
      });
      // tab 下无标准标签只有 supplemental → 点一下激活但不等待 settle
      const standardTags = (state.tagGroupsByTab[tabName] || []).filter(
        t => !effectiveSupplementalCustomTags.some(s => s.tagId === t.id)
      );

      const clicked = await clickTabByName(page, tabName);
      if (standardTags.length === 0) {
        if (clicked) { activeTabName = tabName; await page.waitForTimeout(500); }
        onProgress?.({ phase: "tab_done", tabName, resolvedTagCount: 0, discoveredTagCount: 0 });
        continue;
      }
      if (!clicked) {
        state.warnings.push(`Failed to activate tab ${tabName}`);
        onProgress?.({
          phase: "tab_click_failed",
          crowdId: state.crowdId,
          tabName,
        });
        continue;
      }

      const observedActiveTabName = await waitForActiveTabName(page, tabName, 5000);
      activeTabName = tabName;
      if (observedActiveTabName && observedActiveTabName !== tabName) {
        state.warnings.push(
          `Expected active tab ${tabName} but observed ${observedActiveTabName}`,
        );
      }
      await page.waitForTimeout(1500);
      const tabStartedAt = Date.now();

      await waitForTagSettle({
        page,
        state,
        tabName,
        tabStartedAt,
        settleMs: tabSettleMs,
        timeoutMs: perCrowdTimeoutMs,
        onProgress,
      });

      const tagGroups = state.tagGroupsByTab[tabName] || [];
      state.unresolvedTagsByTab[tabName] = tagGroups.filter(
        (tag) => !state.tagAnalysisByTagId[tag.id]?.length,
      );
      onProgress?.({
        phase: "tab_done",
        crowdId: state.crowdId,
        tabName,
        discoveredTagCount: tagGroups.length,
        resolvedTagCount: tagGroups.filter((tag) => state.tagAnalysisByTagId[tag.id]?.length).length,
      });
    }

    if (fetchJson && buildApiUrl) {
      await captureSupplementalCustomTags({
        state,
        page,
        fetchJson,
        fetchJsonViaPage,
        buildApiUrl,
        supplementalCustomTags: effectiveSupplementalCustomTags,
        onProgress,
      });
    }

    const finalSummary = await getPageCrowdSummary(page, state.expectedCrowdName);
    state.crowdName = state.crowdName || finalSummary.crowdName;
    state.crowdCount = state.crowdCount || finalSummary.crowdCount;
    state.finishedAt = new Date().toISOString();
    onProgress?.({
      phase: "crowd_done",
      crowdId: state.crowdId,
      crowdName: state.crowdName || state.expectedCrowdName,
      tagIdCount: Object.keys(state.tagAnalysisByTagId).length,
    });
    return state;
  } finally {
    page.off("response", onResponse);
  }
}
