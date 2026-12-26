import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {release} from './teton438-release.mjs';
import {assertTeton438Catalog,checkTeton438Target} from './teton438-target.mjs';
import {SCHEMA_CATALOG_NAMES} from './schema-fingerprint-catalog.mjs';
import {readCurrent437TetonPlan} from './current437-teton-forward-source.mjs';
import {verifyCurrent429Result as verify} from './verify-teton438-rehearsal.mjs';
import {compileCurrent429RecurringReceiptSource,hasCurrent429ReceiptSource} from './immutable-current429-recurring-receipt-source.mjs';
import {compileTeton438CompletionAuthority} from './immutable-current429-check-evidence.mjs';
import {officialStorageForArchive} from './run-official-local-storage-rehearsal.mjs';
const read = path => JSON.parse(readFileSync(new URL(path,import.meta.url)));
const metadata = read('./teton438-pg17-catalog.json');
const definitions=read('./fixtures/teton438-pg17-functions.json');
const pair=Object.fromEntries(Object.entries(metadata).map(([phase,{functions,routine_grants}])=>
  [phase,{functions:functions.map(({definition_sha256,...row})=>({...row,definition:definitions[row.function_name+':'+phase]})),
    routine_grants, tables:[{schema_name:'public',table_name:'synthetic_control'}]}]));
const ledger=Array.from({length:437},(_,i)=>({version:i===436?'20261130160100':String(i+1).padStart(14,'0'),name:'synthetic',statements:['synthetic']}));
const entry=readCurrent437TetonPlan().pending[0];
const targetLedger=[...ledger,{version:entry.version,name:entry.file.slice(15,-4),statements:[entry.sql]}];
for(const phase of ['before','after']){
  pair[phase].functions.push({schema_name:'custodial_leadership_private',function_name:'execute',definition:definitions['execute:'+phase],owner_name:'migration_owner'});
}
const fake=(k,authority)=>({all_sha256:k.repeat(64),gps:{other_inventory_sha256:k.repeat(64)},census:{other_rows_sha256:k.repeat(64)},
  owner:{total:7820,matched:1,rights:1,identity:'1'.repeat(64),intact:'2'.repeat(64),authority}});
const registry=fake('a','075a72969b50ddded398a13bde16447dae60d2dc293fcf9cf74b467b60c50b13');
const updated=fake('b','a43c513f12ff66cae0b04f1701297101bb6f9e31cef25163355cfc8de0de45d4');
test('real catalog shapes admit precisely the measured Teton change',()=>{
   const result=checkTeton438Target({ledger,catalog:pair.before,registry},{ledger:targetLedger,catalog:pair.after,registry:updated});
   assert.equal(result.original_rows,437);assert.match(result.ledger_sha256,/^[a-f0-9]{64}$/);
});
test('unrelated DDL, owner, grant, body, existing comments, ledger, and inventory drift all refuse',()=>{
  for (const mutate of [x=>x.tables.pop(),x=>x.functions[0].comment='unexpected',x=>x.functions[1].owner_name='other',
    x=>x.functions[1].definition+=' ',x=>x.routine_grants.pop(),x=>x.routine_grants[1].grantee='PUBLIC',x=>x.functions.push(x.functions[0])]){
    const changed=structuredClone(pair.after);mutate(changed);assert.throws(()=>assertTeton438Catalog(pair.before,changed));
  }
  const original={ledger,catalog:pair.before,registry};
  const tgt={ledger:targetLedger,catalog:pair.after,registry:updated};
  assert.throws(()=>checkTeton438Target(original,{...tgt,registry:{all_sha256:'b'.repeat(64)}}));
  for(const edit of [x=>x.registry.owner.intact='3'.repeat(64),x=>x.registry.owner.rights=0,x=>x.registry.owner.identity='5'.repeat(64),x=>x.registry.owner.authority=registry.owner.authority,
    x=>x.catalog.functions.at(-1).definition+=' ',x=>x.catalog.functions.at(-1).owner_name='wrong']){
   const bad=structuredClone(tgt);edit(bad);assert.throws(()=>checkTeton438Target(original,bad));
  }
  const different=structuredClone(targetLedger);different[2].statements[0]+=' ';
  assert.throws(()=>checkTeton438Target(original,{...tgt,ledger:different}));
  assert.throws(()=>verify({receipt:'{}',candidate:'0'.repeat(40),tree:'0'.repeat(40),runId:'1'}));
});
test('exact archived import program enforces fresh digest and all original scope limits',()=>{
  const prior=compileCurrent429RecurringReceiptSource().statements[9];
  const rebound=compileTeton438CompletionAuthority(prior);
  assert.equal(rebound.sql.split("ctx.archive_digest='"+release.archiveDigest+"'").length,4);
  assert.ok(rebound.sql.includes("current_user='postgres' AND session_user='postgres'"));
  assert.ok(rebound.sql.includes("current_setting('cron.launch_active_jobs',true)='off'"));
  assert.ok(hasCurrent429ReceiptSource(release.archiveDigest));assert.ok(!hasCurrent429ReceiptSource('0'.repeat(64)));
  assert.throws(()=>officialStorageForArchive(release.archiveDigest,'immutable-private-fresh-postgres',[{id:1,name:'fixture',hash:'0'}]));
});
function sampleResult(summarizeCurrentWeekCoverage){
 const week=Array.from({length:7},(_,i)=>({today:'2026-12-26',transaction_at:'2026-12-26T08:04:00.000Z',service_date:'2026-12-'+String(21+i).padStart(2,'0'),
   governed:true,projection_status:'current',roster_employees:2,current_employees:2,normal_assignments:3,
   assignment_differences:0,employees_missing_assignments:0,lunch_coverage_current:true,employee_days_sha256:'a'.repeat(64),
   reader_execute:true,coverage_version:2,capacity_rows:0,invalid_capacity_rows:0,explicit_off_day:false}));
 const cap={filesystem_type:'ext4',free_bytes:14*1024**3,free_inodes:80000};const phase={pgdata:cap,wal:cap};
 const candidate='a'.repeat(40),tree='b'.repeat(40),runId='123';
 const plan=readCurrent437TetonPlan();
 const sourceCounts={...Object.fromEntries(SCHEMA_CATALOG_NAMES.map(k=>[k,5])),
   sequence_grants:0,tables:99,recovery_schema_owners:1,private_schema_owners:3};
 const counts={...sourceCounts,functions:9,routine_grants:9};
 const result={source_commit:candidate,source_tree:tree,qualification_run_id:runId,backup_run_id:release.runId,archive_digest:release.archiveDigest,
   ok:true,scope:'backup_only',provider_verified:true,isolated_reconciliation_observed:true,cleanup_checked:true,
   completed_at:'2026-12-26T08:10:00.000Z',disposable_database_restore_outcome:'RESULT_RETURNED',production_restore_performed:false,
   scratch:{layout:'owned_local_volume',volume_removed:true,samples:2,minimum_bytes:12*1024**3,minimum_inodes:64*1024,admission:phase,minimum:phase,final:phase},
   current428_baseline:{scope:'original_owner_paused_restore_readback',archive_digest:release.archiveDigest,ledger_count:437,ledger_head:release.sourceHead,restored_recipes:52,registry_rows:7820,forwards_applied:false,reconciliation_required:true,open_discrepancies:[],application_data_tables:99,application_data_sha256:'c'.repeat(64)},
   teton438_target_capture:{scope:'isolated_teton438_rollback_target',archive_digest:release.archiveDigest,candidate_commit:candidate,candidate_tree:tree,
    plan_sha256:plan.plan_sha256,rollback_verified:true,runtime_admission:false,production_written:false,original_data_preserved:true,application_tables_preserved:99,
    target:{teton_delta_verified:true,checked_routine_and_grant_delta:true,recovery_inventory_exact:true,event_guards_preserved:true,event_guard_sha256:'d'.repeat(64),
      registry_sha256:'e'.repeat(64),ledger_count:438,ledger_head:plan.expected_target_ledger_head,ledger_sha256:'f'.repeat(64),source_catalog_counts:sourceCounts,catalog:{fingerprint:'a'.repeat(64),counts},
      current_chicago_week:week,current_chicago_week_coverage:summarizeCurrentWeekCoverage(week,{requireVersion2:true})}}};
 return result;
}
test('foundation archives must agree on the reviewed job, approval, transaction, readbacks and log',async()=>{
 const {summarizeCurrentWeekCoverage}=await import('./capture-teton438.mjs');
 const {syntheticHandoff}=await import('./fixtures/teton438-handoff-cases.mjs');
 await syntheticHandoff(sampleResult(summarizeCurrentWeekCoverage));
});
test('December 26 cannot borrow December 9 coverage even when all employee rows agree',async()=>{
 const {summarizeCurrentWeekCoverage}=await import('./capture-teton438.mjs');
 const {syntheticHandoff}=await import('./fixtures/teton438-handoff-cases.mjs');
 const sample=sampleResult(summarizeCurrentWeekCoverage);
 const target=sample.teton438_target_capture.target;
 target.current_chicago_week.forEach((r,i)=>Object.assign(r,{today:'2026-12-09',
   service_date:'2026-12-'+String(7+i).padStart(2,'0'),transaction_at:'2026-12-09T14:00:00.000Z'}));
 target.current_chicago_week_coverage=summarizeCurrentWeekCoverage(target.current_chicago_week,{requireVersion2:true});
 assert.ok(target.current_chicago_week_coverage.working_coverage);
 await assert.rejects(syntheticHandoff(sample,()=>{}),/transaction outside rehearsal/i);
});
test('the week follows one database transaction across Memphis midnight and the service-day change',async()=>{
 const {summarizeCurrentWeekCoverage}=await import('./capture-teton438.mjs');
 const sample=sampleResult(summarizeCurrentWeekCoverage);
 const {source_commit:candidate,source_tree:tree,qualification_run_id:runId}=sample;
 const verifyAt=(iso,done=sample.completed_at,edit=()=>{})=>{
   const record=structuredClone(sample),days=record.teton438_target_capture.target.current_chicago_week;
   for(const day of days)day.transaction_at=iso;
   edit(days);
   record.completed_at=done;
   return verify({receipt:JSON.stringify(record),candidate,tree,runId});
 };
 assert.ok(verifyAt('2026-12-26T06:00:00.000Z'));
 assert.ok(verifyAt('2026-12-26T09:59:59.999Z','2026-12-26T10:00:00.005Z'));
 assert.ok(verifyAt('2026-12-27T05:59:59.999Z','2026-12-27T06:00:01.000Z'));
 for(const bad of [undefined,null,'2026-12-26T08:04:00','2026-12-26T08:10:00.001Z',
    '2026-12-26T05:59:59.999Z','2026-12-25T23:59:59.000Z','2026-12-26T24:00:00.000Z'])
   assert.throws(()=>verifyAt(bad));
 assert.throws(()=>verifyAt('2026-12-26T08:00:00.000Z',undefined,rows=>rows[3].transaction_at='2026-12-26T08:00:00.001Z'));
 assert.throws(()=>verifyAt('2026-12-26T08:00:00.000Z','2026-12-27T03:00:00.001Z'));
});
test('Memphis civil dates use the original transaction across both daylight saving changes',async()=>{
 const {checkScheduleClock}=await import('./teton438-calendar.mjs');
 const {currentWeekReadbackSql}=await import('./capture-teton438.mjs');
 assert.match(currentWeekReadbackSql,/to_char\(transaction_timestamp\(\) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'\) as transaction_at/);
 assert.match(readFileSync(new URL('../.github/workflows/production-backup-teton438-rehearsal.yml',import.meta.url),'utf8'),
   /timeout-minutes: .*inputs\.use_secondary_drive_vm && 1140 /);
 for(const [transaction_at,today] of [
   ['2027-03-14T05:59:59.999Z','2027-03-13'],['2027-03-14T06:00:00.000Z','2027-03-14'],
   ['2027-03-14T07:59:59.999Z','2027-03-14'],['2027-03-14T08:00:00.000Z','2027-03-14'],
   ['2027-11-07T04:59:59.999Z','2027-11-06'],['2027-11-07T05:00:00.000Z','2027-11-07'],
   ['2027-11-07T06:30:00.000Z','2027-11-07'],['2027-11-07T07:30:00.000Z','2027-11-07']]){
    const current_chicago_week=Array.from({length:7},()=>({transaction_at,today}));
    const record={completed_at:new Date(Date.parse(transaction_at)+2000).toISOString(),
      teton438_target_capture:{target:{current_chicago_week}}};
    assert.equal(checkScheduleClock(record).observed,Date.parse(transaction_at));
    current_chicago_week[6].today='2001-01-01';
    assert.throws(()=>checkScheduleClock(record));
 }
});
test('hosted verifier accepts only matching, complete Teton VM evidence; signing and apply stay closed to a unit receipt',async()=>{
 const {summarizeCurrentWeekCoverage}=await import('./capture-teton438.mjs');
 const {verifySignedCurrent429Receipt:verifyEnvelope,beginCurrent429ApplyTransaction:begin,releaseCurrent429ApplicationLocks:unlock}=await import('./apply-teton438-plan.mjs');
 const result=sampleResult(summarizeCurrentWeekCoverage);
 const {source_commit:candidate,source_tree:tree,qualification_run_id:runId}=result;
 const validate=r=>verify({receipt:JSON.stringify(r),candidate,tree,runId});
 assert.deepEqual(validate(result),result);
 for(const change of [
   c=>c.runtime_admission=true,c=>delete c.runtime_admission,c=>delete c.target.catalog.counts,
   c=>c.target.catalog.counts={},c=>delete c.target.source_catalog_counts,
   c=>c.target.catalog.counts.tables=-1,c=>c.target.catalog.counts.functions=1.5,
   c=>c.target.catalog.counts.routine_grants='8',c=>c.target.catalog.counts.functions--,
   c=>c.target.source_catalog_counts.routine_grants++,c=>c.target.catalog.counts.views++,
   c=>delete c.target.catalog.counts.cron_jobs,c=>c.target.source_catalog_counts.extra=0,
   c=>{for(const a of [c.target.source_catalog_counts,c.target.catalog.counts])delete a.columns;},
   c=>{for(const a of [c.target.source_catalog_counts,c.target.catalog.counts])a.recovery_schema_owners=0;}
 ]){
   const r=structuredClone(result);change(r.teton438_target_capture);assert.throws(()=>validate(r));
 }
 for(const change of [r=>r.provider_verified=false,r=>r.source_tree='0'.repeat(40),r=>r.cleanup_checked=false,r=>r.current428_baseline.open_discrepancies.push('open'),
    r=>r.teton438_target_capture.application_tables_preserved--,r=>r.teton438_target_capture.rollback_verified=false,
    r=>r.teton438_target_capture.target.registry_sha256=null,r=>r.teton438_target_capture.target.ledger_count=437,r=>r.teton438_target_capture.target.teton_delta_verified=false]){
   const r=structuredClone(result);change(r);assert.throws(()=>validate(r));
 }
 assert.throws(()=>verifyEnvelope({receipt:JSON.stringify(result),envelope:{},candidate,tree,runId,attempt:'1'}));
 const steps=[];const query=async(text,params)=>{steps.push(params?.[0]??text);return {rows:[{unlocked:true}]};};
 await begin(query,async()=>({rowCount:1,rows:[{name:'fixture'}]}));await unlock(query);
 assert.ok(steps.indexOf('memphis-static-weekly-authority')<steps.indexOf('begin isolation level serializable'));
 assert.equal(steps.filter(s=>s==='memphis-static-weekly-authority').length,2);
});

test('the December 15 capture requires all 83 Storage migrations including inline helpers', async()=>{
  const {assertHostedStorage83Evidence,assertHostedStorage82Evidence,validatePinnedOfficialImage,validatePinnedOfficialMirror}=await import('./run-official-local-storage-rehearsal.mjs');
  const pinned='docker.io/supabase/storage-api@sha256:61b8cc47f8b3dc7130a6e8a7c4859e85f3b62c28fbdf786da6104605b790dd2c';
  const valid={profile:'immutable-private-fresh-postgres',count:83,
    fullHash:'03b38af388f5c07fd946c39205a9b5db1b63e87e21d666751fbbf0c17d7525e0',
    loaderHash:'d345e752eb5ea8fb67dcbf7a38d810bbfefba1eb1742a382760bbb16fa45e3b1',
    lastName:'inline-path-helper-functions'};
  assert.deepEqual(assertHostedStorage83Evidence(valid),{image:pinned,freezeAt:valid.lastName});
  assert.throws(()=>assertHostedStorage82Evidence(valid));
  for(const change of [{count:82},{count:84},{fullHash:valid.loaderHash},{loaderHash:valid.fullHash},
    {lastName:'s3-multipart-uploads-parts-index'},{profile:'immutable-private-fresh-supabase-admin'}])
    assert.throws(()=>assertHostedStorage83Evidence({...valid,...change}));
  const meta={id:'sha256:'+'b'.repeat(64),repo_digests:[pinned.slice('docker.io/'.length)],user:''};
  for (const check of [validatePinnedOfficialMirror,validatePinnedOfficialImage]) {
    assert.equal(check(meta,pinned),meta.id);
    assert.throws(()=>check({...meta,user:'other'},pinned));
    assert.throws(()=>check({...meta,repo_digests:[]},pinned));
  }
  const badRows=[{id:82,name:valid.lastName,hash:'0'.repeat(40)}];
  assert.throws(()=>officialStorageForArchive('67238f11fcf47050248653733271bef8bf04c516ecea9939238dcd70d3a2138f',valid.profile,badRows));
});

test('the 437 source is required for the new Storage path and refused on the historical one', async()=>{
  const {checkTetonMigrations,checkTetonSource,checkSource}=await import('./current429-storage-metadata.mjs');
  const {witnessedPins}=await import('./current437-teton-forward-source.mjs');
  const pins=witnessedPins();
  const binding={archive_digest:pins.archive_digest,source_identity:pins.archive_source_identity,project_ref:pins.project_ref,
    summary:{format:'memphis-zoo-disaster-recovery.v4',storage_bucket_count:3,storage_object_count:1,storage_bytes:146239}};
  const profile={sourceBinding:binding,source_profile:'immutable-private-fresh-postgres',owner_profile:{id:'immutable-private-current-postgres',actor:'postgres'}};
  checkTetonSource(binding,profile);
  assert.throws(()=>checkSource(binding,profile));
  for (const field of Object.keys(binding.source_identity)) {
    const changed=structuredClone(binding);changed.source_identity[field]='other';
    assert.throws(()=>checkTetonSource(changed,{...profile,sourceBinding:changed}));
  }
  for (const changed of [{...binding,archive_digest:'0'.repeat(64)},{...binding,project_ref:'other'},
    {...binding,summary:{...binding.summary,storage_bytes:146238}}])
    assert.throws(()=>checkTetonSource(changed,{...profile,sourceBinding:changed}));
  for (const size of [82,83,84])assert.throws(()=>checkTetonMigrations(Array.from({length:size},(_,id)=>({
    name:'fixture',hash:'a'.repeat(40),id:String(id),executed_at:'2026-12-15 19:47:34.650021'}))));
});

function frozenScheduleFixture(at,{missingWeek=false,missingDay=false,foreignClock=false,wrongDay=false}={}){
 const calls=[];
 // Fixed date examples keep the fixture independent of the release clock.
 const cases={
  '2026-12-28T05:44:59.999Z':['2026-12-27','2026-12-27','2026-12-27','2026-12-27'],
  '2026-12-28T05:45:00.000Z':['2026-12-27','2026-12-27','2026-12-28','2026-12-27'],
  '2026-12-28T05:59:30.000Z':['2026-12-27','2026-12-27','2026-12-28','2026-12-27'],
  '2026-12-28T06:00:00.000Z':['2026-12-28','2026-12-27','2026-12-28','2026-12-27'],
  '2026-12-28T09:45:00.000Z':['2026-12-28','2026-12-27','2026-12-28','2026-12-28'],
  '2026-12-28T10:00:00.000Z':['2026-12-28','2026-12-28','2026-12-28','2026-12-28'],
  '2027-01-01T05:59:30.000Z':['2026-12-31','2026-12-31','2027-01-01','2026-12-31'],
  '2027-03-14T08:59:59.000Z':['2027-03-14','2027-03-13','2027-03-14','2027-03-14'],
  '2027-11-07T09:46:00.000Z':['2027-11-07','2027-11-06','2027-11-07','2027-11-07']
 };
 const [today,service,last,closing]=cases[at];
 async function query(text){
  const end=text.includes("interval '15 minutes'");
  if(text.includes('public.custodial_memphis_schedule_day(')){
   calls.push(end?'next day':'day');
   return {rowCount:1,rows:[{service_date:wrongDay?today:end?closing:service,
    status:end&&missingDay?'missing':'current',roster_rows:4,published:true,projection_bound:true,
    bound:true,day_sha256:(end?'b':'a').repeat(64)}]};
  }
  assert.match(text,/public\.static_weekly_v5_read_employee_day\(/);
  calls.push(end?'next week':'week');
  const date=end?last:today;
  const monday=Date.parse(date)-((new Date(date).getUTCDay()+6)%7)*86400000;
  return {rowCount:7,rows:Array.from({length:7},(_,i)=>({
   transaction_at:foreignClock&&end&&i===6?'2026-12-28T06:00:00.000Z':at,
   today:date,service_date:new Date(monday+i*86400000).toISOString().slice(0,10),
   governed:true,projection_status:end&&missingWeek&&i===4?'missing':'current',
   roster_employees:7,current_employees:7,normal_assignments:3,assignment_differences:0,
   employees_missing_assignments:0,lunch_coverage_current:true,employee_days_sha256:'a'.repeat(64),
   reader_execute:true,coverage_version:2,capacity_rows:0,invalid_capacity_rows:0,explicit_off_day:false}))};
 }
 return {calls,query};
}

test('both release windows compare each delivered relief loan with the correct employee and projection',async()=>{
 const {currentWeekReadbackSql,readApplyEndWeek}=await import('./capture-teton438.mjs');
 const f=frozenScheduleFixture('2026-12-28T05:45:00.000Z');
 let after;
 await readApplyEndWeek(text=>{after=text;return f.query(text);});
 for(const text of [currentWeekReadbackSql,after]){
  assert.match(text,/l\.loan_id/);
  assert.ok(text.includes("item->>'coverer_person_id'=e.employee_id::text"));
  assert.ok(text.includes("item->>'service_date'=e.service_date::text"));
  assert.ok(text.includes("item->>'projection_id'=e.payload->>'projection_id'"));
  assert.ok(text.includes("item->>'loan_id' ~ '^[a-f0-9]{64}$'"));
  assert.match(text,/authority_items except all select \* from employee_items/i);
  assert.match(text,/employee_items except all select \* from authority_items/i);
  assert.doesNotMatch(text.slice(text.lastIndexOf('select to_char(transaction_timestamp()')),/\bloan_id\b|\bcoverer_person_id\b/);
 }
});

test('the current relief subset follows the same Memphis clock and exact handoff as the employee reader',async()=>{
 const {currentWeekReadbackSql,readApplyEndWeek,applyEndSql}=await import('./capture-teton438.mjs');
 const f=frozenScheduleFixture('2026-12-28T05:45:00.000Z');
 let after;
 await readApplyEndWeek(text=>{after=text;return f.query(text);});
 for(const [text,at] of [[currentWeekReadbackSql,'transaction_timestamp()'],[after,applyEndSql]]){
  assert.ok(text.includes("e.payload->'current_items'")&&text.includes("e.payload->'items'"));
  assert.ok(text.includes("("+at+" at time zone 'America/Chicago') as local_clock"));
  assert.ok(text.includes("l.service_date=w.local_clock::date"));
  assert.ok(text.includes('l.coverage_start<=w.local_clock::time')&&text.includes('w.local_clock::time<l.coverage_end'));
 }
});

test('invalid intervals stay in the full comparison even when the employee copy omits them',async()=>{
 const {currentWeekReadbackSql:text}=await import('./capture-teton438.mjs');
 assert.ok(text.includes('times.starts<times.ends'));
 assert.ok(text.includes("nullif(item->>'responsibility_id','') is not null"));
 assert.ok(text.includes("nullif(item->>'occurrence_id','') is not null"));
 assert.match(text,/where l\.coverer_id is not null\s+and \(not v\.current_only or/);
});

test('an employee delivery difference stops the current or upcoming week check before publication',async()=>{
 const {readFrozenApplySchedule}=await import('./apply-teton438-plan.mjs');
 for(const next of [false,true]){
  const f=frozenScheduleFixture('2026-12-28T05:45:00.000Z');
  await assert.rejects(readFrozenApplySchedule(async text=>{
   const result=await f.query(text);
   if(result.rowCount===7&&text.includes("interval '15 minutes'")===next)
    result.rows[6].assignment_differences=2;
   return result;
  }),/Employee calendar unavailable before apply/);
  assert.deepEqual(f.calls,next?['week','day','next week']:['week']);
 }
});

test('Sunday apply refuses a missing January 1 or a mixed read before starting the plan',async()=>{
 const {readFrozenApplySchedule}=await import('./apply-teton438-plan.mjs');
 for(const opts of [{missingWeek:true},{foreignClock:true}]){
  const f=frozenScheduleFixture('2026-12-28T05:59:30.000Z',opts);
  await assert.rejects(readFrozenApplySchedule(f.query));
  assert.deepEqual(f.calls,['week','day','next week']);
 }
});
test('apply reads the next employee week only when the job can reach Monday',async()=>{
 const {readFrozenApplySchedule}=await import('./apply-teton438-plan.mjs');
 const workflow=readFileSync(new URL('../.github/workflows/production-backup-teton438-rehearsal.yml',import.meta.url),'utf8');
 const job=workflow.split('\n  apply_current429:\n')[1].split(/\n  [a-zA-Z_]+:/)[0];
 assert.match(job,/^    timeout-minutes: 15$/m);
 for(const [at,crosses] of [['2026-12-28T05:44:59.999Z',false],['2026-12-28T05:45:00.000Z',true],
   ['2026-12-28T06:00:00.000Z',false],['2026-12-28T10:00:00.000Z',false],['2027-01-01T05:59:30.000Z',false]]){
  const f=frozenScheduleFixture(at);
  const result=await readFrozenApplySchedule(f.query);
  assert.equal(result.day.summary.status,'current');
  assert.deepEqual(f.calls,crosses?['week','day','next week']:['week','day']);
 }
});
test('apply checks the next operational day across 04:00 in winter and both clock changes',async()=>{
 const {readFrozenApplySchedule}=await import('./apply-teton438-plan.mjs');
 for(const at of ['2026-12-28T09:45:00.000Z','2027-03-14T08:59:59.000Z','2027-11-07T09:46:00.000Z']){
  const f=frozenScheduleFixture(at);
  const before=await readFrozenApplySchedule(f.query);
  assert.equal(before.day.summary.status,'current');
  assert.deepEqual(f.calls,['week','day','next day']);
  for(const opts of [{missingDay:true},{wrongDay:true}]){
   await assert.rejects(readFrozenApplySchedule(frozenScheduleFixture(at,opts).query));
  }
 }
});

test('apply requires a bound operational document and its digest on either side of 04:00',async()=>{
 const {readFrozenApplySchedule}=await import('./apply-teton438-plan.mjs');
 for(const date of ['2026-12-27','2026-12-28']){
  for(const change of [{bound:false},{bound:null},{day_sha256:undefined},{day_sha256:'invalid'}]){
   const {query}=frozenScheduleFixture('2026-12-28T09:45:00.000Z');
   await assert.rejects(readFrozenApplySchedule(async text=>{
    const result=await query(text);
    if(result.rowCount===1&&result.rows[0].service_date===date)Object.assign(result.rows[0],change);
    return result;
   }),/Usable published service day required/);
  }
 }
});

test('apply refuses same-count changes on both frozen service dates without logging a digest',async()=>{
 const {readFrozenApplySchedule,verifyFrozenApplySchedule}=await import('./apply-teton438-plan.mjs');
 const {query}=frozenScheduleFixture('2026-12-28T09:45:00.000Z');
 const before=await readFrozenApplySchedule(query);
 for(const date of ['2026-12-27','2026-12-28']){
  await assert.rejects(verifyFrozenApplySchedule(async text=>{
   const result=await query(text);
   if(result.rows[0].service_date===date)result.rows[0].day_sha256='c'.repeat(64);
   return result;
  },before),{message:'Operational schedule changed before commit'});
 }
});

test('the locked comparison repeats only applicable service days and keeps the receipt aggregate only',async()=>{
 const {readFrozenApplySchedule,verifyFrozenApplySchedule}=await import('./apply-teton438-plan.mjs');
 for(const [at,expected] of [['2026-12-28T06:00:00.000Z',['day']],['2026-12-28T09:45:00.000Z',['day','next day']]]){
  const f=frozenScheduleFixture(at);
  const before=await readFrozenApplySchedule(f.query);
  assert.deepEqual(before.day.summary,{service_date:'2026-12-27',status:'current',roster_rows:4,
    published:true,projection_bound:true});
  f.calls.length=0;
  await verifyFrozenApplySchedule(f.query,before);
  assert.deepEqual(f.calls,expected);
 }
});
// Compare the independently pinned PostgreSQL definitions with the SQL that
// actually ships. Using the expected metadata on both sides hid an older plan.
const helpers=[...entry.sql.matchAll(/^create function custodial_coverall\.(\w+)\([\s\S]*?\bas (\$\w*\$)([\s\S]*?)\2;/gim)];
test('foundation helper names, signatures and owner grants cover the selected SQL exactly',()=>{
  const names=helpers.map(([,name])=>name).sort();
  assert.equal(names.length,4);
  const added=rows=>rows.filter(r=>r.function_name!=='reconcile_manual_application_date');
  const functions=added(metadata.after.functions);
  assert.deepEqual(functions.map(r=>r.function_name),names);
  assert.deepEqual(added(metadata.after.routine_grants),functions.map(({schema_name,function_name,identity_arguments})=>
    ({schema_name,function_name,identity_arguments,grantor:'migration_owner',grantee:'migration_owner',
      privilege_type:'EXECUTE',is_grantable:false})));
});
for(const [,name,,source] of helpers)test('foundation renders the selected '+name+' body',()=>{
  const def=definitions[name+':after'];
  assert.ok(def?.startsWith('CREATE OR REPLACE FUNCTION custodial_coverall.'+name+'('));
  assert.ok(def.split('$function$')[1]===source,'Helper body differs from selected SQL');
});
test('foundation manual date generator uses the exact selected replacement and preserves the rest',()=>{
  const old=entry.sql.split('$old_line$'),replacement=entry.sql.split('$new_lines$');
  assert.equal(old.length,3);assert.equal(replacement.length,3);
  const original=definitions['reconcile_manual_application_date:before'];
  assert.equal(original.split(old[1]).length,2);
  assert.ok(original.replace(old[1],()=>replacement[1])===definitions['reconcile_manual_application_date:after'],
    'Manual date generator differs from selected SQL');
  assert.ok(definitions['execute:after'].split('$function$')[1]===entry.sql.split('$execute$')[1]);
});
test('foundation refuses a missing Hospital helper or grant, an extra grantee, and a changed generator',()=>{
  const hospital=r=>r.function_name==='with_hospital_monday_reminder';
  for(const change of [x=>x.functions=x.functions.filter(r=>!hospital(r)),
    x=>x.routine_grants=x.routine_grants.filter(r=>!hospital(r)),
    x=>x.routine_grants.push({...x.routine_grants.find(hospital),grantee:'PUBLIC'}),
    x=>x.functions.find(r=>r.function_name==='reconcile_manual_application_date').definition+=' ']){
    const changed=structuredClone(pair.after);change(changed);
    assert.throws(()=>assertTeton438Catalog(pair.before,changed));
  }
});

import {verifyScheduleLedger} from './schedule-ledger-observation.mjs';
import {ledgerMetadataDigest as ledgerDigest} from './backup-ledger-binding-v2.mjs';

function observation(n){
 const prior={version:'20261214131300',name:'original',statement_sha256:['a'.repeat(64)]};
 const rows=[prior,...Array.from({length:n},(_,i)=>({
  version:String(20261214131301+i),name:'step_'+i,statement_sha256:['b'.repeat(64)]}))];
 const expected={sourceCount:1,sourceDigest:ledgerDigest([prior]),targetCount:n+1,targetDigest:ledgerDigest(rows)};
 const read=(phase,edit=r=>r)=>async(sql,args)=>{
  assert.deepEqual(args,['9001']);
  assert.match(sql,/pg_catalog\.pg_visible_in_snapshot/);
  assert.match(sql,/xmin/);
  const writing=phase==='WRITING';
  const data={status:writing?'in progress':phase==='ROLLED_BACK'?'aborted':'committed',
   visible:!writing,ceiling:'9011',active:writing?'9001':null,
   entries:rows.slice(0,phase==='ROLLED_BACK'?1:rows.length).map((r,i)=>({...r,original:i>0}))};
  return {command:'SELECT',rowCount:1,rows:[edit(data)]};
 };
 return {rows,expected,read};
}

for(const [stage,n] of [['Foundation',1],['Scheduler',24],['Manager',20],['Viewer',1]]){
 test(stage+' requires the original transaction on every new migration and the exact predecessor',async()=>{
  const {rows,read,expected}=observation(n);
  for(const phase of ['WRITING','COMMITTED','ROLLED_BACK']){
   const check=(change)=>verifyScheduleLedger(read(phase,change),'9001',phase,expected);
   assert.deepEqual(await check(),phase==='ROLLED_BACK'?rows.slice(0,1):rows);
   for(const alter of [
    r=>r.entries[0].original=true,r=>r.entries[0].statement_sha256=['f'.repeat(64)],r=>r.entries.pop(),
    r=>r.status=null,r=>r.active='9002',r=>r.entries[0].name='altered',
    ...(phase==='WRITING'?[r=>r.active=null]:[r=>r.visible=false,r=>r.ceiling='9001',r=>r.ceiling=String(2147483648+9001)])
   ])await assert.rejects(check(r=>{alter(r);return r;}));
   if(phase!=='ROLLED_BACK'){
    for(let i=1;i<=n;i++)await assert.rejects(check(r=>{r.entries[i].original=false;return r;}),/original transaction/);
    await assert.rejects(check(r=>{r.entries.at(-1).statement_sha256=['0'.repeat(64)];return r;}));
   }
  }
 });
}
test('Uncertain observations and special transaction identifiers never authorize release',async()=>{
 const {read,expected}=observation(1);
 for(const xid of ['0','1','2','-9','9.5',' 9001','18446744073709551616','4294967296','4294967297','4294967298',9001])
  await assert.rejects(verifyScheduleLedger(async()=>assert.fail('Unexpected query'),xid,'COMMITTED',expected),/transaction ID/);
 for(const status of ['ROLLED_BACK','WRITING','UNRESOLVED'])await assert.rejects(verifyScheduleLedger(read('COMMITTED'),'9001',status,expected));
});

test('Foundation lost reply compares the original ledger before reporting either outcome',async t=>{
 const {mkdtempSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {EventEmitter}=await import('node:events');
 const {commitPreparedCurrent429}=await import('./apply-teton438-plan.mjs');
 const prior=read('../release/production-backup-source-extension-v2.active.json').ledger;
 const step=readCurrent437TetonPlan().pending[0];
 const target=[...prior,{version:step.version,name:step.file.slice(15,-4),statement_sha256:[step.sha256]}];
 const ledgerProof={sourceCount:437,targetCount:438,sourceDigest:ledgerDigest(prior),targetDigest:ledgerDigest(target)};
 const attempt={schema:'custodial.current429-original-migration-commit.v1',postgres_transaction_id:'9001',retry_safe:false};
 for(const [status,defect,want] of [
  ['committed',null,'COMMITTED'],['aborted',null,'ROLLED_BACK'],['in progress',null,'UNRESOLVED'],
  ['committed','changed writer','UNRESOLVED'],['committed','missing target','UNRESOLVED'],
  ['aborted','extra row','UNRESOLVED'],['aborted','stale','UNRESOLVED'],['committed','disconnected','UNRESOLVED']
 ]){
  const directory=mkdtempSync(join(tmpdir(),'teton-ledger-test-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const db=new EventEmitter(),submissions=[];
  db.query=async sql=>{submissions.push(sql);throw Error('lost acknowledgment');};
  db.end=async()=>{};
  let checked=false,observations=0;
  const observer={connect:async()=>{},end:async()=>{},query:async(sql,args)=>{
   assert.ok(checked);assert.deepEqual(args,['9001']);
   if(!sql.includes('pg_visible_in_snapshot'))return {rowCount:1,rows:[{status}]};
   observations++;
   if(defect==='disconnected')throw Error('unavailable');
   const rows=defect==='extra row'||(status==='committed'&&defect!=='missing target')?target:prior;
   return {command:'SELECT',rowCount:1,rows:[{status,visible:defect!=='stale',ceiling:'9010',active:null,
    entries:rows.map((r,i)=>({...r,original:i===437&&defect!=='changed writer'}))}]};
  }};
  const result=await commitPreparedCurrent429({db,attempt,directory,ledgerProof,createObserver:()=>observer,
   assertIdentity:async(c,opts)=>{assert.equal(c,observer);assert.equal(opts.migrationAuthority,true);checked=true;}});
  assert.deepEqual(submissions,['commit']);
  assert.equal(observations,status==='in progress'?0:1);
  assert.deepEqual(result,{acknowledged:false,readback:want});
  const saved=JSON.parse(readFileSync(join(directory,'current429-production-migration-commit-unknown.json')));
  assert.deepEqual(saved,{...attempt,original_transaction_readback:want});
 }
});

test('no employee evidence cannot qualify a populated Foundation week',async()=>{
 const {readFrozenApplySchedule}=await import('./apply-teton438-plan.mjs');
 const {summarizeCurrentWeekCoverage}=await import('./capture-teton438.mjs');
 const f=frozenScheduleFixture('2026-12-28T05:45:00.000Z');
 const damaged=async sql=>{
  const result=await f.query(sql);
  if(result.rowCount===7&&sql.includes("interval '15 minutes'")){
   Object.assign(result.rows[4],{roster_employees:0,current_employees:0});
   assert.deepEqual(summarizeCurrentWeekCoverage(result.rows,{requireVersion2:true}).dates_missing_coverage,['2027-01-01']);
  }
  return result;
 };
 await assert.rejects(readFrozenApplySchedule(damaged),/Employee calendar unavailable before apply/);
 assert.deepEqual(f.calls,['week','day','next week']);
});

test('fresh readback binds the operational date and all employee rows to its own transaction',async()=>{
 const {readCommittedSchedule}=await import('./apply-teton438-plan.mjs');
 for(const at of ['2026-12-28T06:00:00.000Z','2026-12-28T10:00:00.000Z','2027-03-14T08:59:59.000Z','2027-11-07T09:46:00.000Z']){
  const valid=frozenScheduleFixture(at);
  const {schedule,week}=await readCommittedSchedule(valid.query);
  assert.equal(schedule.status,'current');
  assert.equal(week.coverage.working_coverage,true);
  assert.deepEqual(valid.calls,['day','week']);
  for(const damage of ['wrong day','mixed transactions','wrong civil date']){
   const f=frozenScheduleFixture(at);
   await assert.rejects(readCommittedSchedule(async sql=>{
    const result=await f.query(sql);
    if(result.rowCount===1&&damage==='wrong day'){
     const value=result.rows[0].service_date;
     const today=week.coverage.today;
     result.rows[0].service_date=value===today?new Date(Date.parse(today)-86400000).toISOString().slice(0,10):today;
    }
    if(result.rowCount===7){
     if(damage==='mixed transactions')result.rows[5].transaction_at='2026-12-28T06:00:01.000Z';
     if(damage==='wrong civil date')for(const row of result.rows)row.transaction_at='2027-01-06T06:00:00.000Z';
    }
    return result;
   }),/readback transaction/);
  }
 }
});
