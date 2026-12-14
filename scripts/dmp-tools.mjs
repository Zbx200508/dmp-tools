#!/usr/bin/env node
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';

const root=fileURLToPath(new URL('../',import.meta.url));
const targets={
 audience:path.join(root,'scripts/cli.mjs'),
 product:path.join(root,'dmp-automation/scripts/dmp.mjs'),
 assets:path.join(root,'dmp-asset-flows/scripts/cli.mjs'),
};
const [moduleName,...args]=process.argv.slice(2);
if(!Object.hasOwn(targets,moduleName)||!args.length){
 console.error('用法: node scripts/dmp-tools.mjs <audience|product|assets> <子命令> [参数]\n人群: audience；竞争态势/单品购买画像: product；商品资产流向: assets。各模块参数见 SKILL.md 与 references/modules.md。');
 process.exitCode=2;
}else{
 const child=spawn(process.execPath,[targets[moduleName],...args],{cwd:root,env:process.env,stdio:'inherit',windowsHide:true});
 child.on('error',error=>{console.error(error.message);process.exitCode=1;});
 child.on('exit',code=>{process.exitCode=code??1;});
}
