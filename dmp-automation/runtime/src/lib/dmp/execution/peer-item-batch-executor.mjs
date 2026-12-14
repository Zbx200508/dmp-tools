import { verifyCrowdNames } from "./verify-crowds.mjs";

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function toCreateRequestBody(audience, jobStartedAt) {
  const body = deepClone(audience.compiledDraft.createRequestPreview);
  body.pageDuration = Math.max(1000, Date.now() - jobStartedAt);
  return body;
}

function toCoverageRequestBody(audience) {
  return deepClone(audience.compiledDraft.coverageRequestPreview);
}

function assertDmpPayloadOk(payload, actionLabel) {
  const code = payload?.info?.code;
  const ok = payload?.info?.ok;
  if (code === undefined && ok === undefined) return;
  if (ok === true) return;
  if (ok === false) {
    const message =
      payload?.info?.message ||
      payload?.info?.msg ||
      payload?.message ||
      "Unknown DMP response error";
    throw new Error(`${actionLabel} failed: ${message}`);
  }
  if (Number(code) === 0) return;

  const message =
    payload?.info?.message ||
    payload?.info?.msg ||
    payload?.message ||
    "Unknown DMP response error";
  throw new Error(`${actionLabel} failed: ${message}`);
}

export async function executePeerItemBatch({
  jobs,
  buildApiUrl,
  fetchJson,
  verifyAfterCreate = true,
  reconcileCrowdName = null,
  onRow = null,
}) {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const results = [];

  for (const job of jobs) {
    const audience = job.audience;
    const coverageBody = toCoverageRequestBody(audience);
    const jobStartedAt = Date.now();
    let coverage;
    try {
      coverage = await fetchJson({
        url: buildApiUrl("/api_2/analysis/coverage"),
        method: "POST",
        body: coverageBody,
      });
      assertDmpPayloadOk(coverage, `Coverage for ${job.crowdName}`);
    } catch (error) {
      results.push({ jobId: job.jobId, crowdName: job.crowdName, status: "failed", phase: "coverage", error: error.message, coverage: null, crowdId: null });
      if (typeof onRow === "function") await onRow(results.at(-1));
      continue;
    }

    await sleep(500);

    const createBody = toCreateRequestBody(audience, jobStartedAt);
    let createResult;
    try {
      createResult = await fetchJson({
        url: buildApiUrl("/api_2/crowd/"),
        method: "POST",
        body: createBody,
      });
      assertDmpPayloadOk(createResult, `Create crowd ${job.crowdName}`);
    } catch (e) {
      // 覆盖人数为 0 → 标记跳过，不算失败
      if (String(e.message || "").includes("覆盖人数为0")) {
        results.push({
          jobId: job.jobId, crowdName: job.crowdName,
          status: "skipped_zero_coverage", coverage, crowdId: null,
        });
        if (typeof onRow === "function") await onRow(results.at(-1));
        continue;
      }
      // A lost response may still mean the server created the crowd. Reconcile by
      // name once, then stop; never blindly replay a non-idempotent POST.
      let reconciled = null;
      if (typeof reconcileCrowdName === "function") {
        reconciled = await reconcileCrowdName(job.crowdName).catch(() => null);
      }
      const found = reconciled?.found?.length === 1;
      results.push({
        jobId: job.jobId,
        crowdName: job.crowdName,
        status: found ? "created_reconciled" : "create_ambiguous",
        coverage,
        error: e.message,
        crowdId: found ? reconciled.found[0]?.crowdId || null : null,
        reconciliation: reconciled,
      });
      if (typeof onRow === "function") await onRow(results.at(-1));
      continue;
    }

    results.push({
      jobId: job.jobId,
      crowdName: job.crowdName,
      status: "created",
      coverage,
      createResult,
      crowdId: createResult?.data?.crowdId || null,
    });
    if (typeof onRow === "function") await onRow(results.at(-1));
  }

  const verification = verifyAfterCreate
    ? await verifyCrowdNames({
        buildApiUrl,
        fetchJson,
        expectedNames: jobs.map((job) => job.crowdName),
      })
    : null;

  return {
    createdCount: results.filter(x => ["created", "created_reconciled"].includes(x.status)).length,
    results,
    verification,
  };
}
