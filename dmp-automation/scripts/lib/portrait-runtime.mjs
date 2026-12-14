import fs from 'node:fs/promises';
import path from 'node:path';
import {XLSX,root,inputs,coordination,locked,pace,trip,write,read,sha,sanitize,sheet,Pause} from './core.mjs';
import {browser,pageFor,context} from './browser.mjs';

// Purchase-only item portraits from the six chart tags used by DMP's item insight.
export const PORTRAIT_TAG_IDS=[114554,114555,150375,163535,213510,239569];
export const PORTRAIT_PERIODS=[7,15,30,90];
const endpoint='https://dmp.advgateway.taobao.com/api/dmp/insight/tag/chart';

export function validatePortraitRequest(r){
 const days=Number(r.periodDays);
 if(!PORTRAIT_PERIODS.includes(days))throw Error('单品购买画像仅支持最近 7/15/30/90 天，最长 90 天；不支持历史月份或自定义日期');
 if(r.beginDate||r.endDate||r.dateRange)throw Error('单品购买画像只能选择最近 7/15/30/90 天，不能指定历史起止日期');
 if(r.behaviors&&JSON.stringify(r.behaviors)!==JSON.stringify(['购买']))throw Error('单品画像行为固定为购买');
 if(!/^[A-Za-z0-9_-]{1,64}$/.test(r.jobId||''))throw Error('请指定唯一 jobId');
 if(!path.isAbsolute(r.outputDir||''))throw Error('outputDir 须为绝对路径');
 const relative=path.relative(root,path.resolve(r.outputDir));
 if(relative===''||(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep)))throw Error('输出不能放在工具安装目录内');
 return days;
}

export function portraitBody(itemId,days,tagId){
 return {appCode:'dmpInsight',selectTagOptionSetDTO:{operator:1,selectTagOptionSetDTO:[{operator:1,selects:[
  {tagId:'283736',optionGroupId:303279,tagName:'同行宝贝行为人群',values:itemId,names:itemId},
  {tagId:'283736',optionGroupId:303280,tagName:'同行宝贝行为人群',values:'4',names:'购买'},
  {tagId:'283736',optionGroupId:303281,tagName:'同行宝贝行为人群',values:String(days),names:'最近'+days+'天'},
 ]}]},needUnknown:false,tagId};
}

async function fetchChart(page,dir,scope,body){
 await pace(dir);
 if((await context(page)).scope!==scope)throw new Pause('ACCOUNT_CHANGED');
 const result=await page.evaluate(async({endpoint,body})=>{
  try{
   const un=x=>x?.default??x,M=un(window.seajs.require('magix')),C=un(window.seajs.require('dmp-new/constant'));
   const u=M.config(`${C.projectName??'dmp-new'}.user`),url=new URL(endpoint);
   for(const [k,v] of Object.entries({bizCode:C.bizCode,moduleInstanceId:102,csrfId:u.csrfId||u.accessInfo?.csrfId,_csrf:u.csrfId||u.accessInfo?.csrfId}))if(v!==undefined)url.searchParams.set(k,String(v));
   const token=document.cookie.split(/\s*;\s*/).find(s=>s.startsWith('_tb_token_='));
   if(token)url.searchParams.set('_tb_token_',token.slice(11));
   if(u.__udToken)url.searchParams.set('__tk',u.__udToken);
   const response=await fetch(url,{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
   if(!response.ok)return{error:response.status===401?'LOGIN_REQUIRED':response.status===403?'HTTP_403':response.status===429?'HTTP_429':'HTTP_'+response.status};
   const raw=await response.text();try{return{data:JSON.parse(raw)};}catch{return{error:/captcha|baxia|验证/i.test(raw)?'CHALLENGE':'SCHEMA_CHANGED'};}
  }catch(e){return{error:e.message||'NETWORK'};}
 },{endpoint,body});
 if(result.error){await trip(dir,result.error);throw new Pause(result.error);}
 const payload=result.data;
 if(payload?.info?.ok!==true){const hint=JSON.stringify(payload?.info??{});const code=/验证|频繁|RGV587|captcha/i.test(hint)?'CHALLENGE':/登录|LOGIN|SESSION/i.test(hint)?'LOGIN_REQUIRED':'BUSINESS_ERROR';await trip(dir,code);throw new Pause(code);}
 if(!Array.isArray(payload?.data?.result?.chartDataFull))throw new Pause('SCHEMA_CHANGED');
 return sanitize(payload);
}

export async function runPortraits(r){
 const days=validatePortraitRequest(r);
 const {records,source}=await inputs(r),outputDir=path.resolve(r.outputDir),jobDir=path.join(outputDir,'dmp-'+r.jobId);
 await fs.mkdir(jobDir,{recursive:true});
 const statePath=path.join(jobDir,'portrait-checkpoint.json');
 const requestHash=sha({records:records.map(x=>x.itemId),source,days,tags:PORTRAIT_TAG_IDS});
 let state=await read(statePath).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
 if(state&&state.requestHash!==requestHash)throw Error('同一 jobId 的商品或周期已改变，请另用 jobId');
 if(!state)state={requestHash,periodDays:days,behavior:'购买',source,results:{}};
 const dir=coordination(r.cdpUrl||'http://127.0.0.1:9222');
 return locked(dir,async()=>{
  const b=await browser(r.cdpUrl||'http://127.0.0.1:9222');
  try{
   const page=await pageFor(b),account=await context(page);
   if(state.accountScope&&state.accountScope!==account.scope)throw new Pause('ACCOUNT_CHANGED');
   state.accountScope=account.scope;state.accountLabel=account.accountLabel;await write(statePath,state);
   for(const record of records){
    const itemId=record.itemId;
    for(const tagId of PORTRAIT_TAG_IDS){
     const key=itemId+'-'+tagId;
     if(['success','empty'].includes(state.results[key]?.status))continue;
     const body=portraitBody(itemId,days,tagId);
     const payload=await fetchChart(page,dir,account.scope,body);
     const rows=payload.data.result.chartDataFull;
     const entry={itemId,tagId,period:'最近'+days+'天',behavior:'购买',accountLabel:account.accountLabel,capturedAt:new Date().toISOString(),status:rows.length?'success':'empty',request:{body},response:payload};
     const file=path.join(jobDir,key+'.json');await write(file,entry);
     state.results[key]={status:entry.status,file};await write(statePath,state);
    }
   }
   const out=[];for(const record of records)for(const tagId of PORTRAIT_TAG_IDS){const key=record.itemId+'-'+tagId,hit=state.results[key];if(!hit)continue;const entry=await read(hit.file);for(const row of entry.response.data.result.chartDataFull)out.push({商品ID:record.itemId,商品名称:record.productName??'',画像维度:row.tagName??'',画像选项:row.optionName??'',人数:row.optionNum??'',占比:row.rate??'',行为:'购买',周期:'最近'+days+'天',标签ID:String(tagId),采集时间:entry.capturedAt});}
   const workbook=XLSX.utils.book_new();sheet(workbook,'单品购买画像',out,['商品ID','商品名称','画像维度','画像选项','人数','占比','行为','周期','标签ID','采集时间']);
   const xlsxFile=path.join(jobDir,'单品购买画像_最近'+days+'天.xlsx');XLSX.writeFile(workbook,xlsxFile);
   return{status:'COMPLETED',jobDir,xlsxFile,itemCount:records.length,tagCount:PORTRAIT_TAG_IDS.length,recordCount:out.length,accountLabel:account.accountLabel};
  }finally{await b.close().catch(()=>{});}
 });
}
