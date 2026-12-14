import fs from 'node:fs/promises';
import path from 'node:path';
import {sanitize,write} from './lib/core.mjs';
import {executeCompetitiveWorkflow} from '../runtime/src/lib/dmp/competitive/run-competitive-workflow.mjs';
import {executeRequestFirst} from '../runtime/src/commands/dmp/run.mjs';
import {executeBuild} from './lib/build-runtime.mjs';

const [command,...args]=process.argv.slice(2),options={};
for(let i=0;i<args.length;i++){const k=args[i].replace(/^--/,'');options[k]=args[i+1]&&!args[i+1].startsWith('--')?args[++i]:true;}
const config=JSON.parse(await fs.readFile(options.config,'utf8'));
const progressFile=config.output.reportFile+'.progress.jsonl';
let pending=Promise.resolve();
options.onProgress=e=>{const record=sanitize({at:new Date().toISOString(),...e});process.stderr.write(JSON.stringify(record)+'\n');pending=pending.then(()=>fs.appendFile(progressFile,JSON.stringify(record)+'\n'));};
try{
 const result=await (command==='competitive'?executeCompetitiveWorkflow(options):options['dry-run']?executeRequestFirst(options):executeBuild({...config,__configFile:options.config},{onProgress:options.onProgress}));
 await pending;
 const safe=sanitize(result);
 await write(config.output.reportFile,command==='run'?{result:safe}:safe);
 console.log(JSON.stringify(safe));
}catch(e){await pending.catch(()=>{});console.error(JSON.stringify({error:e.code||e.message}));process.exitCode=1;}
