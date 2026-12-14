import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import http from 'node:http';
import {coordination,locked,inputs} from './lib/core.mjs';
import {browser as connectBrowser,pageFor,context as accountContext} from './lib/browser.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
export const runtime = path.join(root, 'runtime');
const require = createRequire(path.join(runtime, 'package.json'));
const XLSX = require('xlsx');
const catalogPath = path.join(runtime, 'catalog/tags/live-2026-06-02/hydrated-all-tags.json');
const sha = value => createHash('sha256').update(value).digest('hex');
const readJson = async p => JSON.parse((await fs.readFile(p,'utf8')).replace(/^\uFEFF/,''));
const saveJson = async (p, v) => { await fs.mkdir(path.dirname(p), {recursive:true}); await fs.writeFile(p, JSON.stringify(v,null,2)); };
const fail = m => { throw new Error(m); };
function options(argv) { const out={}; for(let i=0;i<argv.length;i++) { if(!argv[i].startsWith('--')) fail('Invalid argument: '+argv[i]); const k=argv[i].slice(2);out[k]=(argv[i+1]&&!argv[i+1].startsWith('--'))?argv[++i]:true; } return out; }
function dateValue(value) { if(!/^\d{4}-\d{2}-\d{2}$/.test(value||'')) fail('日期必须是 YYYY-MM-DD'); const d=new Date(value+'T00:00:00Z');if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==value) fail('无效日期：'+value);return d; }
export function validateTime(t, mode, now = new Date()) {
 if(!t) fail('请提供时间参数');
 if(t.type==='relative') { const days=Number(t.days);if(![7,15,30,90].includes(days)) fail('当前商品工作流仅验证了最近 7/15/30/90 天，不能静默替换时间');return {type:'relative',days}; }
 if(t.type!=='range') fail('time.type 必须为 range 或 relative');
 if(mode==='build') fail('商品圈包当前只支持最近 N 天，指定历史日期不能替换为最近 N 天');
 const begin=dateValue(t.beginDate),end=dateValue(t.endDate);
 if(begin>end) fail('开始日期不能晚于结束日期');
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 if(t.endDate>=today) fail('日期必须早于北京时间今天，平台可用日期还需在线核实');
 const days=Math.round((end-begin)/86400000)+1;
 if(days*2>180) fail('竞争态势历史分析期最长 90 天（含首尾）；还需紧邻且等长的对比期，两期合计不能超过 180 天。请先向用户说明限制并收集可执行日期');
 return {type:'range',beginDate:t.beginDate,endDate:t.endDate,days};
}
export function behaviorGroups(behaviors, logic) {
 if(!Array.isArray(behaviors)||!behaviors.length||behaviors.some(b=>typeof b!=='string'||!b.trim())) fail('请选择至少一种行为');
 const b=[...new Set(behaviors.map(b=>b.trim()))];
 const resolvedLogic = logic || 'any';
 if(b.length>1&&!['any','separate'].includes(resolvedLogic)) fail('多选只能合并或分别处理；all 交集尚未验证');
 if(logic==='all') fail('当前此入口尚未验证行为交集，不会按并集执行');
 return resolvedLogic==='separate'?b.map(x=>[x]):[b];
}
export async function inspectWorkbook(file,selectedSheets) {
 const buffer=await fs.readFile(file),book=XLSX.read(buffer,{type:'buffer'}),sheets=[],seenIds=new Set();
 for(const name of book.SheetNames) {
  const rows=XLSX.utils.sheet_to_json(book.Sheets[name],{header:1,raw:true,defval:'',blankrows:true,range:0});
  let header=-1,idCol=-1;
  for(let i=0;i<rows.length;i++){const j=rows[i].findIndex(x=>['item_id','itemid','商品id','宝贝id','货品id'].includes(String(x).replace(/\s/g,'').toLowerCase()));if(j>=0){header=i;idCol=j;break;}}
  if(header<0){sheets.push({name,eligible:false,itemCount:0});continue;}
  const active=!Array.isArray(selectedSheets)||selectedSheets.includes(name);
  const names=rows[header].map(x=>String(x).trim());
  const nameCol=names.findIndex(x=>['商品名称','商品名','货品名称','宝贝名称','product_name','title'].includes(x));
  const records=[],seen=active?seenIds:new Set(),duplicates=[];
  for(let i=header+1;i<rows.length;i++) {
   const id=String(rows[i][idCol]??'').trim(); if(!id)continue;
   if(!/^\d{8,20}$/.test(id)) fail('表单 '+name+' 第 '+(i+1)+' 行商品 ID 非完整数字，请用文本格式保存');
   const cell=book.Sheets[name][XLSX.utils.encode_cell({r:i,c:idCol})];
   if(cell?.t==='n'&&!Number.isSafeInteger(cell.v))fail('商品 ID 超过 Excel 安全整数范围，请提供原始文本 ID');
   if(seen.has(id)){duplicates.push(id);continue;} seen.add(id);
   const record={item_id:id,商品名称:nameCol>=0?String(rows[i][nameCol]??''):''};
   for(const k of ['shop_id','competitor_shop_id']) {const c=names.indexOf(k);if(c>=0)record[k]=String(rows[i][c]??'');}
   records.push(record);
  }
  sheets.push({name,eligible:true,itemCount:records.length,duplicates,records});
 }
 return {sourceFile:path.resolve(file),sourceSha256:sha(buffer),sheets};
}
function safeName(s) { return String(s).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/,'').slice(0,64)||'sheet'; }
async function childCli(args, {timeoutMs=0}={}) {
 return new Promise((resolve,reject)=>{const p=spawn(process.execPath,[path.join(root,'scripts/task.mjs'),...args],{cwd:runtime,windowsHide:true,env:{...process.env,LLM_API_KEY:'',LLM_MODEL:'',LLM_BASE_URL:''}});let stdout='',stderr='',timedOut=false;const timer=timeoutMs?setTimeout(()=>{timedOut=true;p.kill();},timeoutMs):null;p.stdout.on('data',b=>stdout+=b);p.stderr.on('data',b=>{stderr+=b;process.stderr.write(b);});p.on('error',e=>{if(timer)clearTimeout(timer);reject(e);});p.on('close',code=>{if(timer)clearTimeout(timer);if(timedOut)return reject(new Error('DMP_COMMAND_TIMEOUT'));code===0?resolve({stdout,stderr}):reject(new Error('DMP_COMMAND_FAILED'));});});
}
export async function prepare(requestFile,planFile) {
 const request=await readJson(requestFile);request.mode=request.mode||'competitive';if(!['competitive','build'].includes(request.mode))fail('mode 必须为 competitive 或 build；其他原功能请使用 legacy 入口');
 if(request.mode==='competitive') {
  if(request.behaviors===undefined)request.behaviors=['购买'];
  if(!Array.isArray(request.behaviors)||request.behaviors.length!==1||request.behaviors[0]!=='购买')fail('竞争态势客群分析行为固定为购买，不接受其他行为');
 }
 if((request.sourceFile&&!path.isAbsolute(request.sourceFile))||!path.isAbsolute(request.outputDir||''))fail('sourceFile 和 outputDir 需使用绝对路径');
 const outputDir=path.resolve(request.outputDir),outputRelative=path.relative(root,outputDir);if(outputRelative===''||(!path.isAbsolute(outputRelative)&&outputRelative!=='..'&&!outputRelative.startsWith('..'+path.sep)))fail('请将任务输出放在 skill 文件夹之外，以便安全分发');
 if(!/^[A-Za-z0-9_-]{1,64}$/.test(request.jobId||''))fail('请指定唯一 jobId（字母、数字、下划线或短横线）');
 const time=validateTime(request.time,request.mode),groups=behaviorGroups(request.behaviors,request.behaviorLogic);
 await fs.mkdir(outputDir,{recursive:true});
 const workDir=path.join(outputDir,'dmp-'+request.jobId);await fs.mkdir(workDir,{recursive:false});
 const tags=await readJson(catalogPath),tag=tags.find(t=>String(t.tagId)==='283736');if(!tag)fail('同行宝贝标签目录缺失');
 const available=request.mode==='build'?(tag.behaviorOptions||[]).map(b=>b.label):['搜索','浏览','收藏','加购','购买'];
 for(const b of groups.flat())if(!available.includes(b))fail('此模块未验证行为：'+b+'，不能套用其他模块编码');
 const workbook=request.sourceFile?await inspectWorkbook(request.sourceFile,request.sheets):{sourceFile:null,sourceSha256:null,sheets:[{name:'直接输入',eligible:true,itemCount:0,duplicates:[],records:[]}]};
 if(!request.sourceFile){const parsed=await inputs(request);workbook.sheets[0].records=parsed.records.map(r=>({item_id:r.itemId,商品名称:r.productName||''}));workbook.sheets[0].itemCount=parsed.records.length;}
 const selected=request.sheets===undefined||request.sheets==='all'?workbook.sheets.filter(s=>s.eligible&&s.itemCount>0).map(s=>s.name):request.sheets;
 if(!Array.isArray(selected)||!selected.length)fail('请指定 sheets 名称数组或 all；不默认取第一个表单');
 const warnings=[];
 for(const s of workbook.sheets)if(s.duplicates?.length)warnings.push('表单 '+s.name+' 重复 ID 已按所选表单首次出现去重：'+s.duplicates.join(','));
 if(request.mode==='competitive')warnings.push('行为只筛选客群，不改写核心、经营、推广等六类指标的统计口径。');
 if(time.type==='range')warnings.push('平台可用日期边界需在线核实；不会将历史月份替换为最近 N 天。');
 if(request.mode==='competitive'&&request.includeAudienceCharts!==false) {
  warnings.push('客群画像时间需逐项核对请求，不得标为已确认的业务分析周期；结果单独交付，JSON保留。');
 }
 const tasks=[];
 for(let sheetIndex=0;sheetIndex<selected.length;sheetIndex++) {
  const name=selected[sheetIndex],sheet=workbook.sheets.find(s=>s.name===name);
  if(!sheet?.eligible||!sheet.itemCount)fail('表单不存在、没有商品 ID 列或没有有效商品：'+name);
  const normalized=path.join(workDir,'input-'+(sheetIndex+1)+'.xlsx');const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet(sheet.records),'items');XLSX.writeFile(book,normalized);
  for(let groupIndex=0;groupIndex<groups.length;groupIndex++) {
   const behavior=groups[groupIndex],suffix=(sheetIndex+1)+'-'+safeName(name)+(groups.length>1?'-'+behavior.join('+'):'');
   const base=path.join(workDir,suffix),configFile=base+'.config.json';
   const config={sourceFile:normalized,sheetName:'items',catalogFile:catalogPath,scenarioKey:'competitor_item',searchKeyword:'同行',tagName:'同行宝贝行为人群',period:'最近'+time.days+'天',crowdNamePrefix:'dmp_'+request.jobId+'_'+(sheetIndex+1),behaviorPresets:[{name:behavior.join('+'),behaviors:behavior}],build:{enabled:request.mode==='build'},capture:{enabled:request.mode==='competitive',selectionFromSource:true,sheetName:'items',behaviors:behavior,includeAudienceCharts:request.includeAudienceCharts!==false,...(time.type==='range'?{dateRange:{beginDate:time.beginDate,endDate:time.endDate}}:{})},output:{reportFile:base+'.json',xlsxFile:base+'.xlsx'},runtime:{mode:'request_first',verifyListPage:true,skipExisting:true,cdpUrl:request.cdpUrl||'http://127.0.0.1:9222'}};
   await saveJson(configFile,config);const args=[request.mode==='build'?'run':'competitive','--config',configFile];
   const preview=await childCli([...args,'--dry-run']);await fs.writeFile(base+'.preview.json',preview.stdout);
   await fs.rename(config.output.reportFile,base+'.dry-run.json');
   tasks.push({sheet:name,behaviors:behavior,itemCount:sheet.itemCount,configFile,configSha256:sha(await fs.readFile(configFile)),normalized,normalizedSha256:sha(await fs.readFile(normalized)),args,reportFile:config.output.reportFile,xlsxFile:config.output.xlsxFile});
  }
 }
 const plan={version:1,mode:request.mode,sourceFile:workbook.sourceFile,sourceSha256:workbook.sourceSha256,time,behaviors:request.behaviors,behaviorLogic:request.behaviorLogic||'any',includeAudienceCharts:request.includeAudienceCharts!==false,workDir,warnings,tasks};
 const approvalDigest=sha(JSON.stringify(plan));plan.approvalDigest=approvalDigest;await saveJson(planFile,plan);
 return {planFile:path.resolve(planFile),approvalDigest,mode:plan.mode,time,warnings,tasks:tasks.map(({sheet,behaviors,itemCount,configFile})=>({sheet,behaviors,itemCount,configFile}))};
}
async function checkPlan(planFile,approval) {
 const plan=await readJson(planFile),{approvalDigest,...body}=plan;
 if(sha(JSON.stringify(body))!==approvalDigest)fail('计划文件发生变化，请重新预览和确认');
 if(approval!==approvalDigest)fail('计划摘要不匹配；请使用与用户所给参数一致的最新计划摘要进行内部校验');
 if(plan.sourceFile&&sha(await fs.readFile(plan.sourceFile))!==plan.sourceSha256)fail('用户 Excel 已变化，请重新生成并确认计划');
 for(const t of plan.tasks) {if(sha(await fs.readFile(t.configFile))!==t.configSha256||sha(await fs.readFile(t.normalized))!==t.normalizedSha256)fail('配置或规范化 Excel 已变化，请重新生成计划');}
 return plan;
}
export async function health(cdpUrl='http://127.0.0.1:9222',{offline=false}={}) {
 coordination(cdpUrl);
 const dependencies={};for(const n of ['playwright-core','xlsx','@larksuiteoapi/node-sdk','pm2']) {try{require.resolve(n);dependencies[n]=true;}catch{dependencies[n]=false;}}
 dependencies['@larksuite/cli']=await fs.access(path.join(runtime,'node_modules/@larksuite/cli/package.json')).then(()=>true,()=>false);
 const catalog=await fs.access(catalogPath).then(()=>true,()=>false),offlineReady=Object.values(dependencies).every(Boolean)&&catalog;
 if(offline)return{node:process.version,runtime,dependencies,catalog,browser:{connected:false,login:'not_checked',note:'离线检查未连接浏览器或达摩盘。'},offlineReady,onlineVerified:false};
 let browser={connected:false,login:'unknown'};
 try {const version=await new Promise((resolve,reject)=>{const req=http.get(cdpUrl+'/json/version',{timeout:2500,agent:false},res=>{let data='';res.on('data',b=>data+=b);res.on('end',()=>{try{resolve(JSON.parse(data));}catch(e){reject(e);}});});req.on('timeout',()=>req.destroy(new Error('CDP timeout')));req.on('error',reject);});browser={connected:Boolean(version.webSocketDebuggerUrl),login:'not_checked',note:'CDP 可连接不等于已登录；执行前检查达摩盘页面和账号。'};}catch {browser.note='启动独立调试 Chrome 并由用户登录达摩盘；未尝试登录或修改网络设置。';}
 return {node:process.version,runtime,dependencies,catalog,browser,offlineReady,onlineVerified:false};
}
async function executeUnlocked(planFile,approval) {
 const plan=await checkPlan(planFile,approval),lock=path.join(plan.workDir,'execution.lock'),receiptFile=path.join(plan.workDir,'receipt.json');
 const captureOnly=plan.mode==='competitive'&&plan.tasks.length>0&&await Promise.all(plan.tasks.map(async t=>{const c=await readJson(t.configFile);return c.build?.enabled===false&&c.capture?.enabled===true;})).then(xs=>xs.every(Boolean));
 let receipt;
 try{const handle=await fs.open(lock,'wx');await handle.close();receipt={startedAt:new Date().toISOString(),approvalDigest:approval,tasks:[],status:'running'};await saveJson(receiptFile,receipt);}
 catch(e){if(e.code!=='EEXIST')throw e;receipt=await readJson(receiptFile).catch(()=>null);if(!receipt||receipt.approvalDigest!==approval)fail('此计划执行记录无法校验，请核对 receipt.json');if(receipt.status==='finished')return receipt;if(!captureOnly&&plan.mode!=='build')fail('此计划不支持恢复');receipt.resumedAt=new Date().toISOString();receipt.status='running';await saveJson(receiptFile,receipt);}
 try {const initialConfig=await readJson(plan.tasks[0].configFile);const h=await health(initialConfig.runtime.cdpUrl);if(!h.offlineReady||!h.browser.connected)fail('依赖或 CDP 未就绪，请先运行 health 并启动、登录达摩盘');
  for(const t of plan.tasks) {
   const existing=receipt.tasks.find(x=>x.configFile===t.configFile);if(existing?.status==='returned')continue;
   const config=await readJson(t.configFile),browser=await connectBrowser(config.runtime.cdpUrl);
   try{const current=await accountContext(await pageFor(browser));if(receipt.scope&&receipt.scope!==current.scope)fail('ACCOUNT_CHANGED');receipt.scope=current.scope;receipt.accountLabel=current.accountLabel;}finally{await browser.close();}
   const taskReceipt=existing||{configFile:t.configFile,sheet:t.sheet,behaviors:t.behaviors,reportFile:t.reportFile,xlsxFile:t.xlsxFile};Object.assign(taskReceipt,{status:'running',startedAt:new Date().toISOString()});if(!existing)receipt.tasks.push(taskReceipt);await saveJson(receiptFile,receipt);
   process.stderr.write('开始 '+t.sheet+' / '+t.behaviors.join('+')+'\n');const out=await childCli(t.args,{timeoutMs:0});await fs.writeFile(t.reportFile+'.stdout.txt',out.stdout);Object.assign(taskReceipt,{status:'returned',finishedAt:new Date().toISOString()});await saveJson(receiptFile,receipt);
  }
  receipt.status='finished';delete receipt.error;return receipt;
 }catch(error){receipt.status='failed';receipt.error=error.message;throw error;}finally{receipt.endedAt=new Date().toISOString();await saveJson(receiptFile,receipt);}
}
export async function execute(planFile,approval){const plan=await checkPlan(planFile,approval);if(plan.mode==='build')return executeUnlocked(planFile,approval);const config=await readJson(plan.tasks[0].configFile);return locked(coordination(config.runtime.cdpUrl),()=>executeUnlocked(planFile,approval));}
async function main() { const [command,...rest]=process.argv.slice(2),o=options(rest);let result;
 if(command==='inspect')result=await inspectWorkbook(o.input);
 else if(command==='prepare')result=await prepare(o.request,o.plan);
 else if(command==='health')result=await health(o['cdp-url'],{offline:o.offline===true||o.offline==='true'});
 else if(command==='execute')result=await execute(o.plan,o.approval);
 else fail('Usage: workflow.mjs inspect --input FILE | prepare --request JSON --plan JSON | health | execute --plan JSON --approval DIGEST');
 console.log(JSON.stringify(result,null,2));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});
