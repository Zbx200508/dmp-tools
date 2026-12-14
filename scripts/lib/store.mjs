import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {coordination} from '../../dmp-asset-flows/scripts/lib/core.mjs';

export const root = path.resolve(process.env.DMP_WORKSPACE || path.join(os.homedir(), 'DMP-AI-Workspace'));
export const sharedBrowserLock = path.join(coordination(), 'browser.lock');
export const now = () => new Date().toISOString();
export const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const read = async file => JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/,''));
export async function optional(file, fallback = null) {
  try { return await read(file); } catch (e) { if (e.code !== 'ENOENT') throw e; return fallback; }
}
export async function save(file, value) {
  await fs.mkdir(path.dirname(file), {recursive: true});
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), {mode: 0o600});
  await fs.rename(tmp, file);
}
export function jobPath(id) {
  if (!/^[a-zA-Z0-9_-]{1,90}$/.test(id || '')) throw Error('无效任务ID');
  return path.join(root, 'jobs', id);
}
export function alive(pid) { try { process.kill(Number(pid), 0); return Number(pid) > 0; } catch { return false; } }
export async function acquire(file, owner) {
  await fs.mkdir(path.dirname(file), {recursive: true});
  let handle;
  try { handle = await fs.open(file, 'wx'); }
  catch (e) { if (e.code === 'EEXIST') throw Error(`已有任务锁：${file}。先检查原任务；不要直接重发写操作。`); throw e; }
  await handle.writeFile(JSON.stringify({pid: process.pid, ...owner, at: now()}));
  return async () => { await handle.close(); await fs.unlink(file); };
}
export const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
// Never persist browser cookies, authenticated request URLs, headers or raw page HTML.
export function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([k]) => !/token|csrf|cookie|authorization|password/i.test(k)).map(([k,v]) => [k, redact(v)]));
  if (typeof value === 'string') return value.replace(/([?&](?:_csrf|csrfId|_tb_token_|token)=)[^&\s]+/gi, '$1[REDACTED]');
  return value;
}
