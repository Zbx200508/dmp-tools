import path from 'node:path';
import {read,write,sha,sanitize,XLSX,sheet,coordination,locked,Pause} from './core.mjs';
import {browser,pageFor,context,request} from './browser.mjs';
import {executeRequestFirst} from '../../runtime/src/commands/dmp/run.mjs';

// One durable record per compiled item/behavior. A POST whose result is unknown
// must never be repeated, even when a process was killed before saving a response.
export async function executeBuild(config,{onProgress=()=>{},services={}}={}){
 const api={browser,pageFor,context,request,locked,compile:executeRequestFirst,...services};
 const preview=await api.compile({config:config.__configFile,'dry-run':true});
 const jobs=preview.compiledJobs,checkpointFile=config.output.reportFile+'.checkpoint.json';
 const fingerprint=sha(jobs.map(j=>[j.jobId,j.crowdName,j.audience.compiledDraft.createRequestPreview]));
 let state=await read(checkpointFile).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
 if(state&&state.fingerprint!==fingerprint)throw Error('BUILD_PLAN_CHANGED');
 state??={version:1,fingerprint,scope:null,jobs:jobs.map(j=>({jobId:j.jobId,crowdName:j.crowdName,itemIds:j.audience.logicTree.children.flatMap(x=>x.itemIds||[]),behaviors:j.audience.logicTree.children.flatMap(x=>x.behaviors||[]),period:j.audience.logicTree.children[0]?.period,status:'PENDING'}))};
 const save=()=>write(checkpointFile,sanitize(state));
 const cdp=config.runtime.cdpUrl||'http://127.0.0.1:9222',dir=coordination(cdp);
 return api.locked(dir,async()=>{const b=await api.browser(cdp);try{
  const p=await api.pageFor(b),c=await api.context(p);
  if(state.scope&&state.scope!==c.scope)throw new Pause('ACCOUNT_CHANGED');
  state.scope=c.scope;state.accountLabel=c.accountLabel;await save();
  const call=(url,o={})=>api.request(p,dir,c.scope,url,o);
  const list=async()=>{
   const found=[];let pages=1;
   for(let n=1;n<=pages;n++){
    if(n>50)throw new Pause('CROWD_LIST_INCOMPLETE');
    const r=await call('/api_2/crowd/',{params:{pageSize:200,listType:7,currentPage:n}});
    if(!Array.isArray(r.data?.list))throw new Pause('CROWD_LIST_SCHEMA_CHANGED');
    const total=Number(r.data?.pager?.pageNum??1);
    if(!Number.isInteger(total)||total<1)throw new Pause('CROWD_LIST_SCHEMA_CHANGED');
    pages=total;found.push(...r.data.list);
   }
   return found;
  };
  let crowds=await list();
  for(let i=0;i<jobs.length;i++){
   const j=jobs[i],row=state.jobs[i],draft=j.audience.compiledDraft;
   if(!['PENDING','CREATING'].includes(row.status))continue;
   const existing=crowds.filter(x=>x.crowdName===j.crowdName);
   if(existing.length){
    row.status=existing.length===1?'EXISTING_UNVERIFIED':'DUPLICATE_NAME';
    row.crowdIds=existing.map(x=>String(x.crowdId??x.id??''));
    row.note='同名包已存在，保留并停止该项创建；仅凭名称无法确认参数一致。';await save();continue;
   }
   if(row.status==='CREATING'){
    row.status='CREATE_AMBIGUOUS';row.note='曾发送创建请求但没有确定回执；列表暂未找到也不重发。';await save();continue;
   }
   onProgress({phase:'coverage',index:i+1,total:jobs.length,crowdName:j.crowdName});
   try{row.coverage=await call('/api_2/analysis/coverage',{method:'POST',body:draft.coverageRequestPreview});}
   catch(e){row.error=e.code||e.message;row.businessInfo=e.businessInfo;
    if(e.code==='BUSINESS_ERROR'){row.status='COVERAGE_REJECTED';await save();continue;}
    await save();throw e;
   }
   row.status='CREATING';row.attemptedAt=new Date().toISOString();await save();
   try{
    const body={...structuredClone(draft.createRequestPreview),pageDuration:1000};
    const r=await call('/api_2/crowd/',{method:'POST',body});
    row.status='CREATED';row.response=r;row.crowdId=String(r.data?.crowdId??r.data?.id??'');
   }catch(e){
    row.error=e.code||e.message;row.businessInfo=e.businessInfo;
    if(e.code==='BUSINESS_ERROR'){
     row.status=/覆盖人数为\s*0|覆盖.*为零/.test(e.businessInfo?.message||'')?'ZERO_COVERAGE':'CREATE_REJECTED';
    }else{
     row.status='CREATING';await save();
     // Reconcile once on the next explicitly resumed execution. No second POST.
     throw e;
    }
   }
   await save();onProgress({phase:'item_done',index:i+1,total:jobs.length,crowdName:j.crowdName,status:row.status});
  }
  crowds=await list();
  for(const row of state.jobs){
   const found=crowds.filter(x=>x.crowdName===row.crowdName);
   row.listCount=found.length;
   if(row.status==='CREATED')row.verifiedByName=found.length===1;
   if(found.length===1&&!row.crowdId)row.crowdId=String(found[0].crowdId??found[0].id??'');
  }
  state.finishedAt=new Date().toISOString();await save();
  const book=XLSX.utils.book_new();sheet(book,'建包执行结果',state.jobs.map((r,i)=>({序号:i+1,商品ID:r.itemIds.join(','),行为:r.behaviors.join('+'),周期天数:r.period,人群名称:r.crowdName,状态:r.status,人群ID:r.crowdId||'',名称列表核验:r.verifiedByName??'',说明:r.businessInfo?.message||r.note||r.error||''})));
  XLSX.writeFile(book,config.output.xlsxFile);
  return{status:state.jobs.some(r=>!['CREATED','ZERO_COVERAGE'].includes(r.status))?'executed_with_issues':'executed',accountLabel:state.accountLabel,createdCount:state.jobs.filter(r=>r.status==='CREATED').length,verifiedByNameCount:state.jobs.filter(r=>r.verifiedByName).length,results:state.jobs,checkpointFile,xlsxFile:config.output.xlsxFile};
 }finally{await b.close().catch(()=>{});}});
}
