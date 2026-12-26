// Separate evidence reader for the ordinary seven. No connection, dispatch,
// authority change, transaction control, DDL, publication or retry path.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {fileURLToPath} from 'node:url';
import {openFollowOnPackage} from './release-boundaries.mjs';
import {readFoundationHandoff} from './teton438-handoff.mjs';
import {readSelectionFile,verifiedSelectionIdentity} from './release-selection-file.mjs';
import {ledgerMetadataDigest} from './backup-ledger-binding-v2.mjs';
import {verifyScheduleLedger} from './schedule-ledger-observation.mjs';
import {afterInventoryRebind,scheduleSnapshot,compareScheduleRecords,readScheduleRecords,
  publicScheduleTables,scheduleTableCount} from './schedule-stage-records.mjs';
import {scheduleCatalog,projectScheduleCatalog,compareScheduleCatalog} from './schedule-stage-catalog.mjs';
import {captureCatalogFromSnapshot} from './schema-catalog-readonly-client.mjs';
import {NATIVE_TEXT_PRESERVATION_SETTINGS} from './isolated-release-data-preservation.mjs';
import {memphisDates} from './teton438-calendar.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const noAuthority=Object.freeze({executionAuthorized:false,production_mutation_authorized:false,
  recoveryQualified:false,publicationVerified:false,retry_safe:false});
const same=(a,b,reason)=>assert.ok(equal(a,b),reason);

// A successful rollback comparison alone could describe a different
// Foundation. Only compare against the authenticated original and selection.
export function compareSchedulerQualification(summary,packet,proof){
  const [,foundation,scheduler]=summary.stages;
  const {verified}=packet;
  same(Object.keys(proof).sort(),['stage','packageSha256','result','rollbackVerified','executionAuthorized',
    'units','restored','verifiedSources','planHash','targetMetadata','scheduleTablesCompared',
    'applicationTablesCompared','sourceCatalog','targetCatalog'].sort(),'Unexpected comparison fields');
  for(const catalog of [proof.sourceCatalog,proof.targetCatalog]){
    same(Object.keys(catalog).sort(),['counts','fingerprint'],'Unexpected catalog fields');
    same(Object.keys(catalog.counts).sort(),Object.keys(verified.target_catalog_counts).sort(),'Incomplete catalog counts');
    assert.ok(Object.values(catalog.counts).every(n=>Number.isSafeInteger(n)&&n>=0));
  }
  assert.ok(foundation.stage==='Foundation'&&foundation.entries===438&&foundation.sources===208&&
    scheduler.stage==='Scheduler'&&scheduler.entries===462&&scheduler.sources===232);
  assert.ok(verified.phase==='READBACK_VERIFIED'&&verified.original_transaction_readback==='COMMITTED'&&
    verified.application_locks_release_verified===true&&verified.production_target_verified===true&&
    verified.schedule_api_liveness.ok===true&&verified.retry_safe===false&&
    verified.candidate_commit===summary.candidate.commit&&verified.candidate_tree===summary.candidate.tree&&
    verified.plan_sha256===foundation.selectionSha256&&verified.target_ledger_metadata_sha256===foundation.ledgerSha256,
    'Original Foundation handoff required');
  assert.ok(proof.stage==='Scheduler'&&proof.packageSha256===summary.packageSha256&&
    proof.result==='ROLLED_BACK'&&proof.rollbackVerified===true&&proof.executionAuthorized===false&&
    proof.units===24&&proof.verifiedSources===foundation.sources&&proof.planHash===scheduler.planSha256&&
    proof.targetMetadata===scheduler.ledgerSha256,'Different or incomplete Scheduler comparison');
  same(proof.sourceCatalog,{fingerprint:verified.target_catalog_fingerprint,counts:verified.target_catalog_counts},
    'Scheduler predecessor differs from the verified Foundation catalog');
  assert.ok(Number.isSafeInteger(proof.scheduleTablesCompared)&&
    // Plus the private manual binding. The recovery inventory is separate.
    proof.scheduleTablesCompared>=publicScheduleTables.length+1&&
    Number.isSafeInteger(proof.restored)&&proof.restored>0&&
    proof.applicationTablesCompared===proof.sourceCatalog.counts.tables&&
    proof.applicationTablesCompared>proof.scheduleTablesCompared&&
    proof.targetCatalog.counts.tables===proof.applicationTablesCompared+3&&
    /^[a-f0-9]{64}$/.test(proof.targetCatalog.fingerprint)&&
    proof.targetCatalog.fingerprint!==proof.sourceCatalog.fingerprint,'Incomplete Scheduler comparison');
  return {schema:'custodial.scheduler.qualification-comparison.v1',candidate:summary.candidate,
    scheduleTablesCompared:proof.scheduleTablesCompared,
    packageSha256:summary.packageSha256,foundationSha256:sha(JSON.stringify(packet)+'\n'),
    comparisonSha256:sha(JSON.stringify(proof)+'\n'),sourceMetadata:foundation.ledgerSha256,
    planSha256:scheduler.planSha256,targetMetadata:scheduler.ledgerSha256,
    sourceCatalog:proof.sourceCatalog,targetCatalog:proof.targetCatalog,...noAuthority};
}

// Open the actual archives and all retained files. Do not accept a caller's
// reconstructed Foundation packet, an in-memory projection or a body hash.
export function readSchedulerQualification({selection,input,expectedFoundation,retained,comparison,expectedComparison}){
  const bytes=readSelectionFile(selection);
  const reader=openFollowOnPackage(bytes),{summary}=reader;
  const packet=readFoundationHandoff(input,summary.candidate,summary.stages[1]);
  assert.equal(sha(JSON.stringify(packet)+'\n'),expectedFoundation,'Wrong reviewed Foundation export');
  const original=readSelectionFile(comparison);
  assert.equal(sha(original),expectedComparison,'Wrong original qualification comparison');
  const proof=JSON.parse(original);
  assert.ok(original.equals(Buffer.from(JSON.stringify(proof)+'\n')),'Noncanonical comparison');
  const report=compareSchedulerQualification(summary,packet,proof);
  const plan=JSON.parse(bytes).plans[0].plan;
  assert.equal(proof.restored,plan.pending.reduce((n,u)=>n+u.restore.length,0),'Incomplete setting restoration');
  reader.readRetainedStage('Foundation',retained);
  same(verifiedSelectionIdentity(),summary.candidate,'Changed source selection');
  return report;
}

// A separately reviewed owner supplies an already open, isolated snapshot.
// These fixed reads neither submit a change nor decide the fate of a failed
// COMMIT. Preserve locked evidence before submission under the original xid.
const clockSql=`select pg_catalog.pg_backend_pid() as backend, current_user as actor, session_user as original,
 pg_catalog.current_setting('transaction_isolation') as isolation,
 pg_catalog.current_setting('transaction_read_only') as readonly,
 pg_catalog.current_setting('session_replication_role') as replication,
 pg_catalog.pg_current_xact_id_if_assigned()::text as xid,
 pg_catalog.pg_current_snapshot()::text as snapshot,
 pg_catalog.to_char(transaction_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as instant,
 public.sch_service_date(transaction_timestamp())::text as service,
 s.current_revision::text as revision,c.state,c.mutations_paused as paused,
 (select count(*)::int from custodial_dr.application_mutation_leases) as leases,
 (select count(*)::int from custodial_dr.restore_discrepancies d where d.restore_id=c.restore_id
   and d.status is distinct from 'RESOLVED') as unresolved,
 ${NATIVE_TEXT_PRESERVATION_SETTINGS.map(([key])=>"pg_catalog.current_setting('"+key+"') as "+key).join(',')}
 from public.static_weekly_schedule_control s cross join custodial_dr.restore_control c
 where s.singleton and c.singleton`;

// No fallback to the previous calendar. Surface each absent date and any
// contrary evidence. A current header without work is not an issued day.
const historySql=`select version::text,name::text,
 case when pg_catalog.array_ndims(statements)=1 and pg_catalog.cardinality(statements)=1 and statements[1]<>''
  then array[pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(statements[1],'UTF8')),'hex')] end as statement_sha256
 from supabase_migrations.schema_migrations order by version`;
const calendarSql=`with days as (select date '2026-12-28'+i as day from pg_catalog.generate_series(0,13) i)
 select d.day::text as day,a.governed,a.projection_status as status,a.projection_id::text as projection,
 a.publication_id::text as publication,a.version_id::text as version,
 a.projection_authority_revision::text as revision,
 (select count(*)::int from public.weekly_schedule_occurrences o where o.service_date=d.day) as occurrences,
 (select count(*)::int from public.weekly_schedule_compiled_projections p
   where d.day between p.week_start and p.week_end) as projections,
 (select count(*)::int from custodial_coverall.manual_application_intents i where i.service_date=d.day) as intents
 from days d cross join lateral public.static_weekly_v6_schedule_authority_state(d.day) a
 join public.weekly_schedule_versions v on v.version_id=a.version_id
 join public.static_weekly_authority_source_documents sd on sd.source_id=v.authority_source_id
 join custodial_coverall.teton_weekly_subarea() t on t.source_digest=sd.source_digest
 where t.first_week=date '2026-12-28' and t.parent_group_code='TETON'
 and t.subarea_code='GRIZZLY_UNDERWATER_VIEWING' and t.nfc_required=false
 and sd.active and sd.retired_at is null and sd.source_digest=public.static_weekly_digest_jsonb(sd.canonical_source)
 and (select max(week_end) from public.weekly_schedule_compiled_projections where publication_id=a.publication_id)=date '2026-12-27'
 and (select max(service_date) from custodial_coverall.manual_application_intents where publication_id=a.publication_id)=date '2026-12-27'
 order by d.day`;

// This narrow handoff describes the *unissued* two weeks only. Once even
// one date changes, reconcile the existing authority rather than reusing it.
export function unissuedSevenDates(rows){
  assert.ok(Array.isArray(rows)&&rows.length===14,'Incomplete calendar observation');
  const missing=[];
  for(const [i,row] of rows.entries()){
    const date=new Date(Date.UTC(2026,11,28+i)).toISOString().slice(0,10);
    assert.ok(row.day===date&&row.governed===true&&row.status==='missing_projection'&&
      row.projection===null&&row.revision===null&&row.projections===0&&row.occurrences===0&&row.intents===0&&
      row.publication==='6c5a43e4-1a0e-4984-993f-89ce4f431e61'&&row.version==='b4bb3ab0-56b2-4e22-b100-41ccd19c98f3',
      'Calendar changed or incomplete at '+date+'; reconcile before proceeding');
    missing.push(date);
  }
  return missing;
}

export async function readSchedulerEvidence(query,phase,xid,revision,qualification){
  const fresh=phase==='COMMITTED',before=phase==='PREDECESSOR';
  assert.ok(before||fresh||phase==='WRITING','Original Scheduler observations required');
  assert.equal(qualification.schema,'custodial.scheduler.qualification-comparison.v1');
  assert.ok(Number.isSafeInteger(revision)&&revision>=0&&typeof xid==='string'&&/^[1-9][0-9]{0,19}$/.test(xid));
  const binding=sha(JSON.stringify(qualification));
  async function clock(){
    const r=await query(clockSql);
    assert.ok(r.command==='SELECT'&&r.rowCount===1&&r.rows.length===1);
    const [c]=r.rows;
    assert.ok(c.actor===c.original&&['postgres','supabase_admin'].includes(c.actor)&&
      c.isolation===(fresh?'repeatable read':'serializable')&&c.readonly===(fresh?'on':'off')&&
      c.xid===(fresh?null:xid)&&c.replication==='origin'&&Number.isSafeInteger(c.backend)&&c.backend>0&&
      typeof c.snapshot==='string'&&c.snapshot.length>0&&c.revision===String(revision)&&
      c.leases===0&&c.paused===false&&c.unresolved===0&&['READY','COMPLETE'].includes(c.state)&&
      NATIVE_TEXT_PRESERVATION_SETTINGS.every(([k,v])=>c[k]===v),'Wrong snapshot, recovery control or stale authority');
    assert.equal(new Date(c.instant).toISOString(),c.instant);
    assert.equal(c.service,memphisDates(Date.parse(c.instant)).operational);
    return c;
  }
  const first=await clock();
  if(before){
    const history=await query(historySql);
    assert.ok(history.command==='SELECT'&&history.rowCount===438&&history.rows.length===438&&
      ledgerMetadataDigest(history.rows)===qualification.sourceMetadata,'Wrong Foundation history');
  }else await verifyScheduleLedger(query,xid,phase,{sourceCount:438,targetCount:462,
    sourceDigest:qualification.sourceMetadata,targetDigest:qualification.targetMetadata});
  const days=await query(calendarSql);
  assert.ok(days.command==='SELECT'&&days.rowCount===14);
  const missing=unissuedSevenDates(days.rows);
  const records=await readScheduleRecords(query,438,before?438:462);
  const catalog=projectScheduleCatalog(await captureCatalogFromSnapshot({query}));
  same(await clock(),first,'Scheduler observation changed transactions');
  assert.equal(binding,sha(JSON.stringify(qualification)),'Qualification changed');
  return {phase,xid,revision,binding,instant:first.instant,backend:first.backend,snapshot:first.snapshot,
    actor:first.actor,missing,records,...catalog};
}

const missingDates=Array.from({length:14},(_,i)=>new Date(Date.UTC(2026,11,28+i)).toISOString().slice(0,10));
function checkedSnapshot(qualification,s,phase){
  assert.equal(qualification.schema,'custodial.scheduler.qualification-comparison.v1');
  for(const [key,value] of Object.entries(noAuthority))assert.equal(qualification[key],value);
  assert.equal(s.binding,sha(JSON.stringify(qualification)),'Different Scheduler qualifications');
  assert.equal(s.phase,phase);
  assert.ok(Number.isSafeInteger(s.revision)&&s.revision>=0&&typeof s.xid==='string'&&
    /^[1-9][0-9]{0,19}$/.test(s.xid)&&BigInt(s.xid)<2n**64n&&BigInt.asUintN(32,BigInt(s.xid))>=3n&&
    Number.isSafeInteger(s.backend)&&s.backend>0&&typeof s.snapshot==='string'&&s.snapshot.length&&
    ['postgres','supabase_admin'].includes(s.actor)&&new Date(s.instant).toISOString()===s.instant,
    'Incomplete transaction evidence');
  same(s.missing,missingDates,'Missing independent calendar evidence');
  const count=phase==='PREDECESSOR'?438:462;
  const catalog=scheduleCatalog(s.catalog,count,s.records,s.fingerprint);
  same(catalog.summary,count===438?qualification.sourceCatalog:qualification.targetCatalog,
    'Observed catalog differs from qualification');
  const data=scheduleSnapshot(s.records,438,count);
  assert.equal(scheduleTableCount(data),qualification.scheduleTablesCompared,
    'Observed schedule inventory differs from qualification');
  return {catalog,data};
}

// Separate checkpoints for the future owner. A post-commit observation
// cannot stand in for the original locked comparisons.
export function checkSchedulerPredecessor({qualification,before}){
  checkedSnapshot(qualification,before,'PREDECESSOR');
  return {...noAuthority,phase:'PREDECESSOR_COMPARED'};
}
export function checkSchedulerLocked({qualification,before,checkpoint,locked}){
  const source=checkedSnapshot(qualification,before,'PREDECESSOR');
  const target=checkedSnapshot(qualification,locked,'WRITING');
  for(const key of ['xid','revision','instant','snapshot','actor','backend'])
    assert.equal(locked[key],before[key],'Original Scheduler transaction or revision mismatch');
  compareScheduleCatalog(source.catalog,target.catalog,{expected_target_ledger_count:462});
  compareScheduleRecords(afterInventoryRebind(source.data,checkpoint),target.data);
  return {...noAuthority,phase:'LOCKED_TARGET_COMPARED'};
}
export function compareSchedulerReadback({qualification,before,checkpoint,locked,fresh,acknowledgement}){
  checkSchedulerLocked({qualification,before,checkpoint,locked});
  const {xid,revision,binding}=locked;
  same(acknowledgement,{xid,binding,command:'COMMIT',status:'I',planSha256:qualification.planSha256,
    packageSha256:qualification.packageSha256},'Missing original acknowledgement; reconcile without retry');
  const after=checkedSnapshot(qualification,fresh,'COMMITTED');
  assert.ok(fresh.xid===xid&&fresh.revision===revision&&fresh.actor===locked.actor&&
    Date.parse(fresh.instant)>=Date.parse(locked.instant),'Different original transaction or revision');
  same(fresh.records,locked.records,'Post-commit records changed');
  same(fresh.catalog,locked.catalog,'Post-commit catalog changed');
  return {...qualification,schema:'custodial.scheduler.observation-comparison.v1',revision,
    applicationTablesCompared:after.data.size,scheduleTablesCompared:scheduleTableCount(after.data),
    observedAt:fresh.instant,missing:fresh.missing,calendarState:'UNISSUED',...noAuthority};
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  try{
    assert.equal(process.argv.length,8);
    const [selection,input,expectedFoundation,retained,comparison,expectedComparison]=process.argv.slice(2);
    console.log(JSON.stringify(readSchedulerQualification({selection,input,expectedFoundation,retained,comparison,expectedComparison})));
  }catch{
    console.error('Scheduler evidence refused. Check original Foundation archives, selection, retained files and comparison.');
    process.exitCode=1;
  }
}
