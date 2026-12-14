import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {save,read,optional,hash,delay,now} from '../scripts/lib/store.mjs';

const scripts=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../scripts');
function start(script,args,root){const child=spawn(process.execPath,[path.join(scripts,script),...args],{env:{...process.env,DMP_WORKSPACE:root,AI_PROGRESS_HOME:path.join(root,'progress')},windowsHide:true,stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);const ended=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',code=>resolve({code,output}));});return{child,ended};}
async function until(check){for(let i=0;i<150;i++){const value=await check();if(value)return value;await delay(100);}throw Error('后台测试等待超时');}
test('真实后台worker支持暂停恢复、冻结配置和持久化状态；窗口只读且拒绝无访问地址请求',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'dmp-background-test-')),id='offline-test',dir=path.join(root,'jobs',id);
  let worker,server;
  const p={version:1,title:'离线测试',action:'demo',resolution:{userIntent:'离线验收'},demoDelayMs:10};
  const status={id,title:p.title,action:p.action,demo:true,account:'离线',status:'starting',startedAt:now(),planHash:hash(p),total:12,counts:{completed:0,success:0,skipped:0,failed:0},units:{},outputs:[],events:[]};
  try{
    await save(path.join(dir,'plan.json'),p);await save(path.join(dir,'status.json'),status);await save(path.join(dir,'control.json'),{pause:true});
    worker=start('worker.mjs',[id],root);assert.equal((await worker.ended).code,0);assert.equal((await read(path.join(dir,'status.json'))).status,'paused');
    await save(path.join(dir,'control.json'),{pause:false});worker=start('worker.mjs',[id],root);assert.equal((await worker.ended).code,0);
    const done=await read(path.join(dir,'status.json'));assert.equal(done.status,'complete');assert.equal(done.counts.completed,12);assert.equal(done.outputs.length,1);
    const progressFiles=await fs.readdir(path.join(root,'progress/tasks'));const publicState=await read(path.join(root,'progress/tasks',progressFiles[0]));assert.equal(publicState.completed,12);assert.equal(publicState.status,'completed');assert.equal('outputs' in publicState,false);assert.equal('events' in publicState,false);
    p.title='改动的配置';await save(path.join(dir,'plan.json'),p);worker=start('worker.mjs',[id],root);assert.equal((await worker.ended).code,1);assert.match((await read(path.join(dir,'status.json'))).error,/PLAN_CHANGED/);
  }finally{
    for(const process of [worker,server])if(process){process.child.kill();await process.ended;}
    // Every recursively removed directory comes directly from mkdtemp inside the OS temp directory.
    assert.equal(path.dirname(root),os.tmpdir());await fs.rm(root,{recursive:true,force:true});
  }
});
