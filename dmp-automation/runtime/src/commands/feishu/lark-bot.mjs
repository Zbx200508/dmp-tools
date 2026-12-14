import { createChannelTransport, loadChannelCredentials } from "../../lib/feishu/bot/channel-client.mjs";
import { loadBotConfig } from "../../lib/feishu/bot/load-bot-config.mjs";
import { startMessageConsumer } from "../../lib/feishu/bot/lark-cli-client.mjs";
import { startBotHttpServer } from "../../lib/feishu/bot/http-server.mjs";
import { LarkBotService } from "../../lib/feishu/bot/service.mjs";

export async function runLarkBot(options) {
  if (!options.config) {
    throw new Error("Missing required --config path");
  }

  const config = await loadBotConfig(options.config);
  const service = new LarkBotService(config);
  await service.init();

  if (options["print-channel-env"]) {
    console.log(JSON.stringify({
      appIdEnv: config.feishu.appIdEnv,
      appSecretEnv: config.feishu.appSecretEnv,
      interactionSource: config.bot.interactionSource,
      messageSource: config.bot.messageSource,
      credentials: loadChannelCredentials(config),
    }, null, 2));
    return;
  }

  if (options["preview-message"]) {
    const preview = await service.previewMessage({
      text: options["preview-message"],
      chatId: options["chat-id"] || "oc_preview",
      senderId: options["sender-id"] || "ou_preview",
    });
    console.log(JSON.stringify(preview, null, 2));
    return;
  }

  let serverHandle = null;
  const shouldStartHttpServer =
    config.bot.interactionSource === "http_callback" ||
    Boolean(String(config.bot.publicBaseUrl || "").trim());
  if (shouldStartHttpServer) {
    serverHandle = await startBotHttpServer({ config, service });
    console.error(
      `[lark-bot] callback server listening on http://${config.bot.listenHost}:${config.bot.listenPort}`,
    );
    console.error(
      `[lark-bot] card callback path: ${config.bot.callbackPath} | event path: ${config.bot.eventPath}`,
    );
    if (config.bot.publicBaseUrl) {
      console.error(
        `[lark-bot] download base url: ${String(config.bot.publicBaseUrl).replace(/\/$/, "")}/downloads/tag-analysis/:sessionId`,
      );
      console.error(
        `[lark-bot] competitive download url: ${String(config.bot.publicBaseUrl).replace(/\/$/, "")}/downloads/competitive/:sessionId`,
      );
    }
  }

  let consumerHandle = null;
  let channelHandle = null;

  if (config.bot.messageSource === "channel_sdk" || config.bot.interactionSource === "channel_sdk") {
    channelHandle = createChannelTransport({ config, service });
    service.setMessenger(channelHandle.messenger);
    await channelHandle.start();
    console.error("[lark-bot] official SDK channel connected");
  }

  if (options["no-consume"] !== true && config.bot.messageSource === "lark_cli_event") {
    consumerHandle = startMessageConsumer({
      eventKey: config.bot.messageEventKey,
      onReady(line) {
        console.error(`[lark-bot] ${line}`);
      },
      onEvent(event) {
        service.handleMessageEvent(event).catch((error) => {
          console.error(`[lark-bot] message event failed: ${error.stack || error.message}`);
        });
      },
      onError(error) {
        console.error(`[lark-bot] consumer: ${error.message}`);
      },
    });
  }

  const shutdown = async () => {
    consumerHandle?.stop();
    if (channelHandle) {
      await channelHandle.stop();
    }
    if (serverHandle) {
      await serverHandle.close();
    }
    process.exit(0);
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  await new Promise(() => {});
}
