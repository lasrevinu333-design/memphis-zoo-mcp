import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {test} from 'node:test';
import {openSavedTransitionRecovery} from '../src/static-weekly-dated-transition-postgres.js';
import {postgresJsonbContentDigest as digest} from '../src/static-weekly-schedule-program.js';

const plan=JSON.parse(readFileSync(new URL('./fixtures/schedule-history/custodial-october-dated-plan-20261001.json',import.meta.url)));
const {planDigest,phonePdfRevision,days}=plan;
const {planDigest:_,...body}=plan;
assert.equal(digest(body),planDigest);
const manager={managerId:'96000000-0000-4000-8000-000000000009'};
const publicationId='96000000-0000-4000-8000-000000000010';
const projectionId='96000000-0000-4000-8000-000000000011';
const request={manager,expectedRevision:17,idempotencyKey:'test-recovery',publicationId,projectionId};

function fixture(overrides={}) {
  const calls=[],sql=[];
  let current={persistenceStatus:'PERSISTED',publicationId,projectionId,planDigest,phonePdfRevision,days:structuredClone(days),...overrides};
  let receipt=null;
  const client={release(){sql.push('released');},async query(text,args){
    sql.push(text);
    if(!text.includes('public.custodial_dated_control'))return {rows:[]};
    const [op,encoded]=args, data=JSON.parse(encoded);
    calls.push({op,data,bytes:Buffer.byteLength(encoded)});
    assert.equal(data.managerId,manager.managerId);
    let result;
    if(op==='snapshot')result={authorizedManagerId:manager.managerId,authorityRevision:receipt?18:17};
    else if(op==='receipt')result=receipt;
    else if(op==='current')result=current;
    else if(op==='rollback'){
      const response={publicationId,projectionId,revision:18,planDigest,phonePdfRevision,
        state:'ROLLED_BACK',affectedPhonesUpdated:false,phoneDeliveryState:'PENDING'};
      receipt={request:data.request,response};current=null;result=response;
    }else assert.fail('unexpected operation '+op);
    return {rows:[{data:structuredClone(result)}]};
  }};
  const store=openSavedTransitionRecovery({connect:async()=>client});
  assert.deepEqual(Object.keys(store).sort(),['rollback','status']);
  return {store,sql,calls,current,get receipt(){return receipt;}};
}
test('the release configuration has no expired four-day schedule',()=>{
  assert.equal(existsSync(new URL('../config/'+['custodial','october','dated','plan','20261001.json'].join('-'),import.meta.url)),false);
});
test('a status lookup verifies the manager without sending an expired plan',async()=>{
  const {store,calls}=fixture();
  assert.deepEqual(await store.status(request),{state:'NOT_FOUND',phoneDeliveryState:'PENDING'});
  assert.deepEqual(calls.map(row=>row.op),['snapshot','receipt']);
  assert.ok(calls.every(row=>row.bytes<512));
  assert.deepEqual(calls[0].data,{managerId:manager.managerId,authorityOnly:true});
});
test('exact rollback and repeat preserve the original receipt without resending the rows',async()=>{
  const f=fixture(),result=await f.store.rollback(request);
  assert.equal(result.state,'ROLLED_BACK');
  assert.equal(f.calls.filter(row=>row.op==='rollback').length,1);
  assert.ok(f.calls.every(row=>row.bytes<1024));
  assert.deepEqual(f.receipt.request,{operation:'rollback',managerId:manager.managerId,expectedRevision:17,
    idempotencyKey:request.idempotencyKey,publicationId,projectionId,planDigest,phonePdfRevision,previewDigest:null});
  const beforeReplay=f.calls.length;
  assert.deepEqual(await f.store.rollback(request),{...result,replayed:true,effectivePublicationCurrent:false});
  assert.deepEqual(f.calls.slice(beforeReplay).map(row=>row.op),['snapshot','receipt']);
  assert.deepEqual(await f.store.status(request),{operationReceipt:result,effectivePublicationCurrent:false,phoneDeliveryState:'PENDING'});
  await assert.rejects(()=>f.store.rollback({...request,projectionId:publicationId}));
  assert.equal(f.calls.filter(row=>row.op==='rollback').length,1);
});
for(const mutation of ['days','publicationId','projectionId','phonePdfRevision','planDigest','persistenceStatus','expectedRevision']){
  test('rollback rejects changed '+mutation,async()=>{
    const {store,current,calls,sql}=fixture();
    if(mutation==='days') current.days[3].assignments.pop();
    else if(mutation!=='expectedRevision')current[mutation]=manager.managerId;
    await assert.rejects(()=>store.rollback(mutation==='expectedRevision'?{...request,expectedRevision:18}:request));
    assert.ok(!calls.some(row=>row.op==='rollback'));
    assert.ok(sql.includes('rollback')&&!sql.includes('commit'));
  });
}
test('invalid operation identity never opens a transaction',async()=>{
  const f=fixture();
  for(const change of [{manager:{}},{expectedRevision:-1},{idempotencyKey:' '}])
    await assert.rejects(()=>f.store.rollback({...request,...change}));
  assert.equal(f.sql.length,0);
});
