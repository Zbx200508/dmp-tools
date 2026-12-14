import fs from 'node:fs/promises';
import path from 'node:path';
import XLSX from 'xlsx';
import {sha} from './core.mjs';
export function itemId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{7,19}$/.test(value.trim())) throw Error('INVALID_ITEM_ID：需要8–20位精确数字文本');
  return value.trim();
}
const key = v => String(v??'').replace(/\s/g,'').toLowerCase();
export async function inputs(request) {
  const rows = [], source = request.sourceFile ? {file:path.resolve(request.sourceFile)} : null;
  const raw = request.itemIds ?? request.itemId;
  if (source && raw != null) throw Error('CHOOSE_EXCEL_OR_ITEM_IDS');
  if (request.sheets != null && (!Array.isArray(request.sheets) || !request.sheets.length || request.sheets.some(x => typeof x !== 'string'))) throw Error('INVALID_SHEETS');
  if (source) {
    const bytes = await fs.readFile(source.file); source.sha256 = sha(bytes);
    const book = XLSX.read(bytes,{type:'buffer'});
    if (request.sheets?.some(s => !book.SheetNames.includes(s))) throw Error('SHEET_NOT_FOUND');
    for (const name of book.SheetNames.filter(s => !request.sheets || request.sheets.includes(s))) {
      const sheet = book.Sheets[name], matrix = XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,defval:'',blankrows:true,range:0});
      const headers = [];
      matrix.forEach((r,i) => r.forEach((v,c) => { if (['商品id','宝贝id','货品id','item_id','itemid'].includes(key(v))) headers.push({r:i,c}); }));
      if (!headers.length) { if (request.sheets) throw Error('ID_HEADER_NOT_FOUND：'+name); continue; }
      if (headers.length !== 1) throw Error('MULTIPLE_ID_BLOCKS：请先将表单规范为单个商品ID列：'+name);
      const h = headers[0], names = matrix[h.r];
      const col = options => names.findIndex(v => options.includes(key(v)));
      const nc = col(['商品名称','商品名','product_name','title']), cc = col(['类目','品类','category']), rc = col(['原表排名','排名','rank']);
      for (let r=h.r+1;r<matrix.length;r++) {
        const value = matrix[r][h.c]; if (value == null || String(value).trim() === '') continue;
        const cell = sheet[XLSX.utils.encode_cell({r,c:h.c})];
        if (cell?.t === 'n' && !Number.isSafeInteger(cell.v)) throw Error('IMPRECISE_EXCEL_ID：'+name+'!'+(r+1));
        rows.push({itemId:itemId(String(value)),productName:nc<0?'':String(matrix[r][nc]??''),category:cc<0?'':String(matrix[r][cc]??''),rank:rc<0?'':matrix[r][rc]??'',source:{sheet:name,row:r+1}});
      }
    }
  } else if (raw != null) {
    const values = typeof raw === 'string' ? raw.split(/[,，;；\s]+/).filter(Boolean) : raw;
    if (!Array.isArray(values)) throw Error('INVALID_ITEM_IDS');
    values.forEach(value => { const r = typeof value === 'string' ? {itemId:value} : value; rows.push({itemId:itemId(r?.itemId),productName:String(r.productName??''),category:String(r.category??''),rank:r.rank??'',source:{inline:true}}); });
  }
  const seen = new Map(), duplicates = [];
  for (const r of rows) {
    if (seen.has(r.itemId)) { seen.get(r.itemId).sources.push(r.source); duplicates.push({itemId:r.itemId,source:r.source}); }
    else { const {source,...record} = r; seen.set(r.itemId,{...record,sources:[source]}); }
  }
  if (!seen.size) throw Error('NO_VALID_ITEMS'); if (seen.size>1000) throw Error('MAX_1000_ITEMS');
  return {records:[...seen.values()],source,duplicates,inputRows:rows.length};
}
