import test from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {validatePortraitRequest,portraitBody} from '../scripts/lib/portrait-runtime.mjs';

const base={jobId:'portrait-check',outputDir:path.join(tmpdir(),'dmp-portrait-check')};

test('portrait time is checked before a task starts',()=>{
 assert.equal(validatePortraitRequest({...base,periodDays:90}),90);
 assert.throws(()=>validatePortraitRequest({...base,periodDays:120}),/最长 90 天/);
 assert.throws(()=>validatePortraitRequest({...base,periodDays:30,beginDate:'2026-11-01'}),/不能指定历史/);
 assert.throws(()=>validatePortraitRequest({...base,periodDays:30,behaviors:['浏览']}),/固定为购买/);
});

test('portrait request contains one item, purchase, and selected rolling period',()=>{
 const body=portraitBody('123456789012',30,114554);
 const selects=body.selectTagOptionSetDTO.selectTagOptionSetDTO.flatMap(g=>g.selects);
 assert.deepEqual(selects.map(s=>[s.optionGroupId,s.values]),[[303279,'123456789012'],[303280,'4'],[303281,'30']]);
 assert.equal(selects[2].names,'最近30天');
});
