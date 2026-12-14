import { readFile } from "node:fs/promises";
import path from "node:path";

function resolveFromWorkspace(value) {
  if (!value) return value;
  if (path.isAbsolute(value)) return value;
  return path.resolve(value);
}

export async function loadBotConfig(configPath) {
  const absolutePath = path.resolve(configPath);
  const raw = await readFile(absolutePath, "utf8");
  const parsed = JSON.parse(raw);
  const configDir = path.dirname(absolutePath);

  const bot = parsed.bot || {};
  const dmp = parsed.dmp || {};
  const llm = parsed.llm || {};

  return {
    ...parsed,
    bot: {
      listenHost: bot.listenHost || "127.0.0.1",
      listenPort: Number(bot.listenPort || 8787),
      publicBaseUrl: bot.publicBaseUrl || "",
      callbackPath: bot.callbackPath || "/webhook/feishu/cards",
      eventPath: bot.eventPath || "/webhook/feishu/events",
      stateDir: resolveFromWorkspace(bot.stateDir || "state/lark-bot"),
      messageEventKey: bot.messageEventKey || "im.message.receive_v1",
      messageSource: bot.messageSource || "lark_cli_event",
      interactionSource: bot.interactionSource || "http_callback",
      allowedChatIds: Array.isArray(bot.allowedChatIds)
        ? bot.allowedChatIds.map((item) => String(item).trim()).filter(Boolean)
        : [],
      strictTokenCheck: bot.strictTokenCheck === true,
    },
    feishu: {
      appId: parsed.feishu?.appId || "",
      appSecret: parsed.feishu?.appSecret || "",
      appIdEnv: parsed.feishu?.appIdEnv || "FEISHU_APP_ID",
      appSecretEnv: parsed.feishu?.appSecretEnv || "FEISHU_APP_SECRET",
      callbackTokenEnv: parsed.feishu?.callbackTokenEnv || "FEISHU_CALLBACK_TOKEN",
      encryptKeyEnv: parsed.feishu?.encryptKeyEnv || "FEISHU_CALLBACK_ENCRYPT_KEY",
      sendMode: parsed.feishu?.sendMode || "lark_cli",
    },
    dmp: {
      catalogFile: resolveFromWorkspace(dmp.catalogFile),
      preferredTagPoolFile: dmp.preferredTagPoolFile
        ? resolveFromWorkspace(dmp.preferredTagPoolFile)
        : null,
      historyReportsDir: dmp.historyReportsDir
        ? resolveFromWorkspace(dmp.historyReportsDir)
        : null,
      historyTagStatsFile: dmp.historyTagStatsFile
        ? resolveFromWorkspace(dmp.historyTagStatsFile)
        : null,
      defaultScenarioKey: dmp.defaultScenarioKey || null,
      defaultConfigPath: dmp.defaultConfigPath
        ? resolveFromWorkspace(dmp.defaultConfigPath)
        : null,
      defaultCdpUrl: dmp.defaultCdpUrl || "http://127.0.0.1:9222",
    },
    __meta: {
      configPath: absolutePath,
      configDir,
    },
    llm: llm.enabled === false ? null : {
      enabled: llm.enabled !== false,
      apiKey: llm.apiKey || "",
      apiKeyEnv: llm.apiKeyEnv || "LLM_API_KEY",
      baseUrl: llm.baseUrl || "",
      baseUrlEnv: llm.baseUrlEnv || "LLM_BASE_URL",
      model: llm.model || "deepseek-chat",
      modelEnv: llm.modelEnv || "LLM_MODEL",
      fallbackScoreThreshold: Number(llm.fallbackScoreThreshold ?? 30),
    },
  };
}
