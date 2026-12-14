/**
 * LLM 参数提取 —— LLM 负责理解意图，代码负责匹配候选。
 *
 * 架构原则（参考 Databank/ccfc）：
 * - LLM 只看用户原始自然语言，不接触候选列表（类目 214 条、关键词上千条）。
 *   它的职责是"用户大概想选什么"，用几个字描述出来。
 * - 代码层拿 LLM 的意图描述，用分词打分在真实候选列表里找最优匹配。
 * - LLM 绝不直接输出 optionValue / optionName —— 它不具备"从列表精确复制"的能力，
 *   之前"保健品" vs "保健食品"差两个字就校验失败就是这个问题。
 *
 * 这样不管 LLM 写"保健品""保健食品""保健品/膳食补充剂"，打分器都能找到正确候选。
 * 打分器找不到（所有候选分数都太低）→ needs_confirmation，不会硬猜。
 */

function readEnv(name) {
  return name ? (process.env[name] || "") : "";
}

// ─── LLM API 调用 ──────────────────────────────────────────────────────────

async function callLLM({ systemPrompt, userContent, llmConfig }) {
  const apiKey = readEnv(llmConfig?.apiKeyEnv) || llmConfig?.apiKey || "";
  const baseUrl = readEnv(llmConfig?.baseUrlEnv) || llmConfig?.baseUrl || "https://api.anthropic.com";
  const model = readEnv(llmConfig?.modelEnv) || llmConfig?.model || "claude-haiku-4-5-20251001";

  if (!apiKey) {
    throw new Error("LLM API key not configured");
  }

  const url = baseUrl.replace(/\/$/, "") + "/v1/messages";
  const body = JSON.stringify({
    model,
    system: systemPrompt,
    messages: [{ role: "user", content: userContent }],
    temperature: 0,
    max_tokens: 500,
  });

  // 代理间歇性慢（4~30s），60s 超时 + 一次重试
  const MAX_ATTEMPTS = 2;
  let lastError = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
          "Content-Type": "application/json",
        },
        body,
        signal: AbortSignal.timeout(60000),
      });

      if (!resp.ok) {
        throw new Error(`LLM API error ${resp.status}: ${await resp.text().slice(0, 300)}`);
      }

      const data = await resp.json();
      const content = data.content?.[0]?.text || "{}";
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      return JSON.parse(jsonMatch ? jsonMatch[0] : content);
    } catch (e) {
      lastError = e;
      if (attempt < MAX_ATTEMPTS) {
        console.error(`[llm-param-extractor] attempt ${attempt}/${MAX_ATTEMPTS} failed:`, e.message, "— retrying in 2s...");
        await new Promise(r => setTimeout(r, 2000));
      }
    }
  }

  throw lastError;
}

// ─── 模糊匹配（代码层，不依赖 LLM 精确输出） ──────────────────────────────

function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[()（）/_,，、:+\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 对意图文本和候选名称做分词重叠打分。跟 keyword-behavior.mjs 的
 * scoreOption 同原理：完全相等 > 子串包含 > 单字重叠。
 */
function scoreFuzzy(intent, candidateLabel) {
  const ni = normalize(intent);
  const nc = normalize(candidateLabel);
  if (!ni || !nc) return 0;
  if (ni === nc) return 200;
  if (nc.includes(ni)) return 140;
  if (ni.includes(nc)) return 120;

  // 单字重叠打分：意图的每个字在候选名中出现 +30
  const intentChars = [...ni].filter(ch => /[一-鿿a-z0-9]/.test(ch));
  if (intentChars.length === 0) return 0;
  let score = 0;
  for (const ch of intentChars) {
    if (nc.includes(ch)) score += 30;
  }
  return score;
}

/**
 * 在所有候选中找意图的最佳匹配。
 * candidates: [{ label, value }]
 * 返回最佳匹配（附 _score），或 null（所有候选分数都低于阈值）。
 */
function findBestMatch(intent, candidates, { minScore = 30 } = {}) {
  if (!intent || !candidates?.length) return null;
  const scored = candidates
    .map(c => ({ ...c, _score: scoreFuzzy(intent, c.label) }))
    .filter(c => c._score >= minScore)
    .sort((a, b) => b._score - a._score);
  return scored[0] || null;
}

// ─── 行为/周期 简单匹配（候选很少，直接用关键词） ────────────────────────

function matchBehavior(intent, candidates) {
  const ni = normalize(intent);
  if (!ni) return candidates[0] || null;

  const exact = candidates.find(b => normalize(b.label).includes(ni) || ni.includes(normalize(b.label)));
  if (exact) return { label: exact.label, value: exact.value };

  if (ni.includes("浏览") || ni.includes("互动")) {
    const alt = candidates.find(b => normalize(b.label).includes("互动") || normalize(b.label).includes("浏览"));
    if (alt) return { label: alt.label, value: alt.value };
  }
  if (ni.includes("搜索")) {
    const s = candidates.find(b => normalize(b.label).includes("搜索"));
    if (s) return { label: s.label, value: s.value };
  }

  return candidates[0] || null;
}

function matchPeriod(intent, candidates) {
  const days = String(intent || "").match(/(\d+)/);
  if (days) {
    const v = days[1];
    const exact = candidates.find(p => String(p.value) === v);
    if (exact) return { label: exact.label, value: exact.value };
  }
  return candidates[0] || null;
}

// ─── 主入口：LLM 理解意图 → 代码匹配候选 ─────────────────────────────────

/**
 * @param query 用户原始自然语言
 * @param categoryOptions 类目候选 [{ optionName, optionValue }]，由 CDP 实时抓取
 * @param behaviorOptions 行为候选 [{ optionName, optionValue }]
 * @param periodOptions 周期候选 [{ optionName, optionValue }]
 * @param fetchKeywordCandidates (categoryValue, term) => [{ optionName, optionValue }]
 */
export async function extractKeywordBehaviorParamsWithLLM({
  query,
  categoryOptions,
  behaviorOptions,
  periodOptions,
  fetchKeywordCandidates,
  llmConfig,
}) {
  // ── 第一步：LLM 只理解意图，不接触候选列表 ──
  const systemPrompt = `你是达摩盘"关键词行为人群"标签的参数解析助手。
用户用自然语言描述圈选需求，你需要提取意图，用简短的关键词表达。
不要列出候选、不要猜测ID、不要编造值——只描述你理解到的用户意图。

返回 JSON：
{
  "category_intent": "用户想圈哪个类目，用2-5个字描述（如 保健食品、女装、母婴）",
  "keyword_intent": ["用户想搜什么词，1-3个"],
  "behavior_intent": "用户想要的行为：浏览 或 搜索",
  "period_intent": "时间天数，如 7、15、30、90、180"
}

规则：
- category_intent 从用户话里推断类目名，不要加"类目""品类"字样
- keyword_intent 是具体搜索词（如 维生素、蛋白粉），没提到的用 category_intent 本身
- behavior_intent 只填"浏览"或"搜索"
- period_intent 只填数字`;

  const llmResult = await callLLM({ systemPrompt, userContent: query, llmConfig });

  // ── 第二步：代码层用意图做模糊匹配 ──
  const categoryCandidates = (categoryOptions || []).map(c => ({
    label: c.optionName,
    value: c.optionValue,
  }));

  const categoryIntent = String(llmResult.category_intent || llmResult.category || "").trim();
  const selectedCategory = findBestMatch(categoryIntent, categoryCandidates, { minScore: 30 });

  if (!selectedCategory) {
    return {
      status: "needs_confirmation",
      reason: "llm_category_not_found",
      intent: categoryIntent || "(empty)",
      llmRaw: llmResult,
    };
  }

  // 行为/周期匹配
  const behaviorCandidates = (behaviorOptions || []).map(b => ({ label: b.optionName, value: b.optionValue }));
  const periodCandidates = (periodOptions || []).map(p => ({ label: p.optionName, value: p.optionValue }));
  const selectedBehavior = matchBehavior(llmResult.behavior_intent || "", behaviorCandidates) || behaviorCandidates[0];
  const selectedPeriod = matchPeriod(llmResult.period_intent || "", periodCandidates) || periodCandidates[0];

  // 关键词：用意图词去 DMP API 查真实关键词库
  const searchTerms = (
    Array.isArray(llmResult.keyword_intent) && llmResult.keyword_intent.length
      ? llmResult.keyword_intent
      : [categoryIntent]
  );

  let keywordCandidates = [];
  for (const term of searchTerms) {
    const found = await fetchKeywordCandidates(selectedCategory.value, term);
    keywordCandidates.push(...(found || []));
    if (keywordCandidates.length >= 5) break;
  }

  if (keywordCandidates.length === 0) {
    return {
      status: "needs_confirmation",
      reason: "llm_keyword_not_found",
      category: selectedCategory,
      intent: { category: categoryIntent, keywords: searchTerms },
      llmRaw: llmResult,
    };
  }

  return {
    status: "resolved",
    category: selectedCategory,
    keywords: keywordCandidates.slice(0, 5),
    behavior: selectedBehavior,
    period: selectedPeriod,
    intent: { category: categoryIntent, keywords: searchTerms },
    llmRaw: llmResult,
  };
}
