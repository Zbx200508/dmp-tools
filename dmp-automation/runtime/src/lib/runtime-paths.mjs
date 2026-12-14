import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const LARK_CLI_PATH = process.platform === "win32" ? "lark-cli.cmd" : "lark-cli";

function resolveLarkCli() {
  const bundled = fileURLToPath(new URL("../../node_modules/.bin", import.meta.url));
  const candidate = process.platform === "win32" ? `${bundled}\\lark-cli.cmd` : `${bundled}/lark-cli`;
  if (existsSync(candidate)) return candidate;
  return LARK_CLI_PATH;
}

export function getRuntimePaths() {
  return {
    node: process.execPath,
    playwrightModule:
      process.env.DMP_PLAYWRIGHT_MODULE_PATH ||
      "playwright-core",
    browserClient:
      process.env.DMP_BROWSER_CLIENT_PATH || null,
    larkCli: resolveLarkCli(),
  };
}
