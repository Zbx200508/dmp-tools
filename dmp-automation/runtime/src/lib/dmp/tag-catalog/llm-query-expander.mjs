// LLM-based query expansion for DMP tag matching fallback.
// Called only when rule engine confidence is below threshold.
// Does NOT receive the tag catalog — only expands query into DMP vocabulary.

function readEnv(name) {
  return name ? (process.env[name] || "") : "";
}

const SYSTEM_PROMPT = `你是达摩盘（dmp.taobao.com）标签系统专家。
用户会给你一段人群描述，你需要把它扩展成达摩盘标签库中可能匹配的关键词列表。

达摩盘标签体系包含以下主要分类：
- 同行宝贝行为人群：同行宝贝、竞品商品、商品行为（搜索/浏览/加购/购买）
- 店铺宝贝行为人群：本店商品、店铺行为、新客、老客、复购、回流
- 关键词行为人群：搜索关键词、关键词行为
- 类目行为人群：品类、类目、消费品类偏好
- 店铺行为人群：店铺访客、店铺粉丝、会员
- 人群属性标签：年龄、性别、地域、消费能力、购买力
- 拉新相关：潜新老客、访问新客、兴趣新客、优质拉新、高潜拉新
- 老客相关：复购老客、首购老客、已购买人群、店铺已购
- 竞争相关：竞店、同行店铺、品牌竞争
- 高端奢品：圈层、88VIP、高客单、奢品

规则：
1. 只输出JSON，格式：{"expanded_terms": ["词1", "词2", ...], "behaviors": ["搜索"|"浏览"|"加购"|"购买"], "period_days": 数字或null}
2. expanded_terms 最多10个，选最相关的达摩盘标签关键词
3. 不要编造不存在的标签名
4. 如果原始描述已经很清晰，只需提取关键词即可`;

export async function expandQueryWithLLM(query, llmConfig) {
  const apiKey = readEnv(llmConfig.apiKeyEnv) || llmConfig.apiKey || "";
  const baseUrl = readEnv(llmConfig.baseUrlEnv) || llmConfig.baseUrl || "https://api.openai.com";
  const model = readEnv(llmConfig.modelEnv) || llmConfig.model || "gpt-3.5-turbo";

  if (!apiKey) {
    throw new Error("LLM API key not configured (check llm.apiKeyEnv in bot config)");
  }

  const url = baseUrl.replace(/\/$/, "") + "/v1/chat/completions";

  const resp = await fetch(url, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: query },
      ],
      temperature: 0.2,
      max_tokens: 300,
    }),
    signal: AbortSignal.timeout(10000),
  });

  if (!resp.ok) {
    throw new Error(`LLM API error ${resp.status}: ${await resp.text()}`);
  }

  const data = await resp.json();
  const content = data.choices?.[0]?.message?.content || "{}";

  try {
    const parsed = JSON.parse(content);
    return {
      expandedTerms: Array.isArray(parsed.expanded_terms) ? parsed.expanded_terms : [],
      behaviors: Array.isArray(parsed.behaviors) ? parsed.behaviors : [],
      periodDays: parsed.period_days || null,
    };
  } catch {
    return { expandedTerms: [], behaviors: [], periodDays: null };
  }
}
