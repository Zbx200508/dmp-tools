import { createReadStream, createWriteStream } from 'node:fs';
import { appendFile, mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { execFile } from 'node:child_process';

import { dirname, join, resolve as absolutePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { openJiuqian } from './mcp-client.mjs';

const configName = process.argv[2];
if (!configName) throw new Error('Usage: node run-queue.mjs <local queue.json>');
const configPath = absolutePath(configName);
const dir = dirname(configPath);
const scriptsDir = dirname(fileURLToPath(import.meta.url));
const stateFile = join(dir, 'progress.json');
const lockFile = join(dir, '.runner.lock');
const logFile = join(dir, 'progress.log');
const toolCwd = dir;
const python = process.env.JIUQIAN_PYTHON || 'python';
const verify = join(scriptsDir, 'tables.py');
const exec = promisify(execFile);
const configText = await readFile(configPath, 'utf8');
const queue = JSON.parse(configText.replace(/^\uFEFF/, ''));
const configHash = createHash('sha256').update(configText).digest('hex');
const platforms = new Map([
  ['jd', { label: '京东', dictionary: 'jd_cat_search', dataset: 'jq.jd.ind_search', prefix: 'jd' }],
  ['douyin', { label: '抖音', dictionary: 'douyin_cat_search', dataset: 'jq.douyin.ind_search', prefix: 'tiktok' }],
]);
const platform = platforms.get(queue.platform);
if (!platform) throw new Error('platform must be jd or douyin');
if (!Array.isArray(queue.categories) || !queue.categories.length || !queue.categories.every(({ id, path }) =>
  Number.isSafeInteger(id) && id > 0 && Array.isArray(path) && path.length === 3 &&
  path.every((part, index) => typeof part === 'string' && part === part.trim() && (index === 2 || part !== ''))
)) throw new Error('Invalid category IDs or paths');
if (new Set(queue.categories.map(({ id }) => id)).size !== queue.categories.length ||
    new Set(queue.categories.map(({ path }) => JSON.stringify(path))).size !== queue.categories.length) {
  throw new Error('Category IDs and paths must be unique');
}
if (!Array.isArray(queue.windows) || !queue.windows.length || !queue.windows.every((window, index) =>
  Array.isArray(window) && window.length === 2 && window.every((month) => typeof month === 'string' && /^20\d{2}(0[1-9]|1[0-2])$/.test(month)) &&
  window[0] <= window[1] && (index === 0 || queue.windows[index - 1][1] < window[0])
)) throw new Error('Use ordered, non-overlapping YYYYMM windows');
if (process.argv.includes('--check')) {
  console.log(JSON.stringify({ categories: queue.categories.length, windows: queue.windows.length, platform: queue.platform }));
  process.exit(0);
}
const good = new Set(['SUCCESS', 'DATA_EXISTS', 'NO_DATA']);
const failed = new Set(['FAILED', 'FAILED_FATAL', 'TIMEOUT']);
let mcp;
let state;

function msg(error) {
  return String(error?.message ?? error).replace(/https?:\/\/[^\s]+/g, '[URL]').replace(/connecting to [^\s]+/ig, 'connecting to [backend]').slice(0, 800);
}

async function log(message) {
  const line = `${new Date().toISOString()} ${message}`;
  await appendFile(logFile, `${line}\n`, 'utf8');
  console.log(line);
}

async function save() {
  state.updatedAt = new Date().toISOString();
  const tmp = `${stateFile}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  for (let attempt = 0; ; attempt++) {
    try { await rename(tmp, stateFile); return; }
    catch (error) {
      if (attempt === 4 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      await delay(250);
    }
  }
}

async function lock() {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const handle = await open(lockFile, 'wx');
      await handle.writeFile(String(process.pid));
      await handle.close();
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const pid = Number(await readFile(lockFile, 'utf8'));
      if (!pid) { await delay(1000); continue; }
      try { process.kill(pid, 0); }
      catch (probe) { if (probe.code === 'ESRCH') { await unlink(lockFile); continue; } throw probe; }
      throw new Error(`Queue already running with PID ${pid}`);
    }
  }
  throw new Error('Could not acquire the local queue lock');
}

function recordFor(key) {
  return state.jobs[key] ??= { session: `jqrun-${key}-${randomUUID().slice(0, 8)}`, phase: 'new', retries: 0 };
}

async function call(action, args) {
  if (!mcp) mcp = await openJiuqian(toolCwd);
  return await mcp.call(action, args);
}

async function publish(record, type, request, idKey) {
  if (record[idKey]) return record[idKey];
  const session_id = record.session;
  const snapshot = await call('session_status', { session_id });
  const current = snapshot.tasks?.find((job) => (job.task_type ?? job.taskType) === type);
  let id = current?.task_id;
  if (!id) {
    const reply = await call('publish_task', { platform: 'jq', task_type: type, session_id, ...request });
    if (reply.session_id && reply.session_id !== session_id) throw new Error('Jiuqian returned a different session ID');
    id = reply.task_id ?? reply.existing?.task_id;
  }
  if (!id) throw new Error(`No task ID for ${type}`);
  record[idKey] = id;
  record.phase = idKey;
  await save();
  await log(`${type} ${session_id} ${id}`);
  return id;
}

async function getTerminal(record, task_id) {
  const session_id = record.session;
  let interval = 8000;
  const deadline = Date.now() + 30 * 60 * 1000;
  for (;;) {
    if (Date.now() >= deadline) throw new Error('PAUSE: wait deadline reached; resume using the saved task ID');
    const current = await call('get_task_status', { task_id, session_id });
    if (good.has(current.state) || failed.has(current.state)) {
      const result = await call('get_task_result', { task_id, session_id });
      if (!result.task_uuid && current.task_uuid) { await delay(8000); continue; }
      if (good.has(current.state)) return { ...result, state: current.state };
      const failure = new Error(result.error?.message ?? current.status_message ?? current.state);
      failure.remoteTerminal = true;
      failure.transient = /INFRA|redis|timeout|暂时|超时|连接/i.test(`${result.error?.code ?? ''} ${failure.message}`) || current.state === 'TIMEOUT';
      throw failure;
    }
    if (await stat(join(dir, 'PAUSE')).then(() => true, () => false)) throw new Error('PAUSE file present');
    await delay(interval);
    interval = Math.min(interval + 4000, 24000);
  }
}

async function reliable(record, operation) {
  for (let attempt = 0; ; attempt++) {
    try { return await operation(); }
    catch (error) {
      const reason = msg(error);
      if (/PAUSE|OAuth|not logged in|unauthorized|认证|登录/.test(reason) || attempt >= 5) throw error;
      if (error.remoteTerminal) {
        if (!error.transient || record.retries >= 2) throw error;
        record.previous ??= [];
        record.previous.push({ session: record.session, task_id: record.a ?? record.dictionary ?? record.b, error: reason });
        record.retries++;
        record.session = `${record.session.slice(0, -8)}${randomUUID().slice(0, 8)}`;
        delete record.a;
        delete record.b;
        delete record.dictionary;
        record.phase = 'new';
      } else {
        mcp?.close();
        mcp = undefined;
      }
      await save();
      await log(`Resume after ${reason}`);
      await delay(Math.min(120000, (attempt + 1) * 20000));
    }
  }
}

async function resolve(category) {

  const key = `${category.id}-lookup`;
  const record = recordFor(key);
  if (record.category) return record.category;
  const [one, two, three] = category.path;
  const leaf = three || two;
  return await reliable(record, async () => {
    await save();
    const task_id = await publish(record, platform.dictionary, { task_params: { search_name: leaf } }, 'dictionary');
    await getTerminal(record, task_id);
    const source = await call('session_data', { session_id: record.session, task_id, limit: 250 });
    const candidates = (source.datasets ?? []).filter((set) => set.dataset_key === platform.dataset).flatMap((set) => set.rows ?? []);
    const matching = candidates.filter((r) => r.status === 1 && r.out_cat === leaf && r.level === (three ? 3 : 2)
      && r.out_cat1 === one && r.out_cat2 === two && (r.out_cat3 ?? '') === three);
    if (matching.length !== 1) {
      const error = new Error(`Expected one category for ${category.path.filter(Boolean).join(' > ')}, got ${matching.length}`);
      error.remoteTerminal = true;
      throw error;
    }
    const [r] = matching;
    record.category = { rank: r.level, label: r.full_cat_path, category: r.out_cat, category1: r.out_cat1, category2: r.out_cat2, category3: r.out_cat3 ?? '', defineId: 0 };
    record.phase = 'checked';
    await save();
    return record.category;
  });
}

async function download(url, file) {
  const address = new URL(url);
  if (!address.hostname.endsWith('.aliyuncs.com')) throw new Error('Unexpected Jiuqian export host');
  address.protocol = 'https:';
  const response = await fetch(address, { redirect: 'error', signal: AbortSignal.timeout(95000) });
  if (!response.ok || !response.body) throw new Error(`Export download failed: ${response.status}`);
  const temp = `${file}.partial`;
  await pipeline(Readable.fromWeb(response.body), createWriteStream(temp));
  const fileStream = createReadStream(temp, { start: 0, end: 3 });
  const chunks = [];
  for await (const chunk of fileStream) chunks.push(chunk);
  if (!Buffer.concat(chunks).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) throw new Error('Downloaded file is not an XLSX');
  await rename(temp, file);
}

async function windowJob(category, selection, index) {
  const [start, end] = queue.windows[index];
  const key = `${category.id}-${index + 1}`;
  const record = recordFor(key);
  if (record.phase === 'complete') return;
  const label = category.path.filter(Boolean).join('_').replace(/[\\/:*?"<>|]/g, '_');
  const prefix = `${String(category.id).padStart(2, '0')}_${label}_${start}-${end}`;
  const dest = join(dir, '.validated', `${prefix}.json`);
  const workbook = join(dir, '.exports', `${prefix}.xlsx`);
  await reliable(record, async () => {
    await save();
    if (!await stat(workbook).then(() => true, () => false)) {
      const task_id = await publish(record, `${platform.prefix}-ind-v3`, { task_params: { cat_type: 'org', cate_obj: { [selection.category]: [selection] }, start_month: start, end_month: end } }, 'a');
      const collected = await getTerminal(record, task_id);
      if (collected.state !== 'NO_DATA') {
        const bid = await publish(record, `${platform.prefix}-ind-v3-pivot`, { task_id }, 'b');
        const pivot = await getTerminal(record, bid);
        const source = pivot.result?.files?.[0];
        if (source?.url) await download(source.url, workbook);
        else if (pivot.state !== 'NO_DATA') throw new Error('No Jiuqian workbook returned by the export');
      }
    }
    let verified = { rows: 0, windows: [{ start, end, month_counts: {}, rows: 0 }] };
    if (await stat(workbook).then(() => true, () => false)) {
      const payload = JSON.stringify({ books: [{ path: workbook, start, end }], dest, path: category.path, platform: platform.label });
      const result = await exec(python, ['-X', 'utf8', verify, 'verify', payload], { windowsHide: true, timeout: 180000, maxBuffer: 1024 * 1024 });
      verified = JSON.parse(result.stdout.trim());
    }
    record.phase = 'complete';
    record.window = [start, end];
    record.category = category.path;
    record.rows = verified.rows;
    record.monthCounts = verified.windows[0].month_counts;
    record.brandRows = verified.brand_rows ?? 0;
    record.brandMonths = verified.brand_months ?? {};
    record.file = verified.rows || record.brandRows ? dest : null;
    record.verifiedAt = new Date().toISOString();
    await save();
    const count = Object.values(state.jobs).filter((job) => job.phase === 'complete').length;
    await log(`Verified ${count}/${queue.categories.length * 2}: ${label} ${start}-${end}, ${record.rows} rows`);
  });
}

await lock();
try {
  state = await readFile(stateFile, 'utf8').then(JSON.parse, (error) => {
    if (error.code !== 'ENOENT') throw error;
    return { status: 'starting', total: queue.categories.length * queue.windows.length, jobs: {} };
  });
  if (state.configHash && state.configHash !== configHash) throw new Error('The queue config changed; use its original copy or a new task directory');
  state.configHash = configHash;
  await exec(python, ['-c', 'import openpyxl'], { windowsHide: true, timeout: 15000 });
  state.status = 'running';
  state.pid = process.pid;
  delete state.error;
  await mkdir(join(dir, '.exports'), { recursive: true });
  await save();
  const catalog = await call('get_catalog', { platform: 'jq', brief: true });
  for (const reference of catalog.briefing?.required_reading?.jq ?? []) {
    if (!(catalog.briefing?.refs_read ?? []).includes(reference.replace('auto-bridge://', ''))) {
      await call('read_reference', { reference });
    }
  }
  await log(`Started ${state.total} serial windows`);
  for (const category of queue.categories) {
    if (await stat(join(dir, 'PAUSE')).then(() => true, () => false)) throw new Error('PAUSE file present');
    const selection = await resolve(category);
    for (const [index] of queue.windows.entries()) {
      if (await stat(join(dir, 'PAUSE')).then(() => true, () => false)) throw new Error('PAUSE file present');
      await windowJob(category, selection, index);
    }
  }
  state.status = 'complete';
  await save();
  await log('All windows verified');
} catch (error) {
  const reason = msg(error);
  if (state) {
    state.status = 'paused';
    state.error = reason;
    await save();
  }
  await log(`Needs attention: ${reason}`);
  process.exitCode = 1;
} finally {
  mcp?.close();
  await unlink(lockFile);
}
