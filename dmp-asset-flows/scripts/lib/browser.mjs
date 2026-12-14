import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {Pause,sanitize,pace,trip} from './core.mjs';
const require=createRequire(import.meta.url);
import {connectOverCdpWithLocalProxyBypass} from './proxy.mjs';
export async function browser(cdp){const {chromium}=require('playwright-core');return connectOverCdpWithLocalProxyBypass(chromium,cdp);}
// API calls only need an authenticated DMP runtime, not a particular UI route.
// Some legacy hashes render an empty shell; never prefer it over a ready page.
export async function pageFor(b,hash='',{navigate=false,timeoutMs=15000}={}){
 const pages=b.contexts().flatMap(c=>c.pages()).filter(p=>p.url().startsWith('https://dmp.taobao.com/'));
 if(!pages.length)throw new Pause('LOGIN_REQUIRED');
 const preferred=[...pages].sort((a,z)=>Number(z.url().includes('#!/'+hash))-Number(a.url().includes('#!/'+hash)));
 const ready=[];
 for(const p of preferred){try{ready.push({page:p,...await context(p,{timeoutMs:0})});}catch(e){if(e.code==='CHALLENGE')throw e;if(!['LOGIN_REQUIRED','ACCOUNT_CONTEXT_UNAVAILABLE'].includes(e.code))throw e;}}
 if(new Set(ready.map(r=>r.scope)).size>1)throw new Pause('MULTIPLE_ACCOUNTS');
 let p=ready[0]?.page;
 if(!p){p=preferred[0];await context(p,{timeoutMs});}
 if(navigate&&hash&&!p.url().includes('#!/'+hash)){
  const before=await context(p);await p.goto('https://dmp.taobao.com/index_new.html#!/'+hash,{waitUntil:'domcontentloaded'});
  if((await context(p,{timeoutMs})).scope!==before.scope)throw new Pause('ACCOUNT_CHANGED');
 }
 return p;
}
export async function context(p,{timeoutMs=15000}={}){
 if(timeoutMs)await p.waitForFunction(()=>{try{
  const un=x=>x?.default??x,C=un(window.seajs?.require('dmp-new/constant')),M=un(window.seajs?.require('magix'));
  const u=C&&M?.config(`${C.projectName??'dmp-new'}.user`);
  return !!(C&&u&&(u.csrfId||u.accessInfo?.csrfId))||/扫码登录|密码登录|请先登录|异常访问|请完成.{0,8}验证/.test(document.body?.innerText??'');
 }catch{return false;}},undefined,{timeout:timeoutMs,polling:200}).catch(e=>{if(!/Timeout/.test(e.name||''))throw e;});
 const r=await p.evaluate(async()=>{const t=document.body?.innerText??'';if(/滑动.{0,8}验证|请完成.{0,8}验证|访问过于频繁|异常访问/.test(t)||document.querySelector('#nc_1_wrapper,#baxia-dialog-content,iframe[src*="captcha"]'))return{error:'CHALLENGE'};const unwrap=x=>x?.default??x;let M,C,u;try{M=unwrap(window.seajs?.require('magix'));C=unwrap(window.seajs?.require('dmp-new/constant'));u=C&&M?.config(`${C.projectName??'dmp-new'}.user`);}catch{}if(!C||!u||!(u.csrfId||u.accessInfo?.csrfId))return{error:'LOGIN_REQUIRED'};const a=u.loginUser?.shopId||u.loginUser?.userId||u.sellerId||u.userId||u.uid||u.id||u.accessInfo?.userId;if(!a)return{error:'ACCOUNT_CONTEXT_UNAVAILABLE'};const b=new TextEncoder().encode(JSON.stringify([String(a),String(C.bizCode)]));const d=await crypto.subtle.digest('SHA-256',b);const label=t.split(/\n+/).map(x=>x.trim()).find(x=>/旗舰店|专营店|专卖店/.test(x))||'';return{scope:Array.from(new Uint8Array(d),x=>x.toString(16).padStart(2,'0')).join(''),bizCode:String(C.bizCode),accountLabel:label};});if(r.error)throw new Pause(r.error);return r;
}
export async function request(p,dir,scope,pathname,{method='GET',params={},body=null}={}){
 await pace(dir);if((await context(p)).scope!==scope)throw new Pause('ACCOUNT_CHANGED');
 const result=await p.evaluate(async({scope,pathname,method,params,body})=>{try{const unwrap=x=>x?.default??x;const M=unwrap(window.seajs.require('magix')),C=unwrap(window.seajs.require('dmp-new/constant')),u=M.config(`${C.projectName??'dmp-new'}.user`);const url=new URL(pathname,'https://dmp.taobao.com');for(const[k,v]of Object.entries({...params,bizCode:C.bizCode,csrfId:u.csrfId||u.accessInfo?.csrfId,_csrf:u.csrfId||u.accessInfo?.csrfId})){if(v!==undefined&&v!==null)url.searchParams.set(k,String(v));}const token=document.cookie.split(/\s*;\s*/).find(s=>s.startsWith('_tb_token_='));if(token)url.searchParams.set('_tb_token_',token.slice(11));if(u.__udToken)url.searchParams.set('__tk',u.__udToken);
 const r=await fetch(url,{method,credentials:'include',redirect:'error',headers:body?{'content-type':'application/json'}:{},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(30000)});if(!r.ok)return{error:r.status===401?'LOGIN_REQUIRED':r.status===403?'HTTP_403':r.status===429?'HTTP_429':r.status>=500?'NETWORK':'HTTP_ERROR'};const text=await r.text();let data;try{data=JSON.parse(text);}catch{return{error:/captcha|baxia|验证/.test(text)?'CHALLENGE':/login|登录/.test(text)?'LOGIN_REQUIRED':'SCHEMA_CHANGED'};}if(data?.info?.ok!==true||String(data?.info?.code)!=='0'){const hint=JSON.stringify(data.info??data.code);return{error:/captcha|USER_VALIDATE|RGV587|验证|频繁|限流/i.test(hint)?'CHALLENGE':/LOGIN|SESSION_EXPIRED|未登录|登录过期/i.test(hint)?'LOGIN_REQUIRED':'BUSINESS_ERROR',businessInfo:data.info?{code:data.info.code,message:data.info.message??data.info.msg}:null};}return{data};}catch{return{error:'NETWORK'};}},{scope,pathname,method,params,body});
 if(result.error){await trip(dir,result.error);const e=new Pause(result.error);e.businessInfo=sanitize(result.businessInfo);throw e;}return sanitize(result.data);
}
export function rows(payload,{full=true}={}){const d=payload?.data;if(!d||!Array.isArray(d.list)||d.list.some(r=>!r||r.id===undefined))throw new Pause('SCHEMA_CHANGED');if(full)for(const p of[d,d.pager??{}]){for(const k of['total','totalCount','totalNum'])if(p[k]!==undefined&&(!Number.isFinite(Number(p[k]))||Number(p[k])>d.list.length))throw new Pause('PAGINATION_CHANGED');if(p.hasNext||p.hasMore||p.nextPage)throw new Pause('PAGINATION_CHANGED');}return d.list.map(r=>({...r,id:String(r.id)}));}
