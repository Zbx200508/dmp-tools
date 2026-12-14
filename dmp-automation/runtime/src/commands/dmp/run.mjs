import { loadConfig } from "../../lib/dmp/config/load-config.mjs";
import { loadItems } from "../../lib/dmp/parser/load-items.mjs";
import { buildPlan } from "../../lib/dmp/planning/build-plan.mjs";
import { writeJsonReport } from "../../lib/dmp/report/write-json-report.mjs";
import { resolveAudienceQuery } from "../../lib/dmp/audience/resolve-audience-query.mjs";
import { buildAudienceLogicForJob } from "../../lib/dmp/audience/build-audience-logic.mjs";
import { withDmpBrowserSession } from "../../lib/dmp/execution/dmp-browser-session.mjs";
import { executePeerItemBatch } from "../../lib/dmp/execution/peer-item-batch-executor.mjs";
import { fetchCrowdNameCounts, verifyCrowdNames } from "../../lib/dmp/execution/verify-crowds.mjs";
import { readFile } from "node:fs/promises";
import path from "node:path";

const DEFAULT_CDP_URL = "http://127.0.0.1:9222";

async function loadTagCatalogMap(catalogFile) {
  if (!catalogFile) return new Map();
  const absolutePath = path.resolve(catalogFile);
  const tags = JSON.parse(await readFile(absolutePath, "utf8"));
  return new Map(tags.map((tag) => [tag.tagId, tag]));
}

function findTagRecordForPlan(config, catalogMap) {
  if (config.preferredTagId && catalogMap.has(String(config.preferredTagId))) {
    return catalogMap.get(String(config.preferredTagId));
  }

  if (config.tagName) {
    return [...catalogMap.values()].find((tag) => tag.tagName === config.tagName) || null;
  }

  return null;
}

function buildLegacyAudienceTemplate(config, plan) {
  if (!config.tagName) return null;

  return {
    status: "legacy_template",
    candidateTag: {
      tagName: config.tagName,
    },
    draft: {
      searchKeyword: config.searchKeyword || null,
      period: config.period || null,
      itemBinding: "job.itemId",
      behaviorBinding: "job.behaviors",
      sampleJob: plan.jobs[0]
        ? {
            itemId: plan.jobs[0].itemId,
            behaviors: plan.jobs[0].behaviors,
            crowdName: plan.jobs[0].crowdName,
          }
        : null,
    },
    note:
      "This preserves the original item-bound crowd creation flow while request templates for that tag family are still being captured.",
  };
}

function pickExecutionResolverId(compiledJobs) {
  const resolverIds = [
    ...new Set(
      (compiledJobs || [])
        .map((job) => job?.audience?.resolverId)
        .filter(Boolean),
    ),
  ];

  if (resolverIds.length === 1) return resolverIds[0];
  return null;
}

function assertSupportedResolverId(resolverId) {
  const supported = new Set([
    "peer_item_behavior_v1",
    "shop_item_behavior_v1",
  ]);
  return supported.has(String(resolverId || ""));
}

function getRuntimeOption({ options, config, optionKey, runtimeKey, fallback = undefined }) {
  if (options?.[optionKey]) return options[optionKey];
  if (config?.runtime?.[runtimeKey] !== undefined) return config.runtime[runtimeKey];
  return fallback;
}

function limitCompiledJobs(compiledJobs, maxJobs) {
  if (maxJobs === undefined || maxJobs === null || maxJobs === "") return compiledJobs;
  const parsed = Number(maxJobs);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid maxJobs value: ${maxJobs}`);
  }
  return compiledJobs.slice(0, parsed);
}

export async function runRequestFirst(options) {
  const result = await executeRequestFirst(options);
  console.log(JSON.stringify(result, null, 2));
}

export async function executeRequestFirst(options) {
  if (!options.config) {
    throw new Error("Missing required --config path");
  }

  const loadedConfig = await loadConfig(options.config);
  const config = loadedConfig;
  const source = await loadItems(config);
  const plan = buildPlan(config, source.records);
  const catalogMap = await loadTagCatalogMap(config.catalogFile);
  const planTagRecord = findTagRecordForPlan(config, catalogMap);
  const audienceResolution = config.audienceQuery && config.catalogFile
      ? await resolveAudienceQuery({
        catalogFile: config.catalogFile,
        query: config.audienceQuery,
        preferredTagId: config.preferredTagId,
        preferredTagPoolFile: config.preferredTagPoolFile,
        scenarioKey: config.scenarioKey || null,
        historyTagStatsFile: config.historyTagStatsFile || null,
        historyReportsDir: config.historyReportsDir || null,
      })
    : buildLegacyAudienceTemplate(config, plan);
  const compiledJobs = planTagRecord
    ? plan.jobs.map((job) => ({
        jobId: job.jobId,
        crowdName: job.crowdName,
        audience: buildAudienceLogicForJob({
          tagRecord: planTagRecord,
          job,
          config,
        }),
      }))
    : [];
  const runnableJobs = limitCompiledJobs(
    compiledJobs,
    getRuntimeOption({
      options,
      config,
      optionKey: "max-jobs",
      runtimeKey: "maxJobs",
    }),
  );

  const runtimeMode = config.runtime?.mode ?? "request_first";
  const result = {
    status: options["dry-run"] ? "dry_run" : "pending_execution",
    message: options["dry-run"]
      ? "Plan generated and audience resolution preview compiled."
      : "Execution request accepted but not started.",
    runtimeMode,
    audienceResolution,
    compiledJobs: runnableJobs,
    planSummary: {
      itemCount: plan.summary.itemCount,
      jobCount: plan.summary.jobCount,
      runnableJobCount: runnableJobs.length,
      expectedCrowdNames: plan.jobs.map((job) => job.crowdName),
    },
  };

  if (!options["dry-run"]) {
    if (!runnableJobs.length) {
      throw new Error("No compiled jobs available for execution. Check tag selection and catalog config.");
    }

    const resolverId = pickExecutionResolverId(runnableJobs);
    if (!assertSupportedResolverId(resolverId)) {
      throw new Error(
        `Execution is currently implemented only for resolver peer_item_behavior_v1 / shop_item_behavior_v1, received ${resolverId || "multiple/unknown"}`
      );
    }

    const cdpUrl = getRuntimeOption({
      options,
      config,
      optionKey: "cdp-url",
      runtimeKey: "cdpUrl",
      fallback: DEFAULT_CDP_URL,
    });
    const sourceUrl = getRuntimeOption({
      options,
      config,
      optionKey: "source-url",
      runtimeKey: "sourceUrl",
    });
    const verifyAfterCreate = config.runtime?.verifyListPage !== false;
    const skipExisting = config.runtime?.skipExisting !== false;

    const execution = await withDmpBrowserSession({
      cdpUrl,
      sourceUrl,
      task: async ({ buildApiUrl, fetchJson, page, runtimeTokens }) => {
        // 每 5 行刷新 token
        let rowCount = 0;
        const refreshTokens = async () => {
          try {
            const fresh = await new Promise((resolve, reject) => {
              const t = setTimeout(() => reject(new Error("timeout")), 10000);
              const onReq = (req) => {
                const url = req.url();
                if (!url.includes("dmp.taobao.com")) return;
                const u = new URL(url);
                const tb = u.searchParams.get("_tb_token_");
                const csrf = u.searchParams.get("_csrf");
                const csrfId = u.searchParams.get("csrfId");
                if (tb && csrf && csrfId) {
                  clearTimeout(t); page.off("request", onReq);
                  resolve({ tbToken: tb, csrf, csrfId });
                }
              };
              page.on("request", onReq);
              page.goto(sourceUrl, { waitUntil: "domcontentloaded" }).catch(() => {});
            });
            if (fresh) Object.assign(runtimeTokens, fresh);
          } catch {}
        };
        const preflight = await fetchCrowdNameCounts({
          buildApiUrl,
          fetchJson,
          expectedNames: runnableJobs.map((job) => job.crowdName),
        });
        const existingNameCounts = preflight.counts || {};
        const skippedExistingJobs = skipExisting
          ? runnableJobs.filter((job) => (existingNameCounts[job.crowdName] || 0) > 0)
          : [];
        const jobsToExecute = skipExisting
          ? runnableJobs.filter((job) => (existingNameCounts[job.crowdName] || 0) === 0)
          : runnableJobs;

        const batchExecution = jobsToExecute.length
          ? await executePeerItemBatch({
              jobs: jobsToExecute,
              buildApiUrl,
              fetchJson,
              verifyAfterCreate,
              reconcileCrowdName: async (crowdName) => verifyCrowdNames({
                buildApiUrl,
                fetchJson,
                expectedNames: [crowdName],
              }),
              onRow: async () => {
                rowCount++;
                if (rowCount % 5 === 0) await refreshTokens();
              },
            })
          : {
              createdCount: 0,
              results: [],
              verification: null,
            };
        const finalVerification = verifyAfterCreate
          ? await verifyCrowdNames({
              buildApiUrl,
              fetchJson,
              expectedNames: runnableJobs.map((job) => job.crowdName),
            })
          : null;

        return {
          ...batchExecution,
          preflight,
          finalVerification,
          skippedExistingJobs: skippedExistingJobs.map((job) => ({
            jobId: job.jobId,
            crowdName: job.crowdName,
            existingCount: existingNameCounts[job.crowdName] || 0,
          })),
          pendingJobCount: jobsToExecute.length,
        };
      },
    });

    result.status = "executed";
    result.message = "Batch crowd creation requests executed through the authenticated browser session.";
    result.execution = {
      resolverId,
      cdpUrl,
      sourceUrl: sourceUrl || null,
      verifyAfterCreate,
      skipExisting,
      requestedJobCount: runnableJobs.length,
      ...execution,
    };
  }

  if (config.output?.reportFile) {
    await writeJsonReport(config.output.reportFile, { plan, result });
  }

  return result;
}
