import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {paginate} from '../scripts/lib/session.mjs';
import {sameTree,portraitBody,validatePlan} from '../scripts/lib/plan.mjs';
import {categoryRows,create,remove} from '../scripts/lib/actions.mjs';
import {redact,save,read} from '../scripts/lib/store.mjs';
import {publicProgress} from '../scripts/lib/progress.mjs';

const tree={operator:1,selectTagOptionSet:[{operator:1,selects:[{tagId:123,tagName:'测试标签',optionGroupId:456,values:'7',names:'示例'}]},{operator:2,selectTagOptionSet:[]}]};
const account={label:'示例账号',memberId:'100',shopId:'200'};
test('用户进度不返回诊断字段或原始报错，后台记录仍然保留',()=>{
  const state={id:'one',title:'建立人群',status:'stopped',action:'create',total:5,counts:{completed:2},stage:'POST /api_2/crowd/',current:'内部标签ID',error:'NETWORK_UNCERTAIN：private',pid:123,outputs:['private/path'],events:[{message:'raw'}]};
  const view=publicProgress(state);
  assert.deepEqual(Object.keys(view).sort(),['id','title','status','demo','total','completed','message'].sort());assert.equal(view.message,'已保留当前进度');assert.equal(view.completed,2);assert.equal(JSON.stringify(view).includes('private'),false);assert.match(state.error,/private/);
});
async function context(){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dmp-test-'));return{dir,state:{},check:async()=>{},update:async()=>{},output:()=>{},done:async()=>{},clean:()=>fs.rm(dir,{recursive:true,force:true})};}
test('分页不把pageNum当作总页数；重复和总量变化不能静默通过',async()=>{
  const rows=await paginate(async n=>({list:n===1?[{id:1},{id:2}]:[{id:3}],pager:{total:3,pageNum:n}}),x=>String(x.id));assert.equal(rows.length,3);
  await assert.rejects(paginate(async()=>({list:[{id:1}],pager:{total:2}}),x=>String(x.id)),/DUPLICATE/);
  await assert.rejects(paginate(async n=>({list:[{id:n}],pager:{total:n===1?3:4}}),x=>String(x.id)),/CHANGED/);
});
test('条件比对保留公式结构；平台元数据不影响一致性',()=>{
  const live=structuredClone(tree);live.tagFrom=0;live.selectTagOptionSet[0].selects[0].values=7;live.selects=[];
  assert.equal(sameTree(tree,live),true);live.selectTagOptionSet[0].operator=2;assert.equal(sameTree(tree,live),false);
});
test('画像必须绑定顶层ID和完整节点，不携带旧人群条件',()=>{
  const body=portraitBody({crowdId:'$CROWD_ID',selectTagOptionSet:{operator:1,selectTagOptionSet:['$CROWD']}},{id:999,crowdName:'新包',storageType:1,selectTagOptionSet:tree});
  assert.equal(body.crowdId,999);assert.equal(body.selectTagOptionSet.selectTagOptionSet[0].id,999);assert.equal(sameTree(body.selectTagOptionSet.selectTagOptionSet[0],tree),true);
  const p={version:1,title:'画像',action:'portraits',account,resolution:{userIntent:'查询'},items:[{key:'one',id:'999',name:'新包'}],tags:[{id:'123',body:{crowdId:'$CROWD_ID'}}]};
  assert.throws(()=>validatePlan(p),/绑定/);
});
test('删除配置需要授权记录，凭证不能进入配置或回执',()=>{
  const p={version:1,title:'删除',action:'delete',account,resolution:{userIntent:'删除示例',userAuthorization:'用户要求删除清单中的包'},items:[{key:'one',id:'999',name:'示例'}]};assert.equal(validatePlan(p),p);
  p.runtime={token:'secret'};assert.throws(()=>validatePlan(p),/凭证/);
  assert.deepEqual(redact({entityInfo:{token:'secret',id:1},cookie:'secret',x:'ok'}),{entityInfo:{id:1},x:'ok'});
});
test('类目验证父链完整，不能跨根或丢失父节点',()=>{
  const tag={options:[{id:1,optionValue:10,optionName:'根',optionGroupId:9},{id:2,optionValue:20,optionName:'子',optionGroupId:9,parentOptionId:1}]};
  assert.deepEqual(categoryRows(tag,9)[1].path.map(x=>x.id),['10','20']);tag.options.shift();assert.throws(()=>categoryRows(tag,9),/PARENT_MISSING/);
});
test('创建结果不明确时不重发POST；可通过同名完整条件回读核对',async()=>{
  const ctx=await context();let posts=0;
  const item={key:'one',name:'示例',request:{crowdName:'示例',validDate:'2099-01-01',selectTagOptionSet:tree}};
  const p={account,items:[item]};
  const api=async route=>{if(route==='/api_2/tag/123')return{data:{tag:{tagName:'测试标签',options:[{optionGroupId:456}]}}};if(route==='/api_2/analysis/coverage')return{info:{ok:true}};if(route==='/api_2/crowd/'){posts++;throw Error('NETWORK_UNCERTAIN');}return{data:{crowd:{crowdId:999,crowdName:'示例',memberId:100,selectTagOptionSet:tree}}};};
  try{
    const session={api,list:async()=>[]};await assert.rejects(create(p,ctx,session),/UNCERTAIN/);assert.equal(posts,1);
    await assert.rejects(create(p,ctx,session),/UNRESOLVED/);assert.equal(posts,1);
    session.list=async()=>[{crowdId:999,crowdName:'示例'}];await create(p,ctx,session);assert.equal(posts,1);assert.equal((await read(path.join(ctx.dir,'create-receipt.json'))).status,'complete');
  }finally{await ctx.clean();}
});
test('删除前核对全部目标；任何名称不符都不能先删除前一批',async()=>{
  const ctx=await context();let deletes=0;
  const p={account,items:[{key:'one',id:'1',name:'正确'},{key:'two',id:'2',name:'应有名称'}]};
  const session={list:async()=>[{id:1,crowdName:'正确'},{id:2,crowdName:'实际名称'}],api:async route=>({data:{crowd:{id:route.endsWith('/1')?1:2,memberId:100,crowdName:route.endsWith('/1')?'正确':'实际名称'}}}),deleteNative:async()=>deletes++};
  try{await assert.rejects(remove(p,ctx,session),/MISMATCH/);assert.equal(deletes,0);}finally{await ctx.clean();}
});
test('删除结果不明确后不重发，非目标缺失不能报告成功',async()=>{
  const ctx=await context();let deletes=0;
  const p={account,items:[{key:'one',id:'1',name:'示例'}]};
  const session={list:async()=>[{id:1,crowdName:'示例'},{id:2,crowdName:'其他'}],api:async()=>({data:{crowd:{id:1,memberId:100,crowdName:'示例'}}}),deleteNative:async()=>{deletes++;throw Error('DELETE_AMBIGUOUS');}};
  try{
    await assert.rejects(remove(p,ctx,session),/AMBIGUOUS/);await assert.rejects(remove(p,ctx,session),/UNRESOLVED/);assert.equal(deletes,1);
    session.list=async()=>[];await assert.rejects(remove(p,ctx,session),/非目标/);assert.equal(deletes,1);
  }finally{await ctx.clean();}
});
