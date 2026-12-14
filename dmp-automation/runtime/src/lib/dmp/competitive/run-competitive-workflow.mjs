import path from "node:path";
import { readFile } from "node:fs/promises";

import { executeRequestFirst } from "../../../commands/dmp/run.mjs";
import { writeJsonReport } from "../report/write-json-report.mjs";
import { captureCompeteSituation } from "./capture-compete-situation.mjs";
import { captureCompetitiveBatchFromTemplate } from "./capture-competitive-batch-from-template.mjs";
import { loadCompetitiveConfig } from "./load-competitive-config.mjs";
import { parseCompetitiveTemplateBuffer } from "./parse-competitive-template-buffer.mjs";
import { exportCompetitiveXlsx } from "./reporting/export-competitive-xlsx.mjs";

const DEFAULT_CDP_URL = "http://127.0.0.1:9222";

function extractPeriodDays(period) {
  const match = String(period || "").match(/(\d+)/);
  return match ? Number(match[1]) : 15;
}

function getRuntimeOption({ options, config, optionKey, captureKey, fallback = undefined }) {
  if (options?.[optionKey] !== undefined) return options[optionKey];
  if (captureKey && config?.capture?.[captureKey] !== undefined) return config.capture[captureKey];
  if (config?.runtime?.[optionKey] !== undefined) return config.runtime[optionKey];
  return fallback;
}

function resolveOutputFile(config, key, fallbackFileName) {
  const configuredValue = config?.output?.[key];
  if (configuredValue) {
    return path.resolve(config.__meta.configDir, configuredValue);
  }
  return path.resolve(config.__meta.configDir, "竞争态势分析下载", fallbackFileName);
}

export async function executeCompetitiveWorkflow(options) {
  if (!options.config) {
    throw new Error("Missing required --config path");
  }

  const config = await loadCompetitiveConfig(options.config);
  const cdpUrl = options["cdp-url"] || config.runtime?.cdpUrl || DEFAULT_CDP_URL;
  const dryRun = options["dry-run"] === true;
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;
  const selectionFromSource = config.capture.enabled && config.capture.selectionFromSource === true && Boolean(config.sourceFile);
  let parsedTemplate = null;
  if (selectionFromSource) {
    parsedTemplate = parseCompetitiveTemplateBuffer({
      buffer: await readFile(config.sourceFile),
      fileName: config.sourceFile,
      sheetName: config.capture?.sheetName || config.sheetName || "",
    });
  }
  const result = {
    status: dryRun ? "dry_run" : "pending_execution",
    mode: "competitive_workflow",
    message: dryRun
      ? "Competitive workflow preview generated."
      : "Competitive workflow accepted but not started.",
    buildEnabled: config.build.enabled,
    captureEnabled: config.capture.enabled,
    capturePlan: config.capture.enabled
      ? {
          sourceUrl: config.capture.sourceUrl,
          selectionFromSource,
          waitAfterGotoMs: config.capture.waitAfterGotoMs,
          idleMs: config.capture.idleMs,
          timeoutMs: config.capture.timeoutMs,
        }
      : null,
  };

  if (config.build.enabled) {
    result.build = await executeRequestFirst({
      config: options.config,
      "dry-run": dryRun,
      "cdp-url": cdpUrl,
    });
  } else if (selectionFromSource) {
    result.build = {
      status: "skipped",
      message: "Build stage skipped. Direct item-id capture mode enabled.",
      planSummary: {
        itemCount: parsedTemplate?.records?.length || 0,
        jobCount: parsedTemplate?.records?.length || 0,
        runnableJobCount: parsedTemplate?.records?.length || 0,
        expectedCrowdNames: [],
      },
    };
    result.selectionPlan = {
      fileName: parsedTemplate?.fileName || config.sourceFile,
      sheetName: parsedTemplate?.sheetName || "",
      itemCount: parsedTemplate?.records?.length || 0,
      records: (parsedTemplate?.records || []).slice(0, 20).map((item, index) => ({
        index: index + 1,
        itemId: item.itemId,
        productName: item.productName || "",
      })),
    };
  } else {
    result.build = {
      status: "skipped",
      message: "Build stage disabled for this competitive workflow.",
    };
  }

  if (!dryRun && config.capture.enabled) {
    const captureOptions = {
      cdpUrl,
      sourceUrl: config.capture.sourceUrl,
      behaviors: config.capture.behaviors || ["购买"],
      includeAudienceCharts: config.capture.includeAudienceCharts !== false,
      waitAfterGotoMs: Number(getRuntimeOption({
        options,
        config,
        optionKey: "wait-after-goto-ms",
        captureKey: "waitAfterGotoMs",
        fallback: 12000,
      })),
      idleMs: Number(getRuntimeOption({
        options,
        config,
        optionKey: "idle-ms",
        captureKey: "idleMs",
        fallback: 5000,
      })),
      timeoutMs: Number(getRuntimeOption({
        options,
        config,
        optionKey: "capture-timeout-ms",
        captureKey: "timeoutMs",
        fallback: 35000,
      })),
    };

    const periodDays = extractPeriodDays(config.period);
    const dateRange = config.capture?.dateRange || null;

    if (selectionFromSource) {
      result.captureBatch = await captureCompetitiveBatchFromTemplate({
        ...captureOptions,
        sourceFile: config.sourceFile,
        sheetName: config.capture?.sheetName || "",
        periodDays,
        dateRange,
        maxBatches: Number(options["max-batches"] || config.capture?.maxBatches || 0),
        onProgress,
        diagnosticsDir:path.join(path.dirname(resolveOutputFile(config,'reportFile','competitive.json')),'diagnostics'),
      });
    } else {
      result.capture = await captureCompeteSituation({ ...captureOptions, periodDays, dateRange, onProgress });
    }
  }

  if (!dryRun) {
    result.status = "executed";
    result.message = selectionFromSource
      ? "Competitive item-id batch capture completed."
      : config.capture.enabled
        ? "Competitive crowd build and compete-situation capture completed."
        : "Competitive crowd build completed.";

    if (config.capture.enabled && (
      result.capture ||
      result.captureBatch
    )) {
      const xlsxFile = resolveOutputFile(
        config,
        "xlsxFile",
        `competitive-${Date.now()}.xlsx`,
      );
      result.reportExport = await exportCompetitiveXlsx({
        outputFile: xlsxFile,
        result,
      });
    } else if (config.capture.enabled) {
      result.reportExport = {
        status: "skipped",
        reason: "No competitor item was found, so there is no tabular data to export.",
      };
    }
    if(result.captureBatch?.results?.some(x=>x.status!=='captured'))result.status='executed_with_issues';
  }

  const reportFile = resolveOutputFile(
    config,
    "reportFile",
    `competitive-${Date.now()}.json`,
  );
  result.reportFile = await writeJsonReport(reportFile, result);
  return result;
}
