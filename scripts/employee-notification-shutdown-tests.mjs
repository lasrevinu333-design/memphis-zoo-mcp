import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import express from 'express';
import {installEmployeeNotificationRoutes} from '../src/employee-notifications.js';
import {eventFixture} from './fixtures/native-event-dispatch-fixture.mjs';

for (const pauseAt of ['claim','provider','finish error']) {
  test('shutdown during '+pauseAt+' drains only accepted work', {timeout:4000}, async () => {
    const paused=Promise.withResolvers(), resume=Promise.withResolvers(), receipt=Promise.withResolvers();
    const finishReached=Promise.withResolvers();
    const claims=[], finishes=[];
    const f=eventFixture({async fetchImpl() {
      if (pauseAt==='provider') { paused.resolve(); await resume.promise; }
      return new Response(JSON.stringify({name:'projects/synthetic-zoo/messages/original'}));
    }});
    const nativeRpc=f.db.rpc.bind(f.db);
    f.db.rpc=(name,args)=>{
      if (name.endsWith('_source_requests')) return {
        retry(){return this;}, abortSignal(){return Promise.resolve({error:new Error('fixture source unavailable')});}
      };
      if (name.startsWith('mz_enqueue_')) return {data:0};
      if (name==='claim_operational_notification_job_by_key') {
        claims.push(args.p_job_key);
        if (args.p_job_key!==f.job.job_key) return {data:[]};
        if (pauseAt==='claim') { paused.resolve(); return resume.promise.then(()=>({data:[f.job]})); }
        return {data:[f.job]};
      }
      if (name==='finish_operational_notification_job') {
        finishes.push(args);finishReached.resolve();
        if (pauseAt==='finish error') paused.resolve();
        return receipt.promise;
      }
      return nativeRpc(name,args);
    };
    f.db.from=table=>{
      assert.equal(table,'operational_notification_jobs');
      return {select(){return this;},in(){return this;},lte(){return this;},order(){return this;},
        limit(){return {data:[{job_key:f.job.job_key},{job_key:'unrelated pending job'}]};}};
    };
    const worker=installEmployeeNotificationRoutes(express(),{env:{},supabase:f.db,pushRuntime:f.pushRuntime});
    const active=worker.sweep();
    await paused.promise;
    let drained=false;
    const stopped=worker.stop().finally(()=>{drained=true;});
    assert.deepEqual(await worker.sweep(),{ok:false,skipped:'stopping'});
    assert.equal(drained,false);
    resume.resolve();
    await finishReached.promise;
    assert.equal(drained,false);
    assert.equal(finishes.length,1);
    assert.equal(finishes[0].p_job_id,f.job.job_id);
    assert.equal(finishes[0].p_lease_token,f.job.lease_token);
    assert.equal(finishes[0].p_succeeded,true);
    assert.equal(f.requests.length,1);
    if (pauseAt==='finish error') {
      receipt.resolve({error:new Error('synthetic finish unavailable')});
      await Promise.all([assert.rejects(active,/finish unavailable/),assert.rejects(stopped,/finish unavailable/)]);
    } else {
      receipt.resolve({data:true});
      assert.equal((await active).claimed,1);await stopped;
    }
    assert.deepEqual(claims,pauseAt==='claim'?[f.job.job_key]:[f.job.job_key,'unrelated pending job']);
    await worker.stop();
    assert.equal(drained,true);
  });
}
test('one failed enqueue retains sibling RPCs until they settle', {timeout:4000}, async () => {
  const sibling=Promise.withResolvers();
  const db={rpc(name){
    if(name.endsWith('_source_requests')) return {retry(){return this;},abortSignal(){return Promise.resolve({data:null});}};
    if(name==='mz_enqueue_employee_event_pushes') return Promise.reject(new Error('queue unavailable'));
    if(name==='mz_enqueue_employee_location_pushes') return sibling.promise;
    return {data:0};
  }};
  const worker=installEmployeeNotificationRoutes(express(),{env:{},supabase:db,pushRuntime:{configured:true}});
  const active=worker.sweep();
  const stopped=worker.stop();
  let finished=false;
  const result=Promise.all([assert.rejects(active,/queue unavailable/),assert.rejects(stopped,/queue unavailable/)]).then(()=>{finished=true;});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(finished,false);
  sibling.resolve({data:0});await result;
});
test('service drains the installed employee notification worker within its existing shutdown deadline',()=>{
  const entry=readFileSync(new URL('../src/index.js',import.meta.url),'utf8');
  assert.match(entry,/const employeeNotificationRuntime = installEmployeeNotificationRoutes\(app,/);
  assert.match(entry,/await Promise\.allSettled\(\[\s*httpDrain,[^\]]*employeeNotificationRuntime\.stop\(\)/);
});
