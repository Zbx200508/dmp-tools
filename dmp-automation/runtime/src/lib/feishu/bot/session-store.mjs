import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

function sessionFilePath(sessionDir, sessionId) {
  return path.join(sessionDir, `${sessionId}.json`);
}

export class SessionStore {
  constructor(stateDir) {
    this.stateDir = stateDir;
    this.sessionDir = path.join(stateDir, "sessions");
    this.pendingFile = path.join(stateDir, "pending-input.json");
    this.routeStateFile = path.join(stateDir, "route-state.json");
  }

  async init() {
    await mkdir(this.sessionDir, { recursive: true });
    try {
      await readFile(this.pendingFile, "utf8");
    } catch {
      await writeFile(this.pendingFile, JSON.stringify({}, null, 2), "utf8");
    }
    try {
      await readFile(this.routeStateFile, "utf8");
    } catch {
      await writeFile(this.routeStateFile, JSON.stringify({}, null, 2), "utf8");
    }
  }

  async createSession(payload) {
    const session = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ...payload,
    };
    await this.saveSession(session);
    return session;
  }

  async getSession(sessionId) {
    const raw = await readFile(sessionFilePath(this.sessionDir, sessionId), "utf8");
    return JSON.parse(raw);
  }

  async saveSession(session) {
    const next = {
      ...session,
      updatedAt: new Date().toISOString(),
    };
    await writeFile(
      sessionFilePath(this.sessionDir, next.id),
      JSON.stringify(next, null, 2),
      "utf8",
    );
    return next;
  }

  async getPendingInput(routeKey) {
    const raw = await readFile(this.pendingFile, "utf8");
    const map = JSON.parse(raw);
    return map[routeKey] || null;
  }

  async setPendingInput(routeKey, payload) {
    const raw = await readFile(this.pendingFile, "utf8");
    const map = JSON.parse(raw);
    map[routeKey] = payload;
    await writeFile(this.pendingFile, JSON.stringify(map, null, 2), "utf8");
  }

  async clearPendingInput(routeKey) {
    const raw = await readFile(this.pendingFile, "utf8");
    const map = JSON.parse(raw);
    delete map[routeKey];
    await writeFile(this.pendingFile, JSON.stringify(map, null, 2), "utf8");
  }

  async getRouteState(routeKey) {
    const raw = await readFile(this.routeStateFile, "utf8");
    const map = JSON.parse(raw);
    return map[routeKey] || {};
  }

  async setRouteState(routeKey, payload) {
    const raw = await readFile(this.routeStateFile, "utf8");
    const map = JSON.parse(raw);
    map[routeKey] = {
      ...(map[routeKey] || {}),
      ...payload,
      updatedAt: new Date().toISOString(),
    };
    await writeFile(this.routeStateFile, JSON.stringify(map, null, 2), "utf8");
    return map[routeKey];
  }
}
