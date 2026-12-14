import path from "node:path";
import { withDmpBrowserSession } from "../execution/dmp-browser-session.mjs";
import { writeJsonReport } from "../report/write-json-report.mjs";
import { captureCrowdPerspectiveAnalysis } from "./capture-crowd-perspective.mjs";
import { loadCrowdTargets } from "./load-crowd-targets.mjs";
import { loadTagAnalysisConfig } from "./load-tag-analysis-config.mjs";
import { resolveCrowdTargets } from "./resolve-crowd-targets.mjs";

const DEFAULT_CDP_URL = "http://127.0.0.1:9222";
const DEFAULT_SUPPLEMENTAL_CUSTOM_TAGS = [
  {
    tagId: "213510",
    tagName: "城市等级",
    tabName: "用户特征",
  },
  {
    tagId: "239569",
    tagName: "大快消策略人群（老）",
    tabName: "用户特征",
  },
  {
    tagId: "150384",
    tagName: "类目行为人群",
    tabName: "品类特征",
    requestBodyPatch: {
      multiGroupOptions: [
        {
          tagName: "类目行为人群",
          tagId: "150384",
          optionGroupId: 32714,
          groupName: "选择类目",
          values: "",
          names: "",
          optionType: 1,
        },
        {
          tagName: "类目行为人群",
          tagId: "150384",
          optionGroupId: 32715,
          groupName: "行为类型",
          values: "4",
          names: "购买",
          optionType: 2,
        },
        {
          tagName: "类目行为人群",
          tagId: "150384",
          optionGroupId: 32716,
          groupName: "偏好度",
          values: "1,2,3",
          names: "低,中,高",
          optionType: 2,
        },
        {
          tagName: "类目行为人群",
          tagId: "150384",
          optionGroupId: 32717,
          groupName: "时期",
          values: "15",
          names: "最近15天",
          optionType: 2,
        },
      ],
    },
  },
];

function getRuntimeOption({ options, config, optionKey, runtimeKey, fallback = undefined }) {
  if (options?.[optionKey]) return options[optionKey];
  if (config?.runtime?.[runtimeKey] !== undefined) return config.runtime[runtimeKey];
  return fallback;
}

function normalizeSupplementalCustomTags(value) {
  return (Array.isArray(value) ? value : [])
    .map((item) => ({
      tagId: String(item?.tagId || "").trim(),
      tagName: String(item?.tagName || "").trim() || "",
      tabName: String(item?.tabName || "").trim() || "用户特征",
      ...(item?.requestBodyPatch ? { requestBodyPatch: item.requestBodyPatch } : {}),
    }))
    .filter((item) => item.tagId);
}

function mergeSupplementalCustomTags(...lists) {
  const merged = new Map();

  for (const item of lists.flatMap((list) => normalizeSupplementalCustomTags(list))) {
    const existing = merged.get(item.tagId) || {};
    merged.set(item.tagId, {
      tagId: item.tagId,
      tagName: item.tagName || existing.tagName || "",
      tabName: item.tabName || existing.tabName || "用户特征",
      ...(item.requestBodyPatch || existing.requestBodyPatch ? { requestBodyPatch: item.requestBodyPatch || existing.requestBodyPatch } : {}),
    });
  }

  return [...merged.values()];
}

function normalizeStringArray(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item || "").trim()).filter(Boolean);
  }
  if (typeof value === "string") {
    return value
      .split(/[,\n，；;、]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function toPositiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function formatProgressEvent(event) {
  const crowdLabel = event?.crowdName || event?.crowdId || "UNKNOWN";

  if (event?.phase === "run_started") {
    return `[tag-analysis] Run started for ${event.totalCount || 0} crowds with concurrency ${event.crowdConcurrency || 1}`;
  }
  if (event?.phase === "crowd_start") {
    return `[tag-analysis] Start crowd ${crowdLabel}`;
  }
  if (event?.phase === "custom_tags") {
    return `[tag-analysis] Enable custom tags for ${crowdLabel}`;
  }
  if (event?.phase === "tabs_discovered") {
    return `[tag-analysis] Tabs for ${crowdLabel}: ${(event.tabs || []).join(", ")}`;
  }
  if (event?.phase === "tab_start") {
    return `[tag-analysis] Visit tab ${event.tabName} for ${crowdLabel}`;
  }
  if (event?.phase === "tab_progress") {
    return `[tag-analysis] Tab ${event.tabName}: ${event.resolvedCount}/${event.discoveredTagCount} tags resolved`;
  }
  if (event?.phase === "tab_done") {
    return `[tag-analysis] Finished tab ${event.tabName}: ${event.resolvedTagCount}/${event.discoveredTagCount}`;
  }
  if (event?.phase === "tab_click_failed") {
    return `[tag-analysis] Failed to activate tab ${event.tabName} for ${crowdLabel}`;
  }
  if (event?.phase === "crowd_done" && event?.unsupportedInsight) {
    return `[tag-analysis] Crowd ${crowdLabel} unsupported: coverage not in 200~1亿 range, skipping`;
  }
  if (event?.phase === "crowd_done") {
    return `[tag-analysis] Finished crowd ${crowdLabel} with ${event.tagIdCount} tag analyses`;
  }
  if (event?.phase === "crowd_failed") {
    return `[tag-analysis] Failed crowd ${crowdLabel}: ${event.errorMessage || "UNKNOWN ERROR"}`;
  }
  if (event?.phase === "supplemental_tag_done") {
    return `[tag-analysis] Supplemental tag ${event.tagId} (${event.tagName || "UNKNOWN"}) captured for ${crowdLabel}`;
  }
  if (event?.phase === "supplemental_tag_failed") {
    return `[tag-analysis] Supplemental tag ${event.tagId} (${event.tagName || "UNKNOWN"}) failed for ${crowdLabel}`;
  }
  if (event?.phase === "crowd_coverage_retry") {
    return `[tag-analysis] Coverage not ready for ${crowdLabel}, retrying in ${event.delayMs}ms (attempt ${event.attempt})`;
  }

  return `[tag-analysis] ${JSON.stringify(event)}`;
}

function createFailedCaptureResult(target, error) {
  const crowdId = String(target?.crowdId || "").trim();
  const crowdName = String(target?.crowdName || "").trim() || crowdId || null;
  const errorMessage = error?.message || String(error);
  return {
    crowdId,
    expectedCrowdName: crowdName,
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    crowdName,
    crowdCount: null,
    pageUrl: null,
    tabs: [],
    tagGroupsByTab: {},
    tagAnalysisByTagId: {},
    drilldownByTagId: {},
    unresolvedTagsByTab: {},
    tabCaptureSummary: {},
    warnings: [`Capture failed: ${errorMessage}`],
    rawCaptureSummary: {
      tagListEvents: 0,
      categoryTagEvents: 0,
      tagAnalysisEvents: 0,
    },
    errorMessage,
  };
}

export async function executeTagAnalysis(options) {
  if (!options.config) {
    throw new Error("Missing required --config path");
  }

  const config = await loadTagAnalysisConfig(options.config);
  const requestedTargets = await loadCrowdTargets(config);
  const cdpUrl = getRuntimeOption({
    options,
    config,
    optionKey: "cdp-url",
    runtimeKey: "cdpUrl",
    fallback: DEFAULT_CDP_URL,
  });
  const includeCustomTags =
    getRuntimeOption({
      options,
      config,
      optionKey: "include-custom-tags",
      runtimeKey: "includeCustomTags",
      fallback: true,
    }) !== false;
  const perCrowdTimeoutMs = Number(
    getRuntimeOption({
      options,
      config,
      optionKey: "per-crowd-timeout-ms",
      runtimeKey: "perCrowdTimeoutMs",
      fallback: 45000,
    }),
  );
  const tabSettleMs = Number(
    getRuntimeOption({
      options,
      config,
      optionKey: "tab-settle-ms",
      runtimeKey: "tabSettleMs",
      fallback: 2000,
    }),
  );
  const crowdListMaxPages = Number(
    getRuntimeOption({
      options,
      config,
      optionKey: "crowd-list-max-pages",
      runtimeKey: "crowdListMaxPages",
      fallback: 5,
    }),
  );
  const crowdListPageSize = Number(
    getRuntimeOption({
      options,
      config,
      optionKey: "crowd-list-page-size",
      runtimeKey: "crowdListPageSize",
      fallback: 200,
    }),
  );
  const crowdConcurrency = toPositiveInteger(
    getRuntimeOption({
      options,
      config,
      optionKey: "crowd-concurrency",
      runtimeKey: "crowdConcurrency",
      fallback: 1,
    }),
    1,
  );
  const profile = String(
    getRuntimeOption({
      options,
      config,
      optionKey: "profile",
      runtimeKey: "profile",
      fallback: "fast",
    }) || "fast",
  ).trim() || "fast";
  const includedTabs = normalizeStringArray(
    getRuntimeOption({
      options,
      config,
      optionKey: "included-tabs",
      runtimeKey: "includedTabs",
      fallback: [],
    }),
  );
  const supplementalCustomTags = mergeSupplementalCustomTags(
    DEFAULT_SUPPLEMENTAL_CUSTOM_TAGS,
    config?.runtime?.supplementalCustomTags,
    options?.["supplemental-custom-tags"],
  );
  const reportFile = config.output?.reportFile
    ? path.resolve(config.__meta.configDir, config.output.reportFile)
    : null;
  const directIdCount = requestedTargets.filter((item) => item.crowdId).length;
  const nameOnlyCount = requestedTargets.filter((item) => !item.crowdId && item.crowdName).length;

  const result = {
    status: options["dry-run"] ? "dry_run" : "pending_execution",
    mode: config.mode,
    message: options["dry-run"]
      ? "Tag-analysis target candidates loaded."
      : "Tag-analysis execution accepted but not started.",
    requestedTargetCount: requestedTargets.length,
    requestedTargets,
    targetSummary: {
      directIdCount,
      nameOnlyCount,
    },
    runtime: {
      profile,
      analysisProfile: profile,
      cdpUrl,
      includeCustomTags,
      includedTabs,
      perCrowdTimeoutMs,
      tabSettleMs,
      crowdListMaxPages,
      crowdListPageSize,
      crowdConcurrency,
      supplementalCustomTags,
    },
  };

  if (!options["dry-run"]) {
    const execution = await withDmpBrowserSession({
      cdpUrl,
      sourceUrl: "https://dmp.taobao.com/index_new.html#!/crowds-new/list",
      task: async ({ page, buildApiUrl, fetchJson, fetchJsonViaPage, createWorkerRuntime }) => {
        const resolution = await resolveCrowdTargets({
          targets: requestedTargets,
          buildApiUrl,
          fetchJson,
          maxPages: crowdListMaxPages,
          pageSize: crowdListPageSize,
        });
        const resolvedTargets = Array.isArray(resolution.resolvedTargets)
          ? resolution.resolvedTargets
          : [];
        const captures = new Array(resolvedTargets.length);
        const effectiveConcurrency = Math.min(
          Math.max(crowdConcurrency, 1),
          Math.max(resolvedTargets.length, 1),
        );
        const progressState = {
          totalCount: resolvedTargets.length,
          completedCount: 0,
          failedCount: 0,
          inFlightCrowdNames: new Set(),
        };

        const emitProgress = (event = {}) => {
          const crowdName = event?.crowdName || event?.crowdId || null;

          if (event?.phase === "crowd_start" && crowdName) {
            progressState.inFlightCrowdNames.add(crowdName);
          }
          if ((event?.phase === "crowd_done" || event?.phase === "crowd_failed") && crowdName) {
            progressState.inFlightCrowdNames.delete(crowdName);
          }
          if (event?.phase === "crowd_done") {
            progressState.completedCount += 1;
          }
          if (event?.phase === "crowd_failed") {
            progressState.failedCount += 1;
          }

          const processedCount = progressState.completedCount + progressState.failedCount;
          const payload = {
            ...event,
            totalCount: progressState.totalCount,
            completedCount: progressState.completedCount,
            failedCount: progressState.failedCount,
            processedCount,
            remainingCount: Math.max(progressState.totalCount - processedCount, 0),
            crowdConcurrency: effectiveConcurrency,
            inFlightCrowdNames: [...progressState.inFlightCrowdNames],
          };

          console.error(formatProgressEvent(payload));
          if (typeof options.onProgress === "function") {
            Promise.resolve(options.onProgress(payload)).catch((error) => {
              console.error(
                `[tag-analysis] Progress callback failed: ${error?.message || String(error)}`,
              );
            });
          }
        };

        emitProgress({
          phase: "run_started",
        });

        const captureSingleTarget = async (runtime, target) => {
          console.error(
            `[tag-analysis] Resolved ${target.crowdName || target.crowdId} -> ${target.crowdId}`,
          );
          try {
            console.error(
              `[tag-analysis] Worker page ready for ${target.crowdName || target.crowdId}: ${await runtime.page.url()}`,
            );
          } catch {
            // Ignore logging errors from transient page states.
          }
          try {
            return await captureCrowdPerspectiveAnalysis({
              page: runtime.page,
              target,
              includeCustomTags,
              supplementalCustomTags,
              includedTabs,
              perCrowdTimeoutMs,
              tabSettleMs,
              fetchJson: runtime.fetchJson,
              fetchJsonViaPage: runtime.fetchJsonViaPage,
              buildApiUrl: runtime.buildApiUrl,
              onProgress: (event) => {
                emitProgress({
                  ...event,
                  crowdId: event?.crowdId || target.crowdId,
                  crowdName: event?.crowdName || target.crowdName,
                });
              },
            });
          } catch (error) {
            emitProgress({
              phase: "crowd_failed",
              crowdId: target.crowdId,
              crowdName: target.crowdName,
              errorMessage: error?.message || String(error),
            });
            return createFailedCaptureResult(target, error);
          }
        };

        let nextIndex = 0;

        // 每个人群包必须用独立的 page：Playwright 的 response 事件绑在 page 实例上，
        // 不是绑在某次导航上。如果同一个 page 被顺序复用处理多个人群包，前一个包的
        // 迟到响应可能在其 handler 被 off() 之后、下一个包的 handler 刚 on() 上去时
        // 才到达，会被当前挂在这个 page 上的新 handler 误接住，造成跨包数据串号
        // (DMP 的 analysis/tag 接口请求体本身不带 crowdId，无法靠比对丢弃，只能从
        // 根上避免共享 page)。
        let lastPageCreatedAt = 0;
        await Promise.all(
          Array.from({ length: effectiveConcurrency }, async () => {
            while (nextIndex < resolvedTargets.length) {
              const currentIndex = nextIndex;
              nextIndex += 1;
              const target = resolvedTargets[currentIndex];
              const gap = Math.max(0, 500 - (Date.now() - lastPageCreatedAt));
              if (gap > 0) await new Promise((r) => setTimeout(r, gap));
              lastPageCreatedAt = Date.now();
              const runtime = await createWorkerRuntime();
              try {
                captures[currentIndex] = await captureSingleTarget(runtime, target);
              } finally {
                await runtime.close();
              }
            }
          }),
        );

        return {
          resolution,
          captures,
        };
      },
    });

    const resolvedCount = Number(execution?.resolution?.summary?.resolvedCount || 0);
    result.status = resolvedCount > 0 ? "executed" : "no_targets_resolved";
    result.message = resolvedCount > 0
      ? "DMP crowd perspective tag-analysis captured through the authenticated browser session."
      : "No executable crowdId was resolved for tag-analysis. Check crowd names or list scan range.";
    result.execution = execution;
  }

  if (reportFile) {
    await writeJsonReport(reportFile, result);
    result.reportFile = reportFile;
  }

  return result;
}
