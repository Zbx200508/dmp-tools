import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import XLSX from 'xlsx';
import {localTime,verifyBounds} from '../scripts/lib/time.mjs';
import {inputs} from '../scripts/lib/input.mjs';
import {list,endpoint,unitsFor,normalizeOptions} from '../scripts/lib/schema.mjs';
import {start,resume,rebuild,preflight,status} from '../scripts/lib/runtime.mjs';
import {read,write,Pause,coordination,sha} from '../scripts/lib/core.mjs';
import {options,run} from '../scripts/cli.mjs';
const bounds={minDate:'2026-09-13',maxDate:'2026-12-12'};
const basic={itemIds:['123456789012'],endDate:'2026-11-30',period:30};
async function temp(t){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dmp-asset-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));return dir;}
function fixture({range=bounds,scope='test-account',failAt}={}) {
  const calls=[];
  const s={account:{scope,accountLabel:'离线测试店铺'},assert:async()=>{},request:async req=>{
    calls.push(req);
    if(req.path.includes('dateRange'))return {data:range,info:{ok:true,code:0}};
    if(failAt&&calls.length===failAt)throw new Pause('HTTP_429');
    if(req.path.endsWith('overview'))return {data:{list:[{statusId:0,inflowUv:0,outflowUv:20},{statusId:8001,inflowUv:5,outflowUv:8}]}};
    if(req.path.endsWith('channel'))return {data:{list:[{channelName:'公域',viewUv:0,subChannelList:[{channelName:'搜索',viewUv:0}]}]}};
    return {data:{list:[{id:'987654321098',name:'测试竞品',viewUv:0,v1Uv:null,v2Uv:2,iUv:0,eUv:0,reservePrice:99}]}};
  }};
  return {session:async action=>action(s),calls,s};
}
test('fixed ranges are exact and inclusive; 20/31/90 days reject before session or job creation',async t=>{
  const out=path.join(await temp(t),'not-created');let sessions=0;
  const session=async()=>{sessions++;throw Error('must not connect');};
  for(const [beginDate,endDate] of [['2026-11-01','2026-11-20'],['2026-10-01','2026-10-31'],['2026-09-02','2026-11-30']]){
    const r=await start({...basic,beginDate,endDate,period:undefined,outputDir:out},{session});assert.equal(r.status,'TIME_REJECTED');
  }
  assert.equal(sessions,0);await assert.rejects(fs.access(out));
  const r=localTime({beginDate:'2026-11-01',endDate:'2026-11-20'},'2026-12-14');
  assert.deepEqual(r.suggestions.map(s=>[s.beginDate,s.endDate,s.period]),[['2026-11-06','2026-11-20',15],['2026-10-22','2026-11-20',30]]);
});
test('invalid and ambiguous dates reject; no implicit period; leap day handled',()=>{
  for(const r of [{endDate:'2026-02-30',period:1},{beginDate:'2026-12-02',endDate:'2026-12-01'},{endDate:'2026-12-01'},{beginDate:'2026-11-01',endDate:'2026-11-30',period:15}])assert.equal(localTime(r,'2026-12-14').ok,false);
  assert.equal(localTime({endDate:'2026-12-15',period:1},'2026-12-14').reason,'FUTURE_END_DATE');
  assert.equal(localTime({beginDate:'2024-02-28',endDate:'2024-03-01'},'2026-12-14').time.period,3);
});
test('latest is explicit, bounds are fresh, and uncertain earlier coverage is distinct',()=>{
  assert.equal(verifyBounds(localTime({endDate:'latest',period:30}),bounds).time.beginDate,'2026-11-13');
  const rejected=verifyBounds(localTime({endDate:'2026-09-13',period:30}),bounds);
  assert.equal(rejected.reason,'COVERAGE_BEFORE_MIN_UNVERIFIED');assert.ok(rejected.suggestions.every(s=>s.beginDate>=bounds.minDate));
  assert.throws(()=>verifyBounds(localTime(basic),{minDate:'bad',maxDate:'2026-12-12'}));
});
test('out-of-bounds start only queries config, never creates output or queries products',async t=>{
  const out=path.join(await temp(t),'not-created'),f=fixture();
  const r=await start({...basic,endDate:'2026-09-01',outputDir:out},{session:f.session});
  assert.equal(r.reason,'END_DATE_UNAVAILABLE');assert.equal(f.calls.length,1);await assert.rejects(fs.access(out));
  const unavailable=await preflight(basic,{session:async()=>{throw new Pause('LOGIN_REQUIRED');}});
  assert.equal(unavailable.status,'TIME_UNVERIFIED');assert.equal(unavailable.reason,'LOGIN_REQUIRED');
});
test('Excel all sheets, source rows, category and rank survive; duplicates report; horizontal blocks reject',async t=>{
  const dir=await temp(t),file=path.join(dir,'input.xlsx'),book=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['标题'],['商品ID','类目','原表排名'],['123456789012','A',1]]),'A');
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['商品ID'],['123456789012'],['234567890123']]),'B');XLSX.writeFile(book,file);
  const parsed=await inputs({sourceFile:file});assert.equal(parsed.records.length,2);assert.equal(parsed.duplicates.length,1);assert.equal(parsed.records[0].category,'A');assert.equal(parsed.records[0].rank,1);assert.equal(parsed.records[0].sources[0].row,3);
  const bad=XLSX.utils.book_new();XLSX.utils.book_append_sheet(bad,XLSX.utils.aoa_to_sheet([['商品ID','','商品ID'],['123456789012','','234567890123']]),'x');XLSX.writeFile(bad,file);
  await assert.rejects(inputs({sourceFile:file}),/MULTIPLE_ID_BLOCKS/);
  await assert.rejects(inputs({itemIds:[123456789012]}),/INVALID_ITEM_ID/);
});
test('schema errors, numeric defects and pagination never count as empty success',()=>{
  assert.throws(()=>list({data:{}},'peers'),/SCHEMA_CHANGED/);
  assert.throws(()=>list({data:{list:[{id:'123456789012',name:'x',viewUv:'3'}]}},'peers'));
  assert.throws(()=>list({data:{list:[],total:10}},'peers'),/PAGINATION_CHANGED/);
  assert.deepEqual(list({data:{list:[]}},'peers'),[]);
});
test('channels are fetched once per direction, peer states go in actual requests',()=>{
  const units=unitsFor([{itemId:'123456789012'}],normalizeOptions({statusIds:[0,8001]}));
  assert.equal(units.length,7);assert.equal(units.filter(u=>u.kind==='channels').length,2);
  assert.equal(endpoint(units.find(u=>u.statusId===8001),basic).params.statusId,'8001');
  assert.equal(endpoint(units.find(u=>u.kind==='channels'),basic).params.statusId,undefined);
});
test('checkpoint resume rechecks range, skips completed unit, exports exact text IDs, zero and null',async t=>{
  const out=await temp(t),f=fixture();
  const a=await start({...basic,outputDir:out,maxUnits:1},{session:f.session});
  assert.equal(a.status,'PAUSED');assert.equal(a.counts.SUCCESS,1);assert.equal(a.exportStatus,'COMPLETED');
  const firstDataCalls=f.calls.filter(x=>!x.path.includes('dateRange')).length;
  const b=await resume({jobId:a.jobId,outputDir:out},{session:f.session});
  assert.equal(b.status,'COMPLETED');assert.equal(b.counts.SUCCESS,5);
  assert.equal(f.calls.filter(x=>x.path.includes('dateRange')).length,2);
  assert.equal(f.calls.filter(x=>!x.path.includes('dateRange')).length-firstDataCalls,4);
  const book=XLSX.readFile(b.file),peers=XLSX.utils.sheet_to_json(book.Sheets['竞品流入明细'],{defval:null});
  assert.equal(peers[0]['竞品ID'],'987654321098');assert.equal(peers[0]['资产总体人数'],0);assert.equal(peers[0]['V1浅种草人数'],null);
  const count=f.calls.length;assert.equal((await rebuild({jobId:a.jobId,outputDir:out})).exportStatus,'COMPLETED');assert.equal(f.calls.length,count);
  await resume({jobId:a.jobId,outputDir:out},{session:async()=>{throw Error('completed must stay offline');}});
});
test('resume cannot mix accounts, changed source or new unavailable date ranges',async t=>{
  const out=await temp(t),f=fixture(),a=await start({...basic,outputDir:out,maxUnits:1},{session:f.session});
  await assert.rejects(resume({jobId:a.jobId,outputDir:out},{session:fixture({scope:'other'}).session}),/ACCOUNT_CHANGED/);
  const g=fixture({range:{minDate:'2026-12-01',maxDate:'2026-12-12'}});
  const r=await resume({jobId:a.jobId,outputDir:out},{session:g.session});assert.equal(r.status,'TIME_REJECTED');assert.equal(g.calls.length,1);
  const file=path.join(out,a.jobId,'job.json'),j=await read(file);j.time.period=15;await write(file,j);
  await assert.rejects(resume({jobId:a.jobId,outputDir:out},{session:f.session}),/JOB_CONFIG_CHANGED/);
});
test('429 pauses immediately and persists attempts; successes are never retried',async t=>{
  const out=await temp(t),f=fixture({failAt:3});
  const a=await start({...basic,outputDir:out},{session:f.session});
  assert.equal(a.status,'PAUSED');assert.equal(a.error,'HTTP_429');assert.equal(f.calls.length,3);
  const stored=await status({jobId:a.jobId,outputDir:out});assert.equal(stored.units[0].status,'SUCCESS');assert.equal(stored.units[1].attempts.length,1);
});
test('shared browser coordination and CLI flags are deterministic',()=>{
  assert.equal(coordination(),path.join(os.tmpdir(),'dmp-automation-v3',sha('9222').slice(0,16)));
  assert.throws(()=>coordination('http://example.com:9222'));
  assert.equal(options(['--retry-failed','false']).retryFailed,false);assert.throws(()=>options(['--typo','1']));assert.throws(()=>options(['--period']));
});
test('unsupported offline collection and unknown config never execute',async()=>{
  await assert.rejects(run('flows',{...basic,offline:true}),/OFFLINE_SUPPORTED_ONLY/);
  await assert.rejects(run('flows',{...basic,dryRun:true}),/UNKNOWN_REQUEST_FIELD/);
});
test('source change is rejected before session; raw data changes block offline export',async t=>{
  const out=await temp(t),sourceFile=path.join(out,'source.xlsx'),book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['商品ID'],['123456789012']]),'A');XLSX.writeFile(book,sourceFile);
  const f=fixture(),a=await start({sourceFile,endDate:basic.endDate,period:30,outputDir:out,maxUnits:1},{session:f.session});
  await fs.appendFile(sourceFile,'changed');
  await assert.rejects(resume({jobId:a.jobId,outputDir:out},{session:async()=>{throw Error('should not connect');}}),/INPUT_CHANGED/);
  const job=await read(path.join(out,a.jobId,'job.json'));await fs.appendFile(path.join(job.outputDir,job.units[0].rawFile),' ');
  const result=await rebuild({jobId:a.jobId,outputDir:out});assert.equal(result.exportStatus,'FAILED');assert.equal(result.exportError,'RAW_FILE_CHANGED');
});
test('empty units can be retried once without redoing successful units',async t=>{
  const out=await temp(t),f=fixture(),original=f.s.request;
  f.s.request=async req=>req.path.endsWith('/list')?(f.calls.push(req),{data:{list:[]}}):original(req);
  const a=await start({...basic,outputDir:out},{session:f.session});assert.equal(a.counts.EMPTY,2);
  const before=f.calls.filter(x=>x.path.endsWith('/list')).length;
  await resume({jobId:a.jobId,outputDir:out,retryFailed:true},{session:f.session});
  assert.equal(f.calls.filter(x=>x.path.endsWith('/list')).length,before+2);
  await resume({jobId:a.jobId,outputDir:out,retryFailed:true},{session:f.session});
  assert.equal(f.calls.filter(x=>x.path.endsWith('/list')).length,before+2);
  const j=await status({jobId:a.jobId,outputDir:out});assert.equal(j.units[0].attempts.length,1);assert.equal(j.units[3].attempts.length,2);
});
