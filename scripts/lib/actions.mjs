import fs from 'node:fs/promises';
import path from 'node:path';
import {read, optional, save, hash, now, delay, redact} from './store.mjs';
import {flat, sameTree, portraitBody} from './plan.mjs';

const idOf = x => String(x.crowdId ?? x.id);
function assertCrowd(crowd, item, account, tree) {
  if (!crowd || String(crowd.memberId) !== String(account.memberId) || crowd.crowdName !== item.name || (item.id && idOf(crowd) !== String(item.id))) throw Error(`CROWD_MISMATCH：${item.name} 的账号、ID或名称不符`);
  if (tree && !sameTree(crowd.selectTagOptionSet, tree)) throw Error(`CONDITION_MISMATCH：${item.name} 的实际条件不符`);
}
export async function discover(p, ctx, session) {
  const d = p.discovery;
  let result;
  if (['crowds','shops'].includes(d.kind)) {
    ctx.state.stage = d.kind === 'shops' ? '读取店铺来源' : '读取人群列表'; await ctx.update();
    result = await session.list(d.kind, (page,total) => { ctx.state.current = `第${page}页 / 平台共${total}项`; });
    if (d.kind === 'shops') result = result.map(x => ({id:String(x.competitorInfo.shop_id),name:x.competitorInfo.shop_name}));
  } else if (['tags','categories'].includes(d.kind)) {
    if (!d.tagIds?.length || !d.tagIds.every(x=>/^\d+$/.test(String(x)))) throw Error('请AI先通过目录或页面确认tagIds；未知ID不能猜测。');
    result = [];
    for (const id of d.tagIds) {
      await ctx.check(); ctx.state.current = `查询标签 ${id}`; await ctx.update();
      const response = await session.api('/api_2/tag/'+id);
      const tag = response.data?.tag;
      if (!tag?.tagName) throw Error('TAG_SCHEMA_CHANGED：标签结构变化');
      result.push({id:String(id),name:tag.tagName,definition:tag});
    }
    if (d.kind === 'categories') result = result.map(t => ({...t,categories:categoryRows(t.definition, d.optionGroupId)}));
  } else {
    await session.page.bringToFront();
    ctx.state.stage = '等待现场发现'; ctx.state.current = '请在专用Chrome新开的达摩盘页操作标签选择或画像分析；只采集读取请求和画像分析请求。'; await ctx.update();
    result = []; const pending = new Set();
    const listener = response => {
      const work = (async () => {
        const url = new URL(response.url()), request = response.request();
        if (url.hostname !== 'dmp.taobao.com' || !url.pathname.startsWith('/api_2/')) return;
        if (request.method() !== 'GET' && !/^\/api_2\/analysis\/(tag\/\d+|coverage)$/.test(url.pathname)) return;
        let json; try { json = await response.json(); } catch { return; }
        if (result.length >= 500) return;
        let body;try{body=request.postDataJSON();}catch{}
        result.push(redact({at:now(),route:url.pathname,method:request.method(),body,httpStatus:response.status(),response:json}));
      })().catch(()=>{});
      pending.add(work); work.finally(()=>pending.delete(work));
    };
    session.page.on('response',listener);
    try { const seconds = Math.min(600, Math.max(10, Number(d.captureSeconds)||90)); for (let n=0;n<seconds;n++) { await ctx.check(); await delay(1000); ctx.state.current = `现场采集 ${n+1}/${seconds}秒，已记录${result.length}条`; await ctx.update(); } }
    finally { session.page.off('response',listener); await Promise.allSettled([...pending]); }
  }
  const file = path.join(ctx.dir,'discovery.json'); await save(file,{account:p.account,kind:d.kind,at:now(),result});
  ctx.output(file); await ctx.done('discovery', '平台对象已读取');
}
export function categoryRows(tag, groupId) {
  if (!groupId) throw Error('先读取标签定义，现场确认类目optionGroupId');
  const options = (tag.options || []).filter(o=>String(o.optionGroupId)===String(groupId));
  const byId = new Map(options.map(o=>[String(o.id),o]));
  return options.map(o => {
    const chain = []; let current = o; const seen = new Set();
    while (current) {
      if (seen.has(String(current.id))) throw Error('CATEGORY_CYCLE：类目树存在循环');
      seen.add(String(current.id)); chain.unshift({id:String(current.optionValue),name:current.optionName});
      if (!current.parentOptionId || String(current.parentOptionId)==='0') break;
      current = byId.get(String(current.parentOptionId));
      if (!current) throw Error('CATEGORY_PARENT_MISSING：父链不完整，不能确认类目');
    }
    return {id:String(o.optionValue),name:o.optionName,path:chain,rootId:chain[0]?.id};
  });
}
export async function create(p, ctx, session) {
  const receiptFile = path.join(ctx.dir,'create-receipt.json');
  const receipt = await optional(receiptFile,{rows:{}});
  const persist = () => save(receiptFile,receipt);
  ctx.output(receiptFile);
  ctx.state.stage = '核验标签与已有包'; await ctx.update();
  const tags = new Map();
  for (const item of p.items) for (const select of flat(item.request.selectTagOptionSet)) {
    if (!tags.has(String(select.tagId))) {
      const response = await session.api('/api_2/tag/'+select.tagId);
      const tag = response.data?.tag;
      if (!tag?.tagName) throw Error('标签无法读取，先重新发现');
      tags.set(String(select.tagId),tag);
    }
    const tag = tags.get(String(select.tagId));
    if (tag.tagName !== select.tagName) throw Error(`标签名称与现场结果不符：${select.tagId}`);
    const groups = [...(tag.options || []),...(tag.optionGroups || [])];
    if (!groups.some(g=>String(g.optionGroupId ?? g.id)===String(select.optionGroupId))) throw Error(`标签选项组无法现场验证：${select.tagId}/${select.optionGroupId}，请AI检查定义或页面捕获。`);
  }
  let all = await session.list();
  for (const item of p.items) {
    await ctx.check(); ctx.state.current = item.name; ctx.state.stage = '创建与回读核验'; await ctx.update();
    const saved = receipt.rows[item.key] || (receipt.rows[item.key]={name:item.name,status:'pending'});
    const matches = all.filter(c=>c.crowdName===item.name);
    if (matches.length>1) throw Error('同名包不唯一：'+item.name);
    if (matches.length===1) {
      const id = idOf(matches[0]);
      if (saved.id && String(saved.id)!==id) throw Error('同名人群ID与回执不同，停止核对');
      const detail = await session.api('/api_2/crowd/'+id);
      assertCrowd(detail.data?.crowd,item,p.account,item.request.selectTagOptionSet);
      Object.assign(saved,{id,status:saved.response?'created_verified':'existing_verified',detail}); await persist();
      await ctx.done(item.key,item.name,saved.response?'success':'skipped'); continue;
    }
    if (['sending','CREATE_AMBIGUOUS','accepted','created_verified','existing_verified'].includes(saved.status)) throw Error(`CREATE_UNRESOLVED：${item.name} 先核对平台实际结果，不重发`);
    if (new Date(item.request.validDate+'T23:59:59+08:00').getTime() <= Date.now()) throw Error('人群有效期已过，请AI更新任务方案');
    saved.coverage = await session.api('/api_2/analysis/coverage','POST',{selectTagOptionSet:item.request.selectTagOptionSet});
    await ctx.check();
    saved.status='sending'; await persist();
    try { saved.response = await session.api('/api_2/crowd/','POST',item.request); }
    catch(e) { saved.status=['DAILY_REQUEST_BUDGET','RISK_COOLDOWN','BUDGET_STATE_INVALID'].includes(e.code)?'ready':'CREATE_AMBIGUOUS'; await persist(); throw e; }
    saved.id = saved.response.data?.crowdId;
    if (!saved.id) { saved.status='CREATE_AMBIGUOUS'; await persist(); throw Error('创建响应缺少ID，先核对平台'); }
    saved.status='accepted'; await persist();
    saved.detail=await session.api('/api_2/crowd/'+saved.id);
    assertCrowd(saved.detail.data?.crowd,item,p.account,item.request.selectTagOptionSet);
    saved.status='created_verified'; await persist(); all.push({crowdName:item.name,crowdId:saved.id});
    await ctx.done(item.key,item.name);
    await delay(Math.max(15000,Number(p.runtime?.crowdIntervalMs)||15000));
  }
  ctx.state.stage='核对最终列表'; await ctx.update(); all=await session.list();
  for (const item of p.items) if (all.filter(c=>c.crowdName===item.name&&idOf(c)===String(receipt.rows[item.key].id)).length!==1) throw Error('最终列表核对失败：'+item.name);
  receipt.status='complete'; receipt.finishedAt=now(); await persist();
}
export async function portraits(p, ctx, session) {
  const captures=[];
  for (const item of p.items) {
    await ctx.check(); const detail=await session.api('/api_2/crowd/'+item.id); const crowd=detail.data?.crowd;
    assertCrowd(crowd,item,p.account,item.expectedTree);
    const file=path.join(ctx.dir,'portraits',item.key+'.json');
    const capture=await optional(file,{crowdId:String(item.id),crowdName:item.name,...item.dimensions,tagAnalysisByTagId:{}});
    for (const tag of p.tags) {
      await ctx.check(); ctx.state.stage='导出画像'; ctx.state.current=`${item.name} · ${tag.name || tag.id}`; await ctx.update();
      const body=portraitBody(tag.body,{...crowd,id:item.id}); const prior=capture.tagAnalysisByTagId[tag.id]?.[0];
      const key=item.key+'-'+tag.id;
      if (prior?.response?.info?.ok && hash(prior.request.bodyJson)===hash(body)) { await ctx.done(key,ctx.state.current,'skipped'); continue; }
      const response=await session.api('/api_2/analysis/tag/'+tag.id,'POST',body);
      const rows=response.data?.chartDataFull??response.data?.chartData;
      if (!Array.isArray(rows)||rows.some(r=>String(r.tagId)!==String(tag.id))) throw Error('画像结构变化或标签串号');
      capture.tagAnalysisByTagId[tag.id]=[{request:{bodyJson:body},response,status:rows.length?'captured':'empty',capturedAt:now()}];
      await save(file,capture); await ctx.done(key,ctx.state.current);
    }
    capture.status='complete'; await save(file,capture); captures.push(capture);
    await delay(Math.max(15000,Number(p.runtime?.crowdIntervalMs)||15000));
  }
  const file=path.join(ctx.dir,'portrait-report.json'); await save(file,{status:'complete',scope:p.resolution,execution:{captures}}); ctx.output(file);
}
export async function remove(p,ctx,session) {
  const file=path.join(ctx.dir,'delete-receipt.json');
  const receipt=await optional(file,{status:'preflight',rows:{},protectedIds:null}); ctx.output(file);
  let all=await session.list(); const targetIds=new Set(p.items.map(x=>String(x.id)));
  if (!receipt.protectedIds) { receipt.protectedIds=all.filter(c=>!targetIds.has(idOf(c))).map(idOf); await save(path.join(ctx.dir,'delete-before.json'),all.filter(c=>targetIds.has(idOf(c)))); await save(file,receipt); }
  // Verify every selected crowd before the first deletion, not one batch at a time.
  for (const item of p.items) {
    const row=receipt.rows[item.key] || (receipt.rows[item.key]={id:String(item.id),name:item.name,status:'pending'});
    const existing=all.find(c=>idOf(c)===String(item.id));
    if (!existing) { row.status=['sending','accepted','DELETE_AMBIGUOUS','deleted_verified'].includes(row.status)?'deleted_verified':'already_absent'; continue; }
    if (['sending','DELETE_AMBIGUOUS','accepted','deleted_verified'].includes(row.status)) throw Error('DELETE_UNRESOLVED：目标仍存在，先核对原删除结果：'+item.name);
    const detail=await session.api('/api_2/crowd/'+item.id);
    assertCrowd(detail.data?.crowd,item,p.account,item.expectedTree);
    if (String(existing.extra?.isEnableDelete)==='false') throw Error('平台禁止删除：'+item.name);
    row.status='ready'; row.detail=detail;
  }
  await save(file,receipt);
  for (let n=0;n<p.items.length;n+=25) {
    await ctx.check(); const batch=p.items.slice(n,n+25).filter(x=>receipt.rows[x.key].status==='ready');
    if (!batch.length) continue;
    ctx.state.stage='批量删除'; ctx.state.current=`第${Math.floor(n/25)+1}批 · ${batch.length}个`; await ctx.update();
    // Re-read identity and exact name/conditions immediately before each mutating batch.
    for (const item of batch) { const d=await session.api('/api_2/crowd/'+item.id); assertCrowd(d.data?.crowd,item,p.account,item.expectedTree); }
    await ctx.check();
    for (const x of batch) receipt.rows[x.key].status='sending'; await save(file,receipt);
    try { await session.deleteNative(batch.map(x=>String(x.id))); }
    catch(e) { for (const x of batch) receipt.rows[x.key].status=['DAILY_REQUEST_BUDGET','RISK_COOLDOWN','BUDGET_STATE_INVALID'].includes(e.code)?'ready':'DELETE_AMBIGUOUS'; await save(file,receipt); throw e; }
    for (const x of batch) receipt.rows[x.key].status='accepted'; await save(file,receipt);
  }
  ctx.state.stage='核对删除结果与非目标包'; await ctx.update(); all=await session.list(); const remaining=new Set(all.map(idOf));
  if (receipt.protectedIds.some(id=>!remaining.has(id))) throw Error('非目标人群缺失，需要人工核查');
  for (const item of p.items) {
    if (remaining.has(String(item.id))) throw Error('目标仍存在：'+item.name);
    const row=receipt.rows[item.key]; if(row.status!=='already_absent') row.status='deleted_verified';
    await save(file,receipt); await ctx.done(item.key,item.name,row.status==='already_absent'?'skipped':'success');
  }
  receipt.status='complete';receipt.protectedCount=receipt.protectedIds.length;await save(file,receipt);
}
export async function demo(p,ctx) {
  const stages=['识别需求与账号（演示）','查找标签、类目和店铺（演示）','校验公式与参数（演示）','后台执行与结果核验（演示）'];
  for (let n=0;n<12;n++) { await ctx.check();ctx.state.stage=stages[Math.floor(n/3)];ctx.state.current=`示例人群 ${n+1} / 12`;await ctx.update();await delay(Number(p.demoDelayMs)||700);await ctx.done('demo-'+n,ctx.state.current); }
  const file=path.join(ctx.dir,'demo-result.json');await save(file,{demo:true,message:'仅演示本地任务、进度和恢复；未连接达摩盘。'});ctx.output(file);
}
