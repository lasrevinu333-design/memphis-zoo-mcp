import assert from 'node:assert/strict';
import {requireProductionReview} from './current429-review.mjs';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import pg from 'pg';
import {writePrivateReceipt,withConnectionDeadline,watchMigrationTransport,prepareOriginalMigrationReceipt,submitOriginalMigrationCommit,observeUnacknowledgedMigration} from './original-release-migration-commit.mjs';
import {stableJson,stableJsonFileSha256,requireSigningKey,verifyBinding,releaseMigrationRehearsalAttestationBinding} from './disaster-recovery-crypto.mjs';
import {validateProductionDatabaseUrl,assertProductionDatabaseIdentity} from './production-database-identity.mjs';
import {captureCatalogFromSnapshot,CATALOG_RENDERING_SEARCH_PATH} from './schema-catalog-readonly-client.mjs';
import {fingerprintSchemaCatalog} from './schema-fingerprint-catalog.mjs';
import {ledgerMetadataDigest} from './backup-ledger-binding-v2.mjs';
import {NATIVE_TEXT_PRESERVATION_SETTINGS} from './isolated-release-data-preservation.mjs';
import {current429,readCurrent429Plan,readInspectionReleasePlan,readInspectionRollbackPlan} from './current429-forward-qualification-source.mjs';
import {assertCurrent429CatalogDelta,readCurrent429Registry} from './current429-forward-readback.mjs';
import {inspectionStages,readInspectionRestoreInventory} from './manager-inspection-rollback-readback.mjs';
import {checkInspectionReleaseObjects,checkInsightsCatalogDelta} from './inspection-release-readback.mjs';
import {readCurrentWeek,restoreCurrent429ProofBudgets} from './current428-rollback-target.mjs';
import {verifyCurrent429Result} from './verify-current429-rehearsal.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const repository='lasrevinu333-design/memphis-zoo-mcp';
const workflowPrefix=repository+'/.github/workflows/production-backup-migration-rehearsal.yml@';
const ledgerSql='select version::text,name::text,statements from supabase_migrations.schema_migrations order by version';
const applicationLocks=['memphis-zoo-application-mutation-admission','memphis-zoo-application-mutation-fence'];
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
  return result.current429_target_capture.target;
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
  assert.deepEqual(Object.fromEntries(Object.entries(snapshot.catalog).map(([name,rows])=>[name,rows.length])),target.catalog.counts);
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

async function readScheduleDay(query){
  const result=await query(`with day as (select public.sch_service_date(now()) as service_date), readback as (
    select service_date, public.custodial_memphis_schedule_day(service_date)::jsonb as data from day
  ) select service_date::text,data->>'status' as status,jsonb_array_length(data->'rows') as roster_rows,
    data->>'publication_id' is not null as published,data->>'projection_id' is not null as projection_bound from readback`);
  assert.equal(result.rowCount,1);
  const schedule=result.rows[0];
  assert.ok(schedule.status==='current'&&schedule.published&&schedule.projection_bound
    &&Number.isSafeInteger(schedule.roster_rows)&&schedule.roster_rows>0,'Usable published service day required');
  return schedule;
}

export async function commitPreparedCurrent429({db,attempt,directory,createObserver,assertIdentity=assertProductionDatabaseIdentity,timeoutMs}){
  try {
    await submitOriginalMigrationCommit(db, timeoutMs);
    return {acknowledged:true,readback:null};
  } catch {
    const readback = await observeUnacknowledgedMigration({
      attempt,directory,original:db,observer:createObserver(),assertIdentity,timeoutMs,
    });
    return {acknowledged:false,readback};
  }
}

async function apply(){
  let stage='authorization',db,transaction=false,committed=false,commitRequested=false,readback=null,originalClosed=false;
  let commitXid=null,locksReleased=false,targetVerified=false;
  const started=performance.now();
  let stageStarted=started;
  const enter=next=>{stage=next;stageStarted=performance.now();};
  try{
    assert.equal(process.env.GITHUB_ACTIONS,'true');
    assert.equal(process.env.GITHUB_REPOSITORY,repository);
    // One reviewed promotion of a distinct, signed inspection rehearsal. GitHub reruns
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
    assert.equal(process.env.CURRENT429_SCOPE,integrated?'inspection_release':'backup_only');
    const origin=integrated?process.env.CURRENT429_ORIGIN_ID:process.env.GITHUB_RUN_ID;
    const target=verifySignedCurrent429Receipt({
      receipt:rehearsalReceipt,integrated,
      envelope:JSON.parse(readFileSync(resolve(folder,'production-backup-migration-rehearsal-attestation.json'),'utf8')),
      key:requireSigningKey(process.env.RELEASE_REHEARSAL_ATTESTATION_VERIFY_KEY,'RELEASE_REHEARSAL_ATTESTATION_VERIFY_KEY'),
      keyId:process.env.RELEASE_REHEARSAL_ATTESTATION_VERIFY_KEY_ID,
      candidate,tree,runId:origin,attempt:process.env.GITHUB_RUN_ATTEMPT,workflowRef:process.env.GITHUB_WORKFLOW_REF,
    });
    const plan=integrated?readInspectionReleasePlan():readCurrent429Plan();
    enter('verify_production_review');
    const review=await requireProductionReview(rehearsalReceipt);
    enter('physical_production_identity');
    const {connectionString}=validateProductionDatabaseUrl(process.env.SUPABASE_DB_URL,current429.projectRef);
    const connectionOptions={connectionString,connectionTimeoutMillis:10000,
      ssl:{ca:readFileSync(process.env.SUPABASE_DB_CA_CERT_PATH,'utf8'),rejectUnauthorized:true},
      application_name:'custodial-429-reviewed-forward'};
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
    // and other readers. None of the four reviewed bodies changes a public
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
    const registryBefore=await readCurrent429Registry(query,'before');
    assert.equal(registryBefore.event_guard_sha256,target.event_guard_sha256);
    enter('verify_frozen_schedule_before_apply');
    const weekBefore=await readCurrentWeek(query,{requireVersion2:true});
    assert.equal(weekBefore.coverage.working_coverage,true,'Production Chicago week unavailable before apply');
    const scheduleBefore=await readScheduleDay(query);
    let inspectionInventory,inspectionBaseline;
    const renderInventory=async (reader,phase)=>{
      await reader("select pg_catalog.set_config('search_path',$1,true)",[CATALOG_RENDERING_SEARCH_PATH]);
      return readInspectionRestoreInventory(reader,phase);
    };
    enter('execute_reviewed_migrations');
    for(const migration of plan.pending){
      await query(migration.body);
      await restoreCurrent429ProofBudgets(query);
      await query(`insert into supabase_migrations.schema_migrations(version,statements,name,created_by,idempotency_key,rollback)
        values($1,$2::text[],$3,$4,null,null)`,[
        migration.version,[migration.sql],migration.file.slice(15,-4),'Custodial signed migration workflow '+process.env.GITHUB_RUN_ID,
      ]);
      if(integrated && migration.version===readCurrent429Plan().expected_target_ledger_head){
        const intermediate=await readSnapshot(query,db);
        assertCurrent429CatalogDelta(before.catalog,intermediate.catalog);
        assert.equal(intermediate.catalogHash,inspectionStages.sourceCatalog);
        assert.equal(intermediate.ledgerHash,inspectionStages.sourceLedger);
        assert.deepEqual(await readCurrent429Registry(query,'after'),registryBefore);
        inspectionInventory=await renderInventory(query,'before');
      }
      if(integrated && migration.version===readInspectionRollbackPlan().expected_target_ledger_head){
        const intermediate=await readSnapshot(query,db);
        assert.equal(intermediate.catalogHash,inspectionStages.targetCatalog);
        inspectionBaseline=intermediate.catalog;
        assert.equal(intermediate.ledgerHash,inspectionStages.targetLedger);
      }
    }
    enter('verify_target_before_commit');
    const after=await readSnapshot(query,db);
    verifyTarget(after,target,plan);
    assert.deepEqual(after.ledger.slice(0,current429.sourceCount),before.ledger);
    if(integrated){
      checkInsightsCatalogDelta(inspectionBaseline,after.catalog);
      assert.deepEqual(await renderInventory(query,'after'),inspectionInventory);
      await checkInspectionReleaseObjects(query);
    }else{
      assertCurrent429CatalogDelta(before.catalog,after.catalog);
      assert.deepEqual(await readCurrent429Registry(query,'after'),registryBefore);
    }
    // The signed rehearsal already executed the exact week reader on both
    // sides of these exact bodies. This transaction has a frozen public
    // snapshot, a pinned source catalog and the same reviewed definition,
    // ACL and private-registry delta. Retain the narrower in-lock operational
    // day comparison and run the full fresh week after releasing admission.
    assert.deepEqual(await readScheduleDay(query),scheduleBefore);
    enter('recheck_production_review');
    assert.deepEqual(await requireProductionReview(rehearsalReceipt),review);
    enter('commit');
    const xid=(await query('select pg_catalog.pg_current_xact_id()::text as xid')).rows[0]?.xid;
    assert.ok(typeof xid==='string' && /^[1-9][0-9]{0,19}$/.test(xid) && BigInt(xid)<=18446744073709551615n);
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
    const outcome=await commitPreparedCurrent429({db,attempt,directory,createObserver:()=>new pg.Client({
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
    const acknowledged={...attempt,phase:'COMMIT_ACKNOWLEDGED',outcome:'COMMITTED',production_committed:true,
      application_locks_release_verified:false,production_target_verified:false};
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
    verifyTarget(await readSnapshot(readbackQuery,{query:readbackQuery}),target,plan);
    if(integrated){
      assert.deepEqual(await renderInventory(readbackQuery,'after'),inspectionInventory);
      await checkInspectionReleaseObjects(readbackQuery);
    }else assert.deepEqual(await readCurrent429Registry(readbackQuery,'after'),registryBefore);
    const schedule=await readScheduleDay(readbackQuery);
    const week=await readCurrentWeek(readbackQuery,{requireVersion2:true});
    assert.equal(week.coverage.working_coverage,true,'Production Chicago week unavailable on commit readback');
    await readbackQuery('rollback');
    transaction=false;
    targetVerified=true;
    enter('probe_application_http_liveness');
    const response=await fetch('https://memphis-zoo-mcp.onrender.com/schedule-api/health',{redirect:'error',signal:AbortSignal.timeout(15000)});
    const healthy=response.ok&&(await response.json()).ok===true;
    console.log(JSON.stringify({ok:healthy,production_committed:true,production_target_verified:targetVerified,application_locks_release_verified:locksReleased,postgres_transaction_id:xid,
      run_id:process.env.GITHUB_RUN_ID,run_attempt:process.env.GITHUB_RUN_ATTEMPT,
      candidate_commit:candidate,candidate_tree:tree,verified_rehearsal_receipt_sha256:sha(rehearsalReceipt),
      rehearsal_run_id:origin,rehearsal_artifact_id:review.original?.artifact??null,
      backup_run_id:current429.runId,archive_digest:current429.archiveDigest,plan_sha256:plan.plan_sha256,
      target_ledger_count:target.ledger_count,target_ledger_head:target.ledger_head,
      target_catalog_fingerprint:target.catalog.fingerprint,target_catalog_counts:target.catalog.counts,
      target_ledger_sha256:target.ledger_sha256,
      target_ledger_metadata_sha256:ledgerMetadataDigest(after.ledger.map(row=>({...row,statement_sha256:row.statements.map(sha)}))),
      rollback_verified_in_rehearsal:true,
      sql_operational_day_0400_chicago:schedule,sql_employee_week_civil_chicago:week.coverage,
      schedule_api_liveness:{http_status:response.status,ok:healthy},protected_phone_schedule:'NOT_PROBED',
      elapsed_ms:Math.round(performance.now()-started)}));
    if(!healthy)process.exitCode=1;
  }catch(error){
    if(transaction&&!commitRequested)await db.query('rollback').catch(()=>{});
    console.error(JSON.stringify({ok:false,stage,production_committed:committed||readback==='COMMITTED'?true:readback==='ROLLED_BACK'||!commitRequested?false:null,
      ...(commitRequested?{original_transaction_readback:readback,postgres_transaction_id:commitXid,retry_safe:false,
        application_locks_release_verified:locksReleased,production_target_verified:targetVerified}:{}),
      stage_elapsed_ms:Math.round(performance.now()-stageStarted),elapsed_ms:Math.round(performance.now()-started),
      sqlstate:/^[0-9A-Z]{5}$/.test(error?.code??'')?error.code:null}));
    process.exitCode=1;
  }finally{
    if(db&&!originalClosed)await withConnectionDeadline(db,()=>db.end(),10000).catch(()=>{});
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)await apply();
