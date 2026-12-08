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
    if(q===expireSql){if(failed)throw new Error('fixture failure');return {rows:[{ready,removed}]};}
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
  const f=fixture({removed:10000});assert.deepEqual(await expire(f),{state:'batch-limit',removed:60000});assert.equal(f.calls.filter(q=>q==='commit').length,6);
  assert.deepEqual(await expire(fixture()),{removed:0,state:'complete'});
});
test('the read-only backup login is never used to remove expired rows',async()=>{
  const {readFileSync}=await import('node:fs');
  const source=readFileSync(new URL('../.github/workflows/expire-leadership-contexts.yml',import.meta.url),'utf8');
  assert.ok(source.includes('SUPABASE_DB_URL: ${{ secrets.SUPABASE_MIGRATION_DB_URL }}'));
  assert.ok(!source.includes('secrets.SUPABASE_DB_URL'));
  assert.deepEqual([...source.matchAll(/secrets\.([A-Z_]+)/g)].map(m=>m[1]).sort(),['SUPABASE_MIGRATION_DB_URL','SUPABASE_PROJECT_REF']);
  assert.ok(source.includes('persist-credentials: false') && source.includes('npm ci --ignore-scripts'));
});
