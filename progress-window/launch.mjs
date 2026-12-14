import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {progressHome} from './progress.mjs';
const here=path.dirname(fileURLToPath(import.meta.url));
export async function openProgressWindow(){
  if(process.platform!=='win32')throw Error('当前原生窗口面向Windows；进度协议可由其他系统客户端接入');
  const home=progressHome();await fs.mkdir(home,{recursive:true});
  const fd=await fs.open(path.join(home,'window.log'),'a');
  try{
    const child=spawn('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-STA','-File',path.join(here,'Open-Progress.ps1'),'-ProgressHome',home],{detached:true,windowsHide:true,stdio:['ignore',fd.fd,fd.fd]});
    await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});child.unref();return{windowPid:child.pid};
  }finally{await fd.close();}
}
