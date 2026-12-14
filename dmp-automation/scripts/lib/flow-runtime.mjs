import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {root,XLSX,read,write,sha,today,shift,date,inputs,coordination,locked,Pause,sheet} from './core.mjs';
import {browser,pageFor,context,request,rows} from './browser.mjs';

const labels={0:'资产总体',8001:'V1浅种草资产',8002:'V2深种草资产',8003:'I首购资产',8004:'E复购资产'};
const fields={id:'同行商品ID',name:'同行商品名称',viewUv:'资产总体',v1Uv:'V1浅种草资产',v2Uv:'V2深种草资产',iUv:'I首购资产',eUv:'E复购资产',reservePrice:'页面价格（元）',onlineDays:'上架天数',detailUrl:'商品链接',pictUrl:'图片链接',inflowUv:'流入资产人数',outflowUv:'流出资产人数',channelName:'渠道'};
const outputRoot=r=>{const out=path.resolve(r.outputDir||path.join(r.sourceFile?path.dirname(path.resolve(r.sourceFile)):process.cwd(),'DMP拉数结果')),rel=path.relative(root,out);if(rel===''||(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)))throw Error('任务输出必须放在 skill 文件夹之外');return out;};
const jobIdValue=id=>{if(typeof id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id))throw Error('INVALID_JOB_ID');return id;};
const jobFile=r=>path.join(outputRoot(r),jobIdValue(r.jobId),'job.json');
async function persist(job){job.updatedAt=new Date().toISOString();await write(path.join(job.outputDir,'job.json'),job);}
function counts(job){return Object.fromEntries([...new Set(job.units.map(u=>u.status))].map(s=>[s,job.units.filter(u=>u.status===s).length]));}
function isFinal(job){return job.units.every(u=>['SUCCESS','EMPTY','ITEM_NOT_FOUND','FAILED'].includes(u.status));}
function summary(job){return{jobId:job.jobId,status:job.status,error:job.error||null,accountLabel:job.accountLabel,request:job.request,counts:counts(job),file:job.file,outputDir:job.outputDir,exportStatus:job.exportStatus,updatedAt:job.updatedAt};}
function normalize(r,records){
 const end=date(r.endDate);if(end>today())throw Error('截止日期不能晚于北京时间今天');
 const period=Number(r.period??30);if(![1,3,7,15,30].includes(period))throw Error('period 仅支持 1/3/7/15/30 天');
 const statusIds=[...new Set(r.statusIds??[0])].map(Number);if(!statusIds.length||statusIds.some(x=>!(x in labels)))throw Error('INVALID_STATUS_IDS');
 if(records.length*2*statusIds.length>200)throw Error('单任务最多 200 条明细请求，请拆分商品或资产筛选');
 return{endDate:end,beginDate:shift(end,-period+1),period,statusIds,itemIds:records.map(x=>x.itemId)};
}
async function exportResult(job){
 const book=XLSX.utils.book_new(),byId=new Map(job.records.map(r=>[r.itemId,r]));
 sheet(book,'执行结果',job.units.map(u=>({分析商品ID:u.itemId,商品名称:byId.get(u.itemId)?.productName||u.sourceItemName||'',方向:u.direction===1?'流入':'流出',资产筛选:labels[u.statusId],状态:u.status,明细条数:u.rows,使用缓存:u.cached??false,说明:u.message||u.error||''})),['分析商品ID','商品名称','方向','资产筛选','状态','明细条数','使用缓存','说明']);
 for(const itemId of job.request.itemIds)for(const direction of [1,2]){
  const units=job.units.filter(u=>u.itemId===itemId&&u.direction===direction),rowsOut=units.flatMap(u=>(u.data||[]).map((row,index)=>({分析商品ID:itemId,分析商品名称:byId.get(itemId)?.productName||u.sourceItemName||'',开始日期:job.request.beginDate,截止日期:job.request.endDate,周期天数:job.request.period,资产筛选:labels[u.statusId],方向:direction===1?'流入':'流出',排名:index+1,...Object.fromEntries(Object.entries(row).map(([k,v])=>[fields[k]||k,v]))})));
  sheet(book,itemId+(direction===1?'+流入明细':'+流出明细'),rowsOut.length?rowsOut:[{分析商品ID:itemId,说明:units.map(u=>u.status+(u.message?'：'+u.message:'')).join('；')}]);
 }
 const dynamic=[...new Set(job.units.flatMap(u=>(u.data||[]).flatMap(Object.keys)))];
 sheet(book,'字段说明',[{字段:'数据范围',说明:'保留接口实际返回的全部列表行和字段并集；不假设固定行数。原始 JSON 保留接口字段名。'},{字段:'资产筛选',说明:'各资产状态为独立排名列表，不能直接相加。流向接口无购买行为筛选。'},{字段:'未找到',说明:'表示当前账号店铺货品搜索没有精确匹配，不表示该商品在全平台不存在。'},{字段:'EMPTY',说明:'接口成功返回空列表，区别于请求失败。'},...dynamic.map(k=>({字段:k,说明:fields[k]||'达摩盘原始字段，未擅自解释'}))],['字段','说明']);
 const tmp=path.join(job.outputDir,'export-'+randomUUID()+'.xlsx');
 try{XLSX.writeFile(book,tmp);await fs.rename(tmp,job.file);job.exportStatus='COMPLETED';job.exportError=null;job.exportedAt=new Date().toISOString();}
 catch{await fs.unlink(tmp).catch(()=>{});job.exportStatus='FAILED';job.exportError='EXCEL_EXPORT_FAILED：原始数据已保存，可关闭占用的Excel后重建，无需重新采集。';}
 await persist(job);return job.file;
}
async function run(job,{userActionCompleted=false,retryFailed=false}={}){
 if(job.status==='COMPLETED'||(job.status==='COMPLETED_WITH_ERRORS'&&!retryFailed))return job;
 return locked(path.join(job.outputDir,'state'),async()=>{
  if(job.status==='RUNNING'){for(const u of job.units)if(u.status==='RUNNING')u.status='PENDING';job.status='PAUSED_RESTARTED';}
  if(job.status==='PAUSED_NEEDS_USER'&&!userActionCompleted)throw new Pause(job.error||'USER_ACTION_REQUIRED');
  if(job.source?.file&&sha(await fs.readFile(job.source.file))!==job.source.sha256)throw new Pause('INPUT_CHANGED');
  await fs.unlink(path.join(job.outputDir,'PAUSE')).catch(e=>{if(e.code!=='ENOENT')throw e;});
  for(const u of job.units)if(u.status==='PAUSED'||(retryFailed&&u.status==='FAILED'))u.status='PENDING';
  let b;
  try{
   await locked(coordination(job.cdpUrl),async()=>{
    b=await browser(job.cdpUrl);const p=await pageFor(b,'items/item-insight'),c=await context(p),dir=coordination(job.cdpUrl);
    if(job.scope&&job.scope!==c.scope)throw new Pause('ACCOUNT_CHANGED');
    job.scope=c.scope;job.accountLabel=c.accountLabel;job.status='RUNNING';job.error=null;job.pid=process.pid;await persist(job);
    const guard=async()=>{if(await fs.access(path.join(job.outputDir,'PAUSE')).then(()=>true,()=>false))throw new Pause('PAUSED_USER');if((await context(p)).scope!==job.scope)throw new Pause('ACCOUNT_CHANGED');};
    const range=job.dateRange?{data:job.dateRange}:await request(p,dir,c.scope,'/api_2/latestDay/dateRange',{params:{sceneCode:'goodsSpuCompete'}}),{minDate,maxDate}=range.data||{};
    if(!minDate||!maxDate)throw new Pause('SCHEMA_CHANGED');
    if(job.request.endDate<minDate||job.request.endDate>maxDate||job.request.beginDate<minDate)throw new Pause('DATE_UNAVAILABLE');
    job.dateRange={minDate,maxDate};await persist(job);
    for(const rec of job.records){
     const todo=job.units.filter(u=>u.itemId===rec.itemId&&u.status==='PENDING');if(!todo.length)continue;
     await guard();
     // New DMP UI no longer requires the legacy item-search preflight. The
     // asset-flow endpoints accept a raw item ID and return the current
     // asset overview/channel data directly.
     const item={id:rec.itemId,name:String(rec.productName||'')};
     const overviewKey=sha([c.scope,'transfer-overview',job.request.endDate,job.request.period,rec.itemId]),overviewFile=path.join(dir,'cache',overviewKey+'.json');
     let overview=await read(overviewFile).catch(()=>null);
     if(!overview||Date.now()-Date.parse(overview.at)>=21600000){
      const response=await request(p,dir,c.scope,'/api_2/goods/view/compete/transfer/overview',{params:{subjectId:rec.itemId,subjectType:1,period:String(job.request.period),endDate:job.request.endDate}});
      overview={at:new Date().toISOString(),data:response?.data?.list||[]};await write(overviewFile,overview);
     }
     const overviewByStatus=new Map((overview.data||[]).map(x=>[Number(x.statusId),x]));
     for(const u of todo){
      await guard();u.status='RUNNING';u.error=null;await persist(job);
      try{
       const key=sha([c.scope,job.request.endDate,job.request.period,u.itemId,u.direction,u.statusId]),cacheFile=path.join(dir,'cache',key+'.json');let cached=await read(cacheFile).catch(()=>null),data;
       if(cached&&Date.now()-Date.parse(cached.at)<21600000){data=cached.data;u.cached=true;}
       else{
        const response=await request(p,dir,c.scope,'/api_2/goods/view/compete/transfer/channel',{params:{transferType:String(u.direction),subjectType:1,subjectId:u.itemId,endDate:job.request.endDate,period:String(job.request.period)}});
        data=(response?.data?.list||[]).map(x=>({...x,assetStatusId:u.statusId,assetStatusName:labels[u.statusId],flowDirection:u.direction===1?'流入':'流出'}));
        const summary=overviewByStatus.get(Number(u.statusId));
        const total=u.direction===1?summary?.inflowUv:summary?.outflowUv;
        if(total!==undefined)data.unshift({id:u.itemId,name:item.name,assetStatusId:u.statusId,assetStatusName:labels[u.statusId],flowDirection:u.direction===1?'流入':'流出',inflowUv:u.direction===1?total:undefined,outflowUv:u.direction===2?total:undefined,source:'transfer/overview'});
        await write(cacheFile,{at:new Date().toISOString(),data});u.cached=false;
       }
       u.data=data;u.rows=data.length;u.status=data.length?'SUCCESS':'EMPTY';u.sourceItemName=item.name;u.capturedAt=new Date().toISOString();
       await write(path.join(job.outputDir,'raw',key+'.json'),{request:{subjectType:1,subjectId:u.itemId,endDate:job.request.endDate,period:job.request.period,statusId:u.statusId,transferType:u.direction},data,capturedAt:u.capturedAt});
      }catch(e){u.status=e instanceof Pause?'PAUSED':'FAILED';u.error=e.code||'REQUEST_FAILED';await persist(job);if(e instanceof Pause)throw e;}
      await persist(job);
     }
    }
    job.status=job.units.some(u=>['FAILED','ITEM_NOT_FOUND'].includes(u.status))?'COMPLETED_WITH_ERRORS':'COMPLETED';job.finishedAt=new Date().toISOString();
   });
  }catch(e){job.status=e instanceof Pause?(e.code==='PAUSED_USER'?'PAUSED_USER':'PAUSED_NEEDS_USER'):'FAILED';job.error=e.code||e.message;for(const u of job.units)if(u.status==='RUNNING')u.status='PENDING';}
  finally{if(b)await b.close().catch(()=>{});job.pid=null;await persist(job);await exportResult(job);}
  return job;
 });
}
export async function startFlows(r){
 const parsed=await inputs(r),request=normalize(r,parsed.records),jobId=jobIdValue(r.jobId||'asset-'+Date.now()+'-'+randomUUID().slice(0,8)),base=path.join(outputRoot(r),jobId);
 await fs.mkdir(outputRoot(r),{recursive:true});await fs.mkdir(base,{recursive:false}).catch(e=>{if(e.code==='EEXIST')throw Error('JOB_EXISTS：请查询或恢复现有任务');throw e;});
 const units=parsed.records.flatMap(x=>request.statusIds.flatMap(statusId=>[1,2].map(direction=>({itemId:x.itemId,direction,statusId,status:'PENDING',rows:null}))));
 const job={version:2,jobId,status:'QUEUED',createdAt:new Date().toISOString(),outputDir:base,file:path.join(base,'达摩盘商品资产流向.xlsx'),source:parsed.source,records:parsed.records,request,units,cdpUrl:r.cdpUrl||'http://127.0.0.1:9222',scope:null};coordination(job.cdpUrl);await persist(job);return run(job);
}
export async function resumeFlow(r){return run(await read(jobFile(r)),{userActionCompleted:r.userActionCompleted===true,retryFailed:r.retryFailed===true});}
export async function pauseFlow(r){const job=await read(jobFile(r));if(isFinal(job))return summary(job);await fs.mkdir(job.outputDir,{recursive:true});await fs.writeFile(path.join(job.outputDir,'PAUSE'),new Date().toISOString());return{...summary(job),pauseRequested:true};}
export async function listFlows(r){const items=[];for(const d of await fs.readdir(outputRoot(r),{withFileTypes:true}).catch(()=>[])){if(d.isDirectory()){const job=await read(path.join(outputRoot(r),d.name,'job.json')).catch(()=>null);if(job)items.push(summary(job));}}return items.sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));}
export async function getFlow(r){const job=await read(jobFile(r));return{...summary(job),units:job.units.map(({data,...u})=>u)};}
export async function rebuildFlow(r){const job=await read(jobFile(r));return locked(path.join(job.outputDir,'state'),async()=>({jobId:job.jobId,file:await exportResult(job),status:job.status,exportStatus:job.exportStatus}));}
