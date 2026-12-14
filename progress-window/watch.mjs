import fs from 'node:fs/promises';
import path from 'node:path';
import {progressHome,publishProgress,adaptCheckpoint} from './progress.mjs';
const configFile=path.resolve(process.argv[2]||'');
const read=async p=>JSON.parse((await fs.readFile(p,'utf8')).replace(/^\uFEFF/,''));
const config=await read(configFile);
if(!config.id||!config.title||!path.isAbsolute(config.source))throw Error('适配需要id/title和source绝对路径');
let lastStamp;
while(true){
  try{
    const stat=await fs.stat(config.source),stamp=stat.mtimeMs+':'+stat.size;
    if(stamp!==lastStamp){const record=adaptCheckpoint(await read(config.source),config);await publishProgress(record);lastStamp=stamp;}
  }catch(e){
    // Source may be midway through a non-atomic legacy write. Retry locally; never touch the producer.
    console.error(new Date().toISOString()+' '+e.message);
    const prior=await fs.readFile(config.source,'utf8').catch(()=>null);
    if(prior===null)await publishProgress({id:config.id,title:config.title,tool:config.tool,status:'waiting',completed:0,total:config.total??null,message:'等待任务更新'});
  }
  await new Promise(r=>setTimeout(r,1000));
}
