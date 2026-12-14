import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import http from "node:http";
import path from "node:path";

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let raw = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (error) {
        reject(error);
      }
    });
    request.on("error", reject);
  });
}

function writeJson(response, statusCode, payload) {
  response.statusCode = statusCode;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.end(JSON.stringify(payload));
}

function extractConfiguredToken(config) {
  const envName = config.feishu.callbackTokenEnv;
  return envName ? process.env[envName] || "" : "";
}

function extractIncomingToken(payload) {
  return payload?.token || payload?.header?.token || "";
}

function writeDownloadNotFound(response) {
  response.statusCode = 404;
  response.setHeader("content-type", "text/plain; charset=utf-8");
  response.end("not_found");
}

async function handleTagAnalysisDownload({ response, service, sessionId }) {
  if (!sessionId) {
    writeDownloadNotFound(response);
    return;
  }

  const session = await service.sessions.getSession(sessionId).catch(() => null);
  const outputFile = session?.tagAnalysisReportExport?.outputFile;
  if (!outputFile) {
    writeDownloadNotFound(response);
    return;
  }

  const fileStat = await stat(outputFile).catch(() => null);
  if (!fileStat?.isFile()) {
    writeDownloadNotFound(response);
    return;
  }

  response.statusCode = 200;
  response.setHeader("content-type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  response.setHeader(
    "content-disposition",
    `attachment; filename="${encodeURIComponent(path.basename(outputFile))}"`,
  );
  response.setHeader("content-length", String(fileStat.size));

  await new Promise((resolve, reject) => {
    const stream = createReadStream(outputFile);
    stream.on("error", reject);
    stream.on("end", resolve);
    stream.pipe(response);
  });
}

async function handleCompetitiveDownload({ response, service, sessionId }) {
  if (!sessionId) {
    writeDownloadNotFound(response);
    return;
  }

  const session = await service.sessions.getSession(sessionId).catch(() => null);
  const outputFile = session?.competitiveExecutionResult?.reportExport?.outputFile;
  if (!outputFile) {
    writeDownloadNotFound(response);
    return;
  }

  const fileStat = await stat(outputFile).catch(() => null);
  if (!fileStat?.isFile()) {
    writeDownloadNotFound(response);
    return;
  }

  response.statusCode = 200;
  response.setHeader("content-type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  response.setHeader(
    "content-disposition",
    `attachment; filename="${encodeURIComponent(path.basename(outputFile))}"`,
  );
  response.setHeader("content-length", String(fileStat.size));

  await new Promise((resolve, reject) => {
    const stream = createReadStream(outputFile);
    stream.on("error", reject);
    stream.on("end", resolve);
    stream.pipe(response);
  });
}

export async function startBotHttpServer({ config, service }) {
  const callbackPath = config.bot.callbackPath;
  const eventPath = config.bot.eventPath;
  const strictTokenCheck = config.bot.strictTokenCheck;

  const server = http.createServer(async (request, response) => {
    try {
      if (request.method === "GET" && request.url === "/healthz") {
        writeJson(response, 200, { ok: true });
        return;
      }

      if (request.method === "GET" && request.url?.startsWith("/downloads/tag-analysis/")) {
        const sessionId = decodeURIComponent(request.url.slice("/downloads/tag-analysis/".length));
        await handleTagAnalysisDownload({
          response,
          service,
          sessionId,
        });
        return;
      }

      if (request.method === "GET" && request.url?.startsWith("/downloads/competitive/")) {
        const sessionId = decodeURIComponent(request.url.slice("/downloads/competitive/".length));
        await handleCompetitiveDownload({
          response,
          service,
          sessionId,
        });
        return;
      }

      if (request.method !== "POST") {
        writeJson(response, 404, { ok: false, error: "not_found" });
        return;
      }

      const payload = await readJsonBody(request);
      if (payload?.challenge) {
        writeJson(response, 200, { challenge: payload.challenge });
        return;
      }

      const configuredToken = extractConfiguredToken(config);
      const incomingToken = extractIncomingToken(payload);
      if (
        configuredToken &&
        incomingToken &&
        configuredToken !== incomingToken &&
        strictTokenCheck
      ) {
        writeJson(response, 403, { ok: false, error: "token_mismatch" });
        return;
      }

      if (request.url === callbackPath) {
        const callbackResponse = await service.handleCardAction(payload);
        writeJson(response, 200, callbackResponse || { ok: true });
        return;
      }

      if (request.url === eventPath) {
        const eventResponse = await service.handleEventWebhook(payload);
        writeJson(response, 200, eventResponse || { ok: true });
        return;
      }

      writeJson(response, 404, { ok: false, error: "not_found" });
    } catch (error) {
      writeJson(response, 500, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.bot.listenPort, config.bot.listenHost, resolve);
  });

  return {
    server,
    close() {
      return new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    },
  };
}
