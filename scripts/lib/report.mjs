import path from 'node:path';
import {read} from './store.mjs';

// Retains the verified pivot key, missing-vs-zero handling and category block layout.
export async function report(p,ctx) {
  const {default:ExcelJS}=await import('exceljs');
  const cfg=p.report,captures=[];
  for(const source of cfg.sources) {
    const r=await read(source);
    if(r.status!=='complete')throw Error('源画像未完整：'+source);
    captures.push(...r.execution.captures);
  }
  if(new Set(captures.map(x=>String(x.crowdId))).size!==captures.length)throw Error('源文件中出现重复人群');
  const columns=cfg.columns || [...new Set(captures.map(x=>x[cfg.columnField]))].map(x=>({value:x,name:String(x)}));
  const blocks=cfg.blocks || [...new Set(captures.map(x=>x[cfg.blockField]))];
  ctx.state.total=blocks.length*cfg.sheets.length;await ctx.update();
  if(columns.some(x=>x.value==null)||blocks.some(x=>x==null))throw Error('源画像缺少报表维度');
  if(new Set(columns.map(x=>String(x.value))).size!==columns.length||new Set(blocks.map(String)).size!==blocks.length)throw Error('报表列或分块不能重复');
  const wb=new ExcelJS.Workbook(),expected=[];
  for(const spec of cfg.sheets) {
    if(!spec.name||spec.name.length>31||/[\\/*?:\[\]]/.test(spec.name)||!spec.tagIds?.length)throw Error('表单名称或标签清单无效');
    const sheet=wb.addWorksheet(spec.name,{views:[{showGridLines:false}]});
    sheet.columns=[{width:18},{width:12},{width:32},...columns.map(()=>({width:14}))];
    for(const block of blocks) {
      await ctx.check();ctx.state.stage='合并画像数据';ctx.state.current=`${spec.name} · ${block}`;await ctx.update();
      const pivot=new Map();
      for(const col of columns) {
        const matches=captures.filter(x=>String(x[cfg.blockField])===String(block)&&String(x[cfg.columnField])===String(col.value));
        if(matches.length!==1)throw Error('每个分块和列必须恰好对应一个人群：'+block+'/'+col.name);
        const c=matches[0];if(c.status!=='complete')throw Error('画像未完成');
        for(const id of spec.tagIds) {
          const e=c.tagAnalysisByTagId[id]?.[0];
          if(!e?.response?.info?.ok||String(e.request.bodyJson.crowdId)!==String(c.crowdId))throw Error('画像标签缺失或人群不符');
          const rows=e.response.data.chartDataFull??e.response.data.chartData;
          if(!Array.isArray(rows))throw Error('画像响应结构变化');
          for(const r of rows) {
            if(String(r.tagId)!==String(id))throw Error('画像标签串号');
            const key=[id,r.tagOptionGroupId,r.optionValue,r.optionId].join('|');
            if(!pivot.has(key))pivot.set(key,{tag:r.tagName,value:String(r.optionValue),label:r.optionName,values:new Map()});
            const row=pivot.get(key);if(row.values.has(String(col.value)))throw Error('分层重复');
            const rate=r.rate==null||r.rate===''?null:Number(r.rate);
            if(rate!==null&&(!Number.isFinite(rate)||rate<0||rate>1.000001))throw Error('占比异常');
            row.values.set(String(col.value),rate);
          }
        }
      }
      const title=sheet.addRow([String(block)]);title.font={bold:true,size:12,color:{argb:'FF164E43'}};
      const header=sheet.addRow(['标签名称','分层值','分层名称',...columns.map(x=>x.name)]);header.height=36;
      header.eachCell(c=>{c.font={bold:true,size:10};c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFF1F4F3'}};c.alignment={vertical:'middle',wrapText:true};});
      for(const r of pivot.values()) {
        const values=[r.tag,r.value,r.label,...columns.map(col=>r.values.get(String(col.value))??null)];
        const row=sheet.addRow(values);row.font={name:'Arial',size:10};
        for(let i=4;i<=values.length;i++)row.getCell(i).numFmt='0.0%';
        expected.push({sheet:sheet.name,row:row.number,values});
      }
      sheet.addRow([]);await ctx.done(spec.name+'-'+block,ctx.state.current);
    }
  }
  const file=path.join(ctx.dir,'portrait-summary.xlsx');await wb.xlsx.writeFile(file);
  const check=new ExcelJS.Workbook();await check.xlsx.readFile(file);
  for(const record of expected)for(let i=0;i<record.values.length;i++) {
    const actual=check.getWorksheet(record.sheet).getRow(record.row).getCell(i+1).value??null;
    if(actual!==(record.values[i]??null))throw Error('保存后单元格校验失败');
  }
  ctx.output(file);
}
