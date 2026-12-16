import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import fs from 'node:fs/promises';

const {values, positionals: ids} = parseArgs({allowPositionals:true,options:{out:{type:'string'},tags:{type:'string'},'dmp-root':{type:'string'},'dry-run':{type:'boolean'}}});
if (!ids.length || ids.some(id=>!/^\d+$/.test(id)||!Number.isSafeInteger(Number(id))) || new Set(ids).size!==ids.length || !values.out) {
  throw Error('用法：node scripts/export-crowd-portraits-by-id.mjs ID1 [ID2 ...] --out 输出目录 [--tags 114554,114555] [--dry-run]');
}
const templates = JSON.parse(await fs.readFile(new URL('./crowd-portrait-templates.json',import.meta.url),'utf8'));
const tagIds = values.tags ? values.tags.split(',').map(id=>id.trim()) : Object.keys(templates);
if (new Set(tagIds).size!==tagIds.length || tagIds.some(id=>!Object.hasOwn(templates,id))) throw Error('画像标签重复或没有已验证模板');
const dir = path.resolve(values.out);
const requestIntervalMs = 5000;
const installation = path.resolve(values['dmp-root'] || process.env.DMP_TOOLS_ROOT || fileURLToPath(new URL('../',import.meta.url)));
const relativeOutput = path.relative(installation,dir);
if (!relativeOutput || (!path.isAbsolute(relativeOutput) && relativeOutput !== '..' && !relativeOutput.startsWith('..'+path.sep))) throw Error('输出目录请放在工具源码目录之外');
const load = file => import(pathToFileURL(path.join(installation,'scripts/lib',file)).href);
const [{Session},{acquire,sharedBrowserLock,save,optional,hash},{portraitBody},{report}] = await Promise.all([
  load('session.mjs'),load('store.mjs'),load('plan.mjs'),load('report.mjs')
]);
for (const id of tagIds) {
  const probe = portraitBody(templates[id],{id:'1',crowdName:'自检',selectTagOptionSet:{operator:1},storageType:1});
  if (String(probe.crowdId)!=='1' || JSON.stringify(probe).includes('$CROWD') || (id!=='150384'&&!JSON.stringify(probe).includes('"id":1'))) throw Error('画像模板绑定校验失败 '+id);
}
if (values['dry-run']) {
  console.log(JSON.stringify({ids,tagIds,expectedRequests:ids.length*(tagIds.length+1),requestIntervalMs,dir}));
  process.exit(0);
}

const session = new Session(undefined,{portraitIntervalMs:requestIntervalMs});
const status = {status:'running',completed:0,total:ids.length*tagIds.length};
const update = () => save(path.join(dir,'progress.json'),{...status,updatedAt:new Date().toISOString()});
const release = await acquire(sharedBrowserLock,{dir,command:'portrait-export-by-id'});
const captures = [];
try {
  await session.connect();
  const memberId = session.currentAccount.memberId;
  // Freeze the account and export specification so a reused directory cannot mix tasks.
  const manifest = {version:1,memberId,shopId:session.currentAccount.shopId,ids,tagIds,templatesHash:hash(tagIds.map(id=>templates[id]))};
  const manifestFile = path.join(dir,'export-plan.json');
  const previous = await optional(manifestFile);
  if (previous && hash(previous)!==hash(manifest)) throw Error('输出目录已有不同的导出任务，请换一个输出目录');
  if (!previous) await save(manifestFile,manifest);
  await update();
  const targets = [];
  for (const id of ids) {
    const crowd = (await session.api('/api_2/crowd/'+id)).data?.crowd;
    if (String(crowd?.crowdId??crowd?.id)!==id || String(crowd.memberId)!==memberId || !crowd.crowdName || !crowd.selectTagOptionSet) throw Error('人群ID、账号或条件核验失败 '+id);
    targets.push({id,crowd});
  }
  for (const {id,crowd} of targets) {
    const file = path.join(dir,`画像-${id}.json`);
    const definition = hash(crowd.selectTagOptionSet);
    const saved = await optional(file);
    const capture = saved?.definition===definition && saved.crowdName===crowd.crowdName ? saved : {
      definition,crowdId:id,crowdName:crowd.crowdName,definitionTree:crowd.selectTagOptionSet,group:'人群画像',tagAnalysisByTagId:{}
    };
    capture.status = 'running';
    for (const tagId of tagIds) {
      status.current = `${crowd.crowdName} / ${tagId}`;
      await update();
      const body = portraitBody(templates[tagId],{...crowd,id});
      const prior = capture.tagAnalysisByTagId[tagId]?.[0];
      if (!prior?.response?.info?.ok || hash(prior.request.bodyJson)!==hash(body)) {
        const response = await session.api('/api_2/analysis/tag/'+tagId,'POST',body);
        const rows = response.data?.chartDataFull??response.data?.chartData;
        if (!Array.isArray(rows) || rows.some(row=>String(row.tagId)!==tagId)) throw Error('画像响应结构或标签不符 '+tagId);
        capture.tagAnalysisByTagId[tagId] = [{request:{bodyJson:body},response,status:rows.length?'captured':'empty',capturedAt:new Date().toISOString()}];
        await save(file,capture);
      }
      status.completed++;
      await update();
    }
    capture.status = 'complete';
    await save(file,capture);
    captures.push(capture);
  }
} catch (error) {
  status.status='stopped'; status.error=error.message; await update(); throw error;
} finally {
  await session.close().catch(()=>{});
  await release();
}

try {
  const source = path.join(dir,'画像原始数据.json');
  await save(source,{status:'complete',scope:{categoryPortrait:tagIds.includes('150384')?'最近15天购买':null},execution:{captures}});
  const commonTags = tagIds.filter(id=>id!=='150384');
  const sheets = [];
  if (commonTags.length) sheets.push({name:'用户及渠道特征',tagIds:commonTags});
  if (tagIds.includes('150384')) sheets.push({name:'类目购买偏好',tagIds:['150384']});
  const columns = captures.map(c=>({value:c.crowdId,name:captures.filter(x=>x.crowdName===c.crowdName).length>1?`${c.crowdName} (${c.crowdId})`:c.crowdName}));
  await report({report:{sources:[source],columnField:'crowdId',blockField:'group',columns,sheets}},{dir,state:{},check:async()=>{},update:async()=>{},done:async()=>{},output:()=>{}});
  status.status='complete'; delete status.current; await update();
  console.log(JSON.stringify({completed:status.completed,source,excel:path.join(dir,'portrait-summary.xlsx')}));
} catch (error) {
  status.status='stopped'; status.error=error.message; await update(); throw error;
}
