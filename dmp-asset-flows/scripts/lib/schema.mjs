import {Pause} from './core.mjs';
export const labels = {0:'资产总体',8001:'V1浅种草',8002:'V2深种草',8003:'I首购',8004:'E复购'};
export function list(response, kind) {
  const data = response?.data;
  if (!data || !Array.isArray(data.list)) throw new Pause('SCHEMA_CHANGED');
  for (const p of [data,data.pager??{},data.pagination??{}]) {
    for (const k of ['total','totalCount','totalNum']) if (p[k]!=null && (!Number.isFinite(Number(p[k])) || Number(p[k])<data.list.length || Number(p[k])>data.list.length)) throw new Pause('PAGINATION_CHANGED');
    if (p.hasNext || p.hasMore || p.nextPage) throw new Pause('PAGINATION_CHANGED');
  }
  const numeric = row => ['viewUv','v1Uv','v2Uv','iUv','eUv','inflowUv','outflowUv'].every(k => row[k]==null || typeof row[k]==='number' && Number.isFinite(row[k]) && row[k]>=0);
  const valid = row => {
    if (!row || typeof row!=='object' || Array.isArray(row) || !numeric(row)) return false;
    if (kind==='overview') return Number(row.statusId) in labels && typeof row.inflowUv==='number' && typeof row.outflowUv==='number';
    if (kind==='peers') return /^[1-9]\d{7,19}$/.test(String(row.id)) && typeof row.name==='string' && typeof row.viewUv==='number';
    return typeof (row.channelName??row.name??row.key)==='string' && (!row.subChannelList || Array.isArray(row.subChannelList)&&row.subChannelList.every(valid));
  };
  if (!data.list.every(valid)) throw new Pause('SCHEMA_CHANGED');
  if (kind==='overview' && new Set(data.list.map(x=>Number(x.statusId))).size!==data.list.length) throw new Pause('SCHEMA_CHANGED');
  return data.list;
}
export function normalizeOptions(request) {
  const statusIds = request.statusIds??[0], datasets = request.datasets??['overview','channels','peers'];
  if (!Array.isArray(statusIds) || !statusIds.length || statusIds.some(x=>!Number.isInteger(x)||!(x in labels))) throw Error('INVALID_STATUS_IDS');
  if (!Array.isArray(datasets) || !datasets.length || datasets.some(x=>!['overview','channels','peers'].includes(x))) throw Error('INVALID_DATASETS');
  return {statusIds:[...new Set(statusIds)],datasets:[...new Set(datasets)]};
}
export function unitsFor(records, options) {
  const units = [];
  const add = (itemId,kind,direction=null,statusId=null) => units.push({key:[itemId,kind,direction??'',statusId??''].join('-'),itemId,kind,direction,statusId,status:'PENDING',attempts:[]});
  // Records remain in source order; each product is completed before the next.
  for (const r of records) {
    if (options.datasets.includes('overview')) add(r.itemId,'overview');
    if (options.datasets.includes('channels')) for (const d of [1,2]) add(r.itemId,'channels',d);
    if (options.datasets.includes('peers')) for (const s of options.statusIds) for (const d of [1,2]) add(r.itemId,'peers',d,s);
  }
  return units;
}
export function endpoint(unit, time) {
  const params = {subjectType:1,subjectId:unit.itemId,endDate:time.endDate,period:String(time.period)};
  if (unit.direction!=null) params.transferType = String(unit.direction);
  if (unit.kind==='peers') params.statusId = String(unit.statusId);
  return {path:unit.kind==='peers'?'/api_2/goods/view/compete/subject/list':'/api_2/goods/view/compete/transfer/'+(unit.kind==='channels'?'channel':'overview'),params};
}
