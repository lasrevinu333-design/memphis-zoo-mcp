import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readScheduleRecords,readReboundInventory} from './schedule-stage-records.mjs';
import {checkRollbackCases,fixtureState,checkRecordCases} from './fixtures/release-rollback-cases.mjs';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {compileSchedulerPackage} from './scheduler-post438-package.mjs';
import {prepareSchedulerPlan} from './scheduler-post438-plan.mjs';
import {readCurrent437TetonPlan} from './current437-teton-forward-source.mjs';
import {reviewSchedulerSources} from './scheduler-post438-source-review.mjs';
import {bindSchedulerTransaction} from './scheduler-post438-transaction.mjs';

const source=compileSchedulerPackage();
const bytes=prepareSchedulerPlan(source),p=JSON.parse(bytes);
const sha=s=>createHash('sha256').update(s).digest('hex');
const raw=f=>readFileSync(new URL('../'+f,import.meta.url));
const declared=JSON.parse(raw('release/production-backup-source-extension-v2.ledger437.active.json'));
const row=u=>({version:u.version,name:u.file.slice(15,-4),statement_sha256:[sha(u.sql)]});
const before=[...declared.ledger,row(readCurrent437TetonPlan().pending[0])];
const steps=reviewSchedulerSources().steps;
const initial={lock_timeout:'13s',statement_timeout:'4min',search_path:'"Fixture, role", pg_catalog'};
const order=['memphis-zoo-release-migration-plan','memphis-zoo-application-mutation-admission',
 'memphis-zoo-application-mutation-fence','memphis-static-weekly-authority'];
const bound=bindSchedulerTransaction(bytes);
function fixture(opts={}){
 let local={...initial},current=0,committed=structuredClone(before),pending=null;
 const events=[];
 const owner={async acquireSessionLock(name){events.push(name);return true;},
 async beginSerializable(){events.push('begin');pending=structuredClone(committed);},
 async context(){return {currentRole:'postgres',sessionRole:'postgres',isolation:'serializable',backend:27,
  transaction:'37914',...opts.context?.(current)};},
 async ledger(){if(pending===null)return structuredClone(committed);return opts.ledger?.(structuredClone(pending),current)??structuredClone(pending);},
 async checkDeferredConstraints(){return true;},
 async reboundInventory(){return fixtureState(462).records.find(r=>r.name==='public.custodial_release_authority_restore_inventory');},
 async scheduleRecords(){return fixtureState(pending?.length??before.length);},
 async settings(sql){assert.equal(sql,p.transaction.captureSettings);return {...local};},
 async body(sql){
   const u=p.pending[current++];
   assert.equal(sha(sql),u.bodySha256);assert.equal(u.step,current);
   assert.deepEqual(local,initial);events.push('body '+current);
   for(const s of steps[current-1].settings)local[s.name]=s.value;
   if(opts.fail===current)throw Error('interrupted');
   if(opts.extra===current)local.search_path='unexpected';
   return opts.short===current?0:u.statementCount;
 },
 async restore(sql,value){
   const item=p.pending[current-1].restore.find(e=>e.sql===sql);
   assert.equal(value,initial[item.key]);
   if(!opts.skipRestore)local[item.key]=value;
   events.push('restore '+current+' '+item.key);return value;
 },
 async append(entry){
   assert.deepEqual(local,initial);
   const u=p.pending[current-1];
   assert.deepEqual(entry,{version:u.version,name:u.file.slice(15,-4),statements:[raw(u.source).toString()]});
   events.push('append '+current);
   pending.push(row(u));return opts.duplicate===current?2:1;
 },
 async rollbackSession(id){
   assert.equal(id,'37914');
   return {backend:27,currentRole:'postgres',sessionRole:'postgres',outcome:'ROLLED_BACK'};
 },
 async rollback(){events.push('rollback');pending=null;local={...initial};if(opts.lost)throw Error('connection lost');},
 async releaseSessionLock(name){events.push('unlock '+name);return name!==opts.unreleased;},
 async discard(){events.push('discard');}};
 return {owner,events,get persisted(){return committed;},get pending(){return pending;}};
}
test('the application reader covers all four schemas and limits the checkpoint to one inventory',async()=>{
 const names=['public.sessions','custodial_coverall.choices','custodial_employment.admissions',
   'custodial_leadership_private.manager_inspection_results','public.custodial_release_authority_restore_inventory'];
 for(const single of [false,true]){
  const expected=single?names.slice(-1):names;
  const query=async(sql,params)=>{
   let rows;
   if(params){
    assert.equal(params[1],single);
    assert.deepEqual([...params[0]].sort(),['custodial_coverall','custodial_employment','custodial_leadership_private','public']);
    rows=expected.map(name=>{
     const [schema,tab]=name.split('.');
     return {schema,tab,fields:[['id','uuid']]};
    });
   }else{
    for(const name of expected)assert.ok(sql.includes('from "'+name.replace('.','"."')+'" r'));
    rows=expected.map((_,position)=>({position,rows:1,digest:'a'.repeat(64),unlinked:true}));
   }
   return {rows,command:'SELECT',rowCount:rows.length};
  };
  const read=single?[await readReboundInventory(query)]:await readScheduleRecords(query,438,438);
  assert.deepEqual(read.map(row=>row.name),expected);
 }
});

test('bind exact source, stop before a transaction if proposed plan changes',()=>{
 for(const change of [x=>x.pending.reverse(),x=>x.executionAuthorized=true,x=>x.pending[0].restore=[],
    x=>x.pending[3].body+=' ',x=>x.pending[0].sql+=' ',x=>x.transaction.authorityBeforeBegin='other']){
  const copy=JSON.parse(bytes);change(copy);
  assert.notEqual(sha(JSON.stringify(copy)),sha(JSON.stringify(p)));
  assert.throws(()=>bindSchedulerTransaction(Buffer.from(JSON.stringify(copy)+'\n')),/mismatch/);
 }
});
test('one outer transaction, every original, exact settings and locks, rollback even on success',async()=>{
 const f=fixture(),r=await bound.checkIsolated(f.owner);
 assert.equal(r.units,24);assert.equal(r.result,'ROLLED_BACK');assert.equal(r.executionAuthorized,false);
 assert.equal(r.targetMetadata,p.expected_target_ledger_sha256);
 const expected=[...order,'begin'];
 for(const u of p.pending)expected.push('body '+u.step,...u.restore.map(e=>'restore '+u.step+' '+e.key),'append '+u.step);
 assert.deepEqual(f.events,[...expected,'rollback',...order.toReversed().map(n=>'unlock '+n)]);
 assert.equal(f.pending,null);assert.deepEqual(f.persisted,before);
});
test('an interruption at each of the 24 units stops before later bodies and unwinds in reverse',async()=>{
 for(let n=1;n<=24;n++){
  const f=fixture({fail:n});
  await assert.rejects(bound.checkIsolated(f.owner),/interrupted/);
  assert.equal(f.events.filter(e=>e.startsWith('append ')).length,n-1);
  assert.deepEqual(f.events.slice(-5),['rollback',...order.toReversed().map(n=>'unlock '+n)]);
  assert.deepEqual(f.persisted,before);assert.equal(f.pending,null);
 }
});
test('refuse stale foundation, drift at target, session changes, lost settings, incomplete bodies or appends',async()=>{
 for(const options of [{context:()=>({sessionRole:'other'})},{context:()=>({isolation:'read committed'})},
  {context:()=>({currentRole:'other',sessionRole:'other'})},{context:n=>n>=4?{backend:33}:{}},
  {context:n=>n===10?{transaction:'37915'}:{}},{ledger:(rows,n)=>n?rows:rows.slice(0,437)},
  {ledger:(rows,n)=>{if(n)rows.at(-1).statement_sha256=[sha(p.pending.at(-1).body)];return rows;}},
  {extra:2},{skipRestore:true},{short:21},{duplicate:8}]){
  const f=fixture(options);await assert.rejects(bound.checkIsolated(f.owner));
  assert.ok(f.events.includes('rollback'));assert.equal(f.pending,null);assert.deepEqual(f.persisted,before);
 }
});
test('discard if a lock, begin, rollback or unlock is uncertain, never report success or replay',async()=>{
 for(const mode of ['lock','begin','rollback','unlock']){
  const f=fixture({lost:mode==='rollback',unreleased:mode==='unlock'?order[1]:null});
  if(mode==='lock')f.owner.acquireSessionLock=async name=>name!==order[2];
  if(mode==='begin')f.owner.beginSerializable=async()=>{throw Error('no acknowledgement');};
  await assert.rejects(bound.checkIsolated(f.owner));
  assert.equal(f.events.at(-1),'discard');assert.ok(f.events.filter(e=>e==='begin').length<=1);
 }
});

test('the dedicated local client refuses a remote session or wrong major before taking locks',async()=>{
 for(const row of [{local_socket:false,major:17},{local_socket:true,major:16}]){
  let queries=0,ended=0;
  await assert.rejects(bound.checkLocalClient({
   getTransactionStatus(){return 'I';},
   async query(sql){queries++;assert.match(sql,/inet_server_addr/);return {rows:[row],rowCount:1,command:'SELECT'};},
   async end(){ended++;}
  }),/socket/);
  assert.equal(queries,1);assert.equal(ended,1);
 }
});
function emptyClient(fault){
 const seen=[],released=[],statements=[];
 let ended=0,rolled=false,status='I',failure,scans=0;
 const tables=['custodial_dr.application_mutation_leases','custodial_dr.restore_control','custodial_dr.restore_discrepancies',
  'public.daily_schedule_assignments','public.sessions','supabase_migrations.schema_migrations'];
 const authority={state:'COMPLETE',paused:false,leases:'0',unresolved:'0',replication:'origin',generation:'7',
  restore:'64ae6c6c-09a2-4aa7-a230-06834a2aa41c',archive:'1'.repeat(64)};
 const resultStatus=fault==='committed'?'committed':fault==='unknown'?null:'aborted';
 const result=row=>({rows:[row],rowCount:1,command:'SELECT'});
 const client={
  getTransactionStatus(){return status;},
  on(name,listener){assert.equal(name,'error');failure=listener;},
  async end(){ended++;},
  async query(sql,params){
  statements.push(sql);
  if(sql.includes('from pg_catalog.pg_class')){
   scans++;
   const rows=tables.map((key,index)=>{
    const [schema,tab]=key.split('.');
    return {schema,tab,oid:String(20000+index+(scans===2&&fault==='replaced-table'?10:0))};
   });
   if(fault==='missing-table')rows.pop();
   if(fault==='late-table'&&rolled)rows.pop();
   return {rows,rowCount:rows.length,command:'SELECT'};
  }
  if(sql.startsWith('lock table ')){
   if(fault==='busy')throw Error('table is busy');
   return {command:fault==='lock-failed'?'OTHER':'LOCK'};
  }
  if(sql.includes('from custodial_dr.restore_control')){
   const changes={paused:{paused:true},pending:{state:'VERIFYING'},leased:{leases:'1'},gap:{unresolved:'1'},
    replica:{replication:'replica'},generation:{generation:'0'},'no-archive':{archive:null},'no-restore':{restore:null},
    'recovery-changed':rolled?{generation:'8'}:{},'admission-changed':scans===2?{generation:'8'}:{}};
   if(fault==='absent')return {command:'SELECT',rowCount:0,rows:[]};
   return result({...authority,...changes[fault]});
  }
  if(sql==='begin isolation level repeatable read read only'){
   assert.equal(rolled,true);assert.equal(status,'I');status='T';return {command:'BEGIN'};
  }
  if(sql.includes('inet_server_addr'))return result({local_socket:true,major:17});
  if(sql.startsWith('set '))return {command:'SET'};
  if(sql.includes('pg_advisory_lock(')){seen.push(params[0]);return result({});}
  if(sql.includes('pg_advisory_unlock(')){assert.ok(rolled);released.push(params[0]);return result({released:true});}
  if(sql==='begin isolation level serializable'){assert.deepEqual(seen,order);status=fault==='no-transaction'?'I':'T';return {command:'BEGIN'};}
  if(sql==='rollback'){
   if(rolled&&fault==='readback-close')throw Error('Readback transaction interrupted');
   rolled=true;status=fault==='chained'?'T':'I';return {command:'ROLLBACK'};
  }
  if(sql.includes('pg_current_xact_id'))return result(await fixture().owner.context());
  if(sql.includes('pg_xact_status')){
   assert.equal(rolled,true);assert.deepEqual(params,['37914']);assert.equal(released.length,0);
   if(fault==='disconnect')failure(Error('lost during rollback readback'));
   return result({status:resultStatus});
  }
  if(sql.includes('pg_backend_pid'))return result({backend:fault==='replaced'?28:27,currentRole:'postgres',sessionRole:'postgres'});
  if(sql.includes('from supabase_migrations.schema_migrations')){
   if(fault==='already-ended')status='I';
   return {rows:[],command:'SELECT'};
  }
  throw Error('Unexpected command');
 }};
 return {client,released,statements,get ended(){return ended;},get rolled(){return rolled;}};
}
test('an empty isolated ledger rolls back before the first body and closes its one-use client',async()=>{
 const f=emptyClient();
 await assert.rejects(bound.checkLocalClient(f.client),/migration count/);
 assert.equal(f.ended,1);assert.equal(f.rolled,true);assert.deepEqual(f.released,order.toReversed());
});
for(const [fault,reason] of [['no-transaction',/did not start/],['already-ended',/Lost original transaction/],
 ['chained',/return to idle/],['committed',/rollback outcome/],['unknown',/rollback outcome/],
 ['replaced',/Rollback session/],['disconnect',/lost during rollback readback/]]){
 test('the local driver discards exactly once after '+fault,async()=>{
  const f=emptyClient(fault);
  await assert.rejects(bound.checkLocalClient(f.client),reason);
  assert.equal(f.ended,1);assert.deepEqual(f.released,[]);
  assert.equal(f.rolled,!['no-transaction','already-ended'].includes(fault));
 });
}

test('all table locks precede the first snapshot and rollback has one new read-only view',async()=>{
 const f=emptyClient(),s=f.statements;
 await assert.rejects(bound.checkLocalClient(f.client),/migration count/);
 const begin=s.indexOf('begin isolation level serializable'),post=s.indexOf('begin isolation level repeatable read read only');
 assert.equal(s.filter(q=>q.includes('pg_advisory_lock(')).length,4);
 assert.ok(begin>0&&post>begin);
 assert.match(s[begin+1],/^lock table supabase_migrations\.schema_migrations in share row exclusive mode nowait$/);
 for(const name of ['public.daily_schedule_assignments','public.sessions','custodial_dr.restore_control',
  'custodial_dr.application_mutation_leases','custodial_dr.restore_discrepancies'])assert.ok(s[begin+2].replaceAll('"','').includes(name));
 assert.match(s[begin+2],/^lock table .* in share mode nowait$/);
 assert.match(s[begin+3],/from pg_catalog.pg_class/);
 assert.equal(s.filter(q=>q.includes('from pg_catalog.pg_class')).length,3);
 assert.equal(s.filter(q=>q.includes('from custodial_dr.restore_control')).length,3);
 assert.equal(s[post-1],'rollback');
 assert.ok(s.findIndex(q=>q.includes('pg_xact_status('))>post);
 assert.equal(s.filter(q=>q==='rollback').length,2);
 assert.equal(s[s.findIndex(q=>q.includes('pg_advisory_unlock('))-1],'rollback');
 assert.deepEqual(f.released,order.toReversed());
});
for(const fault of ['busy','lock-failed','missing-table','replaced-table','paused','pending','leased','gap','replica',
 'generation','no-archive','no-restore','absent','admission-changed']){
 test('isolated client stops before migration history on '+fault,async()=>{
  const f=emptyClient(fault);
  const reason={absent:/recovery control record/,busy:/table is busy/,'lock-failed':/LOCK/,
   'missing-table':/inventory/,'replaced-table':/inventory/}[fault]??/recovery/i;
  await assert.rejects(bound.checkLocalClient(f.client),reason);
  assert.equal(f.statements.some(s=>s.includes('from supabase_migrations.schema_migrations')),false);
  assert.equal(f.ended,1);assert.deepEqual(f.released,[]);
 });
}
for(const fault of ['recovery-changed','late-table','readback-close']){
 test('the original rollback is insufficient after '+fault,async()=>{
  const f=emptyClient(fault);
  await assert.rejects(bound.checkLocalClient(f.client),/recovery|inventory|Readback/i);
  assert.equal(f.rolled,true);assert.equal(f.ended,1);assert.deepEqual(f.released,[]);
 });
}

test('rollback proof refuses an existing or unknown client transaction before touching it',async()=>{
 for(const state of ['T','E',null,undefined]){
  const calls=[];
  const client={getTransactionStatus:()=>state,async query(){calls.push('query');throw Error('unexpected query');},
   async end(){calls.push('end');}};
  await assert.rejects(bound.checkLocalClient(client),/idle/i);
  assert.deepEqual(calls,[]);
 }
});

checkRollbackCases('Scheduler',bound,fixture);

checkRecordCases('Scheduler',bound,fixture);

test('a consistent ledger and unchanged records cannot stand in for the Foundation rule and reader',async()=>{
 for(const [label,alter] of [
  ['rule absent',c=>{c.functions=c.functions.filter(r=>r.function_name!=='teton_weekly_subarea');}],
  ['wrong first week',c=>{c.functions.find(r=>r.function_name==='teton_weekly_subarea').definition_sha256='e'.repeat(64);}],
  ['missing rule grant',c=>{c.routine_grants=c.routine_grants.filter(r=>r.function_name!=='teton_weekly_subarea');}],
  ['missing generator',c=>{c.functions=c.functions.filter(r=>r.function_name!=='reconcile_manual_application_date');}],
  ['extra helper grant',c=>{c.routine_grants.push({...c.routine_grants.find(r=>r.function_name==='with_weekly_teton_reminder'),grantee:'public'});}],
  ['old manager browser',c=>{c.functions.find(r=>r.schema_name==='custodial_leadership_private'&&r.function_name==='execute').definition_sha256='0'.repeat(64);}]
 ]){
  const {owner,events}=fixture();
  const read=owner.scheduleRecords;
  owner.scheduleRecords=async()=>{const result=await read();alter(result.catalog);return result;};
  await assert.rejects(bound.checkIsolated(owner),/Foundation/,label);
  assert.ok(!events.includes('body 1'),label);
 }
});
