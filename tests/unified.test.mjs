import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {sharedBrowserLock,acquire} from '../scripts/lib/store.mjs';
import {coordination as productDir,locked as productLocked} from '../dmp-automation/scripts/lib/core.mjs';
import {coordination as assetDir,locked as assetLocked} from '../dmp-asset-flows/scripts/lib/core.mjs';

test('three modules share one CDP lock namespace',async()=>{
 assert.equal(productDir('http://127.0.0.1:9222'),assetDir());
 assert.equal(sharedBrowserLock,path.join(assetDir(),'browser.lock'));
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dmp-unified-lock-'));
 try{
  const release=await acquire(path.join(dir,'browser.lock'),{job:'test'});
  try{
   await assert.rejects(assetLocked(dir,async()=>{}),/BROWSER_BUSY/);
   await assert.rejects(productLocked(dir,async()=>{}),/BROWSER_BUSY/);
  }finally{await release();}
 }finally{assert.equal(path.dirname(dir),os.tmpdir());await fs.rm(dir,{recursive:true,force:true});}
});

test('unified CLI accepts only known module names',()=>{
 const r=spawnSync(process.execPath,['scripts/dmp-tools.mjs','unknown','health'],{cwd:path.resolve(''),encoding:'utf8'});
 assert.equal(r.status,2);
 assert.match(r.stderr,/audience\|product\|assets/);
});
