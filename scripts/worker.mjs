import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {read,save,optional,jobPath,hash,now,acquire,redact} from './lib/store.mjs';
import {validatePlan} from './lib/plan.mjs';
import {Session} from './lib/session.mjs';
import * as actions from './lib/actions.mjs';
import {report} from './lib/report.mjs';
import {publishProgress} from '../progress-window/progress.mjs';
import {publicProgress} from './lib/progress.mjs';

const id=process.argv[2],dir=jobPath(id),file=path.join(dir,'status.json');
let state,session,releaseJob,releaseOnline,heartbeat;
let queue=Promise.resolve();
const update=()=>{state.updatedAt=now();const snapshot=structuredClone(state);queue=queue.then(async()=>{await save(file,snapshot);const view=publicProgress(snapshot);const statuses={starting:'queued',running:'running',paused:'paused',stopped:'needs_attention',complete:'completed',interrupted:'needs_attention',pausing:'paused'};await publishProgress({...view,id:'dmp-'+view.id,tool:'dmp',status:statuses[view.status]||'needs_attention',ownerPid:process.pid}).catch(e=>console.error('进度窗口更新失败：'+e.message));});return queue;};
try {
  releaseJob=await acquire(path.join(dir,'worker.lock'),{job:id,dir});
  state=await read(file);const plan=validatePlan(await read(path.join(dir,'plan.json')));
  if(hash(plan)!==state.planHash)throw Error('PLAN_CHANGED：冻结任务配置被改动，请新建任务');
  state.status='running';state.pid=process.pid;state.stage='启动任务';state.current='';state.error=null;state.finishedAt=null;state.counts.failed=0;await update();
  const ctx={dir,state,update,output:filename=>{if(!state.outputs.includes(filename))state.outputs.push(filename);},
    check:async()=>{if(hash(await read(path.join(dir,'plan.json')))!==state.planHash)throw Error('PLAN_CHANGED：冻结配置被改动');const control=await optional(path.join(dir,'control.json'),{});if(control.pause){const e=Error('已在安全检查点暂停，进行中的请求会先结束');e.code='PAUSED';throw e;}},
    done:async(key,label,result='success')=>{
      if(!state.units[key])state.units[key]={label,result,at:now()};
      const units=Object.values(state.units);state.counts={completed:units.length,success:units.filter(x=>x.result==='success').length,skipped:units.filter(x=>x.result==='skipped').length,failed:0};
      state.events.push({at:now(),message:label,result});state.events=state.events.slice(-80);await update();
    }};
  heartbeat=setInterval(()=>update().catch(()=>{}),2000);
  if(!['demo','report'].includes(plan.action)) {
    releaseOnline=await acquire(path.join(os.tmpdir(),'dmp-ai-cdp9222.lock'),{job:id,dir});
    state.stage='连接浏览器与核验账号';await update();session=new Session(plan.account,plan.runtime);await session.connect();
    // All remote reads/writes honor pause and the frozen snapshot.
    const api=session.api.bind(session);
    session.api=async(...args)=>{if(!(args[0]==='/api_2/crowd/'&&args[1]==='POST'))await ctx.check();if(hash(await read(path.join(dir,'plan.json')))!==state.planHash)throw Error('PLAN_CHANGED：执行配置被改动');return api(...args);};
  }
  await ctx.check();
  const run={...actions,report,delete:actions.remove}[plan.action];await run(plan,ctx,session);
  state.status='complete';state.stage='任务已完成';state.current='结果已保存并完成相应核验';state.finishedAt=now();await update();
} catch(e) {
  if(state) {
    state.status=e.code==='PAUSED'?'paused':'stopped';state.stage=e.code==='PAUSED'?'已暂停':'需要处理';
    state.error=redact(String(e.message).split('Call log:')[0]);state.finishedAt=now();
    if(e.code!=='PAUSED')state.counts.failed=1;
    await update();
  }
  console.error(redact(String(e.message).split('Call log:')[0]));process.exitCode=e.code==='PAUSED'?0:1;
} finally {
  clearInterval(heartbeat);if(session)await session.close().catch(()=>{});
  if(releaseOnline)await releaseOnline();if(releaseJob)await releaseJob();
}
