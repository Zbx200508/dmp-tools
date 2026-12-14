import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
export const root=fileURLToPath(new URL('../../',import.meta.url));
export const require=createRequire(path.join(root,'runtime/package.json'));
export const XLSX=require('xlsx');
export const sha=v=>createHash('sha256').update(typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v)).digest('hex');
export const read=async p=>JSON.parse((await fs.readFile(p,'utf8')).replace(/^\uFEFF/,''));
export async function write(p,v){await fs.mkdir(path.dirname(p),{recursive:true});const tmp=p+'.'+randomUUID()+'.tmp';await fs.writeFile(tmp,JSON.stringify(v,null,2));await fs.rename(tmp,p);}
export const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export const shift=(s,n)=>new Date(Date.parse(s+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
export function date(s){if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s)||Number.isNaN(Date.parse(s+'T00:00:00Z'))||shift(s,0)!==s)throw Error('INVALID_DATE');return s;}
export class Pause extends Error{constructor(code){super(code);this.code=code;}}
export function sanitize(v,k=''){
 if(Array.isArray(v))return v.map(x=>sanitize(x,k));
 if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).filter(([k])=>!/cookie|authorization|password|csrf|token|^__tk$|^__dtk$|secret/i.test(k)).map(([k,x])=>[k,sanitize(x,k)]));
 if(/^(id|itemId|subjectId|sellerId|shopId|targetId|cateId|crowdId)$/i.test(k)&&v!==null&&v!==undefined)return String(v);
 if(typeof v==='string'&&/^(https?:)?\/\//.test(v)){try{const u=new URL(v.startsWith('//')?'https:'+v:v);for(const k of [...u.searchParams.keys()])if(/cookie|password|csrf|token|^__tk$|^__dtk$|secret/i.test(k))u.searchParams.delete(k);return u.toString();}catch{return v;}}
 return v;
}
export function id(v){if(typeof v!=='string'||! /^[1-9]\d{7,19}$/.test(v.trim()))throw Error('商品 ID 必须为 8–20 位精确数字文本');return v.trim();}
export async function inputs(r){
 const all=[];let source=null;
 if(r.sourceFile){const b=await fs.readFile(r.sourceFile);source={file:path.resolve(r.sourceFile),sha256:sha(b)};const book=XLSX.read(b,{type:'buffer'});
 for(const name of book.SheetNames){if(Array.isArray(r.sheets)&&!r.sheets.includes(name))continue;const sheet=book.Sheets[name];const rows=XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,defval:'',blankrows:true,range:0});let h=-1,c=-1;
 for(let i=0;i<rows.length;i++){c=rows[i].findIndex(x=>['item_id','itemid','商品id','宝贝id','货品id'].includes(String(x).replace(/\s/g,'').toLowerCase()));if(c>=0){h=i;break;}}
 if(h<0)continue;const headers=rows[h].map(String);const nc=headers.findIndex(x=>['商品名称','商品名','product_name','title'].includes(x));const role=headers.findIndex(x=>['归属','商品角色','role'].includes(x));const brand=headers.findIndex(x=>['品牌','店铺','店铺名称','brand','shop'].includes(x));const price=headers.findIndex(x=>['价格段','价格带','价格','price'].includes(x));let currentBrand='',currentPrice='';
 for(let i=h+1;i<rows.length;i++){if(rows[i][c]==='')continue;const cell=sheet[XLSX.utils.encode_cell({r:i,c})];if(cell?.t==='n'&&!Number.isSafeInteger(cell.v))throw Error('商品 ID 超出 Excel 精确整数范围：'+name+'!'+(i+1));if(brand>=0&&String(rows[i][brand]??'').trim())currentBrand=String(rows[i][brand]).trim();if(price>=0&&String(rows[i][price]??'').trim())currentPrice=String(rows[i][price]).trim();all.push({itemId:id(String(rows[i][c])),productName:nc<0?'':String(rows[i][nc]),role:role<0?undefined:String(rows[i][role]).trim()||undefined,brand:brand<0?undefined:currentBrand,price:price<0?undefined:currentPrice,source:{sheet:name,row:i+1}});}}
 }
 const raw=r.itemIds??r.itemId;
 if(raw!==undefined){for(const v of typeof raw==='string'?raw.split(/[,，;；\s]+/).filter(Boolean):raw){all.push(typeof v==='string'?{itemId:id(v)}:{...v,itemId:id(v.itemId)});}}
 const seen=new Map();for(const row of all){const old=seen.get(row.itemId);if(old){old.sources.push(row.source??{inline:true});if(old.role&&row.role&&old.role!==row.role)throw Error('同一商品角色冲突');}else seen.set(row.itemId,{...row,sources:[row.source??{inline:true}]});}
 if(!seen.size)throw Error('没有有效商品 ID');if(seen.size>1000)throw Error('单任务最多 1000 个商品');return{records:[...seen.values()],source};
}
export function coordination(cdp){const u=new URL(cdp);if(!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.protocol!=='http:')throw Error('只允许本机 HTTP CDP');return path.join(os.tmpdir(),'dmp-automation-v3',sha(u.port||'80').slice(0,16));}
export async function locked(dir,fn){await fs.mkdir(dir,{recursive:true});const p=path.join(dir,'browser.lock');let h;
 try{h=await fs.open(p,'wx');}catch(e){if(e.code!=='EEXIST')throw e;const old=await read(p).catch(()=>null);if(!old?.pid)throw new Pause('LOCK_UNREADABLE');let alive=true;try{process.kill(old.pid,0);}catch(e){if(e.code==='ESRCH')alive=false;}if(alive)throw new Pause('BROWSER_BUSY');await fs.rename(p,p+'.stale-'+randomUUID());h=await fs.open(p,'wx');}
 await h.writeFile(JSON.stringify({pid:process.pid,startedAt:new Date().toISOString()}));await h.close();try{return await fn();}finally{await fs.unlink(p).catch(()=>{});}}
export async function pace(dir,{detail=false}={}){const p=path.join(dir,'access.json');const a=await read(p).catch(()=>({calls:[],next:0}));const now=Date.now();a.calls=a.calls.filter(x=>x>now-86400000);if(a.breakerUntil>now)throw new Pause('RISK_COOLDOWN');const budget=Number(process.env.DMP_DAILY_REQUEST_BUDGET||240);if(!Number.isSafeInteger(budget)||budget<1||budget>1000)throw Error('INVALID_DAILY_REQUEST_BUDGET');if(a.calls.length>=budget)throw new Pause('DAILY_REQUEST_BUDGET');while(Date.now()<a.next)await new Promise(r=>setTimeout(r,Math.min(500,a.next-Date.now())));a.calls.push(Date.now());a.next=Date.now()+8000+Math.floor(Math.random()*3001);await write(p,a);}
export async function trip(dir,code){if(!['CHALLENGE','HTTP_403','HTTP_429'].includes(code))return;const p=path.join(dir,'access.json'),a=await read(p).catch(()=>({calls:[]}));a.breakerUntil=Date.now()+1800000;a.breaker=code;await write(p,a);}
export function sheet(book,name,rows,headers){const keys=headers??[...new Set(rows.flatMap(Object.keys))];const vals=rows.map(r=>keys.map(k=>{const v=r[k];return v&&typeof v==='object'?JSON.stringify(v):v??null;}));const s=XLSX.utils.aoa_to_sheet([keys,...vals]);s['!autofilter']={ref:s['!ref']};s['!cols']=keys.map(k=>({wch:/名称|说明|name|error/i.test(k)?42:22}));XLSX.utils.book_append_sheet(book,s,name.slice(0,31));}
