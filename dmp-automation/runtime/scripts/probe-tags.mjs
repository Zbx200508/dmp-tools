/**
 * DMP 标签自动探测脚本 v2
 *
 * 三种探测模式：
 * 1. optionGroups 模式 - 标签已有完整字段定义（类目行为人群）
 * 2. groups 模式 - 标签有字段对象定义（关键词行为人群）
 * 3. DOM 模式 - 标签无任何字段定义，通过爬取 DMP 建包页面发现参数结构
 *
 * 用法：
 *   node scripts/probe-tags.mjs              # 探测所有有字段定义的标签
 *   node scripts/probe-tags.mjs --dom        # 额外用 DOM 模式探测未知标签
 *   node scripts/probe-tags.mjs --tag 224472 # 只探测指定标签
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { withDmpBrowserSession } from "../src/lib/dmp/execution/dmp-browser-session.mjs";
import { compileDmpSelectTagOptionSet, createTagLogicNode } from "../src/lib/dmp/audience/compile-dmp-logic-tree.mjs";
import { chromium } from "playwright-core";

const CATALOG_FILE = "catalog/tags/live-2026-06-02/hydrated-all-tags.json";
const OUTPUT_DIR = "catalog/tags/probe-results";
const CDP_URL = "http://127.0.0.1:9222";
const CREATE_URL = "https://dmp.taobao.com/index_new.html#!/crowds-new/create";

const KNOWN_VALUES = {
  171472: "1~30", 171473: "1~30", 171474: "1~30",
  171476: "1~30", 171477: "1~",   171478: "1~30", 171479: "1~30",
  171480: "1",    171481: "30",
};

// ─── Option API 获取字段值 ────────────────────────────────────────────────

async function fetchOptions(fetchJson, buildApiUrl, tagId, groupId, params = {}) {
  try {
    const url = buildApiUrl(`/api_2/tag/${tagId}/option`, { optionGroupId: groupId, pageSize: 5, ...params });
    const r = await fetchJson({ url });
    const list = r.data?.list || r.list || [];
    return list.map(item => ({
      label: item.optionName || item.label || "",
      value: String(item.optionValue ?? item.value ?? item.id ?? ""),
    })).filter(i => i.value);
  } catch { return []; }
}

// ─── 模式一：optionGroups 数组（类目行为人群） ────────────────────────────

async function probeWithOptionGroups(fetchJson, buildApiUrl, tag) {
  const groups = tag.resolverMeta.optionGroups;
  const selects = [];

  for (const group of groups) {
    const gid = group.optionGroupId;
    const type = group.type || "";

    if (type === "DATE") continue; // 跳过日期区间
    if (KNOWN_VALUES[gid] !== undefined) {
      selects.push({ tagName: tag.tagName, tagId: tag.tagId, optionGroupId: gid, values: KNOWN_VALUES[gid], names: group.groupName, adapterType: null });
      continue;
    }
    if (type === "INPUT") {
      selects.push({ tagName: tag.tagName, tagId: tag.tagId, optionGroupId: gid, values: "1~", names: group.groupName, adapterType: null });
      continue;
    }
    const opts = await fetchOptions(fetchJson, buildApiUrl, tag.tagId, gid);
    if (opts.length === 0) continue;
    selects.push({ tagName: tag.tagName, tagId: tag.tagId, optionGroupId: gid, values: opts[0].value, names: opts[0].label, adapterType: null });
  }

  return selects;
}

// ─── 模式二：groups 对象（关键词行为人群） ────────────────────────────────

async function probeWithGroups(fetchJson, buildApiUrl, tag) {
  const groups = tag.resolverMeta.groups;
  const selects = [];

  // category 先取
  const catGroup = groups.category;
  const catOpts = await fetchOptions(fetchJson, buildApiUrl, tag.tagId, catGroup.optionGroupId);
  // 优先选保健食品（已知有关键词数据）
  const catOpt = catOpts.find(o => o.label?.includes("保健") || o.label?.includes("食品")) || catOpts[0];
  if (!catOpt) return selects;

  selects.push({ tagName: tag.tagName, tagId: tag.tagId, optionGroupId: catGroup.optionGroupId, values: catOpt.value, names: catOpt.label, adapterType: null });

  // keyword：依赖 category，用搜索词找
  const kwGroup = groups.keyword;
  const kwSearchTerms = ["维生素", "保健", "营养", "蛋白"];
  let kwOpts = [];
  for (const term of kwSearchTerms) {
    kwOpts = await fetchOptions(fetchJson, buildApiUrl, tag.tagId, kwGroup.optionGroupId, {
      parentValue: catOpt.value, optionName: term
    });
    if (kwOpts.length > 0) break;
  }
  if (kwOpts.length > 0) {
    selects.push({ tagName: tag.tagName, tagId: tag.tagId, optionGroupId: kwGroup.optionGroupId, values: kwOpts[0].value, names: kwOpts[0].label, adapterType: null });
  }

  // behavior（单选）
  const bGroup = groups.behavior;
  const bOpts = tag.behaviorOptions?.length ? tag.behaviorOptions.map(b => ({ label: b.label, value: b.value })) : await fetchOptions(fetchJson, buildApiUrl, tag.tagId, bGroup.optionGroupId);
  if (bOpts.length > 0) selects.push({ tagName: tag.tagName, tagId: tag.tagId, optionGroupId: bGroup.optionGroupId, values: bOpts[0].value, names: bOpts[0].label, adapterType: null });

  // period（单选）
  const pGroup = groups.period;
  const pOpts = tag.periodOptions?.length ? tag.periodOptions.map(p => ({ label: p.label, value: p.value })) : await fetchOptions(fetchJson, buildApiUrl, tag.tagId, pGroup.optionGroupId);
  if (pOpts.length > 0) selects.push({ tagName: tag.tagName, tagId: tag.tagId, optionGroupId: pGroup.optionGroupId, values: pOpts[0].value, names: pOpts[0].label, adapterType: null });

  return selects;
}

// ─── 模式三：DOM 爬取（未知标签） ────────────────────────────────────────

async function probeWithDOM(page, fetchJson, buildApiUrl, tag) {
  // 1. 导航到建包页
  await page.goto(CREATE_URL, { waitUntil: "domcontentloaded" }).catch(() => {});
  await page.waitForTimeout(2000);

  // 2. 搜索并选择标签（通过 DMP 的标签搜索接口）
  const searchUrl = buildApiUrl("/api_2/tag/", { tagName: tag.tagName, pageSize: 5 });
  const searchResult = await fetchJson({ url: searchUrl }).catch(() => null);
  if (!searchResult?.data?.list?.[0]) return null;

  // 3. 尝试直接调用 coverage（空请求，看报什么错）
  const emptyLogicTree = {
    operator: "AND",
    children: [createTagLogicNode({ tagId: tag.tagId, tagName: tag.tagName, selects: [
      { tagName: tag.tagName, tagId: tag.tagId, optionGroupId: 0, values: "test", names: "test", adapterType: null }
    ]})]
  };

  try {
    const r = await fetchJson({
      url: buildApiUrl("/api_2/analysis/coverage"),
      method: "POST",
      body: { selectTagOptionSet: compileDmpSelectTagOptionSet(emptyLogicTree) }
    });
    return { probe: "dom", rawError: r.info?.message, tagId: tag.tagId };
  } catch { return null; }
}

// ─── 通用：调 coverage 验证 ───────────────────────────────────────────────

async function tryCoverage(fetchJson, buildApiUrl, tag, selects) {
  if (!selects || selects.length === 0) return { ok: false, error: "无字段" };

  const logicTree = { operator: "AND", children: [createTagLogicNode({ tagId: tag.tagId, tagName: tag.tagName, selects })] };
  const selectTagOptionSet = compileDmpSelectTagOptionSet(logicTree);

  const r = await fetchJson({
    url: buildApiUrl("/api_2/analysis/coverage"),
    method: "POST",
    body: { selectTagOptionSet }
  });

  return {
    ok: Boolean(r.info?.ok),
    coverage: r.data?.coverage,
    error: r.info?.ok ? null : r.info?.message?.replace(/<br><br>TraceId:[^>]+>/g, "").replace(/<[^>]+>/g, ""),
    selects,
    selectTagOptionSet,
  };
}

// ─── 主流程 ───────────────────────────────────────────────────────────────

async function main() {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const allTags = JSON.parse(readFileSync(CATALOG_FILE, "utf8"));
  const args = process.argv.slice(2);
  const domMode = args.includes("--dom");
  const onlyTag = args.find(a => a.startsWith("--tag="))?.split("=")[1] || args[args.indexOf("--tag") + 1];

  let targets = allTags.filter(t => t.tagId !== "283736" && t.tagId !== "224472"); // 已知的跳过
  if (onlyTag) targets = allTags.filter(t => t.tagId === onlyTag);

  const withStructure = targets.filter(t =>
    Array.isArray(t.resolverMeta?.optionGroups) ||
    (t.resolverMeta?.groups && typeof t.resolverMeta.groups === "object")
  );
  const unknown = domMode ? targets.filter(t => !withStructure.includes(t)) : [];

  console.log(`有结构定义: ${withStructure.length} 个`);
  console.log(`未知标签: ${unknown.length} 个 (DOM模式: ${domMode ? "开" : "关"})`);

  const results = { success: [], failed: [], skipped: [], domProbed: [] };

  await withDmpBrowserSession({
    cdpUrl: CDP_URL,
    task: async ({ buildApiUrl, fetchJson }) => {

      // 有结构定义的标签
      for (const tag of withStructure) {
        process.stderr.write(`[结构模式] ${tag.tagName} (${tag.tagId})... `);
        try {
          let selects;
          if (Array.isArray(tag.resolverMeta?.optionGroups)) {
            selects = await probeWithOptionGroups(fetchJson, buildApiUrl, tag);
          } else {
            selects = await probeWithGroups(fetchJson, buildApiUrl, tag);
          }
          const r = await tryCoverage(fetchJson, buildApiUrl, tag, selects);
          if (r.ok) {
            results.success.push({ tagId: tag.tagId, tagName: tag.tagName, coverage: r.coverage, selects: r.selects });
            process.stderr.write(`✅ coverage: ${r.coverage}\n`);
          } else {
            results.failed.push({ tagId: tag.tagId, tagName: tag.tagName, error: r.error, selects: r.selects });
            process.stderr.write(`❌ ${r.error?.slice(0, 60)}\n`);
          }
        } catch (e) {
          results.failed.push({ tagId: tag.tagId, tagName: tag.tagName, error: e.message });
          process.stderr.write(`💥 ${e.message.slice(0, 60)}\n`);
        }
        await new Promise(r => setTimeout(r, 400));
      }

      // DOM 模式：未知标签（批量探测错误信息）
      if (domMode && unknown.length > 0) {
        const browser = await chromium.connectOverCDP(CDP_URL);
        const ctx = browser.contexts()[0];
        const page = ctx.pages().find(p => p.url().includes("dmp.taobao.com")) || await ctx.newPage();

        for (const tag of unknown.slice(0, 50)) { // 限制最多50个
          process.stderr.write(`[DOM模式] ${tag.tagName}... `);
          const r = await probeWithDOM(page, fetchJson, buildApiUrl, tag).catch(() => null);
          if (r) {
            results.domProbed.push(r);
            process.stderr.write(`📋 ${r.rawError?.slice(0, 50)}\n`);
          } else {
            process.stderr.write(`⏭ 跳过\n`);
          }
          await new Promise(r => setTimeout(r, 500));
        }
      }
    }
  });

  writeFileSync(join(OUTPUT_DIR, "probe-results.json"), JSON.stringify(results, null, 2));
  writeFileSync(join(OUTPUT_DIR, "success-templates.json"), JSON.stringify(
    results.success.map(r => ({ tagId: r.tagId, tagName: r.tagName, coverage: r.coverage, selects: r.selects })),
    null, 2
  ));

  console.log(`\n✅ ${results.success.length} 个成功`);
  console.log(`❌ ${results.failed.length} 个失败`);
  console.log(`📋 ${results.domProbed.length} 个 DOM 探测`);
  console.log(`结果: ${OUTPUT_DIR}/`);
}

main().catch(e => { console.error(e); process.exit(1); });
