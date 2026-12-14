import {date,shift,today} from './core.mjs';
export const PERIODS = [1,3,7,15,30];
export function suggestions(endDate, days, bounds) {
  if (!endDate) return [];
  let end = endDate;
  if (bounds) end = end < bounds.minDate ? bounds.minDate : end > bounds.maxDate ? bounds.maxDate : end;
  return [...PERIODS].sort((a,b) => Math.abs(a-days)-Math.abs(b-days)).map(period => ({beginDate:shift(end,1-period),endDate:end,period})).filter(x => !bounds || x.beginDate >= bounds.minDate).slice(0,2);
}
export function localTime(request, currentDay = today()) {
  if (request.endDate === 'latest' || request.endDate === 'today') {
    if (request.endDate === 'today') return localTime({...request,endDate:currentDay},currentDay);
    if (request.beginDate) return {ok:false,status:'TIME_REJECTED',reason:'LATEST_WITH_BEGIN_DATE_NOT_SUPPORTED',periods:PERIODS};
    const period = Number(request.period);
    if (!PERIODS.includes(period)) return {ok:false,status:'TIME_REJECTED',reason:request.period == null?'PERIOD_REQUIRED':'UNSUPPORTED_PERIOD',periods:PERIODS};
    return {ok:true,status:'TIME_UNVERIFIED',time:{endDate:'latest',period},periods:PERIODS};
  }
  let end, begin;
  try { end = date(request.endDate); if (request.beginDate != null) begin = date(request.beginDate); } catch {
    return {ok:false,status:'TIME_REJECTED',reason:request.endDate == null?'END_DATE_REQUIRED':'INVALID_DATE',periods:PERIODS};
  }
  if (begin && begin > end) return {ok:false,status:'TIME_REJECTED',reason:'REVERSED_DATE_RANGE',periods:PERIODS};
  const days = begin ? Math.round((Date.parse(end)-Date.parse(begin))/86400000)+1 : Number(request.period);
  if (begin && request.period != null && Number(request.period) !== days) return {ok:false,status:'TIME_REJECTED',reason:'PERIOD_RANGE_MISMATCH',days,periods:PERIODS};
  if (!PERIODS.includes(days)) return {ok:false,status:'TIME_REJECTED',reason:request.period == null&&!begin?'PERIOD_REQUIRED':'UNSUPPORTED_PERIOD',days:Number.isFinite(days)?days:null,periods:PERIODS,suggestions:suggestions(end,days||30)};
  const time = {beginDate:begin||shift(end,1-days),endDate:end,period:days};
  if (end > currentDay) return {ok:false,status:'TIME_REJECTED',reason:'FUTURE_END_DATE',time,periods:PERIODS,suggestions:suggestions(currentDay,days)};
  return {ok:true,status:'TIME_UNVERIFIED',time,periods:PERIODS};
}
export function verifyBounds(local, bounds) {
  if (!local.ok) return local;
  try { date(bounds.minDate); date(bounds.maxDate); } catch { throw Error('SCHEMA_CHANGED_DATE_RANGE'); }
  if (bounds.minDate > bounds.maxDate) throw Error('SCHEMA_CHANGED_DATE_RANGE');
  const t = local.time.endDate === 'latest' ? {...local.time,endDate:bounds.maxDate,beginDate:shift(bounds.maxDate,1-local.time.period)} : local.time;
  let reason;
  if (t.endDate < bounds.minDate || t.endDate > bounds.maxDate) reason = 'END_DATE_UNAVAILABLE';
  else if (t.beginDate < bounds.minDate) reason = 'COVERAGE_BEFORE_MIN_UNVERIFIED';
  if (reason) return {ok:false,status:'TIME_REJECTED',reason,time:t,bounds,periods:PERIODS,suggestions:suggestions(t.endDate,t.period,bounds)};
  return {ok:true,status:'TIME_READY',time:t,bounds,periods:PERIODS};
}
