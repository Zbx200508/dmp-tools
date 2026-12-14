import fs from 'node:fs/promises';
import path from 'node:path';
import {CDP,read,optional,write,sha,locked,coordination,outputRoot,jobId,Pause} from './core.mjs';
import {browser,pageFor,context,request as api} from './browser.mjs';
import {inputs} from './input.mjs';
import {localTime,verifyBounds} from './time.mjs';
import {normalizeOptions,unitsFor,endpoint,list} from './schema.mjs';
import {exportJob} from './report.mjs';
export async function withSession(action) {
  return locked(coordination(),async()=>{
    let b;
    try {
      b=await browser(CDP); const page=await pageFor(b); const account=await context(page);
      const s={account,request:async route=>api(page,coordination(),account.scope,route.path,{params:route.params}),assert:async()=>{if((await context(page)).scope!==account.scope)throw new Pause('ACCOUNT_CHANGED');}};
      return await action(s);
    } finally { if(b) await b.close().catch(()=>{}); }
  });
}
export async function dateCheck(local,s) {
  const response=await s.request({path:'/api_2/latestDay/dateRange',params:{sceneCode:'goodsSpuCompete'}});
  const bounds=response.data;
  return {...verifyBounds(local,{minDate:bounds?.minDate,maxDate:bounds?.maxDate}),checkedAt:new Date().toISOString(),accountLabel:s.account.accountLabel,scope:s.account.scope};
}
export async function preflight(request,{session=withSession}={}) {
  const local=localTime(request); if(!local.ok||request.offline===true)return local;
  try{return await session(s=>dateCheck(local,s));}catch(e){return {...local,ok:false,status:'TIME_UNVERIFIED',reason:e.code??e.message};}
}
const persist=job=>{job.updatedAt=new Date().toISOString();return write(path.join(job.outputDir,'job.json'),job);};
export function summary(job) {
  return {jobId:job.jobId,status:job.status,error:job.error??null,accountLabel:job.accountLabel,time:job.time,bounds:job.bounds,options:job.options,products:job.records.length,duplicates:job.input.duplicates.length,counts:job.units.reduce((a,u)=>(a[u.status]=(a[u.status]??0)+1,a),{}),outputDir:job.outputDir,file:job.file,exportStatus:job.exportStatus,exportError:job.exportError};
}
export async function collect(job,s,{maxUnits=Infinity}={}) {
  if(s.account.scope!==job.scope)throw new Pause('ACCOUNT_CHANGED');
  let completed=0;
  for(const u of job.units) {
    if(u.status!=='PENDING')continue;
    if(completed>=maxUnits)throw new Pause('PAUSED_BATCH_LIMIT');
    if(await fs.access(path.join(job.outputDir,'PAUSE')).then(()=>true,()=>false))throw new Pause('PAUSED_USER');
    await s.assert();u.status='RUNNING';u.request=endpoint(u,job.time);await persist(job);
    const attempt={startedAt:new Date().toISOString()};u.attempts.push(attempt);
    try {
      const response=await s.request(u.request);
      u.rawFile='raw/'+u.key+'-'+u.attempts.length+'.json';
      await write(path.join(job.outputDir,u.rawFile),{request:u.request,scope:job.scope,capturedAt:new Date().toISOString(),response});
      u.rawSha256=sha(await fs.readFile(path.join(job.outputDir,u.rawFile)));
      const rows=list(response,u.kind);
      if(u.kind==='overview'&&rows.length&&job.options.statusIds.some(id=>!rows.some(r=>Number(r.statusId)===id)))throw new Pause('SCHEMA_CHANGED_OVERVIEW_STATE');
      u.rowCount=rows.length;u.status=rows.length?'SUCCESS':'EMPTY';u.error=null;u.capturedAt=new Date().toISOString();
      attempt.status=u.status;attempt.rawFile=u.rawFile;
    } catch(e) {
      u.error=e.code??e.message;u.status=e instanceof Pause?'PAUSED':'FAILED';attempt.status=u.status;attempt.error=u.error;
      await persist(job);
      // Systemic problems suspend the batch. Ordinary business failures can continue.
      if(e instanceof Pause && !['BUSINESS_ERROR','NETWORK','HTTP_ERROR'].includes(u.error))throw e;
      u.status='FAILED';attempt.status='FAILED';
    }
    await persist(job);completed++;
    console.log(JSON.stringify({event:'unit',jobId:job.jobId,itemId:u.itemId,kind:u.kind,direction:u.direction,status:u.status,completed:job.units.filter(x=>['SUCCESS','EMPTY','FAILED'].includes(x.status)).length,total:job.units.length}));
  }
}
async function execute(job,s,options={}) {
  job.status='RUNNING';job.error=null;await persist(job);
  try {
    await collect(job,s,options);
    job.status=job.units.some(x=>x.status==='FAILED')?'COMPLETED_WITH_ERRORS':'COMPLETED';job.finishedAt=new Date().toISOString();
  }catch(e){job.status='PAUSED';job.error=e.code??e.message;}
  await persist(job);await exportJob(job);await persist(job);return summary(job);
}
export async function start(request,{session=withSession}={}) {
  const local=localTime(request);if(!local.ok)return local;
  const parsed=await inputs(request),options=normalizeOptions(request),out=outputRoot(request);
  if(request.cdpUrl&&request.cdpUrl!==CDP)throw Error('ONLY_LOCAL_CDP_9222_SUPPORTED');
  const maxUnits=request.maxUnits==null?Infinity:Number(request.maxUnits);if(!(maxUnits>0&&Number.isInteger(maxUnits)||maxUnits===Infinity))throw Error('INVALID_MAX_UNITS');
  // No job or output directory is created before online date preflight passes.
  return session(async s=>{
    const check=await dateCheck(local,s);if(!check.ok)return check;
    const fingerprint=sha({scope:s.account.scope,records:parsed.records,time:check.time,options});
    const id=jobId(request.jobId??'asset-'+fingerprint.slice(0,20)),base=path.join(out,id);
    await fs.mkdir(out,{recursive:true});
    await fs.mkdir(base).catch(e=>{if(e.code==='EEXIST')throw Error('JOB_EXISTS：请用status或resume继续原任务');throw e;});
    const job={version:1,jobId:id,status:'QUEUED',fingerprint,scope:s.account.scope,accountLabel:s.account.accountLabel,time:check.time,bounds:check.bounds,dateCheckedAt:check.checkedAt,options,records:parsed.records,input:parsed,units:unitsFor(parsed.records,options),outputDir:base,createdAt:new Date().toISOString()};
    await write(path.join(base,'input-snapshot.json'),parsed);await persist(job);
    return locked(path.join(base,'state'),()=>execute(job,s,{maxUnits}));
  });
}
function jobPath(request){return path.join(outputRoot(request),jobId(request.jobId),'job.json');}
export async function status(request){const j=await read(jobPath(request));return {...summary(j),units:j.units};}
export async function resume(request,{session=withSession}={}) {
  const file=jobPath(request),base=path.dirname(file);
  return locked(path.join(base,'state'),async()=>{
    const j=await read(file);
    if(j.outputDir!==base)throw Error('JOB_PATH_MISMATCH');
    if(j.input.source&&sha(await fs.readFile(j.input.source.file))!==j.input.source.sha256)throw Error('INPUT_CHANGED');
    const expected=sha({scope:j.scope,records:j.records,time:j.time,options:j.options});if(expected!==j.fingerprint)throw Error('JOB_CONFIG_CHANGED');
    const retry=request.retryFailed===true;
    if(j.status.startsWith('COMPLETED')&&!retry)return summary(j);
    const local=localTime(j.time);if(!local.ok)return local;
    return session(async s=>{
      if(s.account.scope!==j.scope)throw new Pause('ACCOUNT_CHANGED');
      const check=await dateCheck(local,s);if(!check.ok)return check;
      j.bounds=check.bounds;j.dateCheckedAt=check.checkedAt;
      await fs.unlink(path.join(base,'PAUSE')).catch(e=>{if(e.code!=='ENOENT')throw e;});
      for(const u of j.units) {
        if(['PAUSED','RUNNING'].includes(u.status))u.status='PENDING';
        if(retry&&['FAILED','EMPTY'].includes(u.status)&&!u.retried){u.retried=true;u.status='PENDING';}
      }
      await persist(j);
      const maxUnits=request.maxUnits==null?Infinity:Number(request.maxUnits);if(!(maxUnits>0&&Number.isInteger(maxUnits)||maxUnits===Infinity))throw Error('INVALID_MAX_UNITS');
      return execute(j,s,{maxUnits});
    });
  });
}
export async function pause(request){const j=await read(jobPath(request));if(!j.status.startsWith('COMPLETED'))await fs.writeFile(path.join(j.outputDir,'PAUSE'),new Date().toISOString());return {...summary(j),pauseRequested:true};}
export async function rebuild(request){const file=jobPath(request);return locked(path.join(path.dirname(file),'state'),async()=>{const j=await read(file);await exportJob(j);await persist(j);return summary(j);});}
export async function listJobs(request){const out=outputRoot(request),jobs=[];for(const e of await fs.readdir(out,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e;})){if(e.isDirectory()){const j=await optional(path.join(out,e.name,'job.json'));if(j?.version===1&&j.options)jobs.push(summary(j));}}return jobs;}
