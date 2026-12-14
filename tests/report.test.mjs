import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import {report} from '../scripts/lib/report.mjs';
import {save} from '../scripts/lib/store.mjs';

test('合表保留零值和真正缺失；不冻结标题；重新读取文件可核对',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dmp-report-test-'));
  const row=(value,rate)=>({tagId:11,tagOptionGroupId:12,optionId:value,optionValue:value,optionName:'标签'+value,tagName:'示例标签',rate});
  const capture=(id,shop,rows)=>({crowdId:String(id),crowdName:shop,status:'complete',shop,category:'测试类目',tagAnalysisByTagId:{11:[{request:{bodyJson:{crowdId:id}},response:{info:{ok:true},data:{chartDataFull:rows}}}]}});
  try{
    const source=path.join(dir,'source.json');await save(source,{status:'complete',execution:{captures:[capture(1,'店铺A',[row(1,0),row(2,0.5)]),capture(2,'店铺B',[row(1,0.25)])]}});
    await report({report:{sources:[source],columnField:'shop',blockField:'category',sheets:[{name:'画像',tagIds:['11']}]}},{dir,state:{},check:async()=>{},update:async()=>{},done:async()=>{},output:()=>{}});
    const wb=new ExcelJS.Workbook();await wb.xlsx.readFile(path.join(dir,'portrait-summary.xlsx'));const sheet=wb.getWorksheet('画像');
    assert.equal(sheet.getCell('A1').value,'测试类目');assert.equal(sheet.getCell('D3').value,0);assert.equal(sheet.getCell('E4').value,null);assert.notEqual(sheet.views[0]?.state,'frozen');assert.equal(sheet.getCell('D3').numFmt,'0.0%');
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
