function readEnv(name) {
  return name ? (process.env[name] || "") : "";
}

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
    max_tokens: 200,
  });

  const resp = await fetch(url, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body,
    signal: AbortSignal.timeout(30000),
  });

  if (!resp.ok) {
    throw new Error(`LLM API error ${resp.status}: ${(await resp.text()).slice(0, 300)}`);
  }

  const data = await resp.json();
  const content = data.content?.[0]?.text || "{}";
  const jsonMatch = content.match(/\{[\s\S]*\}/);
  return JSON.parse(jsonMatch ? jsonMatch[0] : content);
}

function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[()（）/_,，、:+\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// 意图文本和候选名称做重叠打分：完全相等 > 子串包含 > 单字重叠。
// 跟 llm-param-extractor.mjs 的 scoreFuzzy 同原理，这里独立一份以保持模块自包含，
// 避免推广到动态兜底时牵动关键词行为人群那条已经在跑的路径。
function scoreFuzzy(intent, candidateLabel) {
  const ni = normalize(intent);
  const nc = normalize(candidateLabel);
  if (!ni || !nc) return 0;
  if (ni === nc) return 200;
  if (nc.includes(ni)) return 140;
  if (ni.includes(nc)) return 120;

  const intentChars = [...ni].filter((ch) => /[一-鿿a-z0-9]/.test(ch));
  if (intentChars.length === 0) return 0;
  let score = 0;
  for (const ch of intentChars) {
    if (nc.includes(ch)) score += 30;
  }
  return score;
}

function findBestMatch(intent, candidates, { minScore = 30 } = {}) {
  if (!intent || !candidates?.length) return null;
  const scored = candidates
    .map((c) => ({ ...c, _score: scoreFuzzy(intent, c.label) }))
    .filter((c) => c._score >= minScore)
    .sort((a, b) => b._score - a._score);
  return scored[0] || null;
}

/**
 * 通用字段取值匹配：LLM 只描述用户想要什么（几个字的意图），代码层拿意图去真实候选
 * 列表里模糊匹配。LLM 绝不直接输出候选的 value —— 避免它编造一个不存在的选项。
 * 匹配不到（intent 为空，或所有候选分数都低于阈值，或 LLM 调用失败）时返回 null，
 * 调用方应把这当作"字段无法确定取值"处理，而不是硬选一个候选值兜底。
 */
export async function matchFieldValueWithLLM({ query, fieldLabel, candidates, llmConfig, minScore = 30 }) {
  if (!candidates?.length) return null;

  const systemPrompt = `你是达摩盘（dmp.taobao.com）人群圈选表单的字段取值助手。
用户用自然语言描述了圈选需求，当前需要为字段"${fieldLabel}"确定一个取值。
不要列出候选、不要猜测、不要编造——只用几个字描述你理解到用户对这个字段的意图。
如果用户的描述完全没有提到这个字段相关的信息，intent 留空字符串。

返回 JSON：{"intent": "简短意图描述，或空字符串"}`;

  let llmResult;
  try {
    llmResult = await callLLM({ systemPrompt, userContent: String(query || ""), llmConfig });
  } catch {
    return null;
  }

  const intent = String(llmResult?.intent || "").trim();
  if (!intent) return null;

  return findBestMatch(intent, candidates, { minScore });
}
