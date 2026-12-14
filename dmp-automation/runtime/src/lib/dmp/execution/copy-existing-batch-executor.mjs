import { loadTagCatalogMap } from "../crowd-copy/load-tag-catalog-map.mjs";
import { applyCopyReplacements } from "../crowd-copy/apply-copy-replacements.mjs";
import { withDmpBrowserSession } from "./dmp-browser-session.mjs";
import { fetchCrowdNameCounts, verifyCrowdNames } from "./verify-crowds.mjs";

/**
 * 从源人群包的 selectTagOptionSet 中提取指定 optionGroupId 的原始值。
 * 用于关键词搜索时确定 parentOptionValue（类目 ID）。
 */
function extractSourceOptionValue(crowdCopyResult, optionGroupId) {
  const tree = crowdCopyResult?.crowd?.selectTagOptionSet;
  if (!tree) return null;
  const collect = (node, bucket = []) => {
    for (const s of node?.selects || []) {
      if (String(s.optionGroupId) === String(optionGroupId)) {
        bucket.push(String(s.values || "").split(",")[0]);
      }
    }
    for (const child of node?.selectTagOptionSet || []) collect(child, bucket);
    return bucket;
  };
  return collect(tree)[0] || null;
}

async function enrichCatalogWithValueOptions({ catalogMap, crowdCopyResult, cdpUrl, keywordTerms = null, userCategories = null }) {
  const slotTagIds = [...new Set(
    (crowdCopyResult?.replacementSlots || []).map(s => s.sourceTagId).filter(Boolean)
  )];
  if (!slotTagIds.length) return;

  // 关键词搜索需要的类目 ID（parentOptionValue）
  const categoryValue = extractSourceOptionValue(crowdCopyResult, "334676");

  await withDmpBrowserSession({
    cdpUrl,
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
          console.error(`[copy-executor] fetch valueOptions for tag ${tagId} failed:`, e.message);
        }
      }

      // 用户改了类目 → 用 tag 的 option 接口实时搜索类目 ID
      if (userCategories?.length) {
        // 找到所有含类目字段的 slot，取其 sourceTagId + sourceOptionGroupId
        const categorySlots = [
          ...new Map(
            (crowdCopyResult?.replacementSlots || [])
              .filter(s => s.slotKey?.includes("category") || s.label?.includes("类目"))
              .filter(s => s.sourceTagId && s.sourceOptionGroupId)
              .map(s => [
                `${s.sourceTagId}::${s.sourceOptionGroupId}`,
                { sourceTagId: String(s.sourceTagId), sourceOptionGroupId: String(s.sourceOptionGroupId) },
              ])
          ).values(),
        ];
        for (const { sourceTagId: tagId, sourceOptionGroupId } of categorySlots) {
          const tagRecord = catalogMap.get(tagId);
          if (!tagRecord) continue;
          const existing = tagRecord.valueOptions || [];
          for (const uc of userCategories) {
            const label = String(uc || "").trim();
            if (!label || existing.some(o => o.label === label)) continue;
            try {
              const r = await fetchJson({
                url: buildApiUrl(`/api_2/tag/${tagId}/option`, {
                  optionGroupId: sourceOptionGroupId,
                  optionName: label,
                  pageSize: 5,
                }),
              });
              const list = r.data?.list || r.list || [];
              for (const item of list) {
                const optLabel = item.optionName || item.label || "";
                const optValue = item.optionValue || item.value || "";
                if (optLabel && optValue && !existing.some(o => o.value === optValue)) {
                  existing.push({ label: optLabel, value: optValue });
                }
              }
            } catch (e) {
              console.error(`[copy-executor] category search "${label}" for tag ${tagId} failed:`, e.message);
            }
          }
          tagRecord.valueOptions = existing;
        }
      }

      // 关键词搜索：每 5 个词并行搜索，多轮并发
      if (keywordTerms?.length && categoryValue) {
        const terms = [...new Set(keywordTerms.map(t => String(t || "").trim()).filter(Boolean))];
        const kwTagRecord = catalogMap.get("289122");
        const existing = kwTagRecord?.valueOptions || [];
        const pending = terms.filter(t => !existing.some(o => o.label === t || o.value === t));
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
                console.error(`[copy-executor] keyword search "${term}" failed:`, e.message);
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
}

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

export function compileCopyExistingBatchRows({ crowdCopyResult, parsedTemplate, catalogMap }) {
  const validRows = Array.isArray(parsedTemplate?.validRows) ? parsedTemplate.validRows : [];
  const executableRows = [];
  const blockedRows = [];

  for (const row of validRows) {
    const targetCrowdName = row.crowdName || row.targetCrowdName || null;
    const compiled = applyCopyReplacements({
      crowdCopyResult,
      slotValues: row.slotValues,
      targetCrowdName,
      catalogMap,
    });
    if (!compiled.ok) {
      blockedRows.push({
        rowNumber: row.rowNumber,
        targetCrowdName,
        issues: compiled.issues,
      });
      continue;
    }

    executableRows.push({
      rowNumber: row.rowNumber,
      crowdName: targetCrowdName,
      coverageRequestBody: compiled.coverageRequestBody,
      createRequestBody: compiled.createRequestBody,
      appliedChanges: compiled.appliedChanges,
    });
  }

  return {
    executableRows,
    blockedRows,
  };
}

async function executeCompiledRows({
  executableRows,
  blockedRows,
  cdpUrl,
  sourceUrl,
  verifyAfterCreate,
  skipExisting,
  onChunkProgress = null,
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
    task: async ({ buildApiUrl, fetchJson, page, runtimeTokens }) => {
      // 刷新 _tb_token_：导航页面并拦截新请求获取 token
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
        } catch {} // 刷新失败继续用旧 token
      };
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

      // 分块串行执行：每块 10 行，块间刷新页面保持会话活跃。
      // 单行失败不中断所在块，块内后续行继续执行。
      const CHUNK_SIZE = 10;
      const MAX_CONCURRENT_CHUNKS = 1;

      const chunks = [];
      for (let i = 0; i < rowsToExecute.length; i += CHUNK_SIZE) {
        chunks.push(rowsToExecute.slice(i, i + CHUNK_SIZE));
      }

      const successResults = [];
      const failedResults = [];

      let totalRows = 0;
      async function processChunk(chunk, chunkIndex) {
        const chunkResults = { success: [], failed: [], chunkIndex };
        for (const row of chunk) {
          // 每 5 行刷新 token（每行刷新太慢）
          totalRows++;
          if (totalRows % 5 === 0) await refreshTokens();
          try {
            const coverage = await fetchJson({
              url: buildApiUrl("/api_2/analysis/coverage"),
              method: "POST",
              body: toCoverageRequestBody(row.coverageRequestBody),
            });
            assertDmpPayloadOk(coverage, `Coverage for ${row.crowdName}`);

            const jobStartedAt = Date.now();
            let createResult;
            try {
              createResult = await fetchJson({
                url: buildApiUrl("/api_2/crowd/"),
                method: "POST",
                body: toCreateRequestBody(row.createRequestBody, jobStartedAt),
              });
              assertDmpPayloadOk(createResult, `Create crowd ${row.crowdName}`);
            } catch (e) {
              // 覆盖人数为 0 → 标记跳过，不算失败
              if (String(e.message || "").includes("覆盖人数为0")) {
                chunkResults.failed.push({
                  rowNumber: row.rowNumber, crowdName: row.crowdName,
                  error: "覆盖人数为0，已跳过", appliedChanges: row.appliedChanges,
                });
                continue;
              }
              throw e;
            }

            chunkResults.success.push({
              rowNumber: row.rowNumber,
              crowdName: row.crowdName,
              crowdId: createResult?.data?.crowdId || null,
              appliedChanges: row.appliedChanges,
            });
          } catch (e) {
            chunkResults.failed.push({
              rowNumber: row.rowNumber,
              crowdName: row.crowdName,
              error: e.message || String(e),
              appliedChanges: row.appliedChanges,
            });
          }
        }
        return chunkResults;
      }

      // 并发窗口滑动执行，每完成一波回调一次进度
      let completedChunks = 0;
      for (let i = 0; i < chunks.length; i += MAX_CONCURRENT_CHUNKS) {
        const batch = chunks.slice(i, i + MAX_CONCURRENT_CHUNKS);
        const batchResults = await Promise.all(
          batch.map((chunk, j) => processChunk(chunk, i + j + 1)),
        );
        for (const cr of batchResults) {
          successResults.push(...cr.success);
          failedResults.push(...cr.failed);
        }
        completedChunks += batch.length;
        if (typeof onChunkProgress === "function") {
          try {
            onChunkProgress({
              completedChunks,
              totalChunks: chunks.length,
              successCount: successResults.length,
              failedCount: failedResults.length,
              skippedCount: skippedExistingRows.length,
            });
          } catch {} // 进度回调异常不影响执行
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
        chunkSize: CHUNK_SIZE,
        maxConcurrentChunks: MAX_CONCURRENT_CHUNKS,
        totalChunks: chunks.length,
        createdCount: successResults.length,
        failedCount: failedResults.length,
        results: successResults,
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

export async function executeCopyExistingBatch({
  crowdCopyResult,
  parsedTemplate,
  catalogFile,
  cdpUrl,
  sourceUrl,
  verifyAfterCreate = true,
  skipExisting = true,
  onChunkProgress = null,
}) {
  const catalogMap = await loadTagCatalogMap(catalogFile);
  // 收集用户填的关键词和类目，CDP 预取时搜索 optionValue
  const keywordSlotKeys = (crowdCopyResult?.replacementSlots || [])
    .filter(s => s.sourceOptionGroupId === "330483" || s.slotKey === "keyword_list")
    .map(s => s.slotKey);
  const keywordTerms = (parsedTemplate?.validRows || []).flatMap(r =>
    keywordSlotKeys.map(k => r.slotValues?.[k]).filter(Boolean)
  );
  const categorySlotKeys = (crowdCopyResult?.replacementSlots || [])
    .filter(s => s.slotKey?.includes("category") || s.label?.includes("类目"))
    .map(s => s.slotKey);
  const userCategories = [...new Set(
    (parsedTemplate?.validRows || []).flatMap(r =>
      categorySlotKeys.map(k => r.slotValues?.[k]).filter(Boolean)
    )
  )];

  await enrichCatalogWithValueOptions({ catalogMap, crowdCopyResult, cdpUrl, keywordTerms, userCategories });
  const { executableRows, blockedRows } = compileCopyExistingBatchRows({
    crowdCopyResult,
    parsedTemplate,
    catalogMap,
  });

  return executeCompiledRows({
    executableRows,
    blockedRows,
    cdpUrl,
    sourceUrl,
    verifyAfterCreate,
    skipExisting,
    onChunkProgress,
  });
}
