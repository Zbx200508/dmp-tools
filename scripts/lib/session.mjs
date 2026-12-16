import {delay, redact} from './store.mjs';
import {coordination,pace,trip} from '../../dmp-asset-flows/scripts/lib/core.mjs';

export async function identity(page) {
  return page.evaluate(() => {
    const cache = globalThis.seajs?.cache || {};
    const M = Object.values(cache).map(m => m.exports).find(m => m?.Vframe);
    const found = [];
    for (const el of document.querySelectorAll('[mx-view]')) {
      const raw = M?.Vframe.get(el.id)?.$v?.updater?.get?.('user');
      const u = raw?.loginUser || raw;
      if (u && (u.memberId || u.userId) && u.shopId) found.push({memberId: String(u.memberId ?? u.userId), shopId: String(u.shopId), label: u.shopName || u.shopTitle || u.nick || ''});
    }
    if(!found.length)try {
      const un=x=>x?.default??x;
      const magix=un(globalThis.seajs?.require('magix'));
      const constants=un(globalThis.seajs?.require('dmp-new/constant'));
      const raw=constants&&magix?.config(`${constants.projectName??'dmp-new'}.user`);
      const u=raw?.loginUser||raw;
      if((u?.memberId||u?.userId)&&(u?.shopId||raw?.shopId))found.push({memberId:String(u.memberId??u.userId),shopId:String(u.shopId??raw.shopId),label:u.shopName||u.shopTitle||u.nick||''});
    }catch{}
    return [...new Map(found.map(x => [x.memberId + ':' + x.shopId, x])).values()];
  });
}
export class Session {
  constructor(account, runtime = {}) {
    this.account = account;
    this.entryUrl = runtime.entryUrl;
    this.portraitIntervalMs = runtime.portraitIntervalMs;
  }
  async connect() {
    const {chromium} = await import('playwright-core');
    try { this.browser = await chromium.connectOverCDP('http://127.0.0.1:9222', {timeout: 15000}); }
    catch { throw Error('BROWSER_UNAVAILABLE：运行start-chrome.ps1，完成登录后再试。'); }
    const pages = this.browser.contexts().flatMap(c => c.pages()).filter(p => { try { return new URL(p.url()).hostname === 'dmp.taobao.com'; } catch { return false; } });
    if (!pages.length) throw Error('PAGE_NOT_FOUND：在专用Chrome打开https://dmp.taobao.com/，登录后返回。');
    const identities = [],readyPages=[];
    for (const page of pages) {
      const candidates = await identity(page);
      if (!candidates.length) continue;
      if (candidates.length !== 1) throw Error('ACCOUNT_UNINITIALIZED：页面账号结构不明确。先完成登录；不要凭页面标题猜账号。见references/discovery.md。');
      identities.push(candidates[0]);
      readyPages.push(page);
      if (this.account && !(await page.locator('body').innerText()).toLowerCase().includes(this.account.label.toLowerCase())) throw Error('ACCOUNT_MISMATCH：已有页面账号名称不同或未初始化。');
    }
    if (!identities.length) throw Error('ACCOUNT_UNINITIALIZED：达摩盘页面尚未完成账号初始化。');
    if (new Set(identities.map(x => `${x.memberId}:${x.shopId}`)).size !== 1) throw Error('MULTIPLE_ACCOUNTS：专用浏览器存在不同账号，请使用者保留本次账号。');
    this.currentAccount = identities[0];
    this.page = await readyPages[0].context().newPage();
    this.page.on('request', request => {
      const u = new URL(request.url());
      if (u.hostname === 'dmp.taobao.com' && u.pathname.startsWith('/api_2/') && u.searchParams.has('_csrf')) this.auth = u;
    });
    const entry=this.entryUrl||'https://dmp.taobao.com/index_new.html#!/crowds-new/list';
    const verifiedUrl=new URL(entry);
    if(verifiedUrl.protocol!=='https:'||verifiedUrl.hostname!=='dmp.taobao.com'||verifiedUrl.username||verifiedUrl.password)throw Error('页面入口必须是现场核实的达摩盘HTTPS地址');
    await this.page.goto(entry, {waitUntil:'domcontentloaded'});
    for (let n = 0; n < 120 && !this.auth; n++) await delay(250);
    if (!this.auth) throw Error('SESSION_NOT_READY：未观察到认证请求。检查登录、验证或页面入口变化，按discovery.md重新发现。');
    for(let n=0;n<120;n++){if((await identity(this.page)).length===1)break;await delay(250);}
    await this.assertAccount();
    return this;
  }
  async assertAccount() {
    const ids = await identity(this.page);
    const expected = this.account || this.currentAccount;
    if (ids.length !== 1 || ids[0].memberId !== String(expected.memberId) || ids[0].shopId !== String(expected.shopId)) throw Error('ACCOUNT_MISMATCH：执行账号发生变化或无法确认。');
    if (this.account && !(await this.page.locator('body').innerText()).toLowerCase().includes(this.account.label.toLowerCase())) throw Error('ACCOUNT_MISMATCH：账号名称不一致。');
  }
  async api(route, method = 'GET', body, params = {}) {
    if (!/^\/api_2\/(?:crowd\/(?:\d+)?|tag\/\d+|analysis\/(?:coverage|tag\/\d+))$/.test(route) && route !== '/api/competition/monitor/list') throw Error('未适配的接口，请先通过页面重新发现，不能猜测调用。');
    await this.assertAccount();
    const isPortraitRead = (method === 'GET' && /^\/api_2\/crowd\/\d+$/.test(route)) || (method === 'POST' && /^\/api_2\/analysis\/tag\/\d+$/.test(route));
    await pace(coordination(), isPortraitRead ? {intervalMs:this.portraitIntervalMs} : undefined);
    const url = new URL(this.auth);
    url.pathname = route;
    for (const k of [...url.searchParams.keys()]) if (!['bizCode','_tb_token_','_csrf','csrfId'].includes(k)) url.searchParams.delete(k);
    for (const [k,v] of Object.entries(params)) url.searchParams.set(k, String(v));
    let response;
    try { response = await this.page.context().request.fetch(url.toString(), {method, data: body ? JSON.stringify(body) : undefined, headers: {'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest',referer:'https://dmp.taobao.com/index_new.html'}, timeout:90000}); }
    catch { throw Error(`NETWORK_UNCERTAIN：${method} ${route}；写操作请先核对实际结果。`); }
    if(response.status()===403)await trip(coordination(),'HTTP_403');
    if(response.status()===429)await trip(coordination(),'HTTP_429');
    let data;
    try { data = await response.json(); } catch { throw Error(`SCHEMA_CHANGED：${method} ${route} HTTP ${response.status()} 返回非JSON`); }
    if (response.status() !== 200 || data.info?.ok !== true) {
      if(Number(data.info?.code)===429)await trip(coordination(),'HTTP_429');
      const kind = [401,403,429].includes(response.status()) || Number(data.info?.code) === 401 ? 'AUTH_OR_RATE_LIMIT' : 'API_FAILED';
      throw Error(`${kind}：${method} ${route} HTTP ${response.status()} ${JSON.stringify(redact(data.info))}`);
    }
    return redact(data);
  }
  async list(kind = 'crowds', onPage = () => {}) {
    return paginate(async currentPage => {
      const r = kind === 'shops'
        ? await this.api('/api/competition/monitor/list', 'GET', undefined, {competitionType:1,pageSize:100,currentPage})
        : await this.api('/api_2/crowd/', 'GET', undefined, {listType:7,pageSize:200,currentPage});
      onPage(currentPage, r.data?.pager?.total);
      return r.data;
    }, kind === 'shops' ? x => String(x.competitorInfo?.shop_id) : x => String(x.crowdId ?? x.id));
  }
  async deleteNative(ids) {
    await this.assertAccount();
    await pace(coordination());
    const results = await Promise.allSettled([
      this.page.waitForResponse(r => r.request().method() === 'DELETE' && new URL(r.url()).hostname === 'dmp.taobao.com' && ids.every(id => decodeURIComponent(new URL(r.url()).pathname).split(/[\/,]/).includes(String(id))), {timeout:90000}),
      this.page.evaluate(async ids => {
        const M = Object.values(globalThis.seajs?.cache || {}).map(m=>m.exports).find(m=>m?.Vframe);
        const el = [...document.querySelectorAll('[mx-view]')].find(e=>/crowds-new\/list-table/.test(e.getAttribute('mx-view')));
        const view = M?.Vframe.get(el?.id)?.$v;
        if (typeof view?.fetch !== 'function') throw Error('原生删除操作不可用');
        await view.fetch([{name:'api_crowd_crowds__delete',pathParams:[ids.join(',')]}]);
      }, ids)
    ]);
    if (results.some(x => x.status === 'rejected')) throw Error('DELETE_AMBIGUOUS：原生操作或响应未确认，请先核对，禁止重发。');
    const r = results[0].value;
    let data; try { data = await r.json(); } catch { throw Error('DELETE_AMBIGUOUS：响应结构异常'); }
    if (r.status() !== 200 || data.info?.ok !== true) throw Error('DELETE_AMBIGUOUS：平台未确认成功');
    return redact(data);
  }
  async close() { if (this.page) await this.page.close().catch(()=>{}); if (this.browser) await this.browser.close(); }
}
export async function paginate(fetchPage, idOf) {
  const rows = []; let expected;
  for (let page = 1; page <= 10000; page++) {
    const data = await fetchPage(page);
    if (!Array.isArray(data?.list) || !Number.isInteger(Number(data.pager?.total)) || Number(data.pager.total) < 0) throw Error('LIST_SCHEMA_CHANGED：缺少list或total');
    const total = Number(data.pager.total);
    if (expected !== undefined && total !== expected) throw Error('LIST_CHANGED：分页期间总数变化，请重新读取');
    expected = total; rows.push(...data.list);
    const ids = rows.map(idOf);
    if (ids.some(id => !id || id === 'undefined') || new Set(ids).size !== rows.length) throw Error('LIST_DUPLICATE：分页重复或ID缺失');
    if (rows.length === total) return rows;
    if (rows.length > total || !data.list.length) throw Error('LIST_INCOMPLETE：分页计数不符');
  }
  throw Error('LIST_INCOMPLETE：超过分页上限');
}
