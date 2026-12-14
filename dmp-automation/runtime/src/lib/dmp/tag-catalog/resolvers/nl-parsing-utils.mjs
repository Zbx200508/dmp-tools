/**
 * 自然语言解析公共工具 —— 统一时间/多值分隔符规则，
 * 并为"暴力匹配"类兜底逻辑提供最低置信度检查，
 * 避免空结果或模糊结果被静默当作"已解析成功"。
 */

// ─── 时间周期 ───────────────────────────────────────────────────────────────

const PERIOD_REGEX = /(?:近|最近)?\s*(\d+)\s*天/;

/** 从文本中提取"近N天"这类周期表达。找不到则返回 null（不是猜的默认值）。 */
export function extractPeriodDays(text) {
  const match = String(text || "").match(PERIOD_REGEX);
  return match?.[1] || null;
}

// ─── 多值分隔符 ─────────────────────────────────────────────────────────────

const MULTI_VALUE_SEPARATOR = /[、,，/和及]+/;

/** 统一的多值拆分：中文顿号/逗号/斜杠/"和"/"及"。 */
export function splitMultiValue(text) {
  return String(text || "")
    .split(MULTI_VALUE_SEPARATOR)
    .map((item) => item.trim())
    .filter(Boolean);
}

// ─── 停用词 / 噪音过滤 ──────────────────────────────────────────────────────

const STOPWORDS = new Set([
  "的", "了", "在", "是", "有", "和", "与", "或", "就", "都", "而", "及",
  "着", "也", "很", "到", "去", "又", "把", "让", "被", "给", "从", "对",
  "用户", "人群", "行为", "近期", "最近",
]);

/** 判断一段文字是否"太短或太空洞"，不适合作为匹配依据。 */
export function isLowSignalText(text) {
  const trimmed = String(text || "").trim();
  if (trimmed.length < 2) return true;
  if (STOPWORDS.has(trimmed)) return true;
  return false;
}

// ─── 类目匹配置信度 ─────────────────────────────────────────────────────────

/**
 * 类目/关键词等"暴力子串匹配"的最低置信度门槛：
 * - 命中文本长度必须 >= 2 个字
 * - 命中的不能是停用词
 * - 可选：要求命中文本占查询整体长度的一定比例，避免长句里偶然命中一个无关短词
 */
export function passesMatchConfidence(matchedLabel, { minLength = 2 } = {}) {
  const label = String(matchedLabel || "").trim();
  if (label.length < minLength) return false;
  if (isLowSignalText(label)) return false;
  return true;
}

/**
 * 类目暴力匹配的置信度校验版本：
 * 在候选列表里找到"作为子串出现在 query 里"且满足置信度的最长匹配。
 * 找不到返回 null，而不是勉强返回一个模糊结果。
 */
export function findConfidentSubstringMatch(query, options, { labelKey = "label" } = {}) {
  const text = String(query || "");
  const sorted = [...(options || [])].sort(
    (a, b) => (String(b?.[labelKey] || "").length) - (String(a?.[labelKey] || "").length),
  );
  for (const option of sorted) {
    const label = String(option?.[labelKey] || "");
    if (!label || !text.includes(label)) continue;
    if (!passesMatchConfidence(label)) continue;
    return option;
  }
  return null;
}

// ─── 关键词剥离兜底的退出条件 ────────────────────────────────────────────────

/**
 * 从原句中剥离已知的类目/行为/时间/结构词后，判断剩余文本是否还值得当作关键词候选。
 * 剥离后为空、太短、或本身是停用词 —— 视为"未提取到"，不勉强返回。
 */
export function isViableKeywordResidual(strippedText) {
  const text = String(strippedText || "").trim();
  if (!text) return false;
  if (isLowSignalText(text)) return false;
  return true;
}
