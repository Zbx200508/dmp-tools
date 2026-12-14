#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {root,read,write,inputs,coordination,locked} from './lib/core.mjs';
import {browser,pageFor,context} from './lib/browser.mjs';
import {startFlows,resumeFlow,pauseFlow,listFlows,getFlow,rebuildFlow} from './lib/flow-runtime.mjs';
import {prepare,execute,health} from './workflow.mjs';
import {runPortraits} from './lib/portrait-runtime.mjs';
function options(args){const o={};for(let i=0;i<args.length;i++){if(!args[i].startsWith('--'))throw Error('非法参数 '+args[i]);o[args[i].slice(2)]=!args[i+1]||args[i+1].startsWith('--')?true:args[++i];}return o;}
export async function run(command,r){
 if(command==='prepare')return prepare(r.requestFile,r.planFile);
 if(command==='execute')return execute(r.planFile,r.approval);
 if(command==='inspect')return inputs(r);
 if(command==='health'){
  const offline=r.offline===true||r.offline==='true',local=await health(r.cdpUrl,{offline});if(offline)return{...local,ready:local.offlineReady,readiness:'offline'};if(!local.offlineReady||!local.browser.connected)return{...local,ready:false};
  let b;try{b=await browser(r.cdpUrl||'http://127.0.0.1:9222');const p=await pageFor(b);return{...local,ready:true,...await context(p),node:process.version};}finally{if(b)await b.close().catch(()=>{});}
 }
 if(command==='flows')return startFlows(r);
 if(command==='portraits')return runPortraits(r);
 if(command==='resume')return resumeFlow(r);
 if(command==='pause')return pauseFlow(r);
 if(command==='list')return listFlows(r);
 if(command==='status')return getFlow(r);
 if(command==='rebuild')return rebuildFlow(r);
 throw Error('用法：dmp.mjs health | inspect | flows | resume | pause | list | rebuild --request JSON（flows/inspect 必填）；也可用 --item-id ID / --item-ids ID,ID / --input XLSX / --end-date YYYY-MM-DD / --period 30 / --output-dir DIR / --job-id ID');
}
async function main(){const [cmd,...args]=process.argv.slice(2),o=options(args);const r=o.request&&cmd!=='prepare'?await read(o.request):{};if(cmd==='prepare')r.requestFile=o.request;for(const [key,value]of Object.entries(o)){const aliases={input:'sourceFile',plan:'planFile','item-id':'itemId','item-ids':'itemIds','end-date':'endDate','status-ids':'statusIds','output-dir':'outputDir','job-id':'jobId','cdp-url':'cdpUrl','user-action-completed':'userActionCompleted','retry-failed':'retryFailed'};if(key==='request')continue;const k=aliases[key]||key;r[k]=['userActionCompleted','retryFailed'].includes(k)?value===true||value==='true':key==='period'?Number(value):key==='status-ids'?String(value).split(',').map(Number):value;}const result=await run(cmd,r);console.log(JSON.stringify(result,null,2));if(result.status&&/^(FAILED|PAUSED|COMPLETED_WITH_ERRORS)/.test(result.status))process.exitCode=2;}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(JSON.stringify({status:'FAILED',error:e.code||e.message}));process.exitCode=1;});
