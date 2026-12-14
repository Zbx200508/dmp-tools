import {hash} from './store.mjs';

const numeric = x => /^\d+$/.test(String(x));
const required = (ok, message) => { if (!ok) throw Error(message); };
export function validatePlan(p) {
  required(p?.version === 1 && typeof p.title === 'string' && p.title.trim(), '需要version=1及任务标题');
  required(['demo', 'discover', 'create', 'portraits', 'report', 'delete'].includes(p.action), '不支持的任务类型');
  required(p.resolution && typeof p.resolution.userIntent === 'string', '缺少AI整理的原始业务意图resolution.userIntent');
  if (!['demo','report'].includes(p.action)) {
    required(p.account?.label && numeric(p.account.memberId) && numeric(p.account.shopId), '先识别账号，再填写account.label/memberId/shopId');
    if (p.runtime?.cdp) required(p.runtime.cdp === 'http://127.0.0.1:9222', '仅支持本机9222会话');
  }
  const units = p.items || [];
  if (['create','portraits','delete'].includes(p.action)) {
    required(units.length > 0, '任务清单不能为空');
    required(new Set(units.map(x => x.key)).size === units.length && units.every(x => typeof x.key==='string' && /^[\w-]+$/.test(x.key) && !['__proto__','constructor','prototype'].includes(x.key)), '每个执行项需唯一的字母/数字/横线key，不能使用保留名称');
    required(units.every(x => typeof x.name === 'string' && x.name.trim()), '每个执行项需要名称');
    required(new Set(units.map(x => x.name)).size === units.length, '清单中有重复名称');
  }
  if (p.action === 'create') {
    required(p.resolution.formula && p.resolution.evidence?.length, '创建前需要公式和现场查证证据');
    for (const x of units) {
      required(x.request?.crowdName === x.name && x.request.selectTagOptionSet, '创建请求名称与清单不一致或缺少条件');
      required(x.request.validDate && /^\d{4}-\d{2}-\d{2}$/.test(x.request.validDate), '需现场配置validDate');
      required(flat(x.request.selectTagOptionSet).length > 0, '不能创建空条件人群');
      required(flat(x.request.selectTagOptionSet).every(s => numeric(s.tagId) && numeric(s.optionGroupId) && s.values !== undefined && typeof s.names === 'string'), '标签需要真实tagId、optionGroupId、values、names');
      validateTree(x.request.selectTagOptionSet);
    }
  }
  if (['portraits','delete'].includes(p.action)) required(units.every(x => numeric(x.id)), '必须按精确人群ID执行');
  if (p.action === 'portraits') {
    for(const item of units) required(!Object.keys(item.dimensions||{}).some(k=>['crowdId','crowdName','tagAnalysisByTagId','status','__proto__','constructor','prototype'].includes(k)), 'dimensions不能覆盖画像保留字段');
    required(p.tags?.length > 0 && new Set(p.tags.map(t => String(t.id))).size === p.tags.length, '需要去重的画像标签及当前会话模板');
    for (const tag of p.tags) {
      required(numeric(tag.id) && tag.body && tag.body.crowdId === '$CROWD_ID' && countBindings(tag.body) === 1, '画像模板需要$CROWD_ID及恰好一个$CROWD绑定，禁止沿用历史人群');
      const check=x=>{if(!x||typeof x!=='object')return;required(!(x.id!=null&&x.selectTagOptionSet), '画像模板还含固定人群节点，请整体替换为$CROWD');for(const v of Object.values(x))check(v);};check(tag.body);
    }
  }
  if (p.action === 'delete') {
    required(p.resolution.userAuthorization?.trim(), '需记录用户明确要求删除的范围');
    required(new Set(units.map(x => String(x.id))).size === units.length, '删除ID不能重复');
  }
  if (p.action === 'report') required(p.report?.sources?.length && p.report?.sheets?.length && p.report.columnField && p.report.blockField, '报表需要sources/sheets/columnField/blockField');
  if (p.action === 'discover') required(p.discovery && ['shops','crowds','tags','categories','capture'].includes(p.discovery.kind), 'discovery.kind无效');
  const safe = JSON.stringify(p);
  required(!/"(?:_csrf|_tb_token_|cookie|authorization|password|token)"\s*:/i.test(safe), '配置中不允许保存会话凭证');
  required(safe.length < 8_000_000, '任务配置过大');
  return p;
}
function validateTree(t) {
  required(t && [1,2].includes(Number(t.operator)), '仅接受现场核实过的平台operator=1/2；排除结构必须从UI捕获');
  required(Array.isArray(t.selects || []) && Array.isArray(t.selectTagOptionSet || []), '条件树结构无效');
  for (const child of t.selectTagOptionSet || []) validateTree(child);
}
export function flat(tree) { return [...(tree.selects || []), ...(tree.selectTagOptionSet || []).flatMap(flat)]; }
function normalized(t) {
  // Ignore platform-added IDs, tagFrom, nulls and empty containers; retain Boolean tree and values.
  const children = (t.selectTagOptionSet || []).map(normalized).filter(x => x.selects.length || x.children.length);
  const selects = (t.selects || []).map(s => ({tag: String(s.tagId), group: String(s.optionGroupId), values: String(s.values)})).sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return {operator: Number(t.operator), selects, children};
}
export const sameTree = (a,b) => hash(normalized(a)) === hash(normalized(b));
export function countBindings(x) {
  if (x === '$CROWD') return 1;
  return x && typeof x === 'object' ? Object.values(x).reduce((n,v) => n + countBindings(v), 0) : 0;
}
export function portraitBody(template, crowd) {
  function bind(x) {
    if (x === '$CROWD_ID') return Number(crowd.id ?? crowd.crowdId);
    if (x === '$CROWD') return {...structuredClone(crowd.selectTagOptionSet), id: Number(crowd.id ?? crowd.crowdId), name: crowd.crowdName, storageType: crowd.storageType};
    if (Array.isArray(x)) return x.map(bind);
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k,v]) => [k,bind(v)]));
    return x;
  }
  return bind(template);
}
