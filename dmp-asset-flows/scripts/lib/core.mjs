import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash, randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
export const root = fileURLToPath(new URL('../../', import.meta.url));
export const CDP = 'http://127.0.0.1:9222';
export const sha = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');
export const read = async file => JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
export async function optional(file, fallback = null) {
  try { return await read(file); } catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}
export async function write(file, value) {
  await fs.mkdir(path.dirname(file), {recursive:true});
  const temp = file + '.' + randomUUID() + '.tmp';
  await fs.writeFile(temp, JSON.stringify(value, null, 2));
  await fs.rename(temp, file);
}
export class Pause extends Error { constructor(code) { super(code); this.code = code; } }
export const today = () => new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date());
export const shift = (value, days) => new Date(Date.parse(value + 'T00:00:00Z') + days * 86400000).toISOString().slice(0,10);
export function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value + 'T00:00:00Z')) || shift(value,0) !== value) throw Error('INVALID_DATE');
  return value;
}
export function sanitize(value, key = '') {
  if (Array.isArray(value)) return value.map(v => sanitize(v));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([k]) => !/cookie|authorization|password|csrf|token|^__tk$|^__dtk$|secret/i.test(k)).map(([k,v]) => [k,sanitize(v,k)]));
  if (/^(id|itemId|subjectId|sellerId|shopId|targetId|cateId|crowdId)$/i.test(key) && value != null) return String(value);
  if (typeof value === 'string' && /^(https?:)?\/\//.test(value)) {
    try { const u = new URL(value.startsWith('//') ? 'https:' + value : value); for (const k of [...u.searchParams.keys()]) if (/cookie|password|csrf|token|^__tk$|secret/i.test(k)) u.searchParams.delete(k); return u.toString(); } catch {}
  }
  return value;
}
export function coordination(cdp = CDP) {
  if (cdp !== CDP) throw Error('ONLY_LOCAL_CDP_9222_SUPPORTED');
  // Keep the same lock, budget and cooldown namespace as dmp-automation.
  return path.join(os.tmpdir(), 'dmp-automation-v3', sha('9222').slice(0,16));
}
export async function locked(dir, action) {
  await fs.mkdir(dir, {recursive:true});
  const file = path.join(dir,'browser.lock'); let handle;
  try { handle = await fs.open(file,'wx'); } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const old = await read(file).catch(() => null);
    if (!Number.isInteger(old?.pid) || old.pid < 1) throw new Pause('LOCK_UNREADABLE');
    let alive = true;
    try { process.kill(old.pid,0); } catch (e) { if (e.code === 'ESRCH') alive = false; }
    if (alive) throw new Pause('BROWSER_BUSY');
    await fs.rename(file, file + '.stale-' + randomUUID()); handle = await fs.open(file,'wx');
  }
  await handle.writeFile(JSON.stringify({pid:process.pid,startedAt:new Date().toISOString()})); await handle.close();
  try { return await action(); } finally { await fs.unlink(file).catch(() => {}); }
}
export async function pace(dir, {intervalMs} = {}) {
  if (intervalMs !== undefined && (!Number.isSafeInteger(intervalMs) || intervalMs < 5000)) throw Error('INVALID_REQUEST_INTERVAL');
  const file = path.join(dir,'access.json');
  const a = await optional(file,{calls:[],next:0});
  if (!Array.isArray(a.calls)) throw new Pause('BUDGET_STATE_INVALID');
  const now = Date.now(); a.calls = a.calls.filter(t => t > now - 86400000);
  if (a.breakerUntil > now) throw new Pause('RISK_COOLDOWN');
  const budget = Number(process.env.DMP_DAILY_REQUEST_BUDGET || 240);
  if (!Number.isInteger(budget) || budget < 1 || budget > 1000) throw Error('INVALID_DAILY_REQUEST_BUDGET');
  if (a.calls.length >= budget) throw new Pause('DAILY_REQUEST_BUDGET');
  while (Date.now() < a.next) await new Promise(resolve => setTimeout(resolve, Math.min(500,a.next-Date.now())));
  const startedAt = Date.now();
  a.calls.push(startedAt);
  a.next = startedAt + (intervalMs ?? (8000 + Math.floor(Math.random()*3001)));
  await write(file,a);
}
export async function trip(dir, code) {
  if (!['CHALLENGE','HTTP_403','HTTP_429'].includes(code)) return;
  const file = path.join(dir,'access.json'); const a = await optional(file,{calls:[],next:0});
  a.breakerUntil = Date.now()+1800000; a.breaker = code; await write(file,a);
}
export function outputRoot(request) {
  let out = path.resolve(request.outputDir || path.join(request.sourceFile ? path.dirname(path.resolve(request.sourceFile)) : process.cwd(),'DMP拉数结果'));
  const cwdRel=path.relative(root,process.cwd());
  if(!request.outputDir&&!request.sourceFile&&(!cwdRel||!path.isAbsolute(cwdRel)&&cwdRel!=='..'&&!cwdRel.startsWith('..'+path.sep)))out=path.join(os.homedir(),'DMP拉数结果');
  const rel = path.relative(root,out);
  if (!rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+path.sep))) throw Error('OUTPUT_MUST_BE_OUTSIDE_INSTALLATION');
  return out;
}
export function jobId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value)) throw Error('INVALID_JOB_ID');
  return value;
}
