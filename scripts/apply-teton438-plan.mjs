import assert from 'node:assert/strict';
import {requireProductionReview} from './teton438-review.mjs';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import pg from 'pg';
import {verifyScheduleLedger} from './schedule-ledger-observation.mjs';
import {readOriginalMigrationCommitStatus,writePrivateReceipt,withConnectionDeadline,watchMigrationTransport,prepareOriginalMigrationReceipt,submitOriginalMigrationCommit,observeUnacknowledgedMigration} from './original-release-migration-commit.mjs';
import {stableJson,stableJsonFileSha256,requireSigningKey,verifyBinding,releaseMigrationRehearsalAttestationBinding} from './disaster-recovery-crypto.mjs';
import {validateProductionDatabaseUrl,assertProductionDatabaseIdentity} from './production-database-identity.mjs';
import {captureCatalogFromSnapshot} from './schema-catalog-readonly-client.mjs';
import {fingerprintSchemaCatalog} from './schema-fingerprint-catalog.mjs';
import {ledgerMetadataDigest} from './backup-ledger-binding-v2.mjs';
import {NATIVE_TEXT_PRESERVATION_SETTINGS} from './isolated-release-data-preservation.mjs';
import {release as current429} from './teton438-release.mjs';
import {readCurrent437TetonPlan,assertCurrent438TetonAppend} from './current437-teton-forward-source.mjs';
import {catalogCounts,assertManagerRegistry,assertTeton438Catalog,readTeton438Registry,executeTeton438Plan} from './teton438-target.mjs';

import {readCurrentWeek,readApplyEndWeek,applyEndSql} from './capture-teton438.mjs';
import {applyCalendarWindow} from './teton438-calendar.mjs';
import {acknowledgedCommit,recordTeton438Readback} from './teton438-outcome.mjs';
import {verifyCurrent429Result} from './verify-teton438-rehearsal.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const repository='lasrevinu333-design/memphis-zoo-mcp';
const workflowPrefix=repository+'/.github/workflows/production-backup-teton438-rehearsal.yml@';
const ledgerSql='select version::text,name::text,statements from supabase_migrations.schema_migrations order by version';
const applicationLocks=['memphis-zoo-application-mutation-admission','memphis-zoo-application-mutation-fence','memphis-static-weekly-authority'];
const publicTableNamesSql=`select format('%I.%I',n.nspname,c.relname) name from pg_class c
  join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') order by n.nspname,c.relname`;

export function verifySignedCurrent429Receipt({receipt,envelope,key,keyId,candidate,tree,runId,attempt,workflowRef,now=Date.now(),integrated=false}){
  const result=verifyCurrent429Result({receipt,candidate,tree,runId,integrated});
  const proof=envelope?.attestation;
  assert.equal(envelope.format,'memphis-zoo-release-migration-rehearsal-attestation.v1');
  assert.equal(envelope.algorithm,'hmac-sha256');
  assert.equal(envelope.key_id,keyId);
  assert.ok(verifyBinding(releaseMigrationRehearsalAttestationBinding(proof),envelope.signature,key));
  assert.ok(workflowRef.startsWith(workflowPrefix));
  assert.equal(proof.repository,repository);
  assert.equal(proof.workflow_ref,workflowRef);
  assert.equal(proof.workflow_sha,candidate);
  assert.equal(proof.run_id,runId);
  assert.equal(proof.run_attempt,attempt);
  assert.equal(proof.backup_run_id,current429.runId);
  assert.equal(proof.receipt_sha256,sha(receipt));
  assert.equal(proof.result_sha256,sha(stableJson(result)));
  assert.equal(proof.result_completed_at,result.completed_at);
  const finished=Date.parse(result.completed_at);
  const attested=Date.parse(proof.attested_at);
  assert.ok(Number.isFinite(finished)&&Number.isFinite(attested)&&
    finished<=attested&&attested<=now&&now-finished<24*60*60*1000);
  return result.teton438_target_capture.target;
}

async function configureSnapshot(query){
  await query('set local search_path=pg_catalog,public,extensions');
  for(const [setting,value] of NATIVE_TEXT_PRESERVATION_SETTINGS)
    await query('select set_config($1,$2,true)',[setting,value]);
}

async function readSnapshot(query, db){
  const ledger=(await query(ledgerSql)).rows;
  const catalog=await captureCatalogFromSnapshot(db);
  return {ledger,catalog,ledgerHash:stableJsonFileSha256(ledger),
    catalogHash:fingerprintSchemaCatalog(catalog).fingerprint};
}

function verifyTarget(snapshot, target, plan){
  assert.equal(snapshot.ledger.length,plan.expected_target_ledger_count);
  assert.equal(snapshot.ledger.at(-1)?.version,plan.expected_target_ledger_head);
  assert.equal(snapshot.ledgerHash,target.ledger_sha256);
  assert.equal(snapshot.catalogHash,target.catalog.fingerprint);
  assert.deepEqual(catalogCounts(snapshot.catalog),target.catalog.counts);
}

// Session locks precede BEGIN so the snapshot cannot miss a lease that
// completed while this connection waited for exclusive admission.
export async function beginCurrent429ApplyTransaction(query, enumerateTables){
  await query("set lock_timeout='5s'");
  await query("set statement_timeout='180s'");
  for(const name of ['memphis-zoo-release-migration-plan',...applicationLocks])
    await query('select pg_advisory_lock(hashtextextended($1,0))',[name]);
  const tables=await enumerateTables?.();
  await query('begin isolation level serializable');
  return tables;
}

export async function releaseCurrent429ApplicationLocks(query) {
  for(const name of [...applicationLocks].reverse()){
    const released=await query('select pg_advisory_unlock(hashtextextended($1,0)) unlocked',[name]);
    assert.equal(released.rows[0]?.unlocked,true,'Exact production mutation lock release required');
  }
}

// Order is unspecified. Compare every row, including duplicates and off days,
// without returning employee data or adding a fingerprint to the receipt.
async function readScheduleDay(query,at='now()'){
  const result=await query(`with day as (select public.sch_service_date(${at}) as service_date),
  readback as materialized (
    select service_date, public.custodial_memphis_schedule_day(service_date)::jsonb as data from day
  ) select r.service_date::text,data->>'status' as status,jsonb_array_length(data->'rows') as roster_rows,
    data->>'publication_id' is not null as published,data->>'projection_id' is not null as projection_bound,
    data->>'schema'='memphis.schedule-day.v1' and data->'governed'='true'::jsonb
      and data->'service_date'=to_jsonb(r.service_date::text)
      and a.service_date=r.service_date and a.governed and a.projection_status='current'
      and data->'publication_id'=to_jsonb(a.publication_id::text)
      and data->'projection_id'=to_jsonb(a.projection_id::text) as bound,
    encode(sha256(convert_to(jsonb_set(data,'{rows}',(
      select jsonb_agg(item order by item::text collate "C") from jsonb_array_elements(data->'rows') item
    ))::text,'UTF8')),'hex') as day_sha256
  from readback r cross join lateral public.static_weekly_v6_schedule_authority_state(r.service_date) a`);
  assert.equal(result.rowCount,1);
  const {service_date,status,roster_rows,published,projection_bound,bound,day_sha256}=result.rows[0];
  assert.ok(status==='current'&&published===true&&projection_bound===true&&bound===true
    &&Number.isSafeInteger(roster_rows)&&roster_rows>0
    &&typeof day_sha256==='string'&&/^[a-f0-9]{64}$/.test(day_sha256),'Usable published service day required');
  return {summary:{service_date,status,roster_rows,published,projection_bound},day_sha256};
}

// Require the dates the independent readback can reach before running
// the first change. The current week already checks every day to Sunday.
export async function readFrozenApplySchedule(query){
  const week=await readCurrentWeek(query,{requireVersion2:true});
  const observed=week.days[0].transaction_at;
  const {first,last}=applyCalendarWindow(observed);
  function requireWeek(result,today){
    assert.ok(result.days.every(r=>r.transaction_at===observed)&&result.coverage.today===today,
      'Employee calendar differs from the frozen transaction');
    assert.ok(result.coverage.working_coverage,'Employee calendar unavailable before apply');
  }
  requireWeek(week,first.today);
  const day=await readScheduleDay(query);
  assert.equal(day.summary.service_date,first.operational,'Operational date differs from the frozen transaction');
  if(!week.coverage.dates_checked.includes(last.today)){
    requireWeek(await readApplyEndWeek(query),last.today);
  }
  let next=null;
  if(first.operational!==last.operational){
    next=await readScheduleDay(query,applyEndSql);
    assert.equal(next.summary.service_date,last.operational,'Next operational date unavailable before apply');
  }
  return {day,next};
}

export async function verifyFrozenApplySchedule(query,{day,next}){
  function compare(after,before){
    assert.deepEqual(after.summary,before.summary);
    assert.ok(after.day_sha256===before.day_sha256,'Operational schedule changed before commit');
  }
  compare(await readScheduleDay(query),day);
  if(next)compare(await readScheduleDay(query,applyEndSql),next);
}

export async function readCommittedSchedule(readbackQuery){
  const {summary:schedule}=await readScheduleDay(readbackQuery);
  const week=await readCurrentWeek(readbackQuery,{requireVersion2:true});
  assert.equal(week.coverage.working_coverage,true,'Production Chicago week unavailable on commit readback');
  // The new read-only snapshot may have crossed midnight or 04:00.
  // Check its own clock before retaining the aggregate-only evidence.
  const observed=week.days[0].transaction_at;
  const {first}=applyCalendarWindow(observed);
  assert.ok(week.days.every(row=>row.transaction_at===observed)
    &&week.coverage.today===first.today&&schedule.service_date===first.operational,
    'Schedule dates differ from the readback transaction');
  return {schedule,week};
}

export async function commitPreparedCurrent429({db,attempt,directory,ledgerProof,createObserver,assertIdentity=assertProductionDatabaseIdentity,timeoutMs}){
  assert.ok(ledgerProof&&ledgerProof.sourceDigest===current429.sourceTupleSha256&&
    ledgerProof.sourceCount===current429.sourceCount&&ledgerProof.targetCount===current429.sourceCount+1&&
    /^[0-9a-f]{64}$/.test(ledgerProof.targetDigest),'Reviewed ledger required before commit');
  try {
    await submitOriginalMigrationCommit(db, timeoutMs);
    return {acknowledged:true,readback:null};
  } catch {
    const readback = await observeUnacknowledgedMigration({
      attempt,directory,original:db,observer:createObserver(),assertIdentity,timeoutMs,
      verifyReadback:(query,outcome)=>verifyScheduleLedger(query,attempt.postgres_transaction_id,outcome,ledgerProof),
    });
    return {acknowledged:false,readback};
  }
}

async function apply(){
  let stage='authorization',db,transaction=false,committed=false,commitRequested=false,readback=null,originalClosed=false;
  let commitXid=null,locksReleased=false,targetVerified=false,liveness;
  const started=performance.now();
  let stageStarted=started;
  const enter=next=>{stage=next;stageStarted=performance.now();};
  try{
    assert.equal(process.env.GITHUB_ACTIONS,'true');
    assert.equal(process.env.GITHUB_REPOSITORY,repository);
    assert.equal(process.env.GITHUB_EVENT_NAME,'workflow_dispatch');
    assert.equal(process.env.GITHUB_REF,'refs/heads/codex/custodial-429-rehearsal-preparation');
    assert.equal(process.env.GITHUB_WORKFLOW_REF,workflowPrefix+process.env.GITHUB_REF);
    assert.equal(process.env.GITHUB_ACTOR,'lasrevinu333-design');
    assert.equal(process.env.GITHUB_TRIGGERING_ACTOR,process.env.GITHUB_ACTOR);
    assert.equal(process.env.TETON438_CAPTURE,'true');
    // One reviewed promotion of a distinct, signed Teton and manager rehearsal. GitHub reruns
    // cannot treat a prior attempt's receipt as authority.
    assert.equal(process.env.GITHUB_RUN_ATTEMPT,'1');
    assert.equal(process.env.CURRENT429_PRODUCTION_APPLY,'true');
    assert.equal(process.env.CURRENT429_PROJECT_CONFIRMATION,current429.projectRef);
    const candidate=process.env.GITHUB_SHA;
    assert.equal(candidate,process.env.CURRENT429_EXPECTED_CANDIDATE);
    const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
    assert.equal(git('rev-parse','HEAD'),candidate);
    assert.equal(git('status','--porcelain'),'');
    const tree=git('rev-parse','HEAD^{tree}');
    const folder=resolve(process.env.CURRENT429_SIGNED_REHEARSAL_DIR);
    const rehearsalReceipt=readFileSync(resolve(folder,'production-backup-migration-rehearsal.jsonl'),'utf8');
    const integrated=process.env.INSPECTION_RELEASE_CAPTURE==='true';
    assert.equal(process.env.CURRENT429_SCOPE,'teton_weekly');
    const origin=process.env.CURRENT429_ORIGIN_ID;
    const target=verifySignedCurrent429Receipt({
      receipt:rehearsalReceipt,integrated,
      envelope:JSON.parse(readFileSync(resolve(folder,'production-backup-migration-rehearsal-attestation.json'),'utf8')),
      key:requireSigningKey(process.env.RELEASE_REHEARSAL_ATTESTATION_VERIFY_KEY,'RELEASE_REHEARSAL_ATTESTATION_VERIFY_KEY'),
      keyId:process.env.RELEASE_REHEARSAL_ATTESTATION_VERIFY_KEY_ID,
      candidate,tree,runId:origin,attempt:process.env.GITHUB_RUN_ATTEMPT,workflowRef:process.env.GITHUB_WORKFLOW_REF,
    });
    assert.equal(integrated,false);
    const plan=readCurrent437TetonPlan();
    enter('verify_production_review');
    const review=await requireProductionReview(rehearsalReceipt);
    enter('physical_production_identity');
    const {connectionString}=validateProductionDatabaseUrl(process.env.SUPABASE_DB_URL,current429.projectRef);
    const connectionOptions={connectionString,connectionTimeoutMillis:10000,
      ssl:{ca:readFileSync(process.env.SUPABASE_DB_CA_CERT_PATH,'utf8'),rejectUnauthorized:true},
      application_name:'custodial-438-reviewed-forward'};
    db=new pg.Client(connectionOptions);
    watchMigrationTransport(db);
    await db.connect();
    await assertProductionDatabaseIdentity(db,{migrationAuthority:true});
    const query=(statement,params)=>db.query(statement,params);
    enter('locked_production_baseline');
    const tables=await beginCurrent429ApplyTransaction(query,()=>query(publicTableNamesSql));
    transaction=true;
    assert.ok(tables.rowCount>0);
    await query('lock table supabase_migrations.schema_migrations in access exclusive mode');
    // Freeze direct public writes and DDL while allowing ordinary Schedule
    // and other readers. The foundation migration does not change a public
    // table. The exact catalog delta and private registry proof below enforce
    // that scope independently of the rehearsal.
    await query(`lock table ${tables.rows.map(row=>row.name).join(',')} in share mode`);
    // LOCK is a utility command. Acquire all relation locks before issuing
    // SELECT/set_config and therefore before the serializable snapshot.
    await configureSnapshot(query);
    assert.deepEqual((await query(publicTableNamesSql)).rows,tables.rows,'Public table inventory changed before its locks were admitted');
    const authority=await query(`select state,mutations_paused,
      (select count(*)::int from custodial_dr.application_mutation_leases) leases
      from custodial_dr.restore_control where singleton`);
    assert.equal(authority.rowCount,1);
    assert.equal(authority.rows[0].mutations_paused,false);
    assert.equal(authority.rows[0].leases,0);
    assert.ok(['READY','COMPLETE'].includes(authority.rows[0].state));
    const before=await readSnapshot(query,db);
    assert.equal(before.ledger.length,current429.sourceCount);
    assert.equal(before.ledger.at(-1)?.version,current429.sourceHead);
    assert.equal(before.ledgerHash,current429.sourceLedgerSha256);
    assert.equal(ledgerMetadataDigest(before.ledger.map(row=>({...row,statement_sha256:row.statements.map(sha)}))),current429.sourceTupleSha256);
    assert.equal(before.catalogHash,current429.sourceCatalog);
    assert.deepEqual(catalogCounts(before.catalog),target.source_catalog_counts,'Signed starting catalog counts differ');
    const registryBefore=await readTeton438Registry(query);
    assert.equal(registryBefore.all_sha256,target.registry_sha256);
    assert.equal(registryBefore.event_guard_sha256,target.event_guard_sha256);
    enter('verify_frozen_schedule_before_apply');
    const scheduleBefore=await readFrozenApplySchedule(query);
    enter('execute_reviewed_migrations');
    await executeTeton438Plan(query,plan,'Custodial signed migration workflow '+process.env.GITHUB_RUN_ID);
    enter('verify_target_before_commit');
    const after=await readSnapshot(query,db);
    verifyTarget(after,target,plan);
    assertCurrent438TetonAppend(before.ledger,after.ledger);
    assertTeton438Catalog(before.catalog,after.catalog);
    const registryAfter=await readTeton438Registry(query);
    assertManagerRegistry(registryBefore,registryAfter);
    // The signed rehearsal already executed the exact week reader on both
    // sides of these exact bodies. This transaction has a frozen public
    // snapshot, a pinned source catalog and the same reviewed definition,
    // ACL and private-registry delta. Retain the narrower in-lock operational
    // day comparisons and run the full fresh week after releasing admission.
    await verifyFrozenApplySchedule(query,scheduleBefore);
    enter('recheck_production_review');
    assert.deepEqual(await requireProductionReview(rehearsalReceipt),review);
    enter('commit');
    const xid=(await query('select pg_catalog.pg_current_xact_id()::text as xid')).rows[0]?.xid;
    assert.ok(typeof xid==='string' && /^[1-9][0-9]{0,19}$/.test(xid) && BigInt(xid)<=18446744073709551615n);
    const ledgerProof=Object.freeze({sourceCount:current429.sourceCount,sourceDigest:current429.sourceTupleSha256,
      targetCount:plan.expected_target_ledger_count,targetDigest:ledgerMetadataDigest(after.ledger.map(row=>({
        version:row.version,name:row.name,statement_sha256:row.statements.map(sha)})))});
    await verifyScheduleLedger(query,xid,'WRITING',ledgerProof);
    const attempt={schema:'custodial.current429-original-migration-commit.v1',postgres_transaction_id:xid,
      project_ref:current429.projectRef,candidate_commit:candidate,candidate_tree:tree,run_id:process.env.GITHUB_RUN_ID,
      run_attempt:process.env.GITHUB_RUN_ATTEMPT,verified_rehearsal_receipt_sha256:sha(rehearsalReceipt),
      rehearsal_run_id:origin,rehearsal_artifact_id:review.original?.artifact??null,
      backup_run_id:current429.runId,archive_digest:current429.archiveDigest,plan_sha256:plan.plan_sha256,
      source_catalog_fingerprint:before.catalogHash,source_ledger_sha256:before.ledgerHash,
      target_catalog_fingerprint:after.catalogHash,target_ledger_sha256:after.ledgerHash,outcome:'UNKNOWN',retry_safe:false};
    const directory=prepareOriginalMigrationReceipt(attempt,process.env.RUNNER_TEMP);
    console.error(JSON.stringify({...attempt,phase:'PREPARED_FOR_COMMIT'}));
    commitXid=xid;
    commitRequested=true;
    const outcome=await commitPreparedCurrent429({db,attempt,directory,ledgerProof,createObserver:()=>new pg.Client({
      ...connectionOptions,application_name:'custodial-429-original-status',
      options:'-c default_transaction_read_only=on -c statement_timeout=5000',
    })});
    if(!outcome.acknowledged){
      originalClosed=true;
      readback=outcome.readback;
      enter('original_commit_readback');
      throw new Error('Original COMMIT acknowledgement lost');
    }
    committed=true;
    transaction=false;
    enter('persist_commit_acknowledgement');
    const acknowledged=acknowledgedCommit(attempt);
    writePrivateReceipt(directory,'current429-production-migration-commit-acknowledged.json',acknowledged);
    console.error(JSON.stringify(acknowledged));
    enter('release_application_mutation_locks');
    await withConnectionDeadline(db,()=>releaseCurrent429ApplicationLocks(query),10000,watchMigrationTransport(db));
    locksReleased=true;
    enter('verify_production_readback');
    // Match the existing per-statement SQL budget, including the catalog reader.
    const readbackQuery=(statement,params)=>withConnectionDeadline(db,()=>query(statement,params),180000,watchMigrationTransport(db));
    await readbackQuery('begin isolation level repeatable read read only');
    transaction=true;
    await configureSnapshot(readbackQuery);
    readback=await readOriginalMigrationCommitStatus(readbackQuery,xid);
    assert.equal(readback,'COMMITTED','Original transaction not confirmed');
    await verifyScheduleLedger(readbackQuery,xid,readback,ledgerProof);
    const installed=await readSnapshot(readbackQuery,{query:readbackQuery});
    verifyTarget(installed,target,plan);
    assertCurrent438TetonAppend(before.ledger,installed.ledger);
    assert.deepEqual(await readTeton438Registry(readbackQuery),registryAfter);
    const {schedule,week}=await readCommittedSchedule(readbackQuery);
    assert.equal((await readbackQuery('rollback')).command,'ROLLBACK');
    transaction=false;
    targetVerified=true;
    enter('persist_database_readback');
    const receipt=await recordTeton438Readback({
      directory,attempt,target,observed:{
        original_transaction_readback:readback,application_locks_release_verified:locksReleased,
        production_target_verified:targetVerified,
        target_ledger_metadata_sha256:ledgerMetadataDigest(installed.ledger.map(row=>({
          version:row.version,name:row.name,statement_sha256:row.statements.map(sha)}))),
        sql_operational_day_0400_chicago:schedule,sql_employee_week_civil_chicago:week.coverage,
      },
      async probe(){
        enter('probe_application_http_liveness');
        liveness={http_status:null,ok:null};
        const response=await fetch('https://memphis-zoo-mcp.onrender.com/schedule-api/health',
          {redirect:'error',signal:AbortSignal.timeout(15000)});
        liveness.http_status=response.status;
        liveness.ok=response.ok?(await response.json().catch(()=>null))?.ok??null:false;
        if(typeof liveness.ok!=='boolean')liveness.ok=null;
        if(liveness.ok)enter('persist_verified_readback');
        return liveness;
      },
      elapsed:()=>Math.round(performance.now()-started),
    });
    const {project_ref,...publicReceipt}=receipt;
    console.log(JSON.stringify(publicReceipt));
  }catch(error){
    // After acknowledgement the only open transaction can be the separate
    // read-only snapshot. Never submit anything on an uncertain COMMIT.
    if(transaction&&(!commitRequested||committed))
      await withConnectionDeadline(db,()=>db.query('rollback'),10000,watchMigrationTransport(db)).catch(()=>{});
    console.error(JSON.stringify({ok:false,stage,production_committed:committed||readback==='COMMITTED'?true:readback==='ROLLED_BACK'||!commitRequested?false:null,
      ...(commitRequested?{original_transaction_readback:readback,postgres_transaction_id:commitXid,retry_safe:false,
        application_locks_release_verified:locksReleased,production_target_verified:targetVerified}:{}),
      ...(liveness?{schedule_api_liveness:liveness}:{}),
      stage_elapsed_ms:Math.round(performance.now()-stageStarted),elapsed_ms:Math.round(performance.now()-started),
      sqlstate:/^[0-9A-Z]{5}$/.test(error?.code??'')?error.code:null}));
    process.exitCode=1;
  }finally{
    if(db&&!originalClosed)await withConnectionDeadline(db,()=>db.end(),10000).catch(()=>{});
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)await apply();
