#!/usr/bin/env node

import { spawn } from "node:child_process";
import process from "node:process";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const cliPath = fileURLToPath(new URL("./cli.mjs", import.meta.url));

const tools = [
  {
    name: "dmp_doctor",
    description: "Check the installed DMP automation runtime.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    args: () => ["doctor"],
  },
  {
    name: "dmp_suggest_tags",
    description: "Suggest DMP tags from a natural-language query using the local catalog.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 50 },
        scenarioKey: { type: "string" },
      },
      required: ["query"],
      additionalProperties: false,
    },
    args: ({ query, limit, scenarioKey }) => [
      "suggest-tags",
      "--catalog-file", "catalog/tags/live-2026-06-02/hydrated-all-tags.json",
      "--query", query,
      ...(limit ? ["--limit", String(limit)] : []),
      ...(scenarioKey ? ["--scenario-key", scenarioKey] : []),
    ],
  },
  {
    name: "dmp_resolve_query",
    description: "Resolve a natural-language DMP audience query against the local tag catalog.",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"], additionalProperties: false },
    args: ({ query }) => ["resolve-query", "--catalog-file", "catalog/tags/live-2026-06-02/hydrated-all-tags.json", "--query", query],
  },
  {
    name: "dmp_plan",
    description: "Build a dry-run DMP execution plan from a project config JSON file.",
    inputSchema: { type: "object", properties: { config: { type: "string" } }, required: ["config"], additionalProperties: false },
    args: ({ config }) => ["plan", "--config", config],
  },
  {
    name: "dmp_run",
    description: "Run or dry-run a DMP audience job. Use dryRun=true for a preview.",
    inputSchema: {
      type: "object",
      properties: {
        config: { type: "string" },
        dryRun: { type: "boolean" },
        cdpUrl: { type: "string" },
        maxJobs: { type: "integer", minimum: 1 },
      },
      required: ["config"],
      additionalProperties: false,
    },
    args: ({ config, dryRun, cdpUrl, maxJobs }) => [
      "run", "--config", config,
      ...(dryRun !== false ? ["--dry-run"] : []),
      ...(cdpUrl ? ["--cdp-url", cdpUrl] : []),
      ...(maxJobs ? ["--max-jobs", String(maxJobs)] : []),
    ],
  },
  {
    name: "dmp_read_crowd",
    description: "Read an existing DMP crowd through the Chrome CDP session.",
    inputSchema: {
      type: "object",
      properties: { crowdId: { type: "string" }, cdpUrl: { type: "string" }, reportFile: { type: "string" } },
      required: ["crowdId"],
      additionalProperties: false,
    },
    args: ({ crowdId, cdpUrl, reportFile }) => [
      "read-crowd", "--crowd-id", crowdId,
      "--catalog-file", "catalog/tags/live-2026-06-02/hydrated-all-tags.json",
      ...(cdpUrl ? ["--cdp-url", cdpUrl] : []),
      ...(reportFile ? ["--report-file", reportFile] : []),
    ],
  },
  {
    name: "dmp_tag_analysis",
    description: "Run or dry-run DMP portrait/tag analysis from a config file.",
    inputSchema: { type: "object", properties: { config: { type: "string" }, dryRun: { type: "boolean" }, cdpUrl: { type: "string" } }, required: ["config"], additionalProperties: false },
    args: ({ config, dryRun, cdpUrl }) => ["tag-analysis", "--config", config, ...(dryRun !== false ? ["--dry-run"] : []), ...(cdpUrl ? ["--cdp-url", cdpUrl] : [])],
  },
  {
    name: "dmp_competitive",
    description: "Run or dry-run the DMP competitive analysis workflow.",
    inputSchema: { type: "object", properties: { config: { type: "string" }, dryRun: { type: "boolean" }, cdpUrl: { type: "string" } }, required: ["config"], additionalProperties: false },
    args: ({ config, dryRun, cdpUrl }) => ["competitive", "--config", config, ...(dryRun !== false ? ["--dry-run"] : []), ...(cdpUrl ? ["--cdp-url", cdpUrl] : [])],
  },
];

let legacyFraming = false;
function send(message) {
  const body = JSON.stringify(message);
  process.stdout.write(legacyFraming ? "Content-Length: " + Buffer.byteLength(body, "utf8") + "\r\n\r\n" + body : body + "\n");
}

function runCli(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cliPath, ...args], {
      cwd: projectRoot,
      env: { ...process.env, LLM_API_KEY: "", LLM_MODEL: "", LLM_BASE_URL: "" },
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", error => resolve({ code: 1, stdout, stderr: error.message }));
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

function handle(request) {
  if (request.method === "notifications/initialized") return;
  if (request.method === "initialize") {
    send({ jsonrpc: "2.0", id: request.id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "dmp-crowd-tools", version: "2.0.0" } } });
    return;
  }
  if (request.method === "tools/list") {
    send({ jsonrpc: "2.0", id: request.id, result: { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } });
    return;
  }
  if (request.method === "tools/call") {
    const name = request.params?.name;
    const spec = tools.find((item) => item.name === name);
    if (!spec) { send({ jsonrpc: "2.0", id: request.id, error: { code: -32602, message: `Unknown tool: ${name}` } }); return; }
    runCli(spec.args(request.params?.arguments || {})).then(({ code, stdout, stderr }) => {
      const text = (stdout || stderr || "").trim();
      send({ jsonrpc: "2.0", id: request.id, result: { content: [{ type: "text", text }], isError: code !== 0 } });
    });
    return;
  }
  if (request.id !== undefined) send({ jsonrpc: "2.0", id: request.id, error: { code: -32601, message: `Method not found: ${request.method}` } });
}

let buffer = Buffer.alloc(0);
process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  while (true) {
    if (buffer.toString("utf8").trimStart().startsWith("{")) {
      const lineEnd = buffer.indexOf(10);
      if (lineEnd < 0) break;
      const line = buffer.subarray(0, lineEnd).toString("utf8").trim();
      buffer = buffer.subarray(lineEnd + 1);
      try { handle(JSON.parse(line)); } catch (error) { send({jsonrpc:"2.0",id:null,error:{code:-32700,message:error.message}}); }
      continue;
    }
    const headerEnd = buffer.indexOf(Buffer.from("\r\n\r\n"));
    if (headerEnd < 0) break;
    const header = buffer.subarray(0, headerEnd).toString("ascii");
    const match = header.match(/Content-Length:\s*(\d+)/i);
    if (!match) { buffer = buffer.subarray(headerEnd + 4); continue; }
    legacyFraming = true;
    const length = Number(match[1]);
    const start = headerEnd + 4;
    if (buffer.length < start + length) break;
    const body = buffer.subarray(start, start + length).toString("utf8");
    buffer = buffer.subarray(start + length);
    try { handle(JSON.parse(body)); } catch (error) { send({ jsonrpc: "2.0", error: { code: -32700, message: error.message } }); }
  }
});
