import { spawn } from "node:child_process";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";

import { buildCopyBatchPreview } from "../../dmp/crowd-copy/build-copy-batch-preview.mjs";
import { buildCopyBatchTemplate } from "../../dmp/crowd-copy/build-copy-batch-template.mjs";
import { executeRequestFirst } from "../../../commands/dmp/run.mjs";
import { resolveCustomCrowdExpression } from "../../dmp/audience/resolve-custom-crowd-expression.mjs";
import { resolveAudienceQuery } from "../../dmp/audience/resolve-audience-query.mjs";
import { parseCopyBatchTemplateBuffer } from "../../dmp/crowd-copy/parse-copy-batch-template-buffer.mjs";
import { readCrowdFromBrowserSession } from "../../dmp/crowd-copy/read-crowd-from-browser.mjs";
import { compileCopyExistingBatchRows, executeCopyExistingBatch } from "../../dmp/execution/copy-existing-batch-executor.mjs";
import { executeCompiledCrowdRows } from "../../dmp/execution/execute-compiled-crowd.mjs";
import { loadTagCatalogMap } from "../../dmp/crowd-copy/load-tag-catalog-map.mjs";
import { exportTagAnalysisXlsx } from "../../dmp/tag-analysis/reporting/export-tag-analysis-xlsx.mjs";
import { executeTagAnalysis } from "../../dmp/tag-analysis/run-tag-analysis.mjs";
import { suggestTagsWithFallback as suggestTags } from "../../dmp/tag-catalog/suggest-tags-with-fallback.mjs";
import { resolveKeywordBehaviorQuery } from "../../dmp/tag-catalog/resolvers/keyword-behavior.mjs";
import { executeCompetitiveWorkflow } from "../../dmp/competitive/run-competitive-workflow.mjs";
import { parseCompetitiveTemplateBuffer } from "../../dmp/competitive/parse-competitive-template-buffer.mjs";
import { parseCrowdIdTemplateBuffer } from "../../dmp/tag-analysis/parse-crowd-id-template-buffer.mjs";
import { listCrowdsForPortrait } from "../../dmp/tag-analysis/list-crowds-for-portrait.mjs";
import { fetchWanxiangCampaignList, fetchWanxiangCampaignCrowds, findWanxiangPlansByCrowdId } from "../../dmp/wanxiang/scrape-wanxiang-api.mjs";
import { buildWanxiangCrowds } from "../../dmp/wanxiang/build-wanxiang-crowds.mjs";
import { buildAttachmentReceivedCard, buildCompetitiveCaptureCurrentCard, buildCompetitiveDateRangePromptCard, buildCompetitiveExecutionResultCard, buildCompetitiveRunPreviewCard, buildCompetitiveTemplateCard, buildCompetitiveWorkflowCard, buildCrowdCopyBatchExecutionCard, buildCrowdCopyBatchPreviewCard, buildCrowdCopyBatchTemplateCard, buildCrowdCopyResultCard, buildCustomCrowdCopyCard, buildCustomCrowdNaturalLanguageCard, buildCustomCrowdRetryCard, buildCustomCrowdSceneCard, buildCustomCrowdTemplateCard, buildCustomCrowdWorkflowCard, buildExecutionResultCard, buildHelpCard, buildPendingInputCard, buildPortraitCrowdIdPreviewCard, buildPortraitCrowdListCard, buildPortraitInsightWorkflowCard, buildResolutionCard, buildRunPreviewCard, buildStatusCard, buildSuggestionCard, buildTagAnalysisResultCard, buildTagAnalysisScopePromptCard, buildWanxiangCrowdIdInputCard, buildWanxiangPlanSelectCard, buildWanxiangParamCard, buildWanxiangPreviewCard, buildWanxiangResultCard } from "./cards/index.mjs";
import { importSheetFile, sendInteractiveCard, sendTextMessage } from "./lark-cli-client.mjs";
import { parseMessageIntent } from "./parse-intent.mjs";
import { SessionStore } from "./session-store.mjs";

function extractTextFromWebhookContent(content) {
  if (!content) return "";
  if (typeof content === "string") {
    try {
      const parsed = JSON.parse(content);
      return parsed.text || content;
    } catch {
      return content;
    }
  }
  return content.text || "";
}

function getActionValue(payload) {
  return (
    payload?.action?.value ||
    payload?.event?.action?.value ||
    payload?.actions?.[0]?.value ||
    {}
  );
}

function getActionOption(payload) {
  const option =
    (
      payload?.action?.option ||
      payload?.event?.action?.option ||
      payload?.actions?.[0]?.option ||
      null
    );
  if (option && typeof option === "object") {
    return option.value || option.option || option.text || null;
  }
  return option;
}

function buildPendingRouteKey(chatId, senderId) {
  return `${String(chatId || "").trim()}::${String(senderId || "").trim()}`;
}

function routeStateKey(chatId, senderId) {
  return buildPendingRouteKey(chatId, senderId);
}

function parseRawMessageContent(event) {
  const rawContent = event?.raw?.event?.message?.content;
  if (!rawContent || typeof rawContent !== "string") return null;
  try {
    return JSON.parse(rawContent);
  } catch {
    return null;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildCdpVersionUrl(cdpUrl) {
  const url = new URL(cdpUrl);
  url.pathname = "/json/version";
  url.search = "";
  url.hash = "";
  return url.toString();
}

async function isCdpReady(cdpUrl, timeoutMs = 1500) {
  const url = buildCdpVersionUrl(cdpUrl);
  const client = url.startsWith("https:") ? https : http;
  return new Promise((resolve) => {
    const request = client.get(url, { timeout: timeoutMs }, (response) => {
      response.resume();
      resolve(Boolean(response.statusCode && response.statusCode >= 200 && response.statusCode < 300));
    });
    request.on("timeout", () => {
      request.destroy();
      resolve(false);
    });
    request.on("error", () => resolve(false));
  });
}

async function ensureDmpBrowserReady(cdpUrl) {
  if (await isCdpReady(cdpUrl)) {
    return {
      ready: true,
      autoStarted: false,
    };
  }

  const isWindows = process.platform === "win32";
  const launcherPath = isWindows
    ? path.resolve("启动谷歌.bat")
    : path.resolve("scripts/start-debug-chrome.sh");
  const port = new URL(cdpUrl).port || "9222";
  const child = spawn(isWindows ? "cmd.exe" : launcherPath,
    isWindows ? ["/c", launcherPath] : [], {
    cwd: path.resolve("."),
    detached: true,
    stdio: "ignore",
    env: {
      ...process.env,
      DMP_CDP_PORT: port,
    },
  });
  child.unref();

  for (let attempt = 0; attempt < 20; attempt += 1) {
    await sleep(1000);
    if (await isCdpReady(cdpUrl, 2000)) {
      return {
        ready: true,
        autoStarted: true,
      };
    }
  }

  return {
    ready: false,
    autoStarted: true,
  };
}

function classifyCustomCrowdExecutionError(error) {
  const message = String(error?.message || error || "");
  if (
    message.includes("connect ECONNREFUSED") ||
    message.includes("connectOverCDP") ||
    message.includes("CDP browser unavailable")
  ) {
    return "browser_unavailable";
  }
  if (message.includes("Timed out extracting runtime DMP tokens")) {
    return "login_required";
  }
  return "execution_failed";
}

async function findCustomCrowdConfigPath(service, session) {
  if (session?.configPath) return session.configPath;
  const configDir = path.resolve(service.config.bot.stateDir, "custom-crowd-configs");
  const filePrefix = `feishu-${session.id}-`;
  const entries = await readdir(configDir).catch(() => []);
  const matched = entries
    .filter((name) => name.startsWith(filePrefix) && name.endsWith(".json"))
    .sort()
    .pop();
  return matched ? path.join(configDir, matched) : null;
}

async function sendCustomCrowdExecutionRetryCard(service, {
  chatId,
  session,
  fileName,
  error,
  autoStarted = false,
}) {
  const failureKind = classifyCustomCrowdExecutionError(error);
  if (failureKind === "browser_unavailable") {
    await service.messenger.sendInteractiveCard({
      chatId,
      card: buildCustomCrowdRetryCard({
        title: "浏览器启动失败",
        template: "red",
        fileName,
        sessionId: session.id,
        lines: [
          "已自动尝试拉起项目专用 CDP 浏览器，但当前仍未连接成功。",
          `CDP 地址：\`${service.config.dmp.defaultCdpUrl}\``,
          "请确认本机 Chrome 没有被系统拦截后，点击下方按钮继续执行。",
        ],
      }),
    });
    return;
  }

  if (failureKind === "login_required") {
    await service.messenger.sendInteractiveCard({
      chatId,
      card: buildCustomCrowdRetryCard({
        title: "等待登录达摩盘",
        template: "orange",
        fileName,
        sessionId: session.id,
        lines: [
          autoStarted ? "已自动拉起项目专用 Chrome，并复用当前工程的专用 profile。" : "已检测到项目专用 Chrome 处于可连接状态。",
          "请在当前 CDP 浏览器页完成达摩盘登录，登录态会持续写入项目专用 profile，后续自动复用。",
          "登录完成后，点击下方按钮继续执行圈包，无需重新上传附件。",
        ],
      }),
    });
    return;
  }

  await service.messenger.sendInteractiveCard({
    chatId,
    card: buildStatusCard({
      title: "圈包执行失败",
      template: "red",
      lines: [
        fileName ? `附件：\`${fileName}\`` : null,
        `状态：${String(error?.message || error || "执行失败")}`,
      ],
    }),
  });
}

async function resumeCustomCrowdExecution(service, {
  chatId,
  session,
  fileName,
}) {
  const configPath = await findCustomCrowdConfigPath(service, session);
  if (!configPath) {
    await service.messenger.sendInteractiveCard({
      chatId,
      card: buildStatusCard({
        title: "圈包执行失败",
        template: "red",
        lines: [
          "未找到可继续执行的圈包配置文件。",
          "请重新上传商品 ID 模板后再试。",
        ],
      }),
    });
    return null;
  }

  const preparedSession = session.configPath
    ? session
    : await service.sessions.saveSession({
        ...session,
        configPath,
      });

  const browserState = await ensureDmpBrowserReady(service.config.dmp.defaultCdpUrl);
  if (!browserState.ready) {
    await sendCustomCrowdExecutionRetryCard(service, {
      chatId,
      session: preparedSession,
      fileName: fileName || preparedSession.uploadFileName || "custom-upload.xlsx",
      error: new Error(`CDP browser unavailable: ${service.config.dmp.defaultCdpUrl}`),
      autoStarted: browserState.autoStarted,
    });
    return null;
  }

  try {
    const executionResult = await executeRequestFirst({
      config: configPath,
      "cdp-url": service.config.dmp.defaultCdpUrl,
    });
    const nextSession = await service.sessions.saveSession({
      ...preparedSession,
      executionResult,
    });
    await service.sessions.clearPendingInput(buildPendingRouteKey(chatId, preparedSession.senderId));
    await service.messenger.sendInteractiveCard({
      chatId,
      card: buildExecutionResultCard(nextSession),
    });
    return nextSession;
  } catch (error) {
    await sendCustomCrowdExecutionRetryCard(service, {
      chatId,
      session: preparedSession,
      fileName: fileName || preparedSession.uploadFileName || "custom-upload.xlsx",
      error,
      autoStarted: browserState.autoStarted,
    });
    return null;
  }
}

function getFileResourceFromEvent(event) {
  const normalizedFile = Array.isArray(event?.resources)
    ? event.resources.find((item) => item.type === "file" && item.fileKey)
    : null;
  if (normalizedFile) return normalizedFile;

  const rawContent = parseRawMessageContent(event);
  if (rawContent?.file_key) {
    return {
      type: "file",
      fileKey: rawContent.file_key,
      fileName: rawContent.file_name || rawContent.fileName || null,
    };
  }

  return null;
}

function getRawFileKey(event) {
  return parseRawMessageContent(event)?.file_key || null;
}

function buildPendingPrompt(resolutionPayload) {
  const resolution = resolutionPayload?.resolution;
  if (!resolution) return null;

  if (resolution.resolverId === "keyword_behavior_v1") {
    return {
      type: "keyword_behavior_v1",
      summary: "这个标签还需要补充“类目 + 关键词 + 周期/行为”信息。",
      example: "保健品类里的维生素、辅酶关键词，近90天搜索",
    };
  }

  if (resolution.resolverId === "peer_item_behavior_v1") {
    return {
      type: "peer_item_behavior_v1",
      summary: "这个标签还需要补充“宝贝ID + 行为 + 周期”信息。",
      example: "649453522241 搜索 90天",
    };
  }

  if (resolution.resolverId === "competitor_shop_behavior_v1") {
    return {
      type: "competitor_shop_behavior_v1",
      summary: "这个标签还需要补充“竞店 + 行为 + 周期”信息。",
      example: "竞店A 搜索 90天",
    };
  }

  if (resolution.resolverId === "shop_item_behavior_v1") {
    return {
      type: "shop_item_behavior_v1",
      summary: "这个标签还需要补充“店铺宝贝 + 行为 + 周期”信息。",
      example: "鱼油单品 搜索 30天",
    };
  }

  if (resolution.resolverId === "shop_page_behavior_v1") {
    return {
      type: "shop_page_behavior_v1",
      summary: "这个标签还需要补充“淘积木页面 + 行为 + 周期”信息。",
      example: "618会场 点击 30天",
    };
  }

  if (resolution.resolverId === "promotion_retarget_v1") {
    return {
      type: "promotion_retarget_v1",
      summary: "这个标签还需要补充“流量宝活动 + 时间条件”信息。",
      example: "活动A 最近30天",
    };
  }

  if (resolution.status === "needs_confirmation") {
    return {
      type: resolution.resolverId || "generic",
      summary: "当前标签还需要补充必要圈选信息。",
      example: "请直接回复该标签所需的条件描述",
    };
  }

  return null;
}

function shouldAskForMoreInput(resolutionPayload) {
  const resolution = resolutionPayload?.resolution;
  if (!resolution) return false;
  if (resolution.resolverId === "custom_crowd_expression_v1") {
    return false;
  }
  if (resolution.resolverId === "peer_item_behavior_v1" && resolution.status !== "draft_ready") {
    return true;
  }
  if (resolution.resolverId === "keyword_behavior_v1" && resolution.status !== "resolved") {
    return true;
  }
  if (resolution.status === "needs_confirmation") {
    return true;
  }
  return false;
}

function canExecuteResolution(session) {
  const resolution = session?.resolution?.resolution;
  const hasTag = Boolean(session?.selectedTagId);
  if (!resolution) return hasTag;
  if (resolution.resolverId === "custom_crowd_expression_v1") {
    return resolution.status === "resolved";
  }
  if (resolution.resolverId === "keyword_behavior_v1") {
    return resolution.status === "resolved" && Boolean(resolution.compiled?.logicTree);
  }
  // 有 compiledDraft → 传统方式可执行
  if (resolution.compiledDraft?.createRequestPreview) return true;
  // 有选中的 tagId → 将走动态 fallback
  if (hasTag) return true;
  return false;
}

function buildExecutableRowsFromResolution(session) {
  const resolution = session?.resolution?.resolution;
  if (!resolution) return { executableRows: [], blockedRows: [] };

  const crowdName =
    session?.draftCrowdName ||
    resolution?.draft?.crowdName ||
    `NL_${Date.now().toString().slice(-6)}`;

  if (resolution.resolverId === "custom_crowd_expression_v1") {
    return {
      executableRows: [{
        rowNumber: 1,
        crowdName,
        coverageRequestBody: resolution.compiledDraft.coverageRequestPreview,
        createRequestBody: {
          ...resolution.compiledDraft.createRequestPreview,
          crowdName,
        },
        appliedChanges: [],
      }],
      blockedRows: [],
    };
  }

  if (resolution.resolverId === "keyword_behavior_v1" && resolution.compiled?.logicTree) {
    const selectTagOptionSet = resolution.compiled.selectTagOptionSet;
    return {
      executableRows: [{
        rowNumber: 1,
        crowdName,
        coverageRequestBody: {
          selectTagOptionSet,
        },
        createRequestBody: {
          crowdNew: 1,
          crowdName,
          groupId: "0",
          validDate: new Date(Date.now() + 29 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
          extra: {
            solidate: "0",
            APPLICATION_SCENE: "0",
            DMP_PLUS: 1,
            combineRecommendIds: "",
            relateRecommendIds: "",
            autoExtendDate: "true",
            lbsStorageData: "{}",
            DMP_CROWD_NEW_UE: "1",
          },
          selectTagOptionSet,
          lookalikeAlgoType: 0,
          businessType: 1,
          isIter: "0",
          iterTarget: "1",
          deliverAppIdLst: [74, -1],
          lookalikeTargetCoverage: "",
          pageDuration: "UNRESOLVED_PAGE_DURATION_MS",
        },
        appliedChanges: [],
      }],
      blockedRows: [],
    };
  }

  if (resolution.compiledDraft?.createRequestPreview && resolution.compiledDraft?.coverageRequestPreview) {
    return {
      executableRows: [{
        rowNumber: 1,
        crowdName,
        coverageRequestBody: resolution.compiledDraft.coverageRequestPreview,
        createRequestBody: {
          ...resolution.compiledDraft.createRequestPreview,
          crowdName,
        },
        appliedChanges: [],
      }],
      blockedRows: [],
    };
  }

  return {
    executableRows: [],
    blockedRows: [{
      rowNumber: 1,
      targetCrowdName: crowdName,
      issues: ["当前解析结果尚未编译为可执行请求。"],
    }],
  };
}

function findCandidateByTagId(session, tagId) {
  return (session?.suggestions?.candidates || []).find((candidate) => candidate.tagId === String(tagId)) || null;
}

async function resolveWithFixedTag(service, { query, tagId, scenarioKey }) {
  return resolveAudienceQuery({
    catalogFile: service.config.dmp.catalogFile,
    query,
    preferredTagId: tagId,
    preferredTagPoolFile: service.config.dmp.preferredTagPoolFile,
    scenarioKey: scenarioKey || service.config.dmp.defaultScenarioKey,
    historyTagStatsFile: service.config.dmp.historyTagStatsFile,
    historyReportsDir: service.config.dmp.historyReportsDir,
    llmConfig: service.config.llm,
  });
}

function getPayloadChatId(payload) {
  return (
    payload?.open_chat_id ||
    payload?.context?.open_chat_id ||
    payload?.event?.context?.open_chat_id ||
    payload?.chat_id ||
    null
  );
}

function getPayloadUserId(payload) {
  return (
    payload?.open_id ||
    payload?.operator?.open_id ||
    payload?.event?.operator?.open_id ||
    payload?.user?.open_id ||
    null
  );
}

function getScenarioKeyForCustomCrowdScene(scene, defaultScenarioKey) {
  if (scene === "competitor_item_analysis") return "competitor_item";
  if (scene === "category_analysis") return "custom_crowd_base";
  if (scene === "shop_audience_analysis") return "retargeting_shop";
  if (scene === "prospecting_growth_analysis") return "prospecting_exclude_buyers";
  if (scene === "luxury_circle_analysis") return "luxury_high_value";
  return defaultScenarioKey;
}

function extractCrowdId(value) {
  const text = String(value || "").trim();
  if (!text) return null;
  const directMatch = text.match(/^\d{5,}$/);
  if (directMatch) return directMatch[0];
  const embeddedMatch = text.match(/(?:crowd[_\s-]*id|人群包[_\s-]*id|id)[:：]?\s*(\d{5,})/i);
  if (embeddedMatch) return embeddedMatch[1];
  return null;
}


async function cleanupOldFiles(){const n=Date.now();const r=[{d:"reports/diagnostics",a:3*24*3600000},{d:"竞争态势分析下载",a:14*24*3600000},{d:"reports/custom-crowd",a:14*24*3600000},{d:"画像获取下载",a:14*24*3600000},{d:"state/lark-bot/custom-crowd-configs",a:30*24*3600000},{d:"state/lark-bot/competitive-configs",a:30*24*3600000}];for(const{d,a}of r){try{const e=await readdir(d,{withFileTypes:true}).catch(()=>[]);for(const t of e){if(!t.isFile())continue;const p=path.join(d,t.name);try{const s=await stat(p);if(n-s.mtimeMs>a)await rm(p,{force:true})}catch{}}}catch{}}}

function collectExecutionCrowdNames(session) {
  const execution = session.executionResult?.execution || {};
  const verification = execution.finalVerification || execution.verification || {};
  const found = Array.isArray(verification.found) ? verification.found : [];
  if (found.length) {
    return [...new Set(found.map((item) => String(item).trim()).filter(Boolean))];
  }

  const expected = session.executionResult?.planSummary?.expectedCrowdNames || [];
  const expectedNames = [...new Set((expected || []).map((item) => String(item).trim()).filter(Boolean))];
  if (expectedNames.length) {
    return expectedNames;
  }

  const copyBatchExecution = session.copyBatchExecution || {};
  const batchVerification = copyBatchExecution.finalVerification || copyBatchExecution.verification || {};
  const batchFound = Array.isArray(batchVerification.found) ? batchVerification.found : [];
  if (batchFound.length) {
    return [...new Set(batchFound.map((item) => String(item).trim()).filter(Boolean))];
  }

  const batchResults = Array.isArray(copyBatchExecution.results)
    ? copyBatchExecution.results.map((item) => String(item?.crowdName || "").trim()).filter(Boolean)
    : [];
  return [...new Set(batchResults)];
}

function parseDelimitedText(value) {
  return String(value || "")
    .split(/[,\n，；;、]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function selectCrowdNamesForTagAnalysis(text, availableCrowdNames) {
  const allNames = [...new Set((availableCrowdNames || []).map((item) => String(item).trim()).filter(Boolean))];
  let selected = allNames.slice();
  const lines = String(text || "")
    .split(/\n+/)
    .map((item) => item.trim())
    .filter(Boolean);
  let matchedRuleCount = 0;

  for (const line of lines) {
    if (/^全量$/i.test(line)) {
      selected = allNames.slice();
      matchedRuleCount += 1;
      continue;
    }

    const indexMatch = line.match(/^(?:序号|编号|indexes?)[:：]?\s*(.+)$/i);
    if (indexMatch) {
      const indexes = parseDelimitedText(indexMatch[1])
        .map((item) => Number(item))
        .filter((item) => Number.isInteger(item) && item > 0);
      selected = indexes
        .map((index) => allNames[index - 1] || null)
        .filter(Boolean);
      matchedRuleCount += 1;
      continue;
    }

    const keywordMatch = line.match(/^(?:关键词|名称关键词|包含)[:：]?\s*(.+)$/i);
    if (keywordMatch) {
      const keywords = parseDelimitedText(keywordMatch[1]);
      selected = selected.filter((name) => keywords.some((keyword) => name.includes(keyword)));
      matchedRuleCount += 1;
      continue;
    }

    const excludeMatch = line.match(/^(?:排除关键词|排除|exclude)[:：]?\s*(.+)$/i);
    if (excludeMatch) {
      const keywords = parseDelimitedText(excludeMatch[1]);
      selected = selected.filter((name) => !keywords.some((keyword) => name.includes(keyword)));
      matchedRuleCount += 1;
      continue;
    }
  }

  if (matchedRuleCount === 0 && lines.length === 1) {
    const line = lines[0];
    if (/^\d+(?:[\s,，、]+\d+)*$/.test(line)) {
      const indexes = parseDelimitedText(line)
        .map((item) => Number(item))
        .filter((item) => Number.isInteger(item) && item > 0);
      selected = indexes
        .map((index) => allNames[index - 1] || null)
        .filter(Boolean);
    } else {
      selected = selected.filter((name) => name.includes(line));
    }
  }

  return [...new Set(selected)];
}

function buildArtifactBaseName(session) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  return `feishu-${session.id}-${stamp}`;
}

function formatFileStamp() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}-${pad(now.getMinutes())}`;
}

async function createCompetitiveConfigArtifact(service, {
  session,
  parsedTemplate,
  buildEnabled = false,
  captureEnabled = true,
}) {
  const baseName = buildArtifactBaseName(session);
  const configDir = path.join(service.config.bot.stateDir, "competitive-configs");
  const reportDir = path.resolve("竞争态势分析下载");
  await mkdir(configDir, { recursive: true });
  await mkdir(reportDir, { recursive: true });

  const configPath = path.join(configDir, `${baseName}.json`);
  const sourceFile = path.join(configDir, `${baseName}-${parsedTemplate.fileName || "upload.xlsx"}`);

  if (parsedTemplate?.buffer) {
    await writeFile(sourceFile, parsedTemplate.buffer);
  }

  const dateRange = session?.competitiveDateRange || null;
  const periodDays = dateRange ? "90" : (session?.crowdPeriod || "90");
  const period = dateRange
    ? `${dateRange.beginDate} 至 ${dateRange.endDate}`
    : `最近${periodDays}天`;

  const itemCount = parsedTemplate?.records?.length || 0;
  const readableXlsx = `${itemCount}个商品-竞争态势分析-${formatFileStamp()}.xlsx`;

  const configPayload = {
    sourceFile,
    catalogFile: service.config.dmp.catalogFile,
    preferredTagPoolFile: service.config.dmp.preferredTagPoolFile,
    historyReportsDir: service.config.dmp.historyReportsDir,
    scenarioKey: "competitor_item",
    searchKeyword: "同行",
    tagName: "同行宝贝行为人群",
    period,
    crowdNamePrefix: "competitive",
    behaviorPresets: [
      {
        name: "搜索",
        behaviors: ["搜索"],
      },
      {
        name: "收藏加购",
        behaviors: ["收藏", "加购"],
      },
      {
        name: "购买",
        behaviors: ["购买"],
      },
    ],
    build: {
      enabled: buildEnabled,
    },
    capture: {
      enabled: captureEnabled,
      selectionFromSource: true,
      sourceUrl: "https://dmp.taobao.com/index_new.html#!/compete/compete-situation",
      waitAfterGotoMs: 12000,
      idleMs: 5000,
      timeoutMs: 35000,
      ...(dateRange ? { dateRange } : {}),
    },
    output: {
      reportFile: path.join(reportDir, `${baseName}.json`),
      xlsxFile: path.join(reportDir, readableXlsx),
    },
  };

  await writeFile(configPath, JSON.stringify(configPayload, null, 2), "utf8");
  return {
    configPath,
    sourceFile,
    reportFile: configPayload.output.reportFile,
    xlsxFile: path.join(reportDir, readableXlsx),
  };
}

async function createCustomCrowdUploadConfigArtifact(service, {
  session,
  fileName,
  fileBuffer,
}) {
  const baseName = buildArtifactBaseName(session);
  const configDir = path.join(service.config.bot.stateDir, "custom-crowd-configs");
  const reportDir = path.resolve("reports/custom-crowd");
  await mkdir(configDir, { recursive: true });
  await mkdir(reportDir, { recursive: true });

  const configPath = path.join(configDir, `${baseName}.json`);
  const sourceFile = path.join(configDir, `${baseName}-${fileName || "upload.xlsx"}`);
  await writeFile(sourceFile, fileBuffer);

  const dateRange = session?.competitiveDateRange || null;
  const periodDays = dateRange ? "90" : (session?.crowdPeriod || "90");
  const period = dateRange
    ? `${dateRange.beginDate} 至 ${dateRange.endDate}`
    : `最近${periodDays}天`;

  const configPayload = {
    sourceFile,
    catalogFile: service.config.dmp.catalogFile,
    preferredTagPoolFile: service.config.dmp.preferredTagPoolFile,
    historyReportsDir: service.config.dmp.historyReportsDir,
    tagName: "同行宝贝行为人群",
    period,
    crowdNamePrefix: "shop_item",
    behaviorPresets: [
      {
        name: "搜索",
        behaviors: ["搜索"],
      },
      {
        name: "收藏加购",
        behaviors: ["收藏", "加购"],
      },
      {
        name: "购买",
        behaviors: ["购买"],
      },
    ],
    output: {
      reportFile: path.join(reportDir, `${baseName}.json`),
    },
    runtime: {
      mode: "request_first",
      verifyListPage: true,
      skipExisting: true,
    },
  };

  await writeFile(configPath, JSON.stringify(configPayload, null, 2), "utf8");
  return {
    configPath,
    sourceFile,
    reportFile: configPayload.output.reportFile,
  };
}

async function createCompetitiveCaptureOnlyConfigArtifact(service, session, dateRange = null) {
  const baseName = buildArtifactBaseName(session);
  const configDir = path.join(service.config.bot.stateDir, "competitive-configs");
  const reportDir = path.resolve("竞争态势分析下载");
  await mkdir(configDir, { recursive: true });
  await mkdir(reportDir, { recursive: true });

  const configPath = path.join(configDir, `${baseName}-capture-only.json`);
  const configPayload = {
    build: {
      enabled: false,
    },
    capture: {
      enabled: true,
      sourceUrl: "https://dmp.taobao.com/index_new.html#!/compete/compete-situation",
      waitAfterGotoMs: 12000,
      idleMs: 5000,
      timeoutMs: 35000,
      ...(dateRange ? { dateRange } : {}),
    },
    output: {
      reportFile: path.join(reportDir, `${baseName}.json`),
      xlsxFile: path.join(reportDir, `竞争态势分析-${formatFileStamp()}.xlsx`),
    },
  };
  await writeFile(configPath, JSON.stringify(configPayload, null, 2), "utf8");
  return {
    configPath,
    reportFile: configPayload.output.reportFile,
    xlsxFile: configPayload.output.xlsxFile,
  };
}

async function createTagAnalysisArtifacts(service, session, crowdNames, {
  onConfigReady = null,
  onProgress = null,
  crowdIds = null,
  crowdConcurrency = 3,
} = {}) {
  const baseName = buildArtifactBaseName(session);
  const reportDir = path.resolve("画像获取下载");
  const tempConfigDir = path.join(service.config.bot.stateDir, "tag-analysis-configs");
  await mkdir(reportDir, { recursive: true });
  await mkdir(tempConfigDir, { recursive: true });

  const reportFile = path.join(reportDir, `${baseName}.json`);
  const crowdCount = (Array.isArray(crowdIds) ? crowdIds.length : 0) + (Array.isArray(crowdNames) ? crowdNames.length : 0) || crowdNames?.length || 0;
  const readableXlsx = `${crowdCount}个包-画像分析-${formatFileStamp()}.xlsx`;
  const outputFile = path.join(reportDir, readableXlsx);
  const configPath = path.join(tempConfigDir, `${baseName}.json`);
  const configPayload = {
    mode: "crowd_perspective",
    ...(Array.isArray(crowdIds) && crowdIds.length ? { crowdIds } : {}),
    ...(Array.isArray(crowdNames) && crowdNames.length ? { crowdNames } : {}),
    output: {
      reportFile,
    },
    runtime: {
      profile: "fast",
      includedTabs: ["用户特征", "品类特征"],
      crowdConcurrency,
      enableRecursiveDrilldown: false,
    },
  };

  await writeFile(configPath, JSON.stringify(configPayload, null, 2), "utf8");
  await onConfigReady?.({
    configPath,
    reportFile,
    outputFile,
  });

  const tagAnalysisResult = await executeTagAnalysis({
    config: configPath,
    "cdp-url": service.config.dmp.defaultCdpUrl,
    onProgress,
  });
  const tagAnalysisReportExport = await exportTagAnalysisXlsx({
    reportPayload: tagAnalysisResult,
    outputFile,
  });

  return {
    configPath,
    tagAnalysisResult,
    tagAnalysisReportExport,
  };
}

async function sendTagAnalysisOutputs(service, { chatId, session }) {
  const reportExport = session.tagAnalysisReportExport || {};
  let nextSession = session;

  if (!reportExport.sheetUrl && reportExport.outputFile) {
    try {
      const importName = `画像整合-${String(session.id || "").slice(0, 8)}-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`;
      const imported = await importSheetFile({
        filePath: reportExport.outputFile,
        name: importName,
      });
      const sheetUrl = imported?.data?.url || "";
      const sheetToken = imported?.data?.token || "";
      if (sheetUrl) {
        nextSession = await service.sessions.saveSession({
          ...session,
          tagAnalysisReportExport: {
            ...reportExport,
            sheetUrl,
            sheetToken,
          },
        });
      }
    } catch (error) {
      console.error(`[lark-bot] tag analysis sheet import failed: ${error.stack || error.message}`);
    }
  }

  if (!nextSession.tagAnalysisReportExport?.sheetUrl) {
    const publicBaseUrl = String(service.config.bot.publicBaseUrl || "").trim().replace(/\/$/, "");
    const downloadUrl = publicBaseUrl && reportExport.outputFile
      ? `${publicBaseUrl}/downloads/tag-analysis/${encodeURIComponent(session.id)}`
      : "";
    if (downloadUrl) {
      nextSession = await service.sessions.saveSession({
        ...nextSession,
        tagAnalysisReportExport: {
          ...(nextSession.tagAnalysisReportExport || {}),
          downloadUrl,
        },
      });
    }
  }

  await service.messenger.sendInteractiveCard({
    chatId,
    card: buildTagAnalysisResultCard(nextSession),
  });
}

async function sendCompetitiveOutputs(service, { chatId, session }) {
  const result = session.competitiveExecutionResult || {};
  const reportExport = result.reportExport || {};
  let nextSession = session;

  if (!reportExport.sheetUrl && reportExport.outputFile) {
    try {
      const importName = `竞争态势-${String(session.id || "").slice(0, 8)}-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`;
      const imported = await importSheetFile({
        filePath: reportExport.outputFile,
        name: importName,
      });
      const sheetUrl = imported?.data?.url || "";
      const sheetToken = imported?.data?.token || "";
      if (sheetUrl) {
        nextSession = await service.sessions.saveSession({
          ...session,
          competitiveExecutionResult: {
            ...result,
            reportExport: {
              ...reportExport,
              sheetUrl,
              sheetToken,
            },
          },
        });
      }
    } catch (error) {
      console.error(`[lark-bot] competitive sheet import failed: ${error.stack || error.message}`);
    }
  }

  if (!nextSession.competitiveExecutionResult?.reportExport?.sheetUrl) {
    const publicBaseUrl = String(service.config.bot.publicBaseUrl || "").trim().replace(/\/$/, "");
    const downloadUrl = publicBaseUrl && reportExport.outputFile
      ? `${publicBaseUrl}/downloads/competitive/${encodeURIComponent(session.id)}`
      : "";
    if (downloadUrl) {
      nextSession = await service.sessions.saveSession({
        ...nextSession,
        competitiveExecutionResult: {
          ...(nextSession.competitiveExecutionResult || {}),
          reportExport: {
            ...(nextSession.competitiveExecutionResult?.reportExport || {}),
            downloadUrl,
          },
        },
      });
    }
  }

  await service.messenger.sendInteractiveCard({
    chatId,
    card: buildCompetitiveExecutionResultCard(nextSession),
  });

  if (
    nextSession.competitiveExecutionResult?.reportExport?.outputFile &&
    typeof service.messenger.sendFileMessage === "function"
  ) {
    await service.messenger.sendFileMessage({
      chatId,
      filePath: nextSession.competitiveExecutionResult.reportExport.outputFile,
      fileName: path.basename(nextSession.competitiveExecutionResult.reportExport.outputFile),
    });
  }
}

function truncateProgressName(value, max = 18) {
  const text = String(value || "").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

function createPortraitProgressTracker({ crowdNames = [] } = {}) {
  const now = new Date().toISOString();
  const state = {
    status: "running",
    startedAt: now,
    updatedAt: now,
    totalCount: Array.isArray(crowdNames) ? crowdNames.length : 0,
    completedCount: 0,
    failedCount: 0,
    processedCount: 0,
    remainingCount: Array.isArray(crowdNames) ? crowdNames.length : 0,
    crowdConcurrency: 0,
    inFlightCrowdNames: [],
    currentTabName: null,
    lastCompletedCrowdName: null,
    lastErrorMessage: null,
  };

  const syncCounters = () => {
    state.processedCount = state.completedCount + state.failedCount;
    state.remainingCount = Math.max(state.totalCount - state.processedCount, 0);
    state.updatedAt = new Date().toISOString();
  };

  return {
    handleEvent(event = {}) {
      if (Number.isFinite(event.totalCount)) {
        state.totalCount = Number(event.totalCount);
      }
      if (Number.isFinite(event.completedCount)) {
        state.completedCount = Number(event.completedCount);
      }
      if (Number.isFinite(event.failedCount)) {
        state.failedCount = Number(event.failedCount);
      }
      if (Number.isFinite(event.crowdConcurrency)) {
        state.crowdConcurrency = Number(event.crowdConcurrency);
      }
      if (Array.isArray(event.inFlightCrowdNames)) {
        state.inFlightCrowdNames = event.inFlightCrowdNames.filter(Boolean);
      }
      if (event.phase === "tab_start" || event.phase === "tab_progress" || event.phase === "tab_done") {
        state.currentTabName = event.tabName || null;
      }
      if (event.phase === "crowd_done" || event.phase === "crowd_failed") {
        state.lastCompletedCrowdName = event.crowdName || event.crowdId || null;
      }
      if (event.phase === "crowd_failed") {
        state.lastErrorMessage = event.errorMessage || null;
      }
      syncCounters();
    },
    markCompleted() {
      state.status = "completed";
      syncCounters();
      return this.snapshot();
    },
    markFailed(error) {
      state.status = "failed";
      state.lastErrorMessage = error?.message || String(error);
      syncCounters();
      return this.snapshot();
    },
    snapshot() {
      return {
        ...state,
        inFlightCrowdNames: [...state.inFlightCrowdNames],
      };
    },
  };
}

function buildPortraitProgressLines(progress, { includeError = false } = {}) {
  const totalCount = Number(progress?.totalCount || 0);
  const processedCount = Number(progress?.processedCount || 0);
  const completedCount = Number(progress?.completedCount || 0);
  const failedCount = Number(progress?.failedCount || 0);
  const remainingCount = Math.max(Number(progress?.remainingCount || 0), 0);
  const inFlightCrowdNames = Array.isArray(progress?.inFlightCrowdNames)
    ? progress.inFlightCrowdNames.filter(Boolean)
    : [];
  const inFlightPreview = inFlightCrowdNames
    .slice(0, 3)
    .map((name) => truncateProgressName(name))
    .join(" / ");

  return [
    `已执行：${processedCount}/${totalCount}`,
    `已完成：${completedCount}`,
    failedCount > 0 ? `失败：${failedCount}` : null,
    `剩余：${remainingCount}`,
    progress?.crowdConcurrency ? `并发线程：${progress.crowdConcurrency}` : null,
    progress?.currentTabName ? `当前节点：${progress.currentTabName}` : null,
    inFlightPreview
      ? `进行中：${inFlightPreview}${inFlightCrowdNames.length > 3 ? ` 等${inFlightCrowdNames.length}个` : ""}`
      : null,
    progress?.lastCompletedCrowdName
      ? `最近完成：${truncateProgressName(progress.lastCompletedCrowdName, 32)}`
      : null,
    includeError && progress?.lastErrorMessage
      ? `异常：${truncateProgressName(progress.lastErrorMessage, 60)}`
      : null,
  ].filter(Boolean);
}

async function executePortraitFlow(service, {
  chatId,
  session,
  crowdNames = null,
  crowdIds = null,
  selectionMode,
}) {
  // 独立入口(上传crowdId模版)传crowdIds而不是crowdNames——进度追踪/计数
  // 统一按"目标列表"处理，不关心具体是ID还是名字，避免crowdNames为空时
  // totalCount显示成0。
  const targetList = Array.isArray(crowdIds) && crowdIds.length ? crowdIds : crowdNames;
  const progressTracker = createPortraitProgressTracker({ crowdNames: targetList });
  let latestSession = await service.sessions.saveSession({
    ...session,
    tagAnalysisSelection: {
      mode: selectionMode,
      profile: "fast",
      crowdNames,
      crowdIds,
    },
    tagAnalysisProgress: progressTracker.snapshot(),
  });
  let heartbeatRunning = false;
  let heartbeatPromise = Promise.resolve();
  const persistProgress = async (progress) => {
    latestSession = await service.sessions.saveSession({
      ...latestSession,
      tagAnalysisProgress: progress,
    });
  };
  const sendProgressCard = async (title, template, progress, options = {}) => {
    await service.messenger.sendInteractiveCard({
      chatId,
      card: buildStatusCard({
        title,
        template,
        lines: buildPortraitProgressLines(progress, options),
      }),
    });
  };
  const progressHeartbeat = setInterval(() => {
    if (heartbeatRunning) return;
    heartbeatRunning = true;
    heartbeatPromise = (async () => {
      const progress = progressTracker.snapshot();
      await persistProgress(progress);
      await sendProgressCard("画像获取进行中", "blue", progress);
    })()
      .catch(() => {})
      .finally(() => {
        heartbeatRunning = false;
      });
  }, 2 * 60 * 1000);
  progressHeartbeat.unref?.();

  await service.messenger.sendInteractiveCard({
    chatId,
    card: buildStatusCard({
      title: "开始获取画像",
      template: "blue",
      lines: [
        selectionMode === "partial"
          ? `当前范围：部分人群 ${targetList.length} 个`
          : selectionMode === "crowd_id_upload"
            ? `当前范围：上传模版人群包 ${targetList.length} 个`
            : `当前范围：全量人群 ${targetList.length} 个`,
        "正在生成画像整合 Excel。",
      ],
    }),
  });

  try {
    const artifacts = await createTagAnalysisArtifacts(service, latestSession, crowdNames, {
      crowdIds,
      onConfigReady: async ({ configPath }) => {
        latestSession = await service.sessions.saveSession({
          ...latestSession,
          tagAnalysisConfigPath: configPath,
        });
      },
      onProgress: (event) => {
        progressTracker.handleEvent(event);
        if ((event?.phase === "crowd_done" || event?.phase === "crowd_failed") && !heartbeatRunning) {
          heartbeatRunning = true;
          (async () => {
            const p = progressTracker.snapshot();
            await persistProgress(p);
            await sendProgressCard("画像获取进行中", "blue", p);
          })().catch(() => {}).finally(() => { heartbeatRunning = false; });
        }
      },
    });
    clearInterval(progressHeartbeat);
    await heartbeatPromise.catch(() => {});
    const completedProgress = progressTracker.markCompleted();
    latestSession = await service.sessions.saveSession({
      ...latestSession,
      tagAnalysisConfigPath: artifacts.configPath,
      tagAnalysisResult: artifacts.tagAnalysisResult,
      tagAnalysisReportExport: artifacts.tagAnalysisReportExport,
      tagAnalysisProgress: completedProgress,
    });
    await sendTagAnalysisOutputs(service, {
      chatId,
      session: latestSession,
    });
  } catch (error) {
    clearInterval(progressHeartbeat);
    await heartbeatPromise.catch(() => {});
    const failedProgress = progressTracker.markFailed(error);
    await persistProgress(failedProgress);
    await sendProgressCard("画像获取中断", "red", failedProgress, {
      includeError: true,
    });
  }
}

async function handleCopyBatchUploadInput(service, {
  chatId,
  pending,
  event,
}) {
  const session = await service.sessions.getSession(pending.sessionId);
  const fileResource = Array.isArray(event.resources)
    ? event.resources.find((item) => item.type === "file" && item.fileKey)
    : null;

  if (!fileResource) {
    await service.messenger.sendInteractiveCard({
      chatId,
      card: buildCrowdCopyBatchTemplateCard(session),
    });
    return;
  }

  if (typeof service.messenger.downloadResource !== "function") {
    await service.messenger.sendInteractiveCard({
      chatId,
      card: buildStatusCard({
        title: "附件读取失败",
        template: "red",
        lines: [
          "当前机器人通道暂不支持读取上传文件。",
          "请切换到长连接 bot 通道后重试。",
        ],
      }),
    });
    return;
  }

  await service.messenger.sendInteractiveCard({
    chatId,
    card: buildAttachmentReceivedCard({
      fileName: fileResource.fileName || "competitive-upload.xlsx",
      workflowTitle: "竞争态势模版处理",
    }),
  });

  const fileBuffer = await service.messenger.downloadResource({
    messageId: event.message_id,
    fileKey: fileResource.fileKey,
    type: "file",
  });
  const parsedTemplate = parseCopyBatchTemplateBuffer({
    buffer: fileBuffer,
    crowdCopyResult: session.crowdCopyResult,
  });
  const catalogMap = await loadTagCatalogMap(service.config.dmp.catalogFile);

  // 预取标签值选项 + 关键词搜索：catalog 里没有 valueOptions，需要通过 CDP 实时拉取
  const slotTagIds = [...new Set(
    (session.crowdCopyResult?.replacementSlots || []).map(s => s.sourceTagId).filter(Boolean)
  )];
  // 收集用户填的关键词用于 API 搜索
  const keywordSlotKeys = (session.crowdCopyResult?.replacementSlots || [])
    .filter(s => s.sourceOptionGroupId === "330483" || s.slotKey === "keyword_list")
    .map(s => s.slotKey);
  const keywordTerms = [...new Set(
    (parsedTemplate?.validRows || []).flatMap(r =>
      keywordSlotKeys.map(k => r.slotValues?.[k]).filter(Boolean)
    )
  )];
  // 从源包提取原始类目 ID，同时收集用户填的新类目（用于关键词搜索范围解耦）
  const extractCategoryValue = (tree) => {
    if (!tree) return null;
    const collect = (node, b = []) => {
      for (const s of node?.selects || []) {
        if (String(s.optionGroupId) === "334676") b.push(String(s.values || "").split(",")[0]);
      }
      for (const c of node?.selectTagOptionSet || []) collect(c, b);
      return b;
    };
    return collect(tree)[0] || null;
  };
  const origCategoryValue = extractCategoryValue(session.crowdCopyResult?.crowd?.selectTagOptionSet);
  const categorySlotKeys = (session.crowdCopyResult?.replacementSlots || [])
    .filter(s => s.sourceOptionGroupId === "334676" || s.slotKey === "category_name")
    .map(s => s.slotKey);
  const userCategories = [...new Set(
    (parsedTemplate?.validRows || []).flatMap(r =>
      categorySlotKeys.map(k => r.slotValues?.[k]).filter(Boolean)
    )
  )];

  if (slotTagIds.length) {
    try {
      const { withDmpBrowserSession } = await import("../../dmp/execution/dmp-browser-session.mjs");
      await withDmpBrowserSession({
        cdpUrl: service.config.dmp.defaultCdpUrl,
        task: async ({ buildApiUrl, fetchJson }) => {
          for (const tagId of slotTagIds) {
            const tagRecord = catalogMap.get(String(tagId));
            if (!tagRecord || (tagRecord.valueOptions || []).length > 0) continue;
            try {
              const r = await fetchJson({ url: buildApiUrl(`/api_2/tag/${tagId}/option`, { pageSize: 200 }) });
              const list = r.data?.list || r.list || [];
              if (list.length) {
                tagRecord.valueOptions = list.map(o => ({
                  label: o.optionName || o.label || "",
                  value: o.optionValue || o.value || "",
                }));
              }
            } catch (e) {
              console.error(`[lark-bot] fetch valueOptions for tag ${tagId} failed:`, e.message);
            }
          }

          // 解析用户填的类目：有变更就用新类目 ID 搜关键词
          let categoryValue = origCategoryValue;
          if (userCategories.length) {
            const catOptions = (catalogMap.get("289122")?.valueOptions || [])
              .filter(o => o.label && o.value);
            for (const uc of userCategories) {
              const match = catOptions.find(o =>
                o.label === uc || o.label.includes(uc) || uc.includes(o.label)
              );
              if (match) { categoryValue = match.value; break; }
            }
          }

          // 关键词搜索：每 5 并发，多轮并行
          if (keywordTerms.length && categoryValue) {
            const kwTagRecord = catalogMap.get("289122");
            const existing = kwTagRecord?.valueOptions || [];
            const pending = keywordTerms.filter(t => !existing.some(o => o.label === t || o.value === t));
            const KW_CONCURRENCY = 5;
            for (let i = 0; i < pending.length; i += KW_CONCURRENCY) {
              const batch = pending.slice(i, i + KW_CONCURRENCY);
              const batchResults = await Promise.all(
                batch.map(async (term) => {
                  try {
                    const r = await fetchJson({
                      url: buildApiUrl("/api_2/tag/289122/option", {
                        optionGroupId: 330483,
                        parentOptionValue: categoryValue,
                        optionName: term,
                        pageSize: 5,
                      }),
                    });
                    return { term, hits: r.data?.list || r.list || [] };
                  } catch (e) {
                    console.error(`[lark-bot] keyword search "${term}" failed:`, e.message);
                    return { term, hits: [] };
                  }
                }),
              );
              for (const { hits } of batchResults) {
                for (const h of hits) {
                  const label = h.optionName || h.label || "";
                  const value = h.optionValue || h.value || "";
                  if (label && value && !existing.some(o => o.label === label)) {
                    existing.push({ label, value });
                  }
                }
              }
            }
            if (kwTagRecord) kwTagRecord.valueOptions = existing;
          }
        }
      });
    } catch (e) {
      console.error("[lark-bot] CDP pre-fetch for batch copy slots failed:", e.message);
    }
  }

  const compilePreview = compileCopyExistingBatchRows({
    crowdCopyResult: session.crowdCopyResult,
    parsedTemplate,
    catalogMap,
  });
  const copyBatchPreview = buildCopyBatchPreview({
    crowdCopyResult: session.crowdCopyResult,
    parsedTemplate,
    executableRows: compilePreview.executableRows,
    blockedRows: compilePreview.blockedRows,
  });
  const nextSession = await service.sessions.saveSession({
    ...session,
    copyBatchImport: {
      fileKey: fileResource.fileKey,
      fileName: fileResource.fileName || null,
      parsedTemplate,
    },
    copyBatchPreview,
  });
  await service.messenger.sendInteractiveCard({
    chatId,
    card: buildCrowdCopyBatchPreviewCard(nextSession),
  });
}

/**
 * 解析用户输入的竞争态势日期范围。
 * 支持格式：2026-07-01 至 2026-07-28 | 7.1-7.28（年默认当前年）
 * 返回 null 表示输入"退出"取消；返回错误字符串表示校验失败；返回对象表示通过。
 */
function parseCompetitiveDateRange(text) {
  const input = String(text || "").trim();
  if (!input || input === "退出" || input === "取消") return null;

  // 解析两个日期：支持 - ~ 至 分隔
  const sep = /(?:至|~)/;
  const parts = input.split(sep).map(s => s.trim()).filter(Boolean);
  if (parts.length < 2) return "格式错误，请用类似 `2026-07-01 至 2026-07-28` 的格式";

  const today = new Date(); today.setHours(23, 59, 59, 999);
  const currentYear = today.getFullYear();

  function parseDate(s) {
    // 2026-07-01 | 7.1 | 7-1 | 7/1
    s = s.replace(/\//g, "-").replace(/\./g, "-");
    if (!s.includes("-")) return null;
    const segs = s.split("-").map(n => parseInt(n, 10));
    if (segs.length < 2) return null;
    if (segs.length === 2) {
      const [m, d] = segs;
      if (m < 1 || m > 12 || d < 1 || d > 31) return null;
      return new Date(currentYear, m - 1, d);
    }
    if (segs.length >= 3) {
      const [y, m, d] = segs;
      if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
      return new Date(y, m - 1, d);
    }
    return null;
  }

  const d1 = parseDate(parts[0]);
  const d2 = parseDate(parts[1]);
  if (!d1 && !d2) return `无法解析日期 "${parts[0]}" 和 "${parts[1]}"，请用 2026-07-01 或 7.1 格式`;
  if (!d1) return `无法解析 "${parts[0]}"，请用 2026-07-01 或 7.1 格式`;
  if (!d2) return `无法解析 "${parts[1]}"，请用 2026-07-01 或 7.1 格式`;
  if (d2 < d1) return `结束日期（${parts[1]}）不能早于开始日期（${parts[0]}）`;
  if (d2 > today) return `结束日期不能超过今天（${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,"0")}-${String(today.getDate()).padStart(2,"0")}）`;
  if (d1 > today) return `开始日期不能超过今天`;

  const daysSpan = Math.round((d2 - d1) / 86400000);
  if (daysSpan > 180) return `时间跨度 ${daysSpan} 天超过上限（180天），请缩小范围`;

  const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  return { beginDate: fmt(d1), endDate: fmt(d2) };
}

async function handleCompetitiveDateRangeInput(service, { chatId, senderId, pending, text }) {
  const input = String(text || "").trim();
  // 允许用户退出
  if (/^(菜单|帮助|help|退出|返回)$/i.test(input)) {
    await service.sessions.clearPendingInput(buildPendingRouteKey(chatId, senderId));
    await service.messenger.sendInteractiveCard({
      chatId,
      card: buildHelpCard(),
    });
    return;
  }
  const result = parseCompetitiveDateRange(text);

  if (result === null) {
    // 用户退出
    await service.sessions.clearPendingInput(buildPendingRouteKey(chatId, senderId));
    await service.messenger.sendInteractiveCard({
      chatId,
      card: buildStatusCard({ title: "已取消", template: "blue", lines: ["已退出时间范围输入模式。"] }),
    });
    return;
  }

  if (typeof result === "string") {
    // 校验失败
    await service.messenger.sendInteractiveCard({
      chatId,
      card: buildStatusCard({ title: "日期格式错误", template: "red", lines: [result, "请重新输入，或发送「退出」取消。"] }),
    });
    return;
  }

  // 校验通过，保存并继续
  const session = await service.sessions.getSession(pending.sessionId);
  const nextSession = await service.sessions.saveSession({
    ...session,
    competitiveDateRange: result,
  });
  await service.sessions.clearPendingInput(buildPendingRouteKey(chatId, senderId));

  if (session.type === "competitive_upload_template") {
    // 模版上传流程：设回 competitive_template_upload pending，回到模版卡片
    await service.sessions.setPendingInput(buildPendingRouteKey(chatId, senderId), {
      kind: "competitive_template_upload",
      sessionId: nextSession.id,
    });
    await service.messenger.sendInteractiveCard({
      chatId,
      card: buildCompetitiveTemplateCard({
        selectedPeriod: "custom",
        sessionId: nextSession.id,
        dateRangeLabel: `${result.beginDate} 至 ${result.endDate}`,
      }),
    });
    return;
  }

  // capture_current 流程：发抓取卡片
  await service.messenger.sendInteractiveCard({
    chatId,
    card: buildCompetitiveCaptureCurrentCard({ dateRange: result, sessionId: nextSession.id }),
  });
}

async function handleCompetitiveTemplateUploadInput(service, {
  chatId,
  pending,
  event,
}) {
  const session = await service.sessions.getSession(pending.sessionId);
  const fileResource = Array.isArray(event.resources)
    ? event.resources.find((item) => item.type === "file" && item.fileKey)
    : null;

  if (!fileResource) {
    await service.messenger.sendInteractiveCard({
      chatId,
      card: buildCompetitiveTemplateCard({ selectedPeriod: session.crowdPeriod || "90", sessionId: session.id }),
    });
    return;
  }

  if (typeof service.messenger.downloadResource !== "function") {
    await service.messenger.sendInteractiveCard({
      chatId,
      card: buildStatusCard({
        title: "附件读取失败",
        template: "red",
        lines: [
          "当前机器人通道暂不支持读取上传文件。",
          "请切换到长连接 bot 通道后重试。",
        ],
      }),
    });
    return;
  }

  await service.messenger.sendInteractiveCard({
    chatId,
    card: buildAttachmentReceivedCard({
      fileName: fileResource.fileName || "custom-upload.xlsx",
      workflowTitle: "商品ID批量竞争态势抓取",
    }),
  });

  const fileBuffer = await service.messenger.downloadResource({
    messageId: event.message_id,
    fileKey: fileResource.fileKey,
    type: "file",
  });
  const parsedTemplate = parseCompetitiveTemplateBuffer({
    buffer: fileBuffer,
    fileName: fileResource.fileName || "competitive-upload.xlsx",
  });
  const configArtifact = await createCompetitiveConfigArtifact(service, {
    session,
    parsedTemplate: {
      ...parsedTemplate,
      buffer: fileBuffer,
    },
  });
  const competitiveRunPreview = await executeCompetitiveWorkflow({
    config: configArtifact.configPath,
    "dry-run": true,
  });
  const nextSession = await service.sessions.saveSession({
    ...session,
    uploadFileName: fileResource.fileName || parsedTemplate.fileName || null,
    configPath: configArtifact.configPath,
    competitiveTemplate: {
      fileKey: fileResource.fileKey,
      fileName: fileResource.fileName || parsedTemplate.fileName || null,
      sourceFile: configArtifact.sourceFile,
      sheetName: parsedTemplate.sheetName,
      recordCount: parsedTemplate.records.length,
      headers: parsedTemplate.headers,
    },
    competitiveRunPreview,
  });
  await service.sessions.clearPendingInput(buildPendingRouteKey(chatId, session.senderId));
  await service.messenger.sendInteractiveCard({
    chatId,
    card: buildCompetitiveRunPreviewCard(nextSession),
  });
}

async function handlePortraitCrowdIdUploadInput(service, {
  chatId,
  pending,
  event,
}) {
  const session = await service.sessions.getSession(pending.sessionId);
  const fileResource = Array.isArray(event.resources)
    ? event.resources.find((item) => item.type === "file" && item.fileKey)
    : null;

  if (!fileResource) {
    await service.messenger.sendInteractiveCard({
      chatId,
      card: buildStatusCard({
        title: "上传人群包ID模版",
        template: "purple",
        lines: ["请直接上传 Excel 文件，需包含 `crowd_id` 列。"],
      }),
    });
    return;
  }

  if (typeof service.messenger.downloadResource !== "function") {
    await service.messenger.sendInteractiveCard({
      chatId,
      card: buildStatusCard({
        title: "附件读取失败",
        template: "red",
        lines: [
          "当前机器人通道暂不支持读取上传文件。",
          "请切换到长连接 bot 通道后重试。",
        ],
      }),
    });
    return;
  }

  const fileBuffer = await service.messenger.downloadResource({
    messageId: event.message_id,
    fileKey: fileResource.fileKey,
    type: "file",
  });

  let parsedTemplate;
  try {
    parsedTemplate = parseCrowdIdTemplateBuffer({
      buffer: fileBuffer,
      fileName: fileResource.fileName || "crowd-id-upload.xlsx",
    });
  } catch (error) {
    await service.messenger.sendInteractiveCard({
      chatId,
      card: buildStatusCard({
        title: "模版解析失败",
        template: "red",
        lines: [error?.message || String(error)],
      }),
    });
    return;
  }

  const nextSession = await service.sessions.saveSession({
    ...session,
    uploadFileName: fileResource.fileName || parsedTemplate.fileName || null,
    portraitCrowdIdPreview: {
      fileName: fileResource.fileName || parsedTemplate.fileName || null,
      sheetName: parsedTemplate.sheetName,
      records: parsedTemplate.records,
    },
  });
  await service.sessions.clearPendingInput(buildPendingRouteKey(chatId, session.senderId));
  await service.messenger.sendInteractiveCard({
    chatId,
    card: buildPortraitCrowdIdPreviewCard(nextSession),
  });
}

async function handleCustomCrowdTemplateUploadInput(service, {
  chatId,
  pending,
  event,
}) {
  const session = await service.sessions.getSession(pending.sessionId);
  const fileResource = Array.isArray(event.resources)
    ? event.resources.find((item) => item.type === "file" && item.fileKey)
    : null;
  const fileKey = fileResource?.fileKey || getRawFileKey(event);

  if (!fileKey) {
    await service.messenger.sendInteractiveCard({
      chatId,
      card: buildCustomCrowdTemplateCard({ selectedPeriod: session.crowdPeriod || "90", sessionId: session.id }),
    });
    return;
  }

  if (typeof service.messenger.downloadResource !== "function") {
    await service.messenger.sendInteractiveCard({
      chatId,
      card: buildStatusCard({
        title: "附件读取失败",
        template: "red",
        lines: [
          "当前机器人通道暂不支持读取上传文件。",
          "请切换到长连接 bot 通道后重试。",
        ],
      }),
    });
    return;
  }

  await service.messenger.sendInteractiveCard({
    chatId,
    card: buildAttachmentReceivedCard({
      fileName: fileResource?.fileName || "custom-upload.xlsx",
      workflowTitle: "商品ID批量圈包",
    }),
  });
  console.error(
    `[lark-bot] attachment acknowledged messageId=${event.message_id} fileKey=${fileKey} fileName=${fileResource?.fileName || "custom-upload.xlsx"}`,
  );

  try {
    const fileBuffer = await service.messenger.downloadResource({
      messageId: event.message_id,
      fileKey,
      type: "file",
    });
    const configArtifact = await createCustomCrowdUploadConfigArtifact(service, {
      session,
      fileName: fileResource?.fileName || "custom-upload.xlsx",
      fileBuffer,
    });
    const preparedSession = await service.sessions.saveSession({
      ...session,
      uploadFileName: fileResource?.fileName || "custom-upload.xlsx",
      configPath: configArtifact.configPath,
      customCrowdTemplate: {
        fileKey,
        fileName: fileResource?.fileName || "custom-upload.xlsx",
        sourceFile: configArtifact.sourceFile,
        reportFile: configArtifact.reportFile,
        tagName: "同行宝贝行为人群",
        period: `最近${session.crowdPeriod || "90"}天`,
        behaviorPresets: ["搜索", "收藏加购", "购买"],
      },
    });
    await resumeCustomCrowdExecution(service, {
      chatId,
      session: preparedSession,
      fileName: fileResource?.fileName || "custom-upload.xlsx",
    });
  } catch (error) {
    await sendCustomCrowdExecutionRetryCard(service, {
      chatId,
      session,
      fileName: fileResource?.fileName || "custom-upload.xlsx",
      error,
    });
  }
}

export class LarkBotService {
  constructor(config) {
    this.config = config;
    this.sessions = new SessionStore(config.bot.stateDir);
    this.seenMessageIds = new Set();
    this.messenger = {
      sendInteractiveCard,
      sendTextMessage,
    };
  }

  async init() {
    await this.sessions.init();
    cleanupOldFiles().catch(() => {}); // fire-and-forget, 不阻塞启动
  }

  setMessenger(messenger) {
    if (messenger) {
      this.messenger = messenger;
    }
  }

  async previewMessage({ text, chatId = "oc_preview", senderId = "ou_preview" }) {
    const intent = parseMessageIntent(text);
    const card = await this.buildCardForIntent({
      intent,
      chatId,
      senderId,
      rawText: text,
      persist: false,
    });
    return {
      intent,
      card,
    };
  }

  isAllowedChat(chatId) {
    const allowlist = this.config.bot.allowedChatIds || [];
    if (!allowlist.length) return true;
    return allowlist.includes(String(chatId || "").trim());
  }

  async handleMessageEvent(event) {
    if (!this.isAllowedChat(event.chat_id)) {
      return;
    }
    const messageId = event.message_id || event.id;
    if (messageId && this.seenMessageIds.has(messageId)) {
      return;
    }
    if (messageId) this.seenMessageIds.add(messageId);

    const routeKey = routeStateKey(event.chat_id, event.sender_id);
    const routeState = await this.sessions.getRouteState(routeKey);
    const pendingRouteKey = buildPendingRouteKey(event.chat_id, event.sender_id);
    const pending = await this.sessions.getPendingInput(pendingRouteKey);
    const fileResource = getFileResourceFromEvent(event);
    const isFileMessage = Boolean(fileResource);
    const text = String(event.content || "").trim();
    const intent = parseMessageIntent(text);
    const wakeupMentionOnly = Boolean(event.mentioned_bot) && !text && !isFileMessage;
    console.error(
      `[lark-bot] route message id=${event.message_id} type=${event.message_type || "unknown"} isFile=${isFileMessage} fileKey=${fileResource?.fileKey || ""} route=${JSON.stringify(routeState)} pending=${JSON.stringify(pending)}`,
    );

    // competitive_date_range 在最前面处理，绕过后面的 intent/guard 逻辑
    if (pending?.kind === "competitive_date_range") {
      await handleCompetitiveDateRangeInput(this, {
        chatId: event.chat_id,
        senderId: event.sender_id,
        pending,
        text,
      });
      return;
    }

    if (wakeupMentionOnly) {
      await this.messenger.sendInteractiveCard({
        chatId: event.chat_id,
        card: buildHelpCard(),
      });
      return;
    }

    if (pending?.kind === "copy_batch_upload" && isFileMessage) {
      await handleCopyBatchUploadInput(this, {
        chatId: event.chat_id,
        pending,
        event,
      });
      return;
    }

    if (pending?.kind === "competitive_template_upload" && isFileMessage) {
      await handleCompetitiveTemplateUploadInput(this, {
        chatId: event.chat_id,
        pending,
        event,
      });
      return;
    }

    if (pending?.kind === "custom_crowd_template_upload" && isFileMessage) {
      await handleCustomCrowdTemplateUploadInput(this, {
        chatId: event.chat_id,
        pending,
        event,
      });
      return;
    }

    if (pending?.kind === "portrait_crowd_id_upload" && isFileMessage) {
      await handlePortraitCrowdIdUploadInput(this, {
        chatId: event.chat_id,
        pending,
        event,
      });
      return;
    }

    if (intent.type === "menu") {
      await this.sessions.clearPendingInput(routeKey);
      await this.messenger.sendInteractiveCard({
        chatId: event.chat_id,
        card: buildHelpCard(),
      });
      return;
    }

    if (intent.type === "workflow_select") {
      await this.handleWorkflowSelection({
        chatId: event.chat_id,
        senderId: event.sender_id,
        workflow: intent.workflow,
      });
      return;
    }

    if (intent.type === "custom_crowd_entry_select") {
      await this.handleCustomCrowdEntrySelection({
        chatId: event.chat_id,
        senderId: event.sender_id,
        entry: intent.entry,
      });
      return;
    }

    if (intent.type === "competitive_entry_select") {
      await this.handleCompetitiveEntrySelection({
        chatId: event.chat_id,
        senderId: event.sender_id,
        entry: intent.entry,
      });
      return;
    }

    if (intent.type === "custom_crowd_scene_select") {
      await this.handleCustomCrowdSceneSelection({
        chatId: event.chat_id,
        senderId: event.sender_id,
        scene: intent.scene,
      });
      return;
    }

    if (!routeState.workflow) {
      if (intent.type === "unknown" && !pending) {
        return;
      }
      await this.messenger.sendInteractiveCard({
        chatId: event.chat_id,
        card: buildHelpCard(),
      });
      return;
    }

    if (
      routeState.workflow === "custom_crowd" &&
      isFileMessage &&
      !pending
    ) {
      const session = await this.sessions.createSession({
        type: "custom_crowd_upload_template",
        chatId: event.chat_id,
        senderId: event.sender_id,
      });
      const uploadPending = {
        kind: "custom_crowd_template_upload",
        sessionId: session.id,
      };
      await this.sessions.setRouteState(routeKey, {
        workflow: "custom_crowd",
        competitiveEntry: null,
        customCrowdEntry: "upload_template",
        customCrowdScene: null,
        preferredScenarioKey: null,
      });
      await this.sessions.setPendingInput(pendingRouteKey, uploadPending);
      await handleCustomCrowdTemplateUploadInput(this, {
        chatId: event.chat_id,
        pending: uploadPending,
        event,
      });
      return;
    }

    if (routeState.workflow === "competitive_crowd" && !routeState.competitiveEntry) {
      return;
    }

    if (
      routeState.workflow === "competitive_crowd" &&
      routeState.competitiveEntry === "upload_template" &&
      (!event.message_type || event.message_type === "text")
    ) {
      return;
    }

    if (routeState.workflow === "competitive_crowd" && routeState.competitiveEntry === "capture_current") {
      return;
    }

    if (!routeState.customCrowdEntry) {
      if (routeState.workflow === "custom_crowd" && isFileMessage) {
        const session = await this.sessions.createSession({
          type: "custom_crowd_upload_template",
          chatId: event.chat_id,
          senderId: event.sender_id,
        });
        const uploadPending = {
          kind: "custom_crowd_template_upload",
          sessionId: session.id,
        };
        await this.sessions.setRouteState(routeKey, {
          workflow: "custom_crowd",
          competitiveEntry: null,
          customCrowdEntry: "upload_template",
          customCrowdScene: null,
          preferredScenarioKey: null,
        });
        await this.sessions.setPendingInput(pendingRouteKey, uploadPending);
        await handleCustomCrowdTemplateUploadInput(this, {
          chatId: event.chat_id,
          pending: uploadPending,
          event,
        });
        return;
      }

      if (routeState.workflow === "wanxiang_retarget" || routeState.workflow === "competitive_crowd") {
        // fall through — uses pending input handler below
      } else {
        return;
      }
    }

    if (routeState.customCrowdEntry === "upload_template") {
      return;
    }

    if (routeState.customCrowdEntry === "natural_language" && !routeState.customCrowdScene) {
      return;
    }

    if (pending) {
      if (pending.kind === "custom_crowd_template_upload") {
        if (!isFileMessage) return;
        await handleCustomCrowdTemplateUploadInput(this, {
          chatId: event.chat_id,
          pending,
          event,
        });
        return;
      }

      if (pending.kind === "wanxiang_crowd_id_input") {
        const crowdId = String(text || "").trim();
        if (/^(菜单|帮助|help|退出|返回)$/i.test(crowdId)) {
          await this.sessions.clearPendingInput(pendingRouteKey);
          const routeKey2 = routeStateKey(event.chat_id, event.sender_id);
          await this.sessions.clearPendingInput(routeKey2);
          await this.sessions.setRouteState(routeKey2, {
            workflow: null, competitiveEntry: null, customCrowdEntry: null, customCrowdScene: null, preferredScenarioKey: null,
          });
          await this.messenger.sendInteractiveCard({ chatId: event.chat_id, card: buildHelpCard() });
          return;
        }
        if (!crowdId || !/^\d{5,}$/.test(crowdId)) {
          await this.messenger.sendInteractiveCard({
            chatId: event.chat_id,
            card: buildStatusCard({ title: "无效的人群包ID", template: "red", lines: ["请输入有效的数字ID（至少5位）"] }),
          });
          return;
        }
        const session = await this.sessions.getSession(pending.sessionId);
        await this.messenger.sendInteractiveCard({
          chatId: event.chat_id,
          card: buildStatusCard({ title: "正在查找关联计划", template: "blue", lines: [`正在遍历万相计划，查找人群包 ${crowdId} 的关联...`] }),
        });
        try {
          const plans = await findWanxiangPlansByCrowdId({
            dmpCrowdId: crowdId, cdpUrl: this.config.dmp.defaultCdpUrl,
          });
          await this.sessions.clearPendingInput(pendingRouteKey);

          if (!plans.length) {
            await this.messenger.sendInteractiveCard({
              chatId: event.chat_id,
              card: buildStatusCard({
                title: "未找到关联计划",
                template: "red",
                lines: [`人群包 ID \`${crowdId}\` 未在任何万相投放计划中找到。`, "请确认 ID 正确，或该包尚未加入投放计划。"],
              }),
            });
            return;
          }

          await this.sessions.setRouteState(pendingRouteKey, {
            workflow: "wanxiang_retarget", competitiveEntry: null, customCrowdEntry: null, customCrowdScene: null, preferredScenarioKey: null,
          });
          // 跳过计划选择，全部计划直接进入参数配置
          const nextSession = await this.sessions.saveSession({
            ...session, wanxiangCrowdId: crowdId,
            wanxiangMatchedPlans: plans,
            wanxiangSelectedPlans: plans,
            wanxiangSelectedPlanIds: plans.map(p => p.campaignId).join(","),
            wanxiangPhase: "param_confirm",
          });
          await this.messenger.sendInteractiveCard({ chatId: event.chat_id, card: buildWanxiangParamCard({ session: nextSession }) });
        } catch (error) {
          await this.messenger.sendInteractiveCard({
            chatId: event.chat_id,
            card: buildStatusCard({ title: "查找失败", template: "red", lines: [error?.message || String(error)] }),
          });
        }
        return;
      }

      if (pending.kind === "portrait_crowd_id_upload") {
        if (!isFileMessage) return;
        await handlePortraitCrowdIdUploadInput(this, {
          chatId: event.chat_id,
          pending,
          event,
        });
        return;
      }

      if (pending.kind === "copy_batch_upload") {
        if (!isFileMessage) return;
        await handleCopyBatchUploadInput(this, {
          chatId: event.chat_id,
          pending,
          event,
        });
        return;
      }

      if (pending.kind === "competitive_template_upload") {
        if (!isFileMessage) return;
        await handleCompetitiveTemplateUploadInput(this, {
          chatId: event.chat_id,
          pending,
          event,
        });
        return;
      }

      if (pending.kind === "competitive_date_range") {
        await handleCompetitiveDateRangeInput(this, {
          chatId: event.chat_id,
          senderId: event.sender_id,
          pending,
          text,
        });
        return;
      }

      if (pending.kind === "tag_analysis_scope") {
        const session = await this.sessions.getSession(pending.sessionId);
        const availableCrowdNames = collectExecutionCrowdNames(session);
        const selectedCrowdNames = selectCrowdNamesForTagAnalysis(text, availableCrowdNames);
        if (!selectedCrowdNames.length) {
          await this.messenger.sendInteractiveCard({
            chatId: event.chat_id,
            card: buildTagAnalysisScopePromptCard(session, {
              hint: "没有匹配到可分析的人群包，请按序号或关键词重试。",
            }),
          });
          return;
        }

        await this.sessions.clearPendingInput(pendingRouteKey);
        await executePortraitFlow(this, {
          chatId: event.chat_id,
          session,
          crowdNames: selectedCrowdNames,
          selectionMode: "partial",
        });
        return;
      }

      const followupQuery = String(event.content || "").trim();
      const session = await this.sessions.getSession(pending.sessionId);
      const resolution = await resolveWithFixedTag(this, {
        query: followupQuery,
        tagId: pending.tagId,
        scenarioKey: session.scenarioKey,
      });
      const nextSession = await this.sessions.saveSession({
        ...session,
        query: followupQuery,
        resolution,
      });
      if (shouldAskForMoreInput(nextSession)) {
        await this.messenger.sendInteractiveCard({
          chatId: event.chat_id,
          card: buildPendingInputCard(nextSession, buildPendingPrompt(nextSession)),
        });
      } else {
        await this.sessions.clearPendingInput(pendingRouteKey);
        await this.messenger.sendInteractiveCard({
          chatId: event.chat_id,
          card: buildResolutionCard(nextSession),
        });
      }
      return;
    }
    if (event.message_type && event.message_type !== "text") {
      return;
    }

    if (routeState.customCrowdEntry === "copy_existing") {
      const crowdId = extractCrowdId(text);
      if (!crowdId) {
        return;
      }

      const crowdCopyResult = await readCrowdFromBrowserSession({
        crowdId,
        cdpUrl: this.config.dmp.defaultCdpUrl,
        catalogFile: this.config.dmp.catalogFile,
      });
      const sessionPayload = {
        type: "copy_existing_crowd",
        chatId: event.chat_id,
        senderId: event.sender_id,
        rawText: text,
        crowdId,
        crowdCopyResult,
      };
      const session = await this.sessions.createSession(sessionPayload);
      await this.messenger.sendInteractiveCard({
        chatId: event.chat_id,
        card: buildCrowdCopyResultCard(session),
      });
      return;
    }

    const card = await this.buildCardForIntent({
      intent: routeState.customCrowdEntry === "natural_language" && intent.type === "unknown"
        ? { type: "suggest_tags", query: text }
        : intent,
      chatId: event.chat_id,
      senderId: event.sender_id,
      rawText: text,
      persist: true,
      scenarioKey: routeState.preferredScenarioKey,
    });

    if (!card) return;
    await this.messenger.sendInteractiveCard({
      chatId: event.chat_id,
      card,
    });
  }

  async handleEventWebhook(payload) {
    const eventType = payload?.header?.event_type || payload?.schema;
    if (eventType !== "im.message.receive_v1") {
      return { ok: true, ignored: true };
    }

    const message = payload?.event?.message || {};
    await this.handleMessageEvent({
      chat_id: message.chat_id,
      sender_id: payload?.event?.sender?.sender_id?.open_id || "",
      message_id: message.message_id,
      message_type: message.message_type,
      content: extractTextFromWebhookContent(message.content),
    });
    return { ok: true };
  }

  async handleCardAction(payload) {
    const value = getActionValue(payload);
    const option = getActionOption(payload);
    const action = value.action;
    if (!action) {
      return {
        toast: {
          type: "warning",
          content: "缺少动作参数，无法继续处理。",
        },
      };
    }

    const chatIdFromPayload = getPayloadChatId(payload);
    const senderIdFromPayload = getPayloadUserId(payload);

    if (action === "select_workflow") {
      if (!this.isAllowedChat(chatIdFromPayload)) {
        return {
          toast: {
            type: "warning",
            content: "当前群不在机器人工作白名单内。",
          },
        };
      }
      await this.handleWorkflowSelection({
        chatId: chatIdFromPayload,
        senderId: senderIdFromPayload,
        workflow: value.workflow,
      });
      return {
        toast: {
          type: "success",
          content: "已切换工作流。",
        },
      };
    }

    // ─── Wanxiang action handlers ────────────────────────────────

    if (action === "wanxiang_toggle_plan") {
      const wSession = await this.sessions.getSession(value.sessionId);
      if (!wSession) return { toast: { type: "warning", content: "会话已过期" } };
      const current = new Set((wSession.wanxiangSelectedPlanIds || "").split(",").filter(Boolean));
      const pid = String(value.planId || "");
      if (current.has(pid)) { current.delete(pid); } else { current.add(pid); }
      const nextSession = await this.sessions.saveSession({ ...wSession, wanxiangSelectedPlanIds: [...current].join(",") });
      const msgId = payload?.context?.open_message_id;
      const card = buildWanxiangPlanSelectCard(nextSession);
      if (msgId && typeof this.messenger.updateCard === "function") {
        setTimeout(() => { this.messenger.updateCard({ messageId: msgId, card }).catch(() => {}); }, 1000);
      } else {
        const wChatId2 = getPayloadChatId(payload) || wSession?.chatId;
        await this.messenger.sendInteractiveCard({ chatId: wChatId2, card });
      }
      return { toast: { type: "success", content: "计划选择已更新" } };
    }

    if (action === "wanxiang_select_plan") {
      const wSession = await this.sessions.getSession(value.sessionId);
      const wChatId = getPayloadChatId(payload) || wSession?.chatId;
      if (!wChatId || !this.isAllowedChat(wChatId)) return { toast: { type: "warning", content: "无权操作" } };
      return this.handleWanxiangSelectPlan({
        chatId: wChatId, senderId: getPayloadUserId(payload) || wSession?.senderId, sessionId: value.sessionId,
      });
    }
    if (action === "wanxiang_toggle_behavior") {
      const wSession = await this.sessions.getSession(value.sessionId);
      if (!wSession) return { toast: { type: "warning", content: "会话已过期" } };
      const current = new Set(String(wSession.wanxiangSelectedBehaviors ?? "5").split(",").filter(Boolean));
      const bv = String(value.behaviorValue || "");
      if (current.has(bv)) { current.delete(bv); } else { current.add(bv); }
      const nextSession = await this.sessions.saveSession({ ...wSession, wanxiangSelectedBehaviors: [...current].join(",") });
      const msgId = payload?.context?.open_message_id;
      const card = buildWanxiangParamCard({ session: nextSession });
      if (msgId && typeof this.messenger.updateCard === "function") {
        setTimeout(() => { this.messenger.updateCard({ messageId: msgId, card }).catch(() => {}); }, 1000);
      } else {
        const wChatId2 = getPayloadChatId(payload) || wSession?.chatId;
        await this.messenger.sendInteractiveCard({ chatId: wChatId2, card });
      }
      return { toast: { type: "success", content: `行为已${current.has(bv) ? "选中" : "取消"}` } };
    }

    if (action === "wanxiang_toggle_freq_mode") {
      const wSession = await this.sessions.getSession(value.sessionId);
      if (!wSession) return { toast: { type: "warning", content: "会话已过期" } };
      const nextSession = await this.sessions.saveSession({ ...wSession, wanxiangFreqMode: value.mode });
      const msgId = payload?.context?.open_message_id;
      const card = buildWanxiangParamCard({ session: nextSession });
      if (msgId && typeof this.messenger.updateCard === "function") {
        setTimeout(() => { this.messenger.updateCard({ messageId: msgId, card }).catch(() => {}); }, 1000);
      } else {
        const wChatId2 = getPayloadChatId(payload) || wSession?.chatId;
        await this.messenger.sendInteractiveCard({ chatId: wChatId2, card });
      }
      return { toast: { type: "success", content: `频次已更新` } };
    }

    if (action === "wanxiang_toggle_period") {
      const wSession = await this.sessions.getSession(value.sessionId);
      if (!wSession) return { toast: { type: "warning", content: "会话已过期" } };
      const nextSession = await this.sessions.saveSession({ ...wSession, wanxiangPeriodDays: String(value.periodDays || "90") });
      const msgId = payload?.context?.open_message_id;
      const card = buildWanxiangParamCard({ session: nextSession });
      if (msgId && typeof this.messenger.updateCard === "function") {
        setTimeout(() => { this.messenger.updateCard({ messageId: msgId, card }).catch(() => {}); }, 1000);
      } else {
        const wChatId2 = getPayloadChatId(payload) || wSession?.chatId;
        await this.messenger.sendInteractiveCard({ chatId: wChatId2, card });
      }
      return { toast: { type: "success", content: `周期已设为近${value.periodDays}天` } };
    }

    if (action === "wanxiang_param_confirm") {
      const wSession = await this.sessions.getSession(value.sessionId);
      const wChatId = getPayloadChatId(payload) || wSession?.chatId;
      if (!wChatId || !this.isAllowedChat(wChatId)) return { toast: { type: "warning", content: "无权操作" } };
      return this.handleWanxiangParamConfirm({
        chatId: wChatId, senderId: getPayloadUserId(payload) || wSession?.senderId, sessionId: value.sessionId, value,
      });
    }
    if (action === "wanxiang_execute") {
      const wSession = await this.sessions.getSession(value.sessionId);
      const wChatId = getPayloadChatId(payload) || wSession?.chatId;
      if (!wChatId || !this.isAllowedChat(wChatId)) return { toast: { type: "warning", content: "无权操作" } };
      return this.handleWanxiangExecute({
        chatId: wChatId, senderId: getPayloadUserId(payload) || wSession?.senderId, sessionId: value.sessionId, value,
      });
    }
    if (action === "wanxiang_download") {
      const wSession = await this.sessions.getSession(value.sessionId);
      const wChatId = getPayloadChatId(payload) || wSession?.chatId;
      if (!wChatId || !this.isAllowedChat(wChatId)) return { toast: { type: "warning", content: "无权操作" } };
      return this.handleWanxiangDownloadPortrait({
        chatId: wChatId, senderId: getPayloadUserId(payload) || wSession?.senderId, sessionId: value.sessionId,
      });
    }
    if (action === "wanxiang_back" || action === "wanxiang_restart") {
      const wSession = await this.sessions.getSession(value.sessionId);
      const wChatId = getPayloadChatId(payload) || wSession?.chatId;
      if (!wChatId || !this.isAllowedChat(wChatId)) return { toast: { type: "warning", content: "无权操作" } };
      await this.handleWanxiangEntry({ chatId: wChatId, senderId: getPayloadUserId(payload) || wSession?.senderId });
      return { toast: { type: "success", content: "已返回" } };
    }

    if (action === "select_custom_crowd_entry") {
      if (!this.isAllowedChat(chatIdFromPayload)) {
        return {
          toast: {
            type: "warning",
            content: "当前群不在机器人工作白名单内。",
          },
        };
      }
      await this.handleCustomCrowdEntrySelection({
        chatId: chatIdFromPayload,
        senderId: senderIdFromPayload,
        entry: value.entry,
      });
      return {
        toast: {
          type: "success",
          content: "已进入对应入口。",
        },
      };
    }

    if (action === "select_custom_crowd_scene") {
      if (!this.isAllowedChat(chatIdFromPayload)) {
        return {
          toast: {
            type: "warning",
            content: "当前群不在机器人工作白名单内。",
          },
        };
      }
      await this.handleCustomCrowdSceneSelection({
        chatId: chatIdFromPayload,
        senderId: senderIdFromPayload,
        scene: value.scene,
      });
      return {
        toast: {
          type: "success",
          content: "已进入对应圈包类型。",
        },
      };
    }

    if (action === "set_crowd_period") {
      const sessionId = value.sessionId;
      const period = value.period || "90";
      const messageId = payload?.context?.open_message_id || null;
      if (sessionId) {
        try {
          const session = await this.sessions.getSession(sessionId);
          if (session) {
            const periodLabel = ({ "7": "近7天", "15": "近15天", "30": "近30天", "90": "近90天" })[period] || `近${period}天`;
            await this.sessions.saveSession({ ...session, crowdPeriod: period });
            const cardType = session.type === "competitive_upload_template"
              ? "competitive" : "custom_crowd";
            const card = cardType === "competitive"
              ? buildCompetitiveTemplateCard({ selectedPeriod: period, sessionId })
              : buildCustomCrowdTemplateCard({ selectedPeriod: period, sessionId });
            // SDK 的 pushAction 丢弃了返回值，WebSocket 空响应会导致飞书
            // 重新渲染原始卡片（覆盖掉 updateCard 的结果）。延迟 1 秒等响应
            // 走完后再 updateCard，避免被覆盖。
            if (messageId && typeof this.messenger.updateCard === "function") {
              setTimeout(() => {
                this.messenger.updateCard({ messageId, card }).catch(() => {});
              }, 1000);
            }
            return { toast: { type: "success", content: `已选择${periodLabel}` } };
          }
        } catch (_) { /* session lookup failed, toast-only fallback */ }
      }
      return {
        toast: { type: "success", content: `已选择近${period}天` },
      };
    }

    if (action === "competitive_custom_date_range") {
      const sessionId = value.sessionId;
      if (!sessionId) return { toast: { type: "warning", content: "缺少会话参数" } };
      await this.sessions.setPendingInput(buildPendingRouteKey(chatIdFromPayload, senderIdFromPayload), {
        kind: "competitive_date_range",
        sessionId,
      });
      await this.messenger.sendInteractiveCard({
        chatId: chatIdFromPayload,
        card: buildCompetitiveDateRangePromptCard(),
      });
      return { toast: { type: "success", content: "请在对话框中输入时间范围" } };
    }

    if (action === "select_competitive_entry") {
      if (!this.isAllowedChat(chatIdFromPayload)) {
        return {
          toast: {
            type: "warning",
            content: "当前群不在机器人工作白名单内。",
          },
        };
      }
      await this.handleCompetitiveEntrySelection({
        chatId: chatIdFromPayload,
        senderId: senderIdFromPayload,
        entry: value.entry,
      });
      return {
        toast: {
          type: "success",
          content: "已进入竞争态势入口。",
        },
      };
    }

    if (action === "select_portrait_insight_entry") {
      if (!this.isAllowedChat(chatIdFromPayload)) {
        return {
          toast: {
            type: "warning",
            content: "当前群不在机器人工作白名单内。",
          },
        };
      }
      await this.handlePortraitInsightEntrySelection({
        chatId: chatIdFromPayload,
        senderId: senderIdFromPayload,
        entry: value.entry,
      });
      return {
        toast: {
          type: "success",
          content: value.entry === "list_crowds" ? "正在获取人群包列表。" : "已进入上传入口。",
        },
      };
    }

    if (action === "execute_competitive_current_capture") {
      if (!this.isAllowedChat(chatIdFromPayload)) {
        return {
          toast: {
            type: "warning",
            content: "当前群不在机器人工作白名单内。",
          },
        };
      }

      // 从 session 读取用户指定的时间范围
      const sessionId = value.sessionId;
      let session = sessionId
        ? await this.sessions.getSession(sessionId).catch(() => null)
        : null;
      if (!session) {
        session = await this.sessions.createSession({
          type: "competitive_capture_current",
          chatId: chatIdFromPayload,
          senderId: senderIdFromPayload,
        });
      }

      const dateRange = session?.competitiveDateRange || null;
      const configArtifact = await createCompetitiveCaptureOnlyConfigArtifact(this, session, dateRange);
      const competitiveExecutionResult = await executeCompetitiveWorkflow({
        config: configArtifact.configPath,
        "cdp-url": this.config.dmp.defaultCdpUrl,
      });
      const nextSession = await this.sessions.saveSession({
        ...session,
        configPath: configArtifact.configPath,
        competitiveExecutionResult,
      });
      await sendCompetitiveOutputs(this, {
        chatId: chatIdFromPayload,
        session: nextSession,
      });
      return {
        toast: {
          type: "success",
          content: "当前竞争态势页抓取完成。",
        },
      };
    }

    const sessionId = value.sessionId;
    if (!sessionId) {
      return {
        toast: {
          type: "warning",
          content: "缺少会话参数，无法继续处理。",
        },
      };
    }

    const session = await this.sessions.getSession(sessionId);
    const chatId = getPayloadChatId(payload) || session.chatId;
    const senderId = session.senderId || getPayloadUserId(payload);
    if (!this.isAllowedChat(chatId)) {
      return {
        toast: {
          type: "warning",
          content: "当前群不在机器人工作白名单内。",
        },
      };
    }

    if (action === "resolve_candidate" || action === "resolve_candidate_select") {
      const resolvedTagId = action === "resolve_candidate_select" ? option : value.tagId;
      if (!resolvedTagId) {
        return {
          toast: {
            type: "warning",
            content: "未收到候选标签值。",
          },
        };
      }
      const resolution = await resolveWithFixedTag(this, {
        query: session.query,
        tagId: resolvedTagId,
        scenarioKey: session.scenarioKey,
      });
      const nextSession = await this.sessions.saveSession({
        ...session,
        selectedTagId: resolvedTagId,
        resolution,
      });
      if (shouldAskForMoreInput(nextSession)) {
        const pendingRouteKey = buildPendingRouteKey(chatId, session.senderId);
        await this.sessions.setPendingInput(pendingRouteKey, {
          sessionId: nextSession.id,
          tagId: resolvedTagId,
          candidate: findCandidateByTagId(session, resolvedTagId),
        });
        await this.messenger.sendInteractiveCard({
          chatId,
          card: buildPendingInputCard(nextSession, buildPendingPrompt(nextSession)),
        });
      } else {
        await this.messenger.sendInteractiveCard({
          chatId,
          card: buildResolutionCard(nextSession),
        });
      }
      return {
        toast: {
          type: "success",
          content: shouldAskForMoreInput(nextSession) ? "请继续补充圈选信息。" : "已完成解析。",
        },
      };
    }

    if (action === "start_copy_batch") {
      const pendingRouteKey = buildPendingRouteKey(chatId, senderId);
      const copyBatchTemplate = await buildCopyBatchTemplate({
        crowdCopyResult: session.crowdCopyResult,
      });
      const nextSession = await this.sessions.saveSession({
        ...session,
        copyBatchTemplate,
      });
      await this.sessions.setPendingInput(pendingRouteKey, {
        kind: "copy_batch_upload",
        sessionId: nextSession.id,
      });
      if (typeof this.messenger.sendFileMessage === "function") {
        await this.messenger.sendFileMessage({
          chatId,
          filePath: copyBatchTemplate.filePath,
          fileName: copyBatchTemplate.fileName,
        });
      }
      await this.messenger.sendInteractiveCard({
        chatId,
        card: buildCrowdCopyBatchTemplateCard(nextSession),
      });
      return {
        toast: {
          type: "success",
          content: "批量模板已生成，请回传填写后的 Excel。",
        },
      };
    }

    if (action === "execute_copy_batch") {
      const parsedTemplate = session.copyBatchImport?.parsedTemplate || null;
      if (!parsedTemplate) {
        return {
          toast: {
            type: "warning",
            content: "还没有收到批量模板文件，请先回传 Excel。",
          },
        };
      }

      // 进度状态 + 独立心跳（参考画像流的 setInterval 模式）：
      // - onChunkProgress 更新进度快照，chunk 完成时立即发卡
      // - 心跳 2 分钟一次独立发卡，兜底 CDP 卡住 chunk 无回调的情况
      const progressState = {
        completedChunks: 0,
        totalChunks: 1,
        successCount: 0,
        failedCount: 0,
        skippedCount: 0,
        lastUpdate: new Date().toISOString(),
      };
      let heartbeatBusy = false;

      const buildProgressLines = (p) => {
        const pct = p.totalChunks > 0 ? Math.round(p.completedChunks / p.totalChunks * 100) : 0;
        const bar = "█".repeat(Math.round(pct / 10)) + "░".repeat(10 - Math.round(pct / 10));
        return [
          `进度：${p.completedChunks}/${p.totalChunks} 块`,
          `已创建：${p.successCount} | 失败：${p.failedCount} | 跳过：${p.skippedCount}`,
          `进度条：${bar} ${pct}%`,
          p.lastUpdate ? `最近更新：${new Date(p.lastUpdate).toLocaleTimeString("zh-CN", { hour12: false })}` : null,
        ].filter(Boolean);
      };

      const sendProgressCard = async (title) => {
        try {
          await this.messenger.sendInteractiveCard({
            chatId,
            card: buildStatusCard({ title, template: "blue", lines: buildProgressLines(progressState) }),
          });
        } catch { console.error("[heartbeat] progress update send failed"); }
      };

      const updateProgress = (p) => {
        Object.assign(progressState, {
          completedChunks: p.completedChunks ?? progressState.completedChunks,
          totalChunks: p.totalChunks ?? progressState.totalChunks,
          successCount: p.successCount ?? progressState.successCount,
          failedCount: p.failedCount ?? progressState.failedCount,
          skippedCount: p.skippedCount ?? progressState.skippedCount,
          lastUpdate: new Date().toISOString(),
        });
      };

      // 独立心跳：2 分钟一次，但只在最后更新超过 2 分钟时才发卡
      // （正常 chunk 进度已经推了卡，心跳只在卡住时兜底，不重复推）
      const heartbeat = setInterval(() => {
        if (heartbeatBusy) return;
        const staleness = Date.now() - new Date(progressState.lastUpdate).getTime();
        if (staleness < 2 * 60 * 1000) return; // 最近 2 分钟有更新，跳过
        heartbeatBusy = true;
        sendProgressCard("批量复刻进行中（暂无新进度）").finally(() => { heartbeatBusy = false; });
      }, 2 * 60 * 1000);
      heartbeat.unref?.();

      let execution;
      try {
        execution = await executeCopyExistingBatch({
          crowdCopyResult: session.crowdCopyResult,
          parsedTemplate,
          catalogFile: this.config.dmp.catalogFile,
          cdpUrl: this.config.dmp.defaultCdpUrl,
          verifyAfterCreate: true,
          skipExisting: true,
          onChunkProgress: (p) => {
            updateProgress(p);
            sendProgressCard("批量复刻进行中");
          },
        });
      } finally {
        clearInterval(heartbeat);
      }

      const nextSession = await this.sessions.saveSession({
        ...session,
        copyBatchExecution: {
          ...execution,
          sourceCrowdName: session.crowdCopyResult?.crowd?.crowdName || null,
          executableRowCount: execution.executableRows?.length || 0,
        },
      });
      await this.sessions.clearPendingInput(buildPendingRouteKey(chatId, senderId));
      await this.messenger.sendInteractiveCard({
        chatId,
        card: buildCrowdCopyBatchExecutionCard(nextSession),
      });
      return {
        toast: {
          type: "success",
          content: execution.status === "executed" ? "批量执行已完成。" : "没有可执行的有效行。",
        },
      };
    }

    if (action === "retry_copy_batch_failed") {
      const prevExecution = session.copyBatchExecution || {};
      const failedRows = prevExecution.failedResults || [];
      if (!failedRows.length) {
        return { toast: { type: "info", content: "没有失败行需要重试。" } };
      }

      const parsedTemplate = session.copyBatchImport?.parsedTemplate || null;
      if (!parsedTemplate) {
        return { toast: { type: "warning", content: "原始模板数据已过期，请重新上传 Excel。" } };
      }

      // 只取失败行重新编译执行
      const failedRowNumbers = new Set(failedRows.map(r => r.rowNumber));
      const retryValidRows = (parsedTemplate.validRows || []).filter(r => failedRowNumbers.has(r.rowNumber));
      if (!retryValidRows.length) {
        return { toast: { type: "warning", content: "失败行在原始模板中已找不到，请重新复刻。" } };
      }

      const retryTemplate = { ...parsedTemplate, validRows: retryValidRows };

      // 重试也配上独立心跳
      const retryState = { completedChunks: 0, totalChunks: 1, successCount: 0, failedCount: 0, skippedCount: 0, lastUpdate: new Date().toISOString() };
      let retryHeartbeatBusy = false;
      const retryHeartbeat = setInterval(() => {
        if (retryHeartbeatBusy) return;
        const staleness = Date.now() - new Date(retryState.lastUpdate).getTime();
        if (staleness < 2 * 60 * 1000) return;
        retryHeartbeatBusy = true;
        (async () => {
          try {
            await this.messenger.sendInteractiveCard({
              chatId,
              card: buildStatusCard({
                title: "重试进行中（暂无新进度）",
                template: "blue",
                lines: [
                  `进度：${retryState.completedChunks}/${retryState.totalChunks} 块`,
                  `已创建：${retryState.successCount} | 失败：${retryState.failedCount}`,
                  `最后更新：${new Date(retryState.lastUpdate).toLocaleTimeString("zh-CN", { hour12: false })}`,
                ],
              }),
            });
          } catch { console.error("[heartbeat] retry progress send failed"); }
        })().finally(() => { retryHeartbeatBusy = false; });
      }, 2 * 60 * 1000);
      retryHeartbeat.unref?.();

      let execution;
      try {
        execution = await executeCopyExistingBatch({
          crowdCopyResult: session.crowdCopyResult,
          parsedTemplate: retryTemplate,
          catalogFile: this.config.dmp.catalogFile,
          cdpUrl: this.config.dmp.defaultCdpUrl,
          verifyAfterCreate: true,
          skipExisting: false,
          onChunkProgress: (p) => {
            Object.assign(retryState, {
              completedChunks: p.completedChunks ?? retryState.completedChunks,
              totalChunks: p.totalChunks ?? retryState.totalChunks,
              successCount: p.successCount ?? retryState.successCount,
              failedCount: p.failedCount ?? retryState.failedCount,
              skippedCount: p.skippedCount ?? retryState.skippedCount,
              lastUpdate: new Date().toISOString(),
            });
          },
        });
      } finally {
        clearInterval(retryHeartbeat);
      }

      // 合并：成功的结果追加到原来成功的后面，失败的替换
      const mergedResults = [
        ...(prevExecution.results || []),
        ...(execution.results || []),
      ];
      const retrySucceededNumbers = new Set((execution.results || []).map(r => r.rowNumber));
      const stillFailed = (execution.failedResults || []).filter(r => !retrySucceededNumbers.has(r.rowNumber));
      const mergedBlocked = [
        ...(prevExecution.blockedRows || []).filter(r => !failedRowNumbers.has(r.rowNumber)),
        ...(execution.blockedRows || []),
      ];

      const nextSession = await this.sessions.saveSession({
        ...session,
        copyBatchExecution: {
          ...prevExecution,
          createdCount: mergedResults.length,
          failedCount: stillFailed.length,
          results: mergedResults,
          failedResults: stillFailed,
          blockedRows: mergedBlocked,
          retryCount: (prevExecution.retryCount || 0) + 1,
        },
      });
      await this.messenger.sendInteractiveCard({
        chatId,
        card: buildCrowdCopyBatchExecutionCard(nextSession),
      });
      return {
        toast: {
          type: "success",
          content: `重试完成：${execution.createdCount || 0} 成功，${stillFailed.length} 仍失败。`,
        },
      };
    }

    if (action === "execute_config") {
      const result = await executeRequestFirst({
        config: session.configPath,
        "cdp-url": this.config.dmp.defaultCdpUrl,
      });
      const nextSession = await this.sessions.saveSession({
        ...session,
        executionResult: result,
      });
      await this.messenger.sendInteractiveCard({
        chatId,
        card: buildExecutionResultCard(nextSession),
      });
      return {
        toast: {
          type: "success",
          content: "已开始执行并回传结果。",
        },
      };
    }

    if (action === "retry_custom_crowd_execution") {
      await resumeCustomCrowdExecution(this, {
        chatId,
        session,
        fileName: session.uploadFileName || session.customCrowdTemplate?.fileName || "custom-upload.xlsx",
      });
      return {
        toast: {
          type: "success",
          content: "已触发继续执行。",
        },
      };
    }

    if (action === "execute_resolution") {
      let { executableRows, blockedRows } = buildExecutableRowsFromResolution(session);

      // 动态 fallback 只允许在"该标签完全没有专门 resolver"时触发。
      // 这几个 resolverId 都有自己的字段校验逻辑，它们主动返回 needs_confirmation
      // 是"信息不足，需要用户补充"的明确判断，不能被动态兜底绕过去暴力硬猜一个结果
      // （之前的 bug：关键词行为人群因缺 resolverId 标注，被误判为"无专门 resolver"，
      // 结果动态兜底选了一个完全不相关的类目/关键词，静默建出错误的包）。
      const KNOWN_RESOLVER_IDS = new Set([
        "keyword_behavior_v1",
        "category_behavior_v1",
        "peer_item_behavior_v1",
        "shop_item_behavior_v1",
        "custom_crowd_expression_v1",
      ]);
      const currentResolverId = session.resolution?.resolution?.resolverId || null;
      const canUseDynamicFallback = !KNOWN_RESOLVER_IDS.has(currentResolverId);

      // 关键词行为人群专用 LLM fallback：不是"正则失败就拒绝"，而是把原始自然语言
      // 连同真实的类目/行为/周期候选一起交给 LLM 理解，LLM 选定类目后再用真实 CDP
      // 会话查关键词库——LLM 只能从真实候选里选，不允许编造，避免之前动态兜底
      // 暴力硬猜出不相关结果的问题。
      if (executableRows.length === 0 && currentResolverId === "keyword_behavior_v1" && this.config.llm?.enabled) {
        try {
          const t0 = Date.now();
          console.error("[lark-bot] LLM path: reading catalog...");
          const { withDmpBrowserSession } = await import("../../dmp/execution/dmp-browser-session.mjs");
          const { extractKeywordBehaviorParamsWithLLM } = await import("../../dmp/tag-catalog/resolvers/llm-param-extractor.mjs");
          const { readFileSync } = await import("node:fs");

          const tags = JSON.parse(readFileSync(this.config.dmp.catalogFile, "utf8"));
          const tagRecord = tags.find(t => t.tagId === "289122");
          console.error(`[lark-bot] LLM path: catalog loaded in ${Date.now() - t0}ms, tagRecord=${!!tagRecord}`);

          if (!tagRecord) {
            console.error("[lark-bot] LLM path: tag 289122 not found in catalog, aborting");
          } else {
            console.error("[lark-bot] LLM path: entering CDP browser session...");
            const t1 = Date.now();
            const llmResult = await withDmpBrowserSession({
              cdpUrl: this.config.dmp.defaultCdpUrl,
              task: async ({ buildApiUrl, fetchJson }) => {
                console.error("[lark-bot] LLM path: CDP connected, fetching category options...");
                const tCat = Date.now();
                const categoryR = await fetchJson({ url: buildApiUrl(`/api_2/tag/289122/option`, { optionGroupId: 334676, pageSize: 100 }) });
                const categoryOptions = categoryR.data?.list || categoryR.list || [];
                console.error("[lark-bot] LLM path: category options fetched (" + categoryOptions.length + " items) in " + (Date.now() - tCat) + "ms");
                const behaviorOptions = (tagRecord.behaviorOptions || []).map(b => ({ optionName: b.label, optionValue: b.value }));
                const periodOptions = (tagRecord.periodOptions || []).map(p => ({ optionName: p.label, optionValue: p.value }));

                console.error("[lark-bot] LLM path: calling LLM API...");
                const tLLM = Date.now();
                const result = await extractKeywordBehaviorParamsWithLLM({
                  query: session.query || "",
                  categoryOptions,
                  behaviorOptions,
                  periodOptions,
                  fetchKeywordCandidates: async (categoryValue, term) => {
                    const r = await fetchJson({ url: buildApiUrl(`/api_2/tag/289122/option`, { optionGroupId: 330483, parentOptionValue: categoryValue, optionName: term, pageSize: 5 }) });
                    return r.data?.list || r.list || [];
                  },
                  llmConfig: this.config.llm,
                });
                console.error("[lark-bot] LLM path: LLM API returned in " + (Date.now() - tLLM) + "ms, status=" + result.status);
                return result;
              }
            });
            console.error("[lark-bot] LLM path: CDP session done in " + (Date.now() - t1) + "ms, llmResult.status=" + (llmResult?.status || "null"));

            if (llmResult && llmResult.status !== "resolved") {
              console.error("[lark-bot] LLM path: NOT resolved, reason=" + (llmResult.reason || "?") + " llmRaw=" + JSON.stringify(llmResult.llmRaw || {}).slice(0, 200));
            }

            if (llmResult && llmResult.status === "resolved") {
              const { buildKeywordBehaviorDraft } = await import("../../dmp/tag-catalog/resolvers/keyword-behavior-v2.mjs");
              const keywordOptions = llmResult.keywords.map(k => ({
                label: k.optionName, value: String(k.optionValue),
                categoryId: llmResult.category.value, categoryName: llmResult.category.label,
              }));
              const draft = buildKeywordBehaviorDraft(session.query || "", tagRecord, keywordOptions, {
                crowdName: `LLM_${Date.now().toString().slice(-6)}`,
              });
              console.error(`[lark-bot] LLM path: draft.status=${draft.status}`);
              if (draft.status === "draft_ready") {
                const nextSession = await this.sessions.saveSession({
                  ...session,
                  resolution: { ...session.resolution, resolution: draft },
                });
                const rows = buildExecutableRowsFromResolution(nextSession);
                executableRows = rows.executableRows;
                blockedRows = rows.blockedRows;
                console.error(`[lark-bot] LLM path: SUCCESS, executableRows=${executableRows.length}`);
              }
            }
          }
        } catch (e) {
          console.error(`[lark-bot] LLM keyword param extraction failed (${e.name || "Error"}):`, e.message || "", e.stack ? e.stack.slice(0, 500) : "");
        }
      }

      if (executableRows.length === 0 && session.selectedTagId && canUseDynamicFallback) {
        try {
          const { withDmpBrowserSession } = await import("../../dmp/execution/dmp-browser-session.mjs");
          const { resolveDynamicTag } = await import("../../dmp/tag-catalog/resolvers/dynamic-tag-resolver.mjs");
          const { readFileSync } = await import("node:fs");

          const dynamicResult = await withDmpBrowserSession({
            cdpUrl: this.config.dmp.defaultCdpUrl,
            task: async ({ buildApiUrl, fetchJson }) => {
              const tags = JSON.parse(readFileSync(this.config.dmp.catalogFile, "utf8"));
              const tagRecord = tags.find(t => t.tagId === String(session.selectedTagId));
              if (!tagRecord) return null;
              return resolveDynamicTag({ query: session.query || "", tagRecord, buildApiUrl, fetchJson, llmConfig: this.config.llm });
            }
          });

          // 需要用户输入 INPUT 字段
          if (dynamicResult && dynamicResult.status === "needs_input") {
            const inputFields = dynamicResult.inputFields || [];
            const lines = inputFields.map(f => `- ${f.groupName}（${f.fieldName}）`);
            lines.unshift("该标签需要你输入以下参数值：", "");
            lines.push("", "请按顺序输入参数值，例如：`80~100`");
            await this.messenger.sendInteractiveCard({
              chatId,
              card: buildPendingInputCard({ ...session, resolution: { selectedTag: dynamicResult.candidateTag } }, {
                summary: lines.join("\n"),
                example: inputFields.map(f => f.groupName).join("、") + "的值",
              }),
            });
            const pendingRouteKey = buildPendingRouteKey(chatId, session.senderId);
            await this.sessions.setPendingInput(pendingRouteKey, {
              sessionId: session.id,
              tagId: session.selectedTagId,
              candidate: { tagId: session.selectedTagId },
              _dynamicInput: true,
              _baseSelects: dynamicResult.selects,
            });
            return { toast: { type: "info", content: "已提示，请补充参数值后重试。" } };
          }

          if (dynamicResult && dynamicResult.status === "draft_ready") {
            const nextSession = await this.sessions.saveSession({
              ...session,
              resolution: { ...session.resolution, resolution: dynamicResult },
            });
            const rows = buildExecutableRowsFromResolution(nextSession);
            executableRows = rows.executableRows;
            blockedRows = rows.blockedRows;
          }
        } catch (e) {
          console.error(`[lark-bot] dynamic resolve failed for tagId=${session.selectedTagId}:`, e.stack || e.message);
        }
      }

      if (executableRows.length === 0) {
        await this.messenger.sendInteractiveCard({
          chatId,
          card: buildStatusCard({ title: "无法执行", template: "red", lines: ["该标签暂不支持自动建包，请手动在 DMP 创建。", `标签：${session.resolution?.resolution?.candidateTag?.tagName || "未知"}`] }),
        });
        return { toast: { type: "warning", content: "当前标签不支持执行。" } };
      }

      let execution;
      try {
        execution = await executeCompiledCrowdRows({
          executableRows,
          blockedRows,
          cdpUrl: this.config.dmp.defaultCdpUrl,
          verifyAfterCreate: true,
          skipExisting: true,
        });
      } catch (err) {
        await this.messenger.sendInteractiveCard({
          chatId,
          card: buildStatusCard({
            title: "执行失败",
            template: "red",
            lines: [
              `错误：${err.message || String(err)}`,
              "请确认 Chrome 已登录达摩盘，然后重试。",
            ],
          }),
        });
        return { toast: { type: "warning", content: "执行出错，已回传错误详情。" } };
      }
      const nextSession = await this.sessions.saveSession({
        ...session,
        executionResult: {
          status: execution.status === "executed" ? "executed" : "blocked",
          message: execution.status === "executed" ? "Natural-language crowd executed." : "Natural-language crowd blocked.",
          runtimeMode: "custom_expression",
          audienceResolution: session.resolution,
          planSummary: {
            itemCount: 1,
            jobCount: executableRows.length,
            runnableJobCount: executableRows.length,
            expectedCrowdNames: executableRows.map((row) => row.crowdName),
          },
          execution,
        },
      });
      await this.messenger.sendInteractiveCard({
        chatId,
        card: buildExecutionResultCard(nextSession),
      });
      return {
        toast: {
          type: execution.status === "executed" ? "success" : "warning",
          content: execution.status === "executed" ? "已开始执行并回传结果。" : "当前解析结果还不能执行。",
        },
      };
    }

    if (action === "execute_competitive_config") {
      const compState = { batchIndex: 0, totalBatches: 1, doneCount: 0, failedCount: 0, totalItems: 0, lastUpdate: new Date().toISOString() };
      let compHeartbeatBusy = false;

      const compHeartbeat = setInterval(() => {
        if (compHeartbeatBusy) return;
        const staleness = Date.now() - new Date(compState.lastUpdate).getTime();
        if (staleness < 2 * 60 * 1000) return;
        compHeartbeatBusy = true;
        (async () => {
          try {
            await this.messenger.sendInteractiveCard({
              chatId,
              card: buildStatusCard({
                title: "竞争态势抓取进行中（暂无新进度）",
                template: "blue",
                lines: [
                  `进度：${compState.batchIndex}/${compState.totalBatches} 批`,
                  `已抓：${compState.doneCount} | 失败：${compState.failedCount} | 总计：${compState.totalItems}`,
                  `最后更新：${new Date(compState.lastUpdate).toLocaleTimeString("zh-CN", { hour12: false })}`,
                ],
              }),
            });
          } catch { console.error("[heartbeat] retry progress send failed"); }
        })().finally(() => { compHeartbeatBusy = false; });
      }, 2 * 60 * 1000);
      compHeartbeat.unref?.();

      let competitiveExecutionResult;
      try {
        competitiveExecutionResult = await executeCompetitiveWorkflow({
          config: session.configPath,
          "cdp-url": this.config.dmp.defaultCdpUrl,
          onProgress: (event) => {
            if (event.phase === "batch_capture_start") {
              compState.totalItems = event.itemCount || 0;
              compState.totalBatches = event.batchCount || 1;
            }
            if (event.phase === "batch_start") {
              compState.batchIndex = event.batchIndex || compState.batchIndex;
            }
            if (event.phase === "batch_item_done") compState.doneCount += 1;
            if (event.phase === "batch_item_failed") compState.failedCount += 1;
            compState.lastUpdate = new Date().toISOString();
            if (event.phase === "batch_item_done" || event.phase === "batch_item_failed") {
              const pct = compState.totalBatches > 0 ? Math.round(compState.batchIndex / compState.totalBatches * 100) : 0;
              const bar = "█".repeat(Math.round(pct / 10)) + "░".repeat(10 - Math.round(pct / 10));
              (async () => {
                try {
                  await this.messenger.sendInteractiveCard({
                    chatId,
                    card: buildStatusCard({
                      title: "竞争态势抓取进行中",
                      template: "blue",
                      lines: [
                        `进度：${compState.batchIndex}/${compState.totalBatches} 批`,
                        `已抓：${compState.doneCount} | 失败：${compState.failedCount} | 总计：${compState.totalItems}`,
                        `进度条：${bar} ${pct}%`,
                      ],
                    }),
                  });
                } catch { console.error("[heartbeat] retry progress send failed"); }
              })();
            }
          },
        });
      } finally {
        clearInterval(compHeartbeat);
      }

      const nextSession = await this.sessions.saveSession({
        ...session,
        competitiveExecutionResult,
      });
      await sendCompetitiveOutputs(this, {
        chatId,
        session: nextSession,
      });
      return {
        toast: {
          type: "success",
          content: "竞争态势数据抓取已执行完成。",
        },
      };
    }

    if (action === "execute_tag_analysis_full") {
      const crowdNames = collectExecutionCrowdNames(session);
      if (!crowdNames.length) {
        return {
          toast: {
            type: "warning",
            content: "当前没有可获取画像的人群包。",
          },
        };
      }

      await executePortraitFlow(this, {
        chatId,
        session,
        crowdNames,
        selectionMode: "full",
      });
      return {
        toast: {
          type: "success",
          content: "已开始全量获取画像，完成后会返回 1 份画像 Excel 集合。",
        },
      };
    }

    if (action === "execute_portrait_crowd_id_batch") {
      const records = Array.isArray(session.portraitCrowdIdPreview?.records)
        ? session.portraitCrowdIdPreview.records
        : [];
      const crowdIds = records.map((r) => r.crowdId).filter(Boolean);
      if (!crowdIds.length) {
        return {
          toast: {
            type: "warning",
            content: "未解析到有效的人群包ID，请重新上传模版。",
          },
        };
      }

      await executePortraitFlow(this, {
        chatId,
        session,
        crowdIds,
        selectionMode: "crowd_id_upload",
      });
      return {
        toast: {
          type: "success",
          content: "已开始批量获取画像，完成后会返回 1 份画像 Excel 集合。",
        },
      };
    }

    if (action === "start_tag_analysis_partial") {
      const crowdNames = collectExecutionCrowdNames(session);
      if (!crowdNames.length) {
        return {
          toast: {
            type: "warning",
            content: "当前没有可筛选的人群包。",
          },
        };
      }

      const pendingRouteKey = buildPendingRouteKey(chatId, senderId);
      await this.sessions.setPendingInput(pendingRouteKey, {
        kind: "tag_analysis_scope",
        sessionId: session.id,
      });
      await this.messenger.sendInteractiveCard({
        chatId,
        card: buildTagAnalysisScopePromptCard(session),
      });
      return {
        toast: {
          type: "success",
          content: "请回复要获取画像的人群包范围，完成后会返回 1 份画像 Excel 集合。",
        },
      };
    }

    if (action === "skip_tag_analysis") {
      await this.messenger.sendInteractiveCard({
        chatId,
        card: buildStatusCard({
          title: "已跳过画像获取",
          template: "grey",
          lines: [
            "后续如需继续，可重新点击执行完成卡里的画像按钮。",
          ],
        }),
      });
      return {
        toast: {
          type: "success",
          content: "已跳过画像获取。",
        },
      };
    }

    return {
      toast: {
        type: "warning",
        content: `未识别的动作：${action}`,
      },
    };
  }

  async buildCardForIntent({ intent, chatId, senderId, rawText, persist, scenarioKey }) {
    if (intent.type === "help" || intent.type === "menu") {
      return buildHelpCard();
    }

    if (intent.type === "unknown") {
      return null;
    }

    if (intent.type === "workflow_select" && intent.workflow === "competitive_crowd") {
      return buildCompetitiveWorkflowCard();
    }

    if (intent.type === "competitive_entry_select") {
      if (intent.entry === "capture_current") {
        return buildCompetitiveCaptureCurrentCard();
      }
      return buildCompetitiveTemplateCard();
    }

    if (intent.type === "suggest_tags" || intent.type === "resolve_query") {
      const customResolution = intent.type === "resolve_query"
        ? await resolveCustomCrowdExpression({
            catalogFile: this.config.dmp.catalogFile,
            hydratedPriorityCatalogFile: path.resolve("catalog/tags/live-2026-06-02/hydrated-priority-tags.json"),
            query: intent.query,
            resolveKeywordBehaviorQuery,
          })
        : null;

      if (customResolution) {
        const sessionPayload = {
          type: "query",
          chatId,
          senderId,
          rawText,
          query: intent.query,
          suggestions: customResolution.suggestions,
          resolution: customResolution,
          selectedTagId: customResolution.selectedTag?.tagId || null,
          scenarioKey: scenarioKey || this.config.dmp.defaultScenarioKey,
        };
        const session = persist
          ? await this.sessions.createSession(sessionPayload)
          : { id: "preview-session", ...sessionPayload };
        return buildResolutionCard(session);
      }

      const suggestions = await suggestTags({
        catalogFile: this.config.dmp.catalogFile,
        query: intent.query,
        limit: 12,
        preferredTagPoolFile: this.config.dmp.preferredTagPoolFile,
        scenarioKey: scenarioKey || this.config.dmp.defaultScenarioKey,
        historyTagStatsFile: this.config.dmp.historyTagStatsFile,
        historyReportsDir: this.config.dmp.historyReportsDir,
        llmConfig: this.config.llm,
      });

      const sessionPayload = {
        type: "query",
        chatId,
        senderId,
        rawText,
        query: intent.query,
        suggestions,
        scenarioKey: scenarioKey || this.config.dmp.defaultScenarioKey,
      };
      const session = persist
        ? await this.sessions.createSession(sessionPayload)
        : { id: "preview-session", ...sessionPayload };
      return buildSuggestionCard(session);
    }

    if (intent.type === "run_config") {
      const configPath = path.isAbsolute(intent.configPath)
        ? intent.configPath
        : path.resolve(intent.configPath);
      const runPreview = await executeRequestFirst({
        config: configPath,
        "dry-run": true,
      });
      const sessionPayload = {
        type: "run_config",
        chatId,
        senderId,
        rawText,
        configPath,
        runPreview,
      };
      const session = persist
        ? await this.sessions.createSession(sessionPayload)
        : { id: "preview-run", ...sessionPayload };
      return buildRunPreviewCard(session);
    }

    return null;
  }

  async handleWorkflowSelection({ chatId, senderId, workflow }) {
    const routeKey = routeStateKey(chatId, senderId);
    await this.sessions.clearPendingInput(routeKey);

    if (workflow === "competitive_crowd") {
      await this.handleCompetitiveEntrySelection({
        chatId,
        senderId,
        entry: "upload_template",
      });
      return;
    }

    if (workflow === "portrait_insight") {
      await this.sessions.setRouteState(routeKey, {
        workflow,
        competitiveEntry: null,
        customCrowdEntry: null,
        customCrowdScene: null,
        preferredScenarioKey: null,
      });
      await this.messenger.sendInteractiveCard({
        chatId,
        card: buildPortraitInsightWorkflowCard(),
      });
      return;
    }

    if (workflow === "wanxiang_retarget") {
      await this.handleWanxiangEntry({ chatId, senderId });
      return;
    }

    await this.sessions.setRouteState(routeKey, {
      workflow,
      competitiveEntry: null,
      customCrowdEntry: null,
      customCrowdScene: null,
      preferredScenarioKey: null,
    });

    await this.messenger.sendInteractiveCard({
      chatId,
      card: buildCustomCrowdWorkflowCard(),
    });
  }

  async handlePortraitInsightEntrySelection({ chatId, senderId, entry }) {
    const routeKey = routeStateKey(chatId, senderId);
    await this.sessions.clearPendingInput(routeKey);
    await this.sessions.setRouteState(routeKey, {
      workflow: "portrait_insight",
      competitiveEntry: null,
      customCrowdEntry: null,
      customCrowdScene: null,
      preferredScenarioKey: null,
    });

    if (entry === "list_crowds") {
      // 同步请求/响应，不需要pendingInput——用户点按钮直接拿结果，不用等
      // 后续输入。DMP限流窗口通常在1分钟左右自动恢复(之前排查502/401时
      // 观察到的规律)，这里遇到限流直接把原始错误信息展示给用户，不做
      // 自动重试或退避，避免在这个轻量列表查询上叠加复杂度。
      try {
        const crowds = await listCrowdsForPortrait({
          cdpUrl: this.config.dmp.defaultCdpUrl,
          limit: 50,
        });
        await this.messenger.sendInteractiveCard({
          chatId,
          card: buildPortraitCrowdListCard(crowds),
        });
      } catch (error) {
        await this.messenger.sendInteractiveCard({
          chatId,
          card: buildStatusCard({
            title: "获取人群包列表失败",
            template: "red",
            lines: [error?.message || String(error)],
          }),
        });
      }
      return;
    }

    // entry === "upload_crowd_ids"
    const session = await this.sessions.createSession({
      type: "portrait_crowd_id_upload",
      chatId,
      senderId,
    });
    await this.sessions.setPendingInput(buildPendingRouteKey(chatId, senderId), {
      kind: "portrait_crowd_id_upload",
      sessionId: session.id,
    });
    await this.messenger.sendInteractiveCard({
      chatId,
      card: buildStatusCard({
        title: "上传人群包ID模版",
        template: "purple",
        lines: [
          "请直接上传 Excel 文件，需包含 `crowd_id` 列（可选 `crowd_name` 列辅助辨认）。",
          "上传后我会先解析出人群包清单给你确认，再开始批量获取画像。",
        ],
      }),
    });
  }

  async handleCustomCrowdEntrySelection({ chatId, senderId, entry }) {
    const routeKey = routeStateKey(chatId, senderId);
    const routeState = await this.sessions.getRouteState(routeKey);
    const workflow = routeState.workflow || "custom_crowd";
    await this.sessions.clearPendingInput(routeKey);
    await this.sessions.setRouteState(routeKey, {
      workflow,
      competitiveEntry: null,
      customCrowdEntry: entry,
      customCrowdScene: null,
      preferredScenarioKey: null,
    });

    if (entry === "upload_template") {
      const session = await this.sessions.createSession({
        type: "custom_crowd_upload_template",
        chatId,
        senderId,
        crowdPeriod: "90",
      });
      await this.sessions.setPendingInput(buildPendingRouteKey(chatId, senderId), {
        kind: "custom_crowd_template_upload",
        sessionId: session.id,
      });
      await this.messenger.sendInteractiveCard({
        chatId,
        card: buildCustomCrowdTemplateCard({ sessionId: session.id }),
      });
      return;
    }

    if (entry === "copy_existing") {
      await this.messenger.sendInteractiveCard({
        chatId,
        card: buildCustomCrowdCopyCard(),
      });
      return;
    }

    await this.messenger.sendInteractiveCard({
      chatId,
      card: buildCustomCrowdNaturalLanguageCard(),
    });
  }

  async handleCompetitiveEntrySelection({ chatId, senderId, entry }) {
    const routeKey = routeStateKey(chatId, senderId);
    await this.sessions.clearPendingInput(routeKey);
    await this.sessions.setRouteState(routeKey, {
      workflow: "competitive_crowd",
      competitiveEntry: entry,
      customCrowdEntry: null,
      customCrowdScene: null,
      preferredScenarioKey: null,
    });

    if (entry === "capture_current") {
      // 先让用户输入时间范围，再发 capture card
      const session = await this.sessions.createSession({
        type: "competitive_capture_current",
        chatId,
        senderId,
      });
      await this.sessions.setPendingInput(buildPendingRouteKey(chatId, senderId), {
        kind: "competitive_date_range",
        sessionId: session.id,
      });
      await this.messenger.sendInteractiveCard({
        chatId,
        card: buildCompetitiveDateRangePromptCard(),
      });
      return;
    }

    const session = await this.sessions.createSession({
      type: "competitive_upload_template",
      chatId,
      senderId,
      crowdPeriod: "90",
    });
    await this.sessions.setPendingInput(buildPendingRouteKey(chatId, senderId), {
      kind: "competitive_template_upload",
      sessionId: session.id,
    });
    await this.messenger.sendInteractiveCard({
      chatId,
      card: buildCompetitiveTemplateCard({ sessionId: session.id }),
    });
  }

  async handleCustomCrowdSceneSelection({ chatId, senderId, scene }) {
    const routeKey = routeStateKey(chatId, senderId);
    const routeState = await this.sessions.getRouteState(routeKey);
    const workflow = routeState.workflow || "custom_crowd";
    await this.sessions.setRouteState(routeKey, {
      workflow,
      competitiveEntry: null,
      customCrowdEntry: "natural_language",
      customCrowdScene: scene,
      preferredScenarioKey: getScenarioKeyForCustomCrowdScene(
        scene,
        this.config.dmp.defaultScenarioKey,
      ),
    });

    await this.messenger.sendInteractiveCard({
      chatId,
      card: buildCustomCrowdSceneCard(scene),
    });
  }

  // ─── Wanxiang handlers ─────────────────────────────────────────────

  async handleWanxiangEntry({ chatId, senderId }) {
    const routeKey = routeStateKey(chatId, senderId);
    await this.sessions.clearPendingInput(routeKey);
    await this.sessions.setRouteState(routeKey, {
      workflow: "wanxiang_retarget",
      competitiveEntry: null,
      customCrowdEntry: null,
      customCrowdScene: null,
      preferredScenarioKey: null,
    });

    const session = await this.sessions.createSession({
      type: "wanxiang_retarget",
      chatId,
      senderId,
      wanxiangPhase: "input_crowd_id",
      wanxiangSelectedScenes: "372",
      wanxiangSelectedBehaviors: "5",
      wanxiangFreqMode: "once",
      wanxiangPeriodDays: "90",
    });

    const pendingRouteKey = buildPendingRouteKey(chatId, senderId);
    await this.sessions.setPendingInput(pendingRouteKey, {
      kind: "wanxiang_crowd_id_input",
      sessionId: session.id,
    });

    await this.messenger.sendInteractiveCard({
      chatId,
      card: buildWanxiangCrowdIdInputCard(session),
    });
  }

  async handleWanxiangSelectPlan({ chatId, senderId, sessionId }) {
    const session = await this.sessions.getSession(sessionId);
    if (!session || !session.wanxiangMatchedPlans?.length) return { toast: { type: "warning", content: "没有匹配的计划" } };

    // 取 session 里已选（或被 toggle 过）的计划 ID；为空则全选
    const selectedIds = (session.wanxiangSelectedPlanIds || "")
      .split(",").filter(Boolean);
    const selectedPlans = selectedIds.length > 0
      ? session.wanxiangMatchedPlans.filter(p => selectedIds.includes(p.campaignId))
      : session.wanxiangMatchedPlans;

    if (!selectedPlans.length) return { toast: { type: "warning", content: "至少选择一个计划" } };

    const nextSession = await this.sessions.saveSession({
      ...session,
      wanxiangSelectedPlans: selectedPlans,
      wanxiangSelectedPlanIds: selectedPlans.map(p => p.campaignId).join(","),
      wanxiangPhase: "param_confirm",
    });
    await this.messenger.sendInteractiveCard({
      chatId,
      card: buildWanxiangParamCard({ session: nextSession }),
    });
    return { toast: { type: "success", content: `已选择 ${selectedPlans.length} 个计划` } };
  }

  async handleWanxiangParamConfirm({ chatId, senderId, sessionId, value }) {
    const session = await this.sessions.getSession(sessionId);
    if (!session) return { toast: { type: "warning", content: "会话已过期" } };

    const nextSession = await this.sessions.saveSession({
      ...session,
      wanxiangPhase: "preview",
    });
    await this.messenger.sendInteractiveCard({
      chatId,
      card: buildWanxiangPreviewCard({ session: nextSession, prevAction: value }),
    });
    return { toast: { type: "success", content: "请确认执行参数" } };
  }

  async handleWanxiangDownloadPortrait({ chatId, senderId, sessionId }) {
    const session = await this.sessions.getSession(sessionId);
    if (!session?.wanxiangExecution?.results?.length) {
      return { toast: { type: "warning", content: "没有可下载画像的人群包" } };
    }

    const exec = session.wanxiangExecution;
    const originalCrowdId = session.wanxiangCrowdId || "";

    const crowdIds = [];
    const crowdNames = [];
    if (originalCrowdId) crowdIds.push(originalCrowdId);
    for (const r of exec.results || []) {
      if (r.crowdId) crowdIds.push(r.crowdId);
    }
    if (!crowdIds.length && !crowdNames.length) {
      return { toast: { type: "warning", content: "没有可下载画像的人群包" } };
    }

    // 复用标准画像流程，不自己拼
    await executePortraitFlow(this, { chatId, session, crowdNames, crowdIds, selectionMode: "wanxiang_batch" });
    return { toast: { type: "success", content: "画像下载完成" } };
  }

  async handleWanxiangExecute({ chatId, senderId, sessionId, value }) {
    const session = await this.sessions.getSession(sessionId);
    if (!session) return { toast: { type: "warning", content: "会话已过期" } };

    const plans = session.wanxiangSelectedPlans || [];
    if (!plans.length) return { toast: { type: "warning", content: "没有选中的计划" } };

    const sceneValues = String(value.scenes || "435,371,372,379").split(",").filter(Boolean);
    const behaviorValues = String(value.behaviors || "5").split(",").filter(Boolean);
    const periodDays = String(value.periodDays || "90");

    const perPlan = sceneValues.reduce((s, sv) => { const sub = { "435": 1, "371": 1, "372": 1, "379": 3 }[sv] || 1; return s + sub; }, 0) * behaviorValues.length;

    const nextSession = await this.sessions.saveSession({
      ...session,
      wanxiangPhase: "executing",
    });

    await this.messenger.sendInteractiveCard({
      chatId,
      card: buildStatusCard({
        title: "正在创建人群包",
        template: "blue",
        lines: [`计划 ${plans.length} 个 × 场景 × 行为 = 共计 ${perPlan * plans.length} 个包`, "正在执行中，请稍候..."],
      }),
    });

    let totalCreated = 0, totalFailed = 0, totalSkipped = 0;
    const allResults = [];
    const allFailed = [];
    const allSkipped = [];

    // 店铺 ID：一次 auto-detect，全 session 复用
    const shopCache = session.wanxiangShopCache || {};
    if (!shopCache._detected && !this.config.dmp.defaultShopId) {
      try {
        console.error("[lark-bot] Auto-detecting DMP shop ID from localStorage...");
        const { withDmpBrowserSession: w } = await import("../../dmp/execution/dmp-browser-session.mjs");
        const detected = await w({
          cdpUrl: this.config.dmp.defaultCdpUrl,
          sourceUrl: "https://dmp.taobao.com/index_new.html#!/crowds-new/create",
          bootstrapRuntimeTokens: false,
          task: async ({ page }) => {
            await page.waitForTimeout(3000);
            const result = await page.evaluate(() => {
              const keys = [];
              for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
              const patterns = [
                /shop-insight_(\d+)/,
                /dmp_new_guide_mask_.*_(\d+)_\d+/,
                /noShowGuideDate_(\d+)_\d+/,
              ];
              // 统计每个 ID 出现次数，取频率最高的
              const freq = new Map();
              for (const key of keys) {
                for (const p of patterns) {
                  const m = key?.match(p);
                  if (m) freq.set(m[1], (freq.get(m[1]) || 0) + 1);
                }
              }
              if (freq.size > 0) {
                const top = [...freq.entries()].sort((a, b) => b[1] - a[1])[0];
                return { source: 'localStorage', id: top[0], freq: top[1] };
              }
              const c = document.cookie.match(/loginId[^=]*=(\d+)/);
              if (c) return { source: 'cookie', id: c[1] };
              return null;
            });
            return result;
          },
        });
        if (detected?.id) {
          shopCache._detected = detected.id;
          await this.sessions.saveSession({ ...session, wanxiangShopCache: shopCache });
          console.error("[lark-bot] Shop ID detected via " + detected.source + ":", detected.id);
        } else {
          console.error("[lark-bot] Shop ID NOT detected");
        }
      } catch (e) {
        console.error("[lark-bot] Shop ID auto-detect failed:", e.message);
      }
    }

    try {
      for (const plan of plans) {
        let shopValue = shopCache._detected || this.config.dmp.defaultShopId || "";

        let execution;
        try {
          execution = await buildWanxiangCrowds({
            sceneValues, behaviorValues, planId: plan.campaignId, periodDays,
            freqMode: session.wanxiangFreqMode || "once",
            shopValue,
            cdpUrl: this.config.dmp.defaultCdpUrl,
          });
        } catch (firstError) {
          const errMsg = String(firstError?.message || "");
          const shopMatch = errMsg.match(/无权使用用户(\d+)/);
          if (shopMatch && shopMatch[1] !== shopValue) {
            shopValue = shopMatch[1];
            shopCache._detected = shopValue;
            await this.sessions.saveSession({ ...session, wanxiangShopCache: shopCache });
            execution = await buildWanxiangCrowds({
              sceneValues, behaviorValues, planId: plan.campaignId, periodDays,
              freqMode: session.wanxiangFreqMode || "once",
              shopValue,
              cdpUrl: this.config.dmp.defaultCdpUrl,
            });
          } else {
            throw firstError;
          }
        }
        totalCreated += execution.createdCount || 0;
        totalFailed += execution.failedCount || 0;
        totalSkipped += execution.skippedCount || 0;
        for (const r of (execution.results || [])) allResults.push(r);
        for (const f of (execution.failedCrowds || [])) allFailed.push(f);
        for (const s of (execution.skippedZeroCrowds || [])) allSkipped.push(s);
      }

      const finalSession = await this.sessions.saveSession({
        ...nextSession,
        wanxiangExecution: {
          createdCount: totalCreated,
          failedCount: totalFailed,
          skippedCount: totalSkipped,
          results: allResults,
          failedCrowds: allFailed,
          skippedZeroCrowds: allSkipped,
          scenes: sceneValues.join(","),
          behaviors: behaviorValues.join(","),
        },
        wanxiangPhase: "done",
      });
      await this.messenger.sendInteractiveCard({
        chatId,
        card: buildWanxiangResultCard(finalSession),
      });
      return { toast: { type: "success", content: `建包完成：成功${totalCreated}，失败${totalFailed}，跳过${totalSkipped}` } };
    } catch (error) {
      totalFailed += 1;
      const finalSession = await this.sessions.saveSession({
        ...nextSession,
        wanxiangExecution: {
          createdCount: totalCreated,
          failedCount: totalFailed,
          skippedCount: totalSkipped,
          results: allResults,
          failedCrowds: [...allFailed, { error: error.message }],
          skippedZeroCrowds: allSkipped,
          scenes: sceneValues.join(","),
          behaviors: behaviorValues.join(","),
        },
        wanxiangPhase: "done",
      });
      await this.messenger.sendInteractiveCard({
        chatId,
        card: buildWanxiangResultCard(finalSession),
      });
      return { toast: { type: "warning", content: "建包失败，详见结果卡片" } };
    }
  }
}
