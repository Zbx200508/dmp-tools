import { getRuntimePaths } from "../../runtime-paths.mjs";

export async function loadPlaywright() {
  const runtime = getRuntimePaths();
  return import(runtime.playwrightModule);
}

const PROXY_ENV_KEYS = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
];

function isLocalUrl(cdpUrl) {
  try {
    const url = new URL(cdpUrl);
    return ["127.0.0.1", "localhost", "::1"].includes(url.hostname);
  } catch {
    return false;
  }
}

function mergeNoProxy(existing, additions) {
  const values = new Set(
    String(existing || "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  );
  for (const value of additions) {
    values.add(value);
  }
  return [...values].join(",");
}

export async function withLocalProxyBypass(urlLike, task) {
  if (!isLocalUrl(urlLike)) {
    return task();
  }

  const originalEnv = new Map();
  for (const key of PROXY_ENV_KEYS) {
    originalEnv.set(key, process.env[key]);
    delete process.env[key];
  }
  originalEnv.set("NO_PROXY", process.env.NO_PROXY);
  originalEnv.set("no_proxy", process.env.no_proxy);
  process.env.NO_PROXY = mergeNoProxy(process.env.NO_PROXY, ["127.0.0.1", "localhost", "::1"]);
  process.env.no_proxy = mergeNoProxy(process.env.no_proxy, ["127.0.0.1", "localhost", "::1"]);

  try {
    return await task();
  } finally {
    for (const key of PROXY_ENV_KEYS) {
      const value = originalEnv.get(key);
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }

    for (const key of ["NO_PROXY", "no_proxy"]) {
      const value = originalEnv.get(key);
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

export async function connectOverCdpWithLocalProxyBypass(chromium, cdpUrl) {
  return withLocalProxyBypass(cdpUrl, () => chromium.connectOverCDP(cdpUrl));
}
