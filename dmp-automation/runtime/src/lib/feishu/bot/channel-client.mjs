import { LoggerLevel, createLarkChannel } from "@larksuiteoapi/node-sdk";

function readEnv(name) {
  return name ? process.env[name] || "" : "";
}

async function downloadMessageResourceDirect({ appId, appSecret, messageId, fileKey, type = "file" }) {
  const tokenResponse = await fetch("https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal", {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=utf-8",
    },
    body: JSON.stringify({
      app_id: appId,
      app_secret: appSecret,
    }),
  });
  const tokenPayload = await tokenResponse.json();
  if (!tokenResponse.ok || tokenPayload.code !== 0 || !tokenPayload.tenant_access_token) {
    throw new Error(`Failed to fetch tenant access token: ${tokenPayload.msg || tokenResponse.status}`);
  }

  const response = await fetch(
    `https://open.feishu.cn/open-apis/im/v1/messages/${messageId}/resources/${fileKey}?type=${encodeURIComponent(type)}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${tokenPayload.tenant_access_token}`,
      },
    },
  );

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Feishu message resource download failed (${response.status}): ${errorText || "unknown error"}`);
  }

  return Buffer.from(await response.arrayBuffer());
}

export function loadChannelCredentials(config) {
  return {
    appId: readEnv(config.feishu.appIdEnv) || config.feishu.appId || "",
    appSecret: readEnv(config.feishu.appSecretEnv) || config.feishu.appSecret || "",
  };
}

export function createChannelTransport({ config, service }) {
  const credentials = loadChannelCredentials(config);
  if (!credentials.appId || !credentials.appSecret) {
    throw new Error(
      `Missing channel credentials. Please set ${config.feishu.appIdEnv} and ${config.feishu.appSecretEnv}.`,
    );
  }

  const channel = createLarkChannel({
    appId: credentials.appId,
    appSecret: credentials.appSecret,
    transport: "websocket",
    includeRawEvent: true,
    loggerLevel: LoggerLevel.info,
    source: "dmp-feishu-bot",
    policy: {
      groupAllowlist: config.bot.allowedChatIds?.length ? config.bot.allowedChatIds : undefined,
      dmMode: "enabled",
      requireMention: false,
      respondToMentionAll: true,
    },
  });

  console.error("[lark-bot] DEBUG channel.on registered, appId:", credentials.appId);

  channel.on({
    message: async (message) => {
      console.error("[lark-bot] DEBUG message event received:", JSON.stringify(message).slice(0, 500));
      const rawContent = message.raw?.event?.message?.content || "";
      const rawContentSnippet = typeof rawContent === "string" ? rawContent.slice(0, 300) : "";
      console.error(
        `[lark-bot] inbound message id=${message.messageId} type=${message.rawContentType} resources=${JSON.stringify(message.resources || [])} raw=${rawContentSnippet}`,
      );
      await service.handleMessageEvent({
        chat_id: message.chatId,
        sender_id: message.senderId,
        message_id: message.messageId,
        message_type: message.rawContentType,
        content: message.content,
        mentioned_bot: Boolean(message.mentionedBot),
        mention_all: Boolean(message.mentionAll),
        mentions: Array.isArray(message.mentions) ? message.mentions : [],
        resources: message.resources,
        raw: message.raw,
      });
    },
    cardAction: async (event) => {
      return service.handleCardAction({
        context: {
          open_chat_id: event.chatId,
          open_message_id: event.messageId,
        },
        operator: {
          open_id: event.operator.openId,
          user_id: event.operator.userId,
          name: event.operator.name,
        },
        action: {
          value: event.action.value,
          tag: event.action.tag,
          name: event.action.name,
          option: event.action.option,
        },
      });
    },
    reject: (evt) => {
      console.error(`[lark-bot] SAFETY REJECT: msg=${evt.messageId} reason=${evt.reason} chatId=${evt.chatId} senderId=${evt.senderId}`);
    },
    error: (error) => {
      console.error(`[lark-bot] channel error: ${error.message}`);
    },
    reconnecting: () => {
      console.error("[lark-bot] channel reconnecting");
    },
    reconnected: () => {
      console.error("[lark-bot] channel reconnected");
    },
  });

  return {
    messenger: {
      sendInteractiveCard({ chatId, card }) {
        return channel.send(chatId, { card });
      },
      sendTextMessage({ chatId, text }) {
        return channel.send(chatId, { text });
      },
      sendFileMessage({ chatId, filePath, fileName }) {
        return channel.send(chatId, {
          file: {
            source: filePath,
            fileName,
          },
        });
      },
      async downloadResource({ messageId, fileKey, type }) {
        if (messageId && type === "file") {
          return downloadMessageResourceDirect({
            appId: credentials.appId,
            appSecret: credentials.appSecret,
            messageId,
            fileKey,
            type,
          });
        }
        return channel.downloadResource(fileKey, type);
      },
      async updateCard({ messageId, card }) {
        await channel.updateCard(messageId, card);
      },
    },
    async start() {
      await channel.connect();
    },
    async stop() {
      await channel.disconnect();
    },
  };
}
