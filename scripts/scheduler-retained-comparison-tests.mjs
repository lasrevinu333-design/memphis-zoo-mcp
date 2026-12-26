// Source only. Do not execute reconstructed historical drivers.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {beforeArchiveMove,beforeAuditChanges} from './fixtures/archived-week-comparisons.mjs';
import {selectCanonical304Source} from './fixtures/sealed-canonical304-source-fixture.mjs';
import {restoreSchedulerProofSource} from './fixtures/current-scheduler-source-profiles.mjs';
const digest=text=>createHash('sha256').update(text).digest('hex');
const {profiles}=JSON.parse(readFileSync(new URL('./fixtures/current-scheduler-source-profile-deltas.json',import.meta.url)));
for(const {profile,path,prior_sha256} of profiles){
 test('complete retained source comparison '+profile,()=>{
  const source=readFileSync(new URL('../'+path,import.meta.url),'utf8');
  const view=value=>restoreSchedulerProofSource(profile,value);
  const prior=view(source);
  assert.equal(digest(prior),prior_sha256);
  if(profile==='LUNCH_FUSED_TEST_CURRENT_WORKER'){
   const historical=beforeAuditChanges(path,source,true);
   assert.notEqual(historical,source);
   for(const change of [historical,prior,source.replace(/\S/,'!')])assert.throws(()=>view(change));
  }
  if(['OPERATION_DEADLINE_TEST_FIXED_RANK','MORNING_ABSOLUTE_DEADLINE_DRIVER','WORKER_FIXED_PENDING_STAFFING'].includes(profile)){
   const intermediate=profile.startsWith('WORKER_')?selectCanonical304Source(path,source):beforeArchiveMove(path,source,true);
   for(const changed of [source.slice(1),source.replace(/\S/,'!'),intermediate,prior,
     intermediate.replace('./fixtures/historical-recurring-preview.mjs','../src/static-weekly-recurring-preview.js')]){
    assert.notEqual(changed,source);
    assert.throws(()=>view(changed));
   }
  }
 });
}

test('earlier Dashboard and manager reads cannot enter as the current API entry point',()=>{
 const path='src/index.js',source=readFileSync(new URL('../'+path,import.meta.url),'utf8');
 const earlier=beforeAuditChanges(path,source,true);
 const historical=beforeArchiveMove(path,source,true);
 for(const text of [earlier,historical,source.replace('recheckMapManager','RECHECKMapManager')]){
  assert.notEqual(text,source);
  assert.throws(()=>beforeArchiveMove(path,text,true),/Current scheduling input changed/);
  assert.equal(beforeArchiveMove(path,text),text);
 }
});
