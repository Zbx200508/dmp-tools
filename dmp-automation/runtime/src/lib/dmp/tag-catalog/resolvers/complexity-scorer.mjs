/**
 * 复杂度评分器 —— 决定关键词行为人群的查询应该走正则快速路径还是 LLM 兜底。
 *
 * 正则路径的核心弱点不是"正则语法写不对"，而是"没有品类/类目结构标记时只能拿整句
 * 去跟几百个类目名做模糊匹配"——长句里任意重叠字符都可能碰巧命中一个无关类目，
 * 而正则自己不知道对错（之前的 "自用闲置转让"/"龚俊" 误配都源于此）。
 *
 * 因此评分器的第一条也是权重最高的一条：query 里有没有 "品类"/"类目" 这类
 * 明确的范围标记。有 → 低分 → 正则大概率能行。没有 → 高分 → 交给 LLM。
 */

// ─── 常量 ──────────────────────────────────────────────────────────────────

/** 超过此阈值的查询跳过正则，直接让 LLM 处理。 */
export const SKIP_REGEX_THRESHOLD = 25;

// ─── 信号检测 ──────────────────────────────────────────────────────────────

const CATEGORY_MARKER_RE = /品类|类目/;
const PERIOD_RE = /(?:近|最近)?\s*\d+\s*天/;
const BEHAVIOR_WORDS = new Set([
  "浏览", "搜索", "购买", "收藏", "加购", "互动",
]);
const NEGATION_RE = /不|排除|除了|非|去掉|不要/;
const ITEM_ID_RE = /\b\d{8,}\b/;

// ─── 评分函数 ──────────────────────────────────────────────────────────────

/**
 * 对关键词行为人群的查询文本做快速复杂度评分（不需要 CDP 数据，
 * 只看查询本身的文本特征）。
 *
 * 返回值 0-100，越高越不适合用正则。
 */
export function scoreKeywordBehaviorComplexity(query) {
  const text = String(query || "").trim();
  let score = 0;

  // Factor 1（权重 30）：没有显式类目标记。
  // 这是正则路径最大的不确定性来源——没有"XX品类/类目"锚点时，
  // parseCategoryQuery 返回空串，兜底逻辑只能拿整句去跟全量类目做
  // 子串/分词打分，任意长句都可能碰巧命中一个无关短类目名。
  if (!CATEGORY_MARKER_RE.test(text)) {
    score += 30;
  }

  // Factor 2（权重 10）：多个行为词并存。
  // "浏览搜索购买"混在一起时，正则的 parseBehaviorQuery 只取第一个命中，
  // 可能不是用户本意。
  const behaviorCount = [...BEHAVIOR_WORDS].filter((w) => text.includes(w)).length;
  if (behaviorCount >= 3) {
    score += 10;
  } else if (behaviorCount >= 2) {
    score += 5;
  }

  // Factor 3（权重 15）：包含否定/排除语义。
  // 正则的 keyword-behavior resolver 完全不处理 "NOT" 逻辑，
  // 这种查询交给 resolve-custom-crowd-expression 或 LLM 才有意义。
  if (NEGATION_RE.test(text)) {
    score += 15;
  }

  // Factor 4（权重 10）：包含可能是商品 ID 的长数字串。
  // 这种查询大概率是"排除买过某商品的人"之类的语义，
  // 不应该进关键词行为的正则分支。
  if (ITEM_ID_RE.test(text)) {
    score += 10;
  }

  // Factor 5（权重 5）：没有显式时间周期。
  // 正则 parsePeriodQuery 在匹配不到时默认返回 90 天，
  // 跟用户的真实意图可能差很远。
  if (!PERIOD_RE.test(text)) {
    score += 5;
  }

  return score;
}

/**
 * 一句话判断：这条查询该不该跳过正则、直接交给 LLM。
 */
export function shouldSkipRegexForLLM(query) {
  return scoreKeywordBehaviorComplexity(query) >= SKIP_REGEX_THRESHOLD;
}
