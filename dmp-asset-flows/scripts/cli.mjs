#!/usr/bin/env node
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {localTime} from './lib/time.mjs';
import {read} from './lib/core.mjs';
const flags = {'request':'requestFile','input':'sourceFile','item-id':'itemId','item-ids':'itemIds','begin-date':'beginDate','end-date':'endDate','period':'period','status-ids':'statusIds','datasets':'datasets','sheets':'sheets','output-dir':'outputDir','job-id':'jobId','offline':'offline','retry-failed':'retryFailed','max-units':'maxUnits'};
export function options(args) {
  const r={};
  for(let i=0;i<args.length;i++) {
    const name=args[i].replace(/^--/,'');if(!args[i].startsWith('--')||!flags[name])throw Error('UNKNOWN_OPTION:'+args[i]);
    const boolean=['offline','retry-failed'].includes(name),value=!args[i+1]||args[i+1].startsWith('--')?true:args[++i];
    if(value===true&&!boolean)throw Error('OPTION_VALUE_REQUIRED:'+name);
    if(boolean&&!['true','false',true,false].includes(value))throw Error('BOOLEAN_REQUIRED:'+name);
    r[flags[name]]=boolean?value===true||value==='true':['period','max-units'].includes(name)?Number(value):['status-ids','datasets','sheets'].includes(name)?String(value).split(',').map(v=>name==='status-ids'?Number(v):v):value;
  }
  return r;
}
export async function health(offline=false) {
  const dependencies={};for(const m of ['playwright-core','xlsx']){try{await import(m);dependencies[m]=true;}catch{dependencies[m]=false;}}
  const offlineReady=Object.values(dependencies).every(Boolean)&&Number(process.versions.node.split('.')[0])>=22;
  if(offline||!offlineReady)return {node:process.version,dependencies,offlineReady,ready:offlineReady,mode:'offline'};
  const {withSession}=await import('./lib/runtime.mjs');
  try{return await withSession(async s=>({node:process.version,dependencies,offlineReady,ready:true,mode:'online',...s.account}));}catch(e){return {node:process.version,dependencies,offlineReady,ready:false,error:e.code??e.message};}
}
export async function run(command,request) {
  const allowed=new Set(['sourceFile','itemId','itemIds','beginDate','endDate','period','statusIds','datasets','sheets','outputDir','jobId','offline','retryFailed','maxUnits','cdpUrl']);
  for(const k of Object.keys(request))if(!allowed.has(k))throw Error('UNKNOWN_REQUEST_FIELD:'+k);
  if(request.offline===true&&!['health','preflight'].includes(command))throw Error('OFFLINE_SUPPORTED_ONLY_FOR_HEALTH_OR_PREFLIGHT');
  if(command==='health')return health(request.offline===true);
  if(['preflight','flows'].includes(command)) {
    const local=localTime(request);if(!local.ok)return local;
    if(command==='preflight'&&request.offline===true)return local;
  }
  const runtime=await import('./lib/runtime.mjs');
  const commands={preflight:runtime.preflight,flows:runtime.start,status:runtime.status,resume:runtime.resume,pause:runtime.pause,rebuild:runtime.rebuild,list:runtime.listJobs};
  if(command==='inspect'){const {inputs}=await import('./lib/input.mjs');return inputs(request);}
  if(!commands[command])throw Error('UNKNOWN_COMMAND:'+command);
  return commands[command](request);
}
export async function main(args=process.argv.slice(2)) {
  const [command,...rest]=args;
  if(!command||command==='help'||command==='--help')return {usage:'node scripts/cli.mjs health|inspect|preflight|flows|status|resume|pause|rebuild|list --request ABSOLUTE_JSON',time:'--begin-date YYYY-MM-DD --end-date YYYY-MM-DD OR --end-date YYYY-MM-DD|today|latest --period 1|3|7|15|30',input:'--input ABSOLUTE_XLSX OR --item-ids ID,ID',management:'--job-id ID --output-dir ORIGINAL_OUTPUT_ROOT',options:'--datasets overview,channels,peers --status-ids 0 --max-units N --retry-failed true'};
  const parsed=options(rest),request=parsed.requestFile?await read(parsed.requestFile):{};delete parsed.requestFile;
  Object.assign(request,parsed);
  return run(command,request);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then(result=>{console.log(JSON.stringify(result,null,2));if(result.ok===false||result.ready===false||['PAUSED','COMPLETED_WITH_ERRORS'].includes(result.status)||result.exportStatus==='FAILED')process.exitCode=2;}).catch(e=>{console.error(JSON.stringify({status:'FAILED',error:e.code??e.message}));process.exitCode=1;});
}
