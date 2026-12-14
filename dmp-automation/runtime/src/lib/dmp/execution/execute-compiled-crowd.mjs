import { withDmpBrowserSession } from "./dmp-browser-session.mjs";
import { fetchCrowdNameCounts, verifyCrowdNames } from "./verify-crowds.mjs";

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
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

function toCreateRequestBody(createRequestBody, jobStartedAt) {
  const body = deepClone(createRequestBody);
  body.pageDuration = Math.max(1000, Date.now() - jobStartedAt);
  return body;
}

function toCoverageRequestBody(coverageRequestBody) {
  return deepClone(coverageRequestBody);
}

export async function executeCompiledCrowdRows({
  executableRows,
  blockedRows = [],
  cdpUrl,
  sourceUrl,
  verifyAfterCreate = true,
  skipExisting = true,
}) {
  if (!executableRows.length) {
    return {
      status: "blocked",
      executableRows: [],
      blockedRows,
      createdCount: 0,
      skippedExistingRows: [],
      verification: null,
      finalVerification: null,
    };
  }

  const execution = await withDmpBrowserSession({
    cdpUrl,
    sourceUrl,
    task: async ({ buildApiUrl, fetchJson }) => {
      const preflight = await fetchCrowdNameCounts({
        buildApiUrl,
        fetchJson,
        expectedNames: executableRows.map((row) => row.crowdName),
      });
      const existingNameCounts = preflight.counts || {};
      const skippedExistingRows = skipExisting
        ? executableRows.filter((row) => (existingNameCounts[row.crowdName] || 0) > 0)
        : [];
      const rowsToExecute = skipExisting
        ? executableRows.filter((row) => (existingNameCounts[row.crowdName] || 0) === 0)
        : executableRows;

      const results = [];
      const failedResults = [];
      for (const row of rowsToExecute) {
        try {
          const coverage = await fetchJson({
            url: buildApiUrl("/api_2/analysis/coverage"),
            method: "POST",
            body: toCoverageRequestBody(row.coverageRequestBody),
          });
          assertDmpPayloadOk(coverage, `Coverage for ${row.crowdName}`);

          const jobStartedAt = Date.now();
          const createResult = await fetchJson({
            url: buildApiUrl("/api_2/crowd/"),
            method: "POST",
            body: toCreateRequestBody(row.createRequestBody, jobStartedAt),
          });
          assertDmpPayloadOk(createResult, `Create crowd ${row.crowdName}`);

          results.push({
            rowNumber: row.rowNumber,
            crowdName: row.crowdName,
            coverage,
            createResult,
            crowdId: createResult?.data?.crowdId || null,
            appliedChanges: row.appliedChanges || [],
          });
        } catch (error) {
          failedResults.push({
            rowNumber: row.rowNumber,
            crowdName: row.crowdName,
            error: error?.message || String(error),
          });
        }
      }

      const finalVerification = verifyAfterCreate
        ? await verifyCrowdNames({
            buildApiUrl,
            fetchJson,
            expectedNames: executableRows.map((row) => row.crowdName),
          })
        : null;

      return {
        preflight,
        createdCount: results.length,
        results,
        failedResults,
        skippedExistingRows: skippedExistingRows.map((row) => ({
          rowNumber: row.rowNumber,
          crowdName: row.crowdName,
          existingCount: existingNameCounts[row.crowdName] || 0,
        })),
        finalVerification,
      };
    },
  });

  return {
    status: "executed",
    executableRows,
    blockedRows,
    ...execution,
  };
}
