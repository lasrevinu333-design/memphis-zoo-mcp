import test from 'node:test';
import assert from 'node:assert/strict';
import {checkOrigin,expire,expireSql,safetySql} from './expire-leadership-contexts.mjs';
const origin={GITHUB_REPOSITORY:'lasrevinu333-design/memphis-zoo-mcp',GITHUB_REF:'refs/heads/main',
  GITHUB_ACTOR:'lasrevinu333-design',GITHUB_TRIGGERING_ACTOR:'lasrevinu333-design',
  GITHUB_WORKFLOW_REF:'lasrevinu333-design/memphis-zoo-mcp/.github/workflows/expire-leadership-contexts.yml@refs/heads/main',GITHUB_EVENT_NAME:'schedule'};
test('only reviewed scheduled and manual executions',()=>{
  checkOrigin(origin);checkOrigin({...origin,GITHUB_EVENT_NAME:'workflow_dispatch'});
  for(const key of Object.keys(origin))assert.throws(()=>checkOrigin({...origin,[key]:'other'}));
});
function fixture({held=true,ok=true,ready=true,removed=0,failed=false}={}) {
  const calls=[];
  return {calls,async query(q,args) {
    calls.push(q);
    if(q.includes('advisory'))return {rows:[{held}]};
    if(q===safetySql)return {rows:[{ok}]};
    if(q===expireSql){if(failed)throw new Error('fixture failure');return {rows:[{ready,removed:typeof removed==='function'?removed():removed}]};}
    return {rows:[]};
  }};
}
test('refuse when restore or release holds the lock',async()=>{
  const f=fixture({held:false});assert.equal((await expire(f)).state,'busy');assert.equal(f.calls.at(-1),'rollback');assert(!f.calls.includes(expireSql));
});
test('abort when dependencies changed or deletion failed',async()=>{
  for(const opts of [{ok:false},{failed:true},{removed:10001}]){
    const f=fixture(opts);await assert.rejects(expire(f));assert.equal(f.calls.at(-1),'rollback');assert(!f.calls.includes('commit'));
  }
});
test('honor pause and active leases',async()=>{
  const f=fixture({ready:false});assert.equal((await expire(f)).state,'paused-or-leased');assert.equal(f.calls.at(-1),'rollback');
});
test('bounded and repeatable',async()=>{
  const f=fixture({removed:10000});assert.deepEqual(await expire(f),{state:'batch-limit',removed:600000});assert.equal(f.calls.filter(q=>q==='commit').length,60);
  assert.deepEqual(await expire(fixture()),{removed:0,state:'complete'});
});
test('a day of peak expired contexts drains through separately guarded transactions',async()=>{
  let remaining=561810;
  const f=fixture({removed:()=>{const n=Math.min(10000,remaining);remaining-=n;return n;}});
  assert.deepEqual(await expire(f),{removed:561810,state:'complete'});
  assert.equal(remaining,0);
  assert.equal(f.calls.filter(q=>q==='commit').length,57);
  assert.equal(f.calls.filter(q=>q===safetySql).length,57);
  assert.equal(f.calls.filter(q=>q.includes('pg_try_advisory_xact_lock_shared')).length,57*4);
});
test('the clock budget stops at a committed batch boundary',async(t)=>{
  const f=fixture({removed:10000});
  const phases=[0,0,180000];
  t.mock.method(performance,'now',()=>phases.shift());
  assert.deepEqual(await expire(f),{removed:10000,state:'time-budget'});
  assert.equal(f.calls.filter(q=>q==='begin').length,1);
  assert.equal(f.calls.at(-1),'commit');
});
test('later contention yields with the committed count and no more deletion',async()=>{
  const f=fixture({removed:10000});
  const query=f.query.bind(f);
  f.query=async(q,args)=>{
    const result=await query(q,args);
    if(q.includes('pg_try_advisory_xact_lock_shared') && f.calls.includes('commit'))return {rows:[{held:false}]};
    return result;
  };
  assert.deepEqual(await expire(f),{removed:10000,state:'busy'});
  assert.equal(f.calls.filter(q=>q===expireSql).length,1);
  assert.equal(f.calls.at(-1),'rollback');
});
test('the read-only backup login is never used to remove expired rows',async()=>{
  const {readFileSync}=await import('node:fs');
  const source=readFileSync(new URL('../.github/workflows/expire-leadership-contexts.yml',import.meta.url),'utf8');
  assert.ok(source.includes('SUPABASE_DB_URL: ${{ secrets.SUPABASE_MIGRATION_DB_URL }}'));
  assert.ok(!source.includes('secrets.SUPABASE_DB_URL'));
  assert.deepEqual([...source.matchAll(/secrets\.([A-Z_]+)/g)].map(m=>m[1]).sort(),['SUPABASE_MIGRATION_DB_URL','SUPABASE_PROJECT_REF']);
  assert.ok(source.includes('persist-credentials: false') && source.includes('npm ci --ignore-scripts'));
});
