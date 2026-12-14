import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
export const progressHome=()=>path.resolve(process.env.AI_PROGRESS_HOME||path.join(process.env.LOCALAPPDATA||os.homedir(),'AI-Task-Progress'));
export const states=new Set(['queued','running','waiting','paused','needs_attention','completed']);
export function cleanProgress(record){
  if(typeof record.id!=='string'||!record.id||typeof record.title!=='string'||!record.title.trim()||!states.has(record.status))throw Error('进度需要id/title及合法status');
  const completed=Number(record.completed??0),total=record.total==null?null:Number(record.total);
  if(!Number.isInteger(completed)||completed<0||total!==null&&(!Number.isInteger(total)||total<completed))throw Error('完成数量或总量无效');
  const pid=Number(record.ownerPid);
  return{version:1,id:record.id,title:record.title,tool:String(record.tool||''),status:record.status,completed,total,message:String(record.message||''),demo:!!record.demo,ownerPid:Number.isInteger(pid)&&pid>0?pid:null,updatedAt:new Date().toISOString()};
}
export async function publishProgress(record){
  const data=cleanProgress(record),dir=path.join(progressHome(),'tasks');await fs.mkdir(dir,{recursive:true});
  const target=path.join(dir,crypto.createHash('sha256').update(data.id).digest('hex')+'.json');
  const temp=target+'.'+process.pid+'.'+crypto.randomBytes(4).toString('hex')+'.tmp';
  await fs.writeFile(temp,JSON.stringify(data),{mode:0o600});
  for(let i=0;;i++){try{await fs.rename(temp,target);break;}catch(e){if(!['EPERM','EBUSY','EACCES'].includes(e.code)||i>=8){await fs.unlink(temp).catch(()=>{});throw e;}await new Promise(r=>setTimeout(r,80));}}
  return data;
}
export function adaptCheckpoint(source,config){
  const m=config.mapping,get=(obj,p)=>p?String(p).split('.').reduce((o,k)=>o?.[k],obj):undefined;
  if(!m?.statusPath||!m.statusMap)throw Error('适配配置缺少statusPath/statusMap');
  const raw=get(source,m.statusPath),status=m.statusMap[raw]||'needs_attention';
  let completed=0,total=null;
  if(m.itemsPath){const items=get(source,m.itemsPath);if(!Array.isArray(items))throw Error('检查点清单字段不是数组');total=items.length;
    completed=items.filter(item=>m.doneTruthyPath?!!get(item,m.doneTruthyPath):(m.doneStatuses||[]).includes(get(item,m.itemStatusPath||'status'))).length;
  }else{completed=Number(get(source,m.completedPath)??0);total=m.totalPath?get(source,m.totalPath):config.total??null;}
  return cleanProgress({id:config.id,title:config.title,tool:config.tool,status,completed,total,message:m.messages?.[raw]||'',demo:config.demo,ownerPid:get(source,m.ownerPidPath)});
}
