export const metricBuckets=['item_base_control','item_manage_indicator','item_promotion_indicator','item_flow_indicator','item_paid_free','item_investor'];
export function successful(entry){const r=entry?.response;return !!r&&(r.info?.ok===true||r.info?.ok!==false&&String(r.info?.code)==='0');}
export function entryIncludesTarget(entry,itemId){
 const b=entry.request?.body||{},id=String(itemId);
 return [b.entityId,b.compareItemId,...(Array.isArray(b.competitorIds)?b.competitorIds:[b.competitorIds])].some(x=>String(x)===id);
}
export function verifiedEntries(entries,itemId,dateRange=null){
 const latest=new Map();
 for(const e of entries||[]){
  if(!successful(e)||itemId&&!entryIncludesTarget(e,itemId))continue;
  const b=e.request?.body||{};
  if(dateRange&&(b.beginDate!==dateRange.beginDate||b.endDate!==dateRange.endDate))continue;
  const key=JSON.stringify([b.entityId,b.compareItemId,b.competitorIds,b.beginDate,b.endDate,b.peerBeginDate,b.peerEndDate]);
  latest.set(key,e);
 }
 return [...latest.values()].reverse();
}
export function assessCapture(capture,itemId,dateRange=null){
 const validation=metricBuckets.map(bucket=>{
  const all=capture?.captures?.[bucket]||[];
  const matching=all.filter(e=>successful(e)&&entryIncludesTarget(e,itemId)&&(!dateRange||e.request?.body?.beginDate===dateRange.beginDate&&e.request?.body?.endDate===dateRange.endDate));
  // Empty successful structures are valid platform no-values, distinct from a
  // missing or rejected request. Export leaves those values empty.
  return{bucket,status:matching.length?'verified':'missing_or_rejected',count:matching.length};
 });
 return{complete:validation.every(x=>x.status==='verified'),validation};
}
