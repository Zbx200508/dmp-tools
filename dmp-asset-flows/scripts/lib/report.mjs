import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import XLSX from 'xlsx';
import {labels} from './schema.mjs';
import {read,write,sha} from './core.mjs';
const metricKeys = ['viewUv','v1Uv','v2Uv','iUv','eUv'];
const metricNames = ['资产总体人数','V1浅种草人数','V2深种草人数','I首购人数','E复购人数'];
export async function tablesFor(job) {
  const overview=[],channels=[],inflow=[],outflow=[],audit=[],raw=[];
  const records = new Map(job.records.map(x=>[x.itemId,x]));
  for (const u of job.units) {
    const r=records.get(u.itemId), base={'类目':r.category,'原表排名':r.rank,'分析商品ID':r.itemId,'分析商品名称':r.productName,'开始日期':job.time.beginDate,'截止日期':job.time.endDate,'周期天数':job.time.period};
    const direction=u.direction===1?'流入':u.direction===2?'流出':'';
    audit.push({...base,数据种类:u.kind,方向:direction,资产筛选:u.statusId==null?'不适用':labels[u.statusId],状态:u.status,返回条数:u.rowCount??null,采集时间:u.capturedAt??'',尝试次数:u.attempts.length,错误:u.error??''});
    if (!['SUCCESS','EMPTY'].includes(u.status)) continue;
    const rawPath=path.join(job.outputDir,u.rawFile);
    if(u.rawSha256&&sha(await fs.readFile(rawPath))!==u.rawSha256)throw Error('RAW_FILE_CHANGED');
    const capture=await read(rawPath);
    if (JSON.stringify(capture.request)!==JSON.stringify(u.request) || capture.scope!==job.scope) throw Error('RAW_METADATA_MISMATCH');
    raw.push({...base,数据种类:u.kind,方向:direction,资产筛选:u.statusId==null?'不适用':labels[u.statusId],文件:u.rawFile,采集时间:u.capturedAt});
    const list=capture.response.data.list;
    for (const [i,row] of list.entries()) {
      if (u.kind==='overview') {
        if (!job.options.statusIds.includes(Number(row.statusId))) continue;
        overview.push({...base,资产状态:labels[Number(row.statusId)],流入资产人数:row.inflowUv??null,流出资产人数:row.outflowUv??null,净流入人数:typeof row.inflowUv==='number'&&typeof row.outflowUv==='number'?row.inflowUv-row.outflowUv:null});
      } else if (u.kind==='channels') {
        const append=(v,parent,level)=>{
          const name=v.channelName??v.name??v.key;
          channels.push({...base,方向:direction,父渠道:parent,渠道:name,层级:level,...Object.fromEntries(metricKeys.map((k,i)=>[metricNames[i],v[k]??null])),其他字段:JSON.stringify(v)});
          for (const child of v.subChannelList??[]) append(child,name,level+1);
        }; append(row,'',1);
      } else {
        const dest=u.direction===1?inflow:outflow;
        dest.push({...base,资产筛选:labels[u.statusId],竞品排名:i+1,竞品ID:String(row.id),竞品名称:row.name,...Object.fromEntries(metricKeys.map((k,i)=>[metricNames[i],row[k]??null])),竞品价格:row.reservePrice??null,竞品类目:row.cateName??'',竞品链接:row.detailUrl??'',其他字段:JSON.stringify(row)});
      }
    }
  }
  const notes = [
    ['店铺',job.accountLabel],['时间范围',`${job.time.beginDate}—${job.time.endDate}，包含首尾`],['竞品范围','仅接口返回的排名列表；历史验证为同叶子类目，不代表全部流向。'],
    ['人数去重','不同商品、竞品和时间段的人群可能重叠，禁止相加当作去重总人数。'],['渠道口径','父渠道包含子渠道，不跨层相加；不通过渠道求和反算概览。渠道不套用竞品资产筛选。'],
    ['品牌','接口未提供独立品牌字段，保留完整竞品名称。'],['资产状态','保留平台标签；首购复购详细定义需官方依据，不等同于自然年新老客。'],['零值与缺失','0为接口明确返回；空白为缺失。失败、空数据见执行记录。'],
    ['原始数据','raw目录保留脱敏后的完整请求参数与响应，原始文件索引列出对应路径。'],['商品来源','输入清单、来源表单与行号、重复记录均保存在job.json及input-snapshot.json中。'],['任务状态',job.status]
  ].map(([字段,说明])=>({字段,说明}));
  const common=['类目','原表排名','分析商品ID','分析商品名称','开始日期','截止日期','周期天数'];
  return [
    {name:'商品资产流向',headers:[...common,'资产状态','流入资产人数','流出资产人数','净流入人数'],rows:overview},
    {name:'渠道明细',headers:[...common,'方向','父渠道','渠道','层级',...metricNames,'其他字段'],rows:channels},
    {name:'竞品流入明细',headers:[...common,'资产筛选','竞品排名','竞品ID','竞品名称',...metricNames,'竞品价格','竞品类目','竞品链接','其他字段'],rows:inflow},
    {name:'竞品流出明细',headers:[...common,'资产筛选','竞品排名','竞品ID','竞品名称',...metricNames,'竞品价格','竞品类目','竞品链接','其他字段'],rows:outflow},
    {name:'执行记录',rows:audit}, {name:'口径说明',rows:notes}, {name:'原始文件索引',rows:raw}
  ];
}
export async function exportJob(job) {
  const file=path.join(job.outputDir,'商品资产流向.xlsx'),temp=path.join(job.outputDir,'export-'+randomUUID()+'.xlsx');
  try {
    const tables=await tablesFor(job),book=XLSX.utils.book_new(),expected=[];
    for (const table of tables) {
      const headers=table.headers??[...new Set(table.rows.flatMap(Object.keys))];
      const data=[headers,...table.rows.map(row=>headers.map(h=>row[h]??null))];
      // Excel cells are limited to 32767 chars. Full JSON always remains in raw/.
      const safe=data.map(row=>row.map(v=>typeof v==='string'&&v.length>32000?v.slice(0,31950)+'…完整值见raw JSON':v));
      const sheet=XLSX.utils.aoa_to_sheet(safe);
      sheet['!autofilter']={ref:sheet['!ref']}; sheet['!cols']=headers.map(h=>({wch:/名称|字段|说明/.test(h)?48:/ID/.test(h)?23:18}));
      for (let r=1;r<safe.length;r++) for (let c=0;c<headers.length;c++) if (/ID$/.test(headers[c]) && sheet[XLSX.utils.encode_cell({r,c})]) { const cell=sheet[XLSX.utils.encode_cell({r,c})]; cell.t='s';cell.v=String(cell.v);cell.z='@'; }
      XLSX.utils.book_append_sheet(book,sheet,table.name);expected.push({name:table.name,rows:safe});
    }
    XLSX.writeFile(book,temp);
    const back=XLSX.readFile(temp);
    for (const t of expected) {
      const actual=XLSX.utils.sheet_to_json(back.Sheets[t.name],{header:1,defval:null,blankrows:true});
      const normalize=matrix=>matrix.map(r=>Array.from({length:t.rows[0].length},(_,i)=>r[i]??null));
      if (JSON.stringify(normalize(actual))!==JSON.stringify(normalize(t.rows))) throw Error('EXCEL_VALUE_MISMATCH:'+t.name);
    }
    await fs.rename(temp,file); job.exportStatus='COMPLETED';job.file=file;job.exportError=null;
    await write(path.join(job.outputDir,'validation.json'),{verifiedAt:new Date().toISOString(),file,sheets:expected.map(t=>({name:t.name,rows:t.rows.length-1})),valuesVerified:true});
  } catch (error) { await fs.unlink(temp).catch(()=>{});job.exportStatus='FAILED';job.exportError=error.code??error.message; }
  return {file:job.file??file,exportStatus:job.exportStatus,exportError:job.exportError};
}
