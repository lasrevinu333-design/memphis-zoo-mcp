import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fixtureState} from './fixtures/release-rollback-cases.mjs';
import {fixtureCatalog} from './fixtures/release-catalog-cases.mjs';
import {compareSchedulerQualification,readSchedulerEvidence,compareSchedulerReadback,
  checkSchedulerPredecessor,checkSchedulerLocked,unissuedSevenDates} from './scheduler-post438-handoff.mjs';
import {NATIVE_TEXT_PRESERVATION_SETTINGS} from './isolated-release-data-preservation.mjs';
import {SCHEMA_CATALOG_NAMES} from './schema-fingerprint-catalog.mjs';
import {readCurrent437TetonPlan} from './current437-teton-forward-source.mjs';
import {compileSchedulerPackage} from './scheduler-post438-package.mjs';
import {prepareSchedulerPlan} from './scheduler-post438-plan.mjs';
import {scheduleSnapshot,scheduleTableCount} from './schedule-stage-records.mjs';
import {scheduleCatalog} from './schedule-stage-catalog.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const bytes=prepareSchedulerPlan(compileSchedulerPackage()),plan=JSON.parse(bytes);
const declaration=JSON.parse(readFileSync(new URL('../release/production-backup-source-extension-v2.ledger437.active.json',import.meta.url)));
const foundation=readCurrent437TetonPlan();
const ledger=[...declaration.ledger,...[...foundation.pending,...plan.pending].map(u=>({
  version:u.version,name:u.file.slice(15,-4),statement_sha256:[sha(u.sql)]}))];
const fixtureDays=()=>Array.from({length:14},(_,i)=>({
  day:new Date(Date.UTC(2026,11,28+i)).toISOString().slice(0,10),governed:true,status:'missing_projection',
  publication:'6c5a43e4-1a0e-4984-993f-89ce4f431e61',version:'b4bb3ab0-56b2-4e22-b100-41ccd19c98f3',
  revision:null,projection:null,occurrences:0,projections:0,intents:0
}));
const summaryOf=({catalog,records,fingerprint},n)=>scheduleCatalog(catalog,n,records,fingerprint).summary;
const prior=fixtureState(438),installed=fixtureState(462);
const counts=summaryOf(prior,438);
const summary={candidate:{commit:'a'.repeat(40),tree:'b'.repeat(40)},packageSha256:sha('fixture package'),
  stages:[{}, {stage:'Foundation',entries:438,sources:208,selectionSha256:foundation.plan_sha256,ledgerSha256:plan.source_ledger_sha256},
    {stage:'Scheduler',entries:462,sources:232,planSha256:sha(bytes),ledgerSha256:plan.expected_target_ledger_sha256}]};
const packet={verified:{phase:'READBACK_VERIFIED',original_transaction_readback:'COMMITTED',
  application_locks_release_verified:true,production_target_verified:true,schedule_api_liveness:{ok:true},retry_safe:false,
  candidate_commit:summary.candidate.commit,candidate_tree:summary.candidate.tree,plan_sha256:foundation.plan_sha256,
  target_ledger_metadata_sha256:plan.source_ledger_sha256,target_catalog_counts:counts.counts,target_catalog_fingerprint:counts.fingerprint}};
const proof={stage:'Scheduler',result:'ROLLED_BACK',rollbackVerified:true,executionAuthorized:false,
  units:24,restored:plan.pending.reduce((n,u)=>n+u.restore.length,0),verifiedSources:208,planHash:sha(bytes),
  targetMetadata:plan.expected_target_ledger_sha256,packageSha256:summary.packageSha256,applicationTablesCompared:prior.records.length,
  scheduleTablesCompared:scheduleTableCount(scheduleSnapshot(prior.records,438,438)),sourceCatalog:counts,targetCatalog:summaryOf(installed,462)};
const qualification=compareSchedulerQualification(summary,packet,proof);
const xid='9001',revision=33,binding=sha(JSON.stringify(qualification));

test('link the original Foundation to the separate 24-unit rollback result',()=>{
 assert.equal(qualification.executionAuthorized,false);
 for(const edit of [
   p=>p.verified.candidate_tree='0'.repeat(40),p=>p.verified.original_transaction_readback='UNRESOLVED',
   p=>p.verified.schedule_api_liveness.ok=false,p=>p.verified.application_locks_release_verified=false,
   p=>p.verified.target_catalog_fingerprint='0'.repeat(64),p=>p.verified.target_catalog_counts.tables++
 ]){
   const changed=structuredClone(packet);edit(changed);
   assert.throws(()=>compareSchedulerQualification(summary,changed,proof));
 }
 for(const change of [{stage:'Manager'},{units:23},{verifiedSources:207},{result:'COMMITTED'},
   {planHash:plan.plan_sha256},{packageSha256:sha('old')},{approved:true},{targetMetadata:plan.source_ledger_sha256}]){
   assert.throws(()=>compareSchedulerQualification(summary,packet,{...proof,...change}));
 }
});

test('14 unissued dates include January 1, with no inference from a missing or all-open day',()=>{
 const days=fixtureDays(),observed=unissuedSevenDates(days);
 assert.equal(observed[4],'2027-01-01');assert.equal(observed.at(-1),'2027-01-10');
 assert.throws(()=>unissuedSevenDates(days.slice(1)));
 for(const change of [{day:'2027-01-02'},{governed:false},{publication:null},{version:'other'},
   {status:'stale_staffing_change'},{intents:1},{revision:'31'},{projections:1},{occurrences:1},
   {status:'current',projection:'header'},{status:'current',projection:'open',occurrences:23}]){
   assert.throws(()=>unissuedSevenDates(days.with(4,{...days[4],...change})),/2027-01-01/);
 }
});

// A synthetic transport exercises the exact fixed queries. Its fixture
// definitions are placeholders. The independent hash fixtures below exercise
// the catalog verifier, never treating fake SQL as a production definition.
function transport(phase,edit=()=>{}){
 const fresh=phase==='COMMITTED',prior=phase==='PREDECESSOR',n=prior?438:462;
 const {records}=fixtureState(n),catalog=fixtureCatalog(n,records);
 const sections=[...SCHEMA_CATALOG_NAMES,'absent','absent','recovery_schema_owners','private_schema_owners','absent','absent'];
 let ticks=0;
 const rows=r=>({command:'SELECT',rows:r,rowCount:r.length});
 return async(sql,args)=>{
  assert.doesNotMatch(sql,/^\s*(?:commit|insert|update|create|grant|alter|delete|begin)\b/i);
  if(sql.includes('pg_backend_pid()')){
    const c={backend:41,actor:'postgres',original:'postgres',isolation:fresh?'repeatable read':'serializable',
      readonly:fresh?'on':'off',replication:'origin',xid:fresh?null:xid,snapshot:fresh?'9002:9011:':'9000:9002:',
      instant:fresh?'2026-12-28T10:00:00.000Z':'2026-12-28T09:59:59.000Z',service:fresh?'2026-12-28':'2026-12-27',
      revision:String(revision),state:'READY',paused:false,leases:0,unresolved:0,...Object.fromEntries(NATIVE_TEXT_PRESERVATION_SETTINGS)};
    edit(c,ticks++?'end':'start');return rows([c]);
  }
  if(sql.includes('pg_visible_in_snapshot')){
    assert.deepEqual(args,[xid]);
    const entry={status:fresh?'committed':'in progress',visible:fresh,active:fresh?null:xid,ceiling:'9011',
      entries:ledger.map((r,i)=>({...r,original:i>=438}))};
    edit(entry,'ledger');return rows([entry]);
  }
  if(sql.startsWith('select version::text')){
    const history=structuredClone(ledger.slice(0,438));edit(history,'history');return rows(history);
  }
  if(sql.startsWith('with days')){
    assert.match(sql,/teton_weekly_subarea/);assert.match(sql,/max\(week_end\)/);
    assert.match(sql,/max\(service_date\)/);assert.match(sql,/generate_series\(0,13\)/);
    const days=fixtureDays();edit(days,'calendar');return rows(days);
  }
  if(sql.includes(' as table_owner'))return rows(records.map(r=>{
    const [schema,tab]=r.name.split('.');return {schema,tab,fields:r.fields,table_owner:r.tableOwner};
  }));
  if(sql.includes(' as position,'))return rows(records.map(({rows,digest,unlinked},position)=>({position,rows,digest,unlinked})));
  if(sql.includes(' as catalog_rows ')){
    assert.ok(sections.length);return rows([{catalog_rows:catalog[sections.shift()]??[]}]);
  }
  if(sql.includes(' as search_path'))return rows([{search_path:args?.[0]??'pg_catalog,public'}]);
  assert.match(sql,/^(?:set local row_security|savepoint|release savepoint|rollback to savepoint)/);
  return {};
 };
}
const read=(phase,edit)=>readSchedulerEvidence(transport(phase,edit),phase,xid,revision,qualification);
test('the locked source, 24 original writes and fresh read use the same authority across 04:00',async()=>{
 for(const p of ['PREDECESSOR','WRITING','COMMITTED']){
   const sample=await read(p);
   assert.equal(sample.missing.length,14);assert.equal(sample.revision,revision);
   assert.equal(sample.records.length,p==='PREDECESSOR'?prior.records.length:installed.records.length);
   assert.equal(sample.binding,binding);
 }
 for(const [phase,point,edit] of [
   ['PREDECESSOR','history',h=>h[0].name='changed'],['PREDECESSOR','start',c=>c.leases++],
   ['WRITING','ledger',l=>l.entries.at(-1).original=false],['WRITING','start',c=>c.paused=true],
   ['COMMITTED','start',c=>c.readonly='off'],['COMMITTED','ledger',l=>l.visible=false],
   ['COMMITTED','ledger',l=>l.status=null],['COMMITTED','ledger',l=>l.entries[438].original=false],
   ['COMMITTED','calendar',d=>d[4].intents++],['COMMITTED','end',c=>c.revision='34'],
   ['COMMITTED','end',c=>c.backend++],['COMMITTED','start',c=>c.service='2026-12-27']
 ])await assert.rejects(read(phase,(row,stage)=>{if(point===stage)edit(row);}));
});

test('after-commit evidence requires the original ack, inventory, complete catalog, protected records and fresh dates',async()=>{
 const before={...await read('PREDECESSOR'),...prior};
 const locked={...await read('WRITING'),...installed},fresh={...await read('COMMITTED'),...structuredClone(installed)};
 const checkpoint=structuredClone(locked.records.find(r=>r.name==='public.custodial_release_authority_restore_inventory'));
 const acknowledgement={xid,binding,command:'COMMIT',status:'I',planSha256:qualification.planSha256,
   packageSha256:qualification.packageSha256};
 const evidence={qualification,before,checkpoint,locked,fresh,acknowledgement};
 assert.equal(checkSchedulerPredecessor(evidence).executionAuthorized,false);
 assert.equal(checkSchedulerLocked(evidence).executionAuthorized,false);
 assert.throws(()=>checkSchedulerPredecessor({...evidence,before:{...before,fingerprint:sha('prior drift')}}));
 assert.throws(()=>checkSchedulerLocked({...evidence,checkpoint:{...checkpoint,rows:0}}));
 const result=compareSchedulerReadback(evidence);
 assert.equal(result.calendarState,'UNISSUED');assert.equal(result.publicationVerified,false);assert.equal(result.retry_safe,false);
 assert.doesNotMatch(JSON.stringify(result),/statement_sha256|definition_sql|employee_id/);
 for(const edit of [e=>e.acknowledgement=null,e=>e.acknowledgement.status='T',e=>e.acknowledgement.command='ROLLBACK',
   e=>e.acknowledgement.xid='9002',e=>e.before.snapshot='other',e=>e.checkpoint.rows--,
   e=>e.before.fingerprint=sha('other'),e=>e.fresh.revision++,e=>e.fresh.xid='9002',e=>e.fresh.phase='WRITING',
   e=>e.fresh.fingerprint=sha('foreign'),e=>e.fresh.missing.pop(),e=>e.fresh.binding='other',
   e=>e.fresh.records.find(r=>r.name==='public.employee_pto').digest=sha('changed'),
   e=>e.fresh.catalog.functions.find(r=>r.function_name==='teton_weekly_subarea').definition_sha256=sha('wrong rule')]){
   const changed=structuredClone(evidence);edit(changed);assert.throws(()=>compareSchedulerReadback(changed));
 }
});

test('an incomplete or overstated schedule inventory cannot pass on catalog totals alone',async()=>{
 assert.equal(proof.scheduleTablesCompared,73);
 for(const count of [1,72,proof.applicationTablesCompared]){
  assert.throws(()=>compareSchedulerQualification(summary,packet,{...proof,scheduleTablesCompared:count}));
 }
 const before={...await read('PREDECESSOR'),...prior};
 const changed={...qualification,scheduleTablesCompared:74};
 assert.throws(()=>checkSchedulerPredecessor({qualification:changed,before:{...before,binding:sha(JSON.stringify(changed))}}));
});
