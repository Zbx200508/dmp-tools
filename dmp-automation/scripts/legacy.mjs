import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const cwd=fileURLToPath(new URL('../runtime/',import.meta.url));
const p=spawn(process.execPath,[fileURLToPath(new URL('../runtime/src/cli.mjs',import.meta.url)),...process.argv.slice(2)],{cwd,stdio:'inherit',windowsHide:true});
p.on('error',e=>{console.error(e.message);process.exitCode=1;});p.on('close',c=>process.exitCode=c??1);
