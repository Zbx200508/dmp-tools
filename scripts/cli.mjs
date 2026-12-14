#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {root,read,save,optional,hash,now,jobPath,alive,delay,acquire} from './lib/store.mjs';
import {validatePlan} from './lib/plan.mjs';
import {openProgressWindow} from '../progress-window/launch.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const argv=process.argv.slice(2),command=argv[0];
const flag=name=>argv.includes('--'+name);
const value=name=>{const n=argv.indexOf('--'+name);return n<0?undefined:argv[n+1];};
const print=x=>console.log(JSON.stringify(x,null,2));
async function detach(script,args=[],logName='service.log'){
  await fs.mkdir(root,{recursive:true});const fd=await fs.open(logName.includes(path.sep)?logName:path.join(root,logName),'a');
  try{const child=spawn(process.execPath,[path.join(here,script),...args],{detached:true,windowsHide:true,stdio:['ignore',fd.fd,fd.fd],env:{...process.env,DMP_WORKSPACE:root}});await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});child.unref();return child.pid;}
  finally{await fd.close();}
}
async function monitor(){
  return {kind:'native',...await openProgressWindow()};
}
async function openUrl(url){
  if(process.platform==='win32'){
    const child=spawn('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(here,'open-progress.ps1'),'-Url',url],{windowsHide:true,stdio:'ignore'});
    await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('浏览器未打开，请使用返回的URL')));});
  }else{const child=spawn(process.platform==='darwin'?'open':'xdg-open',[url],{stdio:'ignore',detached:true});child.on('error',()=>{});child.unref();}
}
async function maybeOpen(url){if(!flag('open'))return{};try{await openUrl(url);return{windowOpened:true};}catch(e){return{windowOpened:false,windowMessage:e.message};}}
async function readiness(online=false){
  const stamp=await optional(path.join(root,'installation.json'));
  if(!stamp?.ready||stamp.packageHash!==hash(await read(path.join(here,'../package.json'))))throw Error('先运行安装脚本，或node scripts/cli.mjs doctor --install；当前环境尚未完成安装验收。');
  if(online&&!stamp.chrome)throw Error('安装验收未发现Chrome，安装后重新运行doctor --install。');
}
async function doctor(){
  const checks={node:Number(process.versions.node.split('.')[0])>=22,dependencies:{},workspace:root,chrome:null,cdp:false};
  for(const name of ['playwright-core','exceljs']){try{await import(name);checks.dependencies[name]=true;}catch{checks.dependencies[name]=false;}}
  const candidates=[process.env.DMP_CHROME_PATH,...(process.platform==='win32'?[path.join(process.env.ProgramFiles||'','Google/Chrome/Application/chrome.exe'),path.join(process.env['ProgramFiles(x86)']||'','Google/Chrome/Application/chrome.exe'),path.join(process.env.LOCALAPPDATA||'','Google/Chrome/Application/chrome.exe')]:process.platform==='darwin'?['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']:['/usr/bin/google-chrome','/usr/bin/google-chrome-stable'])].filter(Boolean);
  for(const candidate of candidates){try{await fs.access(candidate);checks.chrome=candidate;break;}catch{}}
  try{const r=await fetch('http://127.0.0.1:9222/json/version',{signal:AbortSignal.timeout(2000)});checks.cdp=r.ok;}catch{}
  let ready=checks.node&&Object.values(checks.dependencies).every(Boolean)&&!!checks.chrome;
  if(flag('install')&&ready){
    const files=(await fs.readdir(path.join(here,'../tests'))).filter(n=>n.endsWith('.test.mjs')).map(n=>path.join(here,'../tests',n));
    const result=await new Promise((resolve,reject)=>{const child=spawn(process.execPath,['--test',...files],{windowsHide:true,stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);child.once('error',reject);child.once('exit',code=>resolve({passed:code===0,output:output.slice(-6000)}));});
    checks.offlineAcceptance=result;ready=result.passed;
  }
  if(flag('install')){await fs.mkdir(root,{recursive:true});await save(path.join(root,'installation.json'),{ready,chrome:checks.chrome,packageHash:hash(await read(path.join(here,'../package.json'))),checkedAt:now(),node:process.version});}
  print({ready,...checks,note:'安装验收不要求登录。CDP=false可以；在线任务前再启动Chrome并登录。'});
  if(!ready)process.exitCode=1;
}
function totalOf(p){if(p.action==='demo')return 12;if(p.action==='portraits')return p.items.length*p.tags.length;if(['create','delete'].includes(p.action))return p.items.length;if(p.action==='discover')return 1;return p.report.blocks?p.report.blocks.length*p.report.sheets.length:null;}
async function start(plan){
  validatePlan(plan);await readiness(!['demo','report'].includes(plan.action));
  const id=Date.now()+'-'+Math.random().toString(36).slice(2,8),dir=jobPath(id);await fs.mkdir(dir,{recursive:true});
  await save(path.join(dir,'plan.json'),plan);
  await save(path.join(dir,'status.json'),{id,title:plan.title,action:plan.action,demo:plan.action==='demo',account:plan.account?.label||'离线任务',status:'starting',stage:'等待后台启动',current:'',pid:null,startedAt:now(),updatedAt:now(),planHash:hash(plan),total:totalOf(plan),counts:{completed:0,success:0,skipped:0,failed:0},units:{},events:[],outputs:[]});
  const pid=await detach('worker.mjs',[id],path.join(dir,'worker.log'));
  let window={};if(flag('open')){try{window=await monitor();}catch(e){window={windowMessage:e.message};}}
  print({id,pid,workspace:dir,...window});
}
async function run(){
  if(command==='doctor')return doctor();
  if(command==='validate'){print({valid:!!validatePlan(await read(path.resolve(value('plan'))))});return;}
  if(command==='catalog-search'){
    const source=path.resolve(value('source')),query=value('query');if(!query?.trim())throw Error('需要--query关键词');
    const data=await read(source),matches=new Map();
    const walk=(x,at='$')=>{if(!x||typeof x!=='object')return;const name=x.tagName??x.name;const id=x.tagId??x.id;if(typeof name==='string'&&name.toLowerCase().includes(query.toLowerCase())&&/^\d+$/.test(String(id)))matches.set(String(id)+'|'+name,{id:String(id),name,sourcePath:at});for(const[k,v]of Object.entries(x))if(v&&typeof v==='object')walk(v,at+'.'+k);};
    walk(data);print({query,source,candidates:[...matches.values()],note:'仅供定位候选，必须在当前账号读取详情核验。'});return;
  }
  if(command==='monitor'){print(await monitor());return;}
  if(command==='monitor-stop'){
    print({message:'直接关闭原生进度窗口即可，后台任务继续运行。'});return;
  }
  if(command==='demo')return start({version:1,title:'首次使用 · 后台进度演示',action:'demo',resolution:{userIntent:'查看本地进度窗口，不访问达摩盘'},demoDelayMs:700});
  if(command==='start')return start(await read(path.resolve(value('plan'))));
  if(command==='session'){
    await readiness(true);const release=await acquire(path.join(os.tmpdir(),'dmp-ai-cdp9222.lock'),{command:'session'});
    const {Session}=await import('./lib/session.mjs');const session=new Session(undefined,{entryUrl:value('entry-url')});
    try{await session.connect();print({account:session.currentAccount,note:'由AI结合页面显示店铺全名填写label；用户不需要提供memberId/shopId。'});}finally{await session.close();await release();}return;
  }
  if(['status','pause','resume','recover-lock'].includes(command)){
    const id=value('job'),dir=jobPath(id),file=path.join(dir,'status.json'),s=await read(file);
    if(command==='status'){if(['running','starting','pausing'].includes(s.status)&&((s.pid&&!alive(s.pid))||(!s.pid&&Date.now()-Date.parse(s.startedAt)>20000))){s.status='interrupted';s.error='后台进程未启动或已退出；请检查worker.log和回执后恢复';}print(s);return;}
    if(command==='pause'){await save(path.join(dir,'control.json'),{pause:true,at:now()});print({id,message:'已请求暂停；当前请求结束后在检查点停止。'});return;}
    if(command==='recover-lock'){
      for(const lockfile of [path.join(dir,'worker.lock'),path.join(os.tmpdir(),'dmp-ai-cdp9222.lock')]){const lock=await optional(lockfile);if(!lock)continue;if(lock.dir!==dir||alive(lock.pid))throw Error('锁属于其他任务或进程仍在运行，不能清理');await fs.unlink(lockfile);}print({id,message:'已清理本任务的失效锁；回执保留，模糊写操作不会自动重发'});return;
    }
    if(alive(s.pid)||await optional(path.join(dir,'worker.lock')))throw Error('原任务仍在运行或存在锁；先检查，不重复启动');
    if(s.status==='complete')throw Error('任务已完成，不需要恢复');
    const p=validatePlan(await read(path.join(dir,'plan.json')));if(hash(p)!==s.planHash)throw Error('冻结配置已改变');await readiness(!['demo','report'].includes(p.action));
    await save(path.join(dir,'control.json'),{pause:false});const pid=await detach('worker.mjs',[id],path.join(dir,'worker.log'));print({id,pid,...(flag('open')?await monitor():{})});return;
  }
  throw Error('命令：doctor [--install] | session | validate --plan FILE | start --plan FILE [--open] | status/pause/resume/recover-lock --job ID | demo [--open] | monitor [--open] | monitor-stop');
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
