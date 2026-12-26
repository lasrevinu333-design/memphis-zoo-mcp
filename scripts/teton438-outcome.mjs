// Evidence from the existing foundation owner. A COMMIT acknowledgement,
// a verified database and a healthy API are three separate observations.
// No connection, retry, signing, qualification or execution capability here.
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {readdirSync} from 'node:fs';
import {join} from 'node:path';
import {writePrivateReceipt} from './original-release-migration-commit.mjs';
import {privateSelectionPath,readSelectionFile} from './release-selection-file.mjs';
import {release} from './teton438-release.mjs';
import {readCurrent437TetonPlan} from './current437-teton-forward-source.mjs';
import {assertTeton438Counts} from './teton438-target.mjs';
import {checkApplyReadbackDates} from './teton438-calendar.mjs';
import {checkOrigin,checkRun} from './teton438-promotion.mjs';

const filename=part=>'current429-production-migration-commit-'+part+'.json';
const same=(a,b,reason)=>assert.ok(isDeepStrictEqual(a,b),reason);
const hash=/^[0-9a-f]{64}$/;

function verifySchedule(day,week){
  const date=week.today;
  assert.match(date,/^\d{4}-\d\d-\d\d$/);
  const start=new Date(date+'T00:00:00Z');
  const at=i=>new Date(start.valueOf()+86400000*i).toISOString().slice(0,10);
  assert.equal(at(0),date);
  const days=Array.from({length:7-(start.getUTCDay()+6)%7},(_,i)=>at(i));
  assert.ok(Array.isArray(week.explicit_off_days));
  const off=days.filter(d=>week.explicit_off_days.includes(d));
  same(week,{today:date,dates_checked:days,dates_missing_coverage:[],working_coverage:true,
    coverage_version:2,explicit_off_days:off},'Incomplete current week readback');
  // Before 04:00 Memphis time the operational service date is yesterday.
  assert.ok(day.service_date===date||day.service_date===at(-1));
  assert.ok(Number.isSafeInteger(day.roster_rows)&&day.roster_rows>0);
  same(day,{service_date:day.service_date,status:'current',roster_rows:day.roster_rows,
    published:true,projection_bound:true},'Unusable service day');
}

export function acknowledgedCommit(attempt){
  return {...attempt,phase:'COMMIT_ACKNOWLEDGED',outcome:'COMMITTED',production_committed:true,
    application_locks_release_verified:false,production_target_verified:false};
}

function databaseReceipt(attempt,target,observed){
  const {original_transaction_readback:status,application_locks_release_verified:unlocked,
    production_target_verified:verified,target_ledger_metadata_sha256:metadata,
    sql_operational_day_0400_chicago:day,sql_employee_week_civil_chicago:week}=observed;
  assert.ok(status==='COMMITTED'&&unlocked===true&&verified===true,'Fresh committed database proof required');
  assert.match(metadata,hash);
  verifySchedule(day,week);
  const plan=readCurrent437TetonPlan();
  assert.equal(attempt.schema,'custodial.current429-original-migration-commit.v1');
  assert.match(attempt.postgres_transaction_id,/^[1-9][0-9]{0,19}$/);
  const xid=BigInt(attempt.postgres_transaction_id);
  assert.ok(xid<2n**64n&&BigInt.asUintN(32,xid)>=3n,'Normal original transaction ID required');
  checkOrigin(attempt.rehearsal_run_id,attempt.run_id);
  assert.equal(attempt.run_attempt,'1');
  assert.match(attempt.rehearsal_artifact_id,/^[1-9][0-9]*$/);
  assert.match(attempt.verified_rehearsal_receipt_sha256,hash);
  for(const key of ['candidate_commit','candidate_tree'])assert.match(attempt[key],/^[0-9a-f]{40}$/);
  assert.equal(attempt.outcome,'UNKNOWN');
  assert.equal(attempt.retry_safe,false);
  assert.equal(attempt.project_ref,release.projectRef);
  assert.equal(attempt.backup_run_id,release.runId);
  assert.equal(attempt.archive_digest,release.archiveDigest);
  assert.equal(attempt.plan_sha256,plan.plan_sha256);
  assert.equal(attempt.source_catalog_fingerprint,release.sourceCatalog);
  assert.equal(attempt.source_ledger_sha256,release.sourceLedgerSha256);
  assert.equal(target.ledger_count,plan.expected_target_ledger_count);
  assert.equal(target.ledger_head,plan.expected_target_ledger_head);
  assert.match(target.ledger_sha256,hash);
  assert.match(target.catalog.fingerprint,hash);
  assert.equal(attempt.target_catalog_fingerprint,target.catalog.fingerprint);
  assert.equal(attempt.target_ledger_sha256,target.ledger_sha256);
  assertTeton438Counts(target.source_catalog_counts,target.catalog.counts);
  return {...acknowledgedCommit(attempt),phase:'DATABASE_VERIFIED',original_transaction_readback:status,
    production_target_verified:true,application_locks_release_verified:true,
    target_ledger_count:target.ledger_count,target_ledger_head:target.ledger_head,
    target_catalog_counts:target.catalog.counts,target_ledger_metadata_sha256:metadata,
    rollback_verified_in_rehearsal:true,sql_operational_day_0400_chicago:day,
    sql_employee_week_civil_chicago:week,protected_phone_schedule:'NOT_PROBED'};
}

function completedReceipt(db,health,elapsed){
  assert.ok(Number.isSafeInteger(health.http_status)&&health.http_status>=200&&health.http_status<300);
  same(health,{http_status:health.http_status,ok:true},'Schedule API unavailable');
  assert.ok(Number.isSafeInteger(elapsed)&&elapsed>=0);
  return {...db,phase:'READBACK_VERIFIED',ok:true,schedule_api_liveness:health,elapsed_ms:elapsed};
}

// Persist database evidence before a network probe can fail. The owner has
// already checked the signed target against a separate read-only snapshot.
export async function recordTeton438Readback({directory,attempt,target,observed,probe,elapsed}){
  const db=databaseReceipt(attempt,target,observed);
  writePrivateReceipt(directory,filename('readback'),db);
  let health,result;
  try{
    health=await probe();
    result=completedReceipt(db,health,elapsed());
  }catch(error){
    const code=health?.http_status;
    const status=Number.isSafeInteger(code)&&code>=100&&code<=599?code:null;
    const liveness={http_status:status,ok:status===null||health.ok===null?null:false};
    // Preserve the last successful database check. Never store a response
    // body, exception text, or an invented HTTP status for a missing reply.
    writePrivateReceipt(directory,filename('health-unverified'),{...db,phase:'HEALTH_UNVERIFIED',
      ok:false,schedule_api_liveness:liveness,elapsed_ms:elapsed()});
    throw error;
  }
  writePrivateReceipt(directory,filename('verified'),result);
  return result;
}

// Caller independently authenticates the GitHub artifacts and the signed
// target. Match this exact attempt to the run and reviewed database capture.
export function checkTeton438Outcome({directory,run,jobs,runId,origin,artifactId,receiptSha256,target},
  candidate,metadata){
  checkRun(run,jobs,runId,candidate.commit,'apply');
  privateSelectionPath(join(directory,filename('attempt')));
  const receipts=readdirSync(directory).filter(f=>f.startsWith('current429-production-migration-commit-')).sort();
  same(receipts,['attempt','acknowledged','readback','verified'].map(filename).sort(),'Incomplete or conflicting apply evidence');
  const load=part=>{
    const bytes=readSelectionFile(join(directory,filename(part)));
    const obj=JSON.parse(bytes);
    assert.ok(bytes.equals(Buffer.from(JSON.stringify(obj,null,2)+'\n')),'Noncanonical apply evidence');
    return obj;
  };
  const prepared=load('attempt');
  const attempt={schema:'custodial.current429-original-migration-commit.v1',
    postgres_transaction_id:prepared.postgres_transaction_id,project_ref:release.projectRef,
    candidate_commit:candidate.commit,candidate_tree:candidate.tree,run_id:runId,run_attempt:'1',
    verified_rehearsal_receipt_sha256:receiptSha256,rehearsal_run_id:origin,rehearsal_artifact_id:artifactId,
    backup_run_id:release.runId,archive_digest:release.archiveDigest,plan_sha256:readCurrent437TetonPlan().plan_sha256,
    source_catalog_fingerprint:release.sourceCatalog,source_ledger_sha256:release.sourceLedgerSha256,
    target_catalog_fingerprint:target.catalog.fingerprint,target_ledger_sha256:target.ledger_sha256,
    outcome:'UNKNOWN',retry_safe:false};
  same(prepared,{...attempt,phase:'PREPARED_FOR_COMMIT'},'Apply attempt mismatch');
  same(load('acknowledged'),acknowledgedCommit(attempt),'Commit acknowledgement mismatch');
  const observed=load('readback');
  const db=databaseReceipt(attempt,target,observed);
  same(observed,db,'Database readback mismatch');
  assert.equal(db.target_ledger_metadata_sha256,metadata,'Observed history mismatch');
  const result=load('verified');
  checkApplyReadbackDates(db,jobs,result.elapsed_ms);
  same(result,completedReceipt(db,result.schedule_api_liveness,result.elapsed_ms),'Final readback mismatch');
  return {status:'MATCHED',executionAuthorized:false,retry_safe:false};
}
