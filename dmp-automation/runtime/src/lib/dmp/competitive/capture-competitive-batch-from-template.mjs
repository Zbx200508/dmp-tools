import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { withDmpBrowserSession } from "../execution/dmp-browser-session.mjs";
import { captureCompeteSituationOnPage } from "./capture-compete-situation.mjs";
import { parseCompetitiveTemplateBuffer } from "./parse-competitive-template-buffer.mjs";
import {assessCapture} from './validate-capture.mjs';

function normalizeText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

async function clickUnique(locator) {
  const count = await locator.count().catch(() => 0);
  if (count === 0) return; // 元素不存在，跳过（可能对话框已打开）
  if (count !== 1) {
    throw new Error(`Locator is not unique, count=${count}`);
  }
  await locator.click();
}

async function safeClick(locator) {
  const count = await locator.count().catch(() => 0);
  if (count > 0) await locator.click().catch(() => {});
}

async function ensureCompetitiveItemMode(page) {
  const mode = page.getByText("竞争商品分析", { exact: true });
  const count = await mode.count().catch(() => 0);
  if (count === 1) {
    await mode.click().catch(() => {});
    await page.waitForTimeout(500);
  }
}

async function openSettingsDialog(page) {
  const dialog = page.locator('div[id^="dlg_"]').filter({
    has: page.getByPlaceholder("输入关键词回车搜索商品", { exact: true }),
  });
  const existingCount = await dialog.count().catch(() => 0);
  if (existingCount === 0) {
    const gear = page.getByRole("button", { name: "" });
    const gearCount = await gear.count().catch(() => 0);
    if (gearCount === 0) {
      // 齿轮图标消失（DMP 改版），尝试常见设置按钮
      const altGear = page.locator('[class*="gear"], [class*="setting"], [class*="setUp"], button:has([class*="icon"])').first();
      await safeClick(altGear);
    } else {
      await gear.click().catch(() => {});
    }
  }
  const opened = await dialog
    .waitFor({ state: "visible", timeout: 5000 })
    .then(() => true)
    .catch(() => false);

  if (!opened) {
    // 对话框没能打开，是后续所有超时的根源。这里立刻诊断并明确报错，
    // 不能让代码带着一个空定位符继续跑到几十秒后才在填值步骤失败。
    await captureDiagnostics(page, "competitive-dialog-not-opened", { existingCount });
    throw new Error(
      "设置对话框未能打开（可能是 DMP 页面结构变化），已生成诊断截图到 reports/diagnostics/",
    );
  }

  return dialog;
}

async function clearExistingCompetitors(dialog) {
  const clearAll = dialog.getByText("全部删除", { exact: true });
  const count = await clearAll.count().catch(() => 0);
  if (count === 1) {
    await clearAll.click().catch(() => {});
    await dialog.waitFor({
      state: "visible",
      timeoutMs: 5000,
    }).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 600));
  }
}

async function switchToAllCategories(dialog) {
  // 搜索框默认只在当前商品所属类目范围内搜索，商品属于别的类目就搜不到。
  // 经页面实测确认：下拉触发器不会显示"本店品类"这几个字，而是直接显示
  // 当前商品的实际类目名(如"维生素/矿物质/营养包")；展开后的选项文案是"全部类目"，
  // 不是之前代码里猜测的"全部品类"——这也是之前这个函数一直静默失败的原因。
  // 定位方式改为：找到"类目"字段标签，再在其同一容器内找下拉触发器(.mx-trigger)。
  try {
    const categoryLabel = dialog.getByText("类目", { exact: true }).first();
    const labelCount = await categoryLabel.count().catch(() => 0);
    if (labelCount === 0) return false;

    const container = categoryLabel.locator("xpath=..");
    const dropdown = container.locator(".mx-trigger").first();
    const dropdownCount = await dropdown.count().catch(() => 0);
    if (dropdownCount === 0) return false;

    await dropdown.click().catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 400));

    const allCategoriesOption = dialog.getByText("全部类目", { exact: true }).first();
    const optionCount = await allCategoriesOption.count().catch(() => 0);
    if (optionCount === 0) return false;

    await allCategoriesOption.click().catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 400));
    return true;
  } catch {
    return false;
  }
}

const diagnosticsByPage=new WeakMap();
async function captureDiagnostics(page, tag, extra = {}) {
  // 截图 + 保存完整 HTML，落盘方便排查页面当时到底是什么状态
  try {
    const dir = diagnosticsByPage.get(page)||path.resolve("reports/diagnostics");
    await mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const screenshotPath = path.join(dir, `${tag}-${stamp}.png`);
    const htmlPath = path.join(dir, `${tag}-${stamp}.html`);
    await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => {});
    const html = await page.content().catch(() => null);
    if (html) await writeFile(htmlPath, html, "utf8").catch(() => {});
    console.error(
      `[competitive-diagnostic] tag=${tag} screenshot=${screenshotPath} html=${htmlPath} extra=${JSON.stringify(extra)}`,
    );
  } catch (diagError) {
    console.error(`[competitive-diagnostic] failed to capture diagnostics: ${diagError.message}`);
  }
}

async function diagnoseBlockedInput(dialog, search, keyword) {
  // 填值持续失败时截图+抓取搜索框附近的 DOM，落盘方便排查是不是被遮罩/联想面板挡住
  const page = dialog.page();
  const domInfo = await search.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const centerX = rect.x + rect.width / 2;
    const centerY = rect.y + rect.height / 2;
    const topEl = document.elementFromPoint(centerX, centerY);
    return {
      inputRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      inputDisabled: el.disabled,
      inputReadOnly: el.readOnly,
      elementAtCenterTag: topEl?.tagName || null,
      elementAtCenterClass: topEl?.className || null,
      isInputItself: topEl === el,
    };
  }).catch((e) => ({ evaluateError: e.message }));

  await captureDiagnostics(page, "competitive-fill-blocked", { keyword, domInfo });
}

async function searchCandidate(dialog, keyword) {
  const search = dialog.getByPlaceholder("输入关键词回车搜索商品", { exact: true });
  await clickUnique(search); // 搜索框必须存在

  // fill() 偶发因为页面重渲染/输入框暂时不可交互而长时间卡住（曾观察到 30s 超时）。
  // 缩短单次尝试超时并重试几次，避免整条批处理被单个商品卡死。
  const MAX_ATTEMPTS = 3;
  let lastError = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      await search.fill(keyword, { timeout: 5000 });
      await search.press("Enter", { timeout: 5000 });
      await new Promise((resolve) => setTimeout(resolve, 1800));
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  await diagnoseBlockedInput(dialog, search, keyword);
  throw lastError;
}

async function resolveCandidateRow(dialog, itemId) {
  // 优先用当前已知的哈希类名（构建产物类名，DMP 每次重新部署前端都可能变化）
  const primaryRow = dialog.locator(".dKqGwkqMj").filter({
    hasText: `ID: ${itemId}`,
  });
  const primaryCount = await primaryRow.count().catch(() => 0);
  if (primaryCount === 1) return primaryRow;

  // 类名选择器失效兜底：不依赖具体类名，只找包含目标文案的可见节点，
  // 再从它出发找最近的、同时带有"添加"按钮的祖先容器（即候选行）
  const fallbackRow = dialog
    .locator(`*:text("ID: ${itemId}")`)
    .locator("xpath=ancestor-or-self::*[.//button[contains(., '添加')]][1]")
    .first();
  const fallbackCount = await fallbackRow.count().catch(() => 0);
  if (fallbackCount >= 1) return fallbackRow;

  return null;
}

async function addCandidate(dialog, itemId, productName = "") {
  const attempts = [itemId, productName].map(normalizeText).filter(Boolean);

  for (const keyword of attempts) {
    await searchCandidate(dialog, keyword);
    const row = await resolveCandidateRow(dialog, itemId);
    if (!row) continue;

    const addButton = row.getByRole("button", { name: "添加" });
    const addCount = await addButton.count().catch(() => 0);
    if (addCount === 1) {
      await addButton.click();
      await new Promise((resolve) => setTimeout(resolve, 800));
      return {
        keyword,
        matched: true,
      };
    }
  }

  // 所有关键词都试完仍未匹配到，落盘诊断：可能是选择器仍然失效，
  // 也可能是这个商品在竞争分析里确实搜不到——截图能立刻区分这两种情况
  await captureDiagnostics(dialog.page(), "competitive-item-not-found", {
    itemId,
    productName,
    attemptedKeywords: attempts,
  });

  return {
    matched: false,
  };
}

async function confirmSelection(dialog) {
  const confirm = dialog.getByRole("button", { name: "确定" });
  await safeClick(confirm); // 确认按钮，找不到就跳过
  await dialog.waitFor({
    state: "hidden",
    timeout: 15000,
  });
}

async function waitForSelectedItem(page, itemId) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < 15000) {
    const visible = await page.evaluate((targetItemId) => {
      const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim();
      const isVisible = (el) => {
        if (!el || el.nodeType !== 1) return false;
        const style = window.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
      };

      return Array.from(document.querySelectorAll("body *"))
        .filter((node) => isVisible(node))
        .some((node) => normalize(node.textContent || "") === `ID: ${targetItemId}`);
    }, itemId).catch(() => false);

    if (visible) return true;
    await page.waitForTimeout(500);
  }

  return false;
}

async function currentSelfItemId(page) {
  return page.evaluate(() => {
    const visible = el => { const r=el.getBoundingClientRect(),s=getComputedStyle(el); return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden'; };
    const labels=[...document.querySelectorAll('body *')].filter(el=>visible(el)&&el.children.length===0&&el.textContent.trim()==='我的商品');
    for(const label of labels){let node=label;for(let i=0;i<7&&node;i++,node=node.parentElement){const text=node.innerText||'',start=text.indexOf('我的商品'),end=text.indexOf('VS',start);const scope=text.slice(start,end>start?end:start+700);const match=scope.match(/ID:\s*(\d{8,20})/);if(match)return match[1];}}
    return '';
  }).catch(() => '');
}

async function selectCompetitiveItemOnPage(page, {
  itemId,
  productName = "",
  onProgress = null,
}) {
  await ensureCompetitiveItemMode(page);
  const dialog = await openSettingsDialog(page);
  onProgress?.({
    phase: "selection_dialog_opened",
    itemId,
  });
  await clearExistingCompetitors(dialog);
  // 搜索框默认只在当前商品所属类目范围内搜索，商品若属于别的类目会搜不到，
  // 切到"全部类目"才能覆盖所有商品
  await switchToAllCategories(dialog);

  const added = await addCandidate(dialog, itemId, productName);
  if (!added.matched) {
    const cancel = dialog.getByRole("button", { name: "取消" });
    const cancelCount = await cancel.count().catch(() => 0);
    if (cancelCount === 1) {
      await cancel.click().catch(() => {});
    }
    throw new Error(`未在搜索结果中找到商品 ID ${itemId}`);
  }

  onProgress?.({
    phase: "selection_candidate_added",
    itemId,
    keyword: added.keyword,
  });
  await confirmSelection(dialog);
  const selected = await waitForSelectedItem(page, itemId);
  if (!selected) {
    throw new Error(`已确认选择，但页面未切换到商品 ID ${itemId}`);
  }

  return {
    itemId,
    productName,
    keyword: added.keyword,
  };
}

export async function captureCompetitiveBatchFromTemplate({
  cdpUrl,
  sourceFile,
  sheetName = "",
  sourceUrl = "https://dmp.taobao.com/index_new.html#!/compete/compete-situation",
  timeoutMs = 35000,
  waitAfterGotoMs = 12000,
  idleMs = 5000,
  periodDays = 15,
  dateRange = null,
  includeAudienceCharts = true,
  behaviors = ["购买"],
  maxBatches = 0,
  preserveCurrentPage = true,
  onProgress = null,
  diagnosticsDir = null,
}) {
  const fileBuffer = await readFile(sourceFile);
  const parsedTemplate = parseCompetitiveTemplateBuffer({
    buffer: fileBuffer,
    fileName: sourceFile,
    sheetName,
  });

  // 页面接口实际支持一次对比多个竞品，抓取结果里每个商品的数据都在competitorList/请求参数里
  // 按itemId独立标识，只是导出层之前没有按目标商品ID精确取值。批量大小本身不是问题根源，
  // 保持3个一批以维持抓取速度，靠export-competitive-xlsx.mjs里的精确匹配来保证数据正确。
  const BATCH_SIZE = 3;
  const records = parsedTemplate.records;
  const batches = [];
  for (let i = 0; i < records.length; i += BATCH_SIZE) {
    batches.push(records.slice(i, i + BATCH_SIZE));
  }
  const batchesToRun = maxBatches > 0 ? batches.slice(0, maxBatches) : batches;

  return withDmpBrowserSession({
    cdpUrl,
    sourceUrl,
    bootstrapRuntimeTokens: false,
    preserveCurrentPage,
    task: async ({ page }) => {
      if(diagnosticsDir)diagnosticsByPage.set(page,path.resolve(diagnosticsDir));
      // choosePage() 在没有已打开的竞争态势页面时会兜底接受任何dmp.taobao.com页面
      // (比如人群包列表页)，加上preserveCurrentPage=true默认不导航，两者叠加会导致
      // 拿到一个完全不相关的页面，后续所有"设置分析对象"按钮定位必然全部失败。
      // 这里在批量循环开始前显式校验当前页面URL，不对就强制导航一次。
      if (!page.url().includes("#!/compete/compete-situation")) {
        await page.goto(sourceUrl, { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(waitAfterGotoMs);
      }

      const results = [];
      onProgress?.({
        phase: "batch_capture_start",
        itemCount: records.length,
        batchCount: batches.length,
        batchSize: BATCH_SIZE,
      });

      for (let batchIdx = 0; batchIdx < batchesToRun.length; batchIdx += 1) {
        const batch = batchesToRun[batchIdx];
        const startedAt = new Date().toISOString();
        onProgress?.({
          phase: "batch_start",
          batchIndex: batchIdx + 1,
          totalBatches: batchesToRun.length,
          itemsInBatch: batch.map(r => r.itemId),
        });

        // 打开对话框，一次性添加本批全部商品。
        // openSettingsDialog 现在会在对话框打不开时直接抛异常（而不是静默返回空定位符），
        // 这里必须捕获，否则一批失败会让整个 for 循环中断，后面所有批次都跑不到。
        let batchSelections = [];
        let dialogOpenError = null;
        try {
          await ensureCompetitiveItemMode(page);
          const selfId = await currentSelfItemId(page);
          const dialog = await openSettingsDialog(page);
          await clearExistingCompetitors(dialog);
          // 搜索框默认只在当前商品所属类目范围内搜索，商品若属于别的类目会搜不到，
          // 切到"全部类目"才能覆盖所有商品
          await switchToAllCategories(dialog);

          for (const record of batch) {
            onProgress?.({
              phase: "batch_item_search",
              batchIndex: batchIdx + 1,
              itemId: record.itemId,
            });
            if (selfId && selfId === record.itemId) {
              batchSelections.push({ record, matched: true, selfItem: true, keyword: "" });
              continue;
            }
            const added = await addCandidate(dialog, record.itemId, record.productName || "");
            batchSelections.push({record, matched: added.matched, keyword: added.keyword || ""});
          }

          // 确认选择（关闭对话框）
          try {
            await confirmSelection(dialog);
          } catch {
            // 对话框中可能没有商品被添加，取消
            const cancel = dialog.getByRole("button", { name: "取消" });
            const cancelCount = await cancel.count().catch(() => 0);
            if (cancelCount === 1) await cancel.click().catch(() => {});
          }
        } catch (error) {
          dialogOpenError = error;
          console.error(`[competitive-batch] batch ${batchIdx + 1} failed before capture: ${error.message}`);
          // 本批全部商品标记为失败，附带具体错误原因，然后继续下一批
          batchSelections = batch.map((record) => ({
            record,
            matched: false,
            keyword: "",
            error: error.message,
          }));
        }

        // 对话框没打开时，没有任何商品被选中，抓取也没有意义，直接跳过本批的抓取步骤
        let capture = null, captureError = null;
        if (!dialogOpenError && batchSelections.some(s=>s.matched)) try {
          capture = await captureCompeteSituationOnPage({
              page,
              sourceUrl,
              timeoutMs,
              waitAfterGotoMs,
              idleMs,
              periodDays,
              dateRange,
              includeAudienceCharts,
              behaviors,
              preserveCurrentPage: true,
              onProgress,
            });
        } catch(error) { captureError = error.message; }

        // 为整批分配结果
        for (const sel of batchSelections) {
          const globalIndex = batchIdx * BATCH_SIZE + batchSelections.indexOf(sel) + 1;
          if (sel.matched && capture && !captureError) {
            const assessment=assessCapture(capture,sel.record.itemId,dateRange);
            results.push({
              index: globalIndex,
              input: sel.record,
              selection: {
                itemId: sel.record.itemId,
                productName: sel.record.productName || "",
                keyword: sel.keyword,
                batchIndex: batchIdx + 1,
                role: sel.selfItem ? 'self_item' : 'competitor_item',
              },
              capture,
              status: assessment.complete ? "captured" : "partial_capture",
              validation: assessment.validation,
              startedAt,
              endedAt: new Date().toISOString(),
            });
            onProgress?.({
              phase: "batch_item_done",
              index: globalIndex,
              itemId: sel.record.itemId,
              batchIndex: batchIdx + 1,
            });
          } else if (sel.skippedSelf) {
            results.push({index: globalIndex, input: sel.record, status: "skipped_self", error: "输入商品是当前分析本品，不作为竞争商品重复添加", startedAt, endedAt: new Date().toISOString()});
          } else {
            const notFound = !sel.error && !captureError;
            const errorMessage = captureError || sel.error || `未在搜索结果中找到商品 ID ${sel.record.itemId}`;
            results.push({
              index: globalIndex,
              input: sel.record,
              status: notFound ? "item_not_found" : "failed",
              code: notFound ? 'ITEM_NOT_FOUND' : sel.error ? 'SELECTION_FAILED' : 'CAPTURE_FAILED',
              scope: 'competitive_item_selector',
              error: captureError || errorMessage,
              startedAt,
              endedAt: new Date().toISOString(),
            });
            onProgress?.({
              phase: "batch_item_failed",
              index: globalIndex,
              itemId: sel.record.itemId,
              error: errorMessage,
            });
          }
        }
      }

      return {
        status: "captured",
        sourceFile,
        sourceUrl,
        template: {
          sheetName: parsedTemplate.sheetName,
          headers: parsedTemplate.headers,
          itemCount: parsedTemplate.records.length,
        },
        results,
        summary: {
          itemCount: parsedTemplate.records.length,
          batchCount: batchesToRun.length,
          requestedMaxBatches: maxBatches || null,
          capturedCount: results.filter((item) => item.status === "captured").length,
          partialCount: results.filter((item) => item.status === "partial_capture").length,
          failedCount: results.filter((item) => item.status === "failed").length,
          notFoundCount: results.filter((item) => item.status === "item_not_found").length,
        },
      };
    },
  });
}
