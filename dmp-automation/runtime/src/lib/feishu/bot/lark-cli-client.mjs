import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { getRuntimePaths } from "../../runtime-paths.mjs";

const execFileAsync = promisify(execFile);
const isWindows = process.platform === "win32";
const LARK_CMD = getRuntimePaths().larkCli;
const WIN_OPTS = isWindows ? { shell: true } : {};

/** Wrap arg in double-quotes for cmd.exe when shell:true is used (paths with spaces). */
const q = (s) => (isWindows && /\s/.test(String(s))) ? `"${String(s)}"` : String(s);

function createLineReader(stream, onLine) {
  let buffer = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    buffer += chunk;
    while (buffer.includes("\n")) {
      const index = buffer.indexOf("\n");
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (line) onLine(line);
    }
  });
}

export async function sendInteractiveCard({ chatId, card }) {
  // Windows cmd.exe strips double-quotes from JSON. Escape by doubling them.
  const json = JSON.stringify(card);
  const escaped = isWindows ? json.replace(/"/g, '""') : json;
  const args = [
    "im",
    "+messages-send",
    "--as",
    "bot",
    "--chat-id",
    q(chatId),
    "--msg-type",
    "interactive",
    "--content",
    isWindows ? `"${escaped}"` : json,
  ];
  const { stdout } = await execFileAsync(LARK_CMD, args, {
    maxBuffer: 10 * 1024 * 1024,
    windowsHide: true,
    ...WIN_OPTS,
  });
  return JSON.parse(stdout);
}

export async function sendTextMessage({ chatId, text }) {
  const args = [
    "im",
    "+messages-send",
    "--as",
    "bot",
    "--chat-id",
    q(chatId),
    "--text",
    q(text),
  ];
  const { stdout } = await execFileAsync(LARK_CMD, args, {
    maxBuffer: 10 * 1024 * 1024,
    windowsHide: true,
    ...WIN_OPTS,
  });
  return JSON.parse(stdout);
}

export async function importSheetFile({ filePath, name }) {
  const args = [
    "drive",
    "+import",
    "--as",
    "user",
    "--type",
    "sheet",
    "--file",
    q(filePath),
    "--name",
    q(name),
    "--json",
  ];
  const { stdout } = await execFileAsync(LARK_CMD, args, {
    maxBuffer: 10 * 1024 * 1024,
    ...WIN_OPTS,
    env: {
      ...process.env,
      LARK_CLI_NO_PROXY: process.env.LARK_CLI_NO_PROXY || "1",
    },
  });
  return JSON.parse(stdout);
}

export function startMessageConsumer({
  eventKey,
  onEvent,
  onReady,
  onError,
}) {
  let child = null;
  let stopped = false;
  let restartTimer = null;

  function spawnConsumer() {
    if (stopped) return;
    child = spawn(LARK_CMD, ["event", "consume", eventKey, "--as", "bot"], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      ...WIN_OPTS,
    });

    createLineReader(child.stdout, (line) => {
      try {
        onEvent(JSON.parse(line));
      } catch (error) {
        onError?.(new Error(`Failed to parse event line: ${line}\n${error.message}`));
      }
    });

    createLineReader(child.stderr, (line) => {
      if (line.includes("[event] ready")) {
        onReady?.(line);
        return;
      }
      onError?.(new Error(line));
    });

    child.on("exit", (code, signal) => {
      if (stopped) return;
      if (code === 0 || signal === "SIGTERM") {
        stopped = true;
        return;
      }
      console.error(`[lark-bot] consumer exited (code=${code}), restarting in 5s...`);
      restartTimer = setTimeout(spawnConsumer, 5000);
    });
  }

  spawnConsumer();

  return {
    stop() {
      stopped = true;
      if (restartTimer) clearTimeout(restartTimer);
      if (child) {
        child.stdin.end();
        child.kill("SIGTERM");
      }
    },
  };
}
