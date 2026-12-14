// Wraps suggestTags with an LLM fallback when rule engine confidence is low.
// When top candidate score < threshold, expands query with LLM and re-runs.

import { suggestTags } from "./suggest-tags.mjs";
import { expandQueryWithLLM } from "./llm-query-expander.mjs";

const DEFAULT_THRESHOLD = 30;

export async function suggestTagsWithFallback({
  catalogFile,
  query,
  limit = 10,
  preferredTagPoolFile = null,
  scenarioKey = null,
  historyTagStatsFile = null,
  historyReportsDir = null,
  llmConfig = null,
}) {
  // Always run rule engine first
  const ruleResult = await suggestTags({
    catalogFile,
    query,
    limit,
    preferredTagPoolFile,
    scenarioKey,
    historyTagStatsFile,
    historyReportsDir,
  });

  const topScore = ruleResult.candidates?.[0]?.score ?? 0;
  const threshold = llmConfig?.fallbackScoreThreshold ?? DEFAULT_THRESHOLD;
  const llmEnabled = llmConfig?.enabled !== false && llmConfig != null;

  // High confidence — return rule engine result directly
  if (topScore >= threshold || !llmEnabled) {
    return { ...ruleResult, matchMethod: "rule_engine", topScore };
  }

  // Low confidence — try LLM expansion
  let llmExpansion = null;
  try {
    llmExpansion = await expandQueryWithLLM(query, llmConfig);
  } catch (err) {
    // LLM failed — fall back to rule engine result silently
    return { ...ruleResult, matchMethod: "rule_engine_llm_failed", topScore, llmError: err.message };
  }

  // Build expanded query by appending LLM terms to original
  const extraTerms = [
    ...(llmExpansion.expandedTerms || []),
    ...(llmExpansion.behaviors || []),
  ].join(" ");

  const expandedQuery = extraTerms ? `${query} ${extraTerms}` : query;

  const expandedResult = await suggestTags({
    catalogFile,
    query: expandedQuery,
    limit,
    preferredTagPoolFile,
    scenarioKey,
    historyTagStatsFile,
    historyReportsDir,
  });

  const expandedTopScore = expandedResult.candidates?.[0]?.score ?? 0;

  // Use expanded result only if it scored higher
  if (expandedTopScore > topScore) {
    return {
      ...expandedResult,
      matchMethod: "llm_expanded",
      topScore: expandedTopScore,
      originalQuery: query,
      expandedQuery,
      llmExpansion,
    };
  }

  // LLM didn't help — return original rule engine result
  return {
    ...ruleResult,
    matchMethod: "rule_engine_llm_no_improvement",
    topScore,
    expandedQuery,
    llmExpansion,
  };
}
