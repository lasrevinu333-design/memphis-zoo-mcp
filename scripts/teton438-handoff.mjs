// Read-only reconciliation of original, independently authenticated GitHub
// responses and downloads. No credential, remote call, activation or signing.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {stableJson} from './disaster-recovery-crypto.mjs';
import {witnessedPins} from './current437-teton-forward-source.mjs';
import {checkOrigin,checkRun,checkEnvelope} from './teton438-promotion.mjs';
import {checkProductionReview} from './teton438-review.mjs';
import {checkTeton438Outcome} from './teton438-outcome.mjs';
import {verifyCurrent429Result} from './verify-teton438-rehearsal.mjs';
import {readSelectionFile,saveSelectionFile,verifiedSelectionIdentity} from './release-selection-file.mjs';
import {reviewReleaseBoundaries} from './release-boundaries.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
const helper=fileURLToPath(new URL('teton438-artifacts.py',import.meta.url));
const when=text=>{const ms=Date.parse(text);assert.ok(Number.isFinite(ms));return ms;};
// Link the database's civil and operational dates to the original job.
// A job can cross midnight or the 04:00 operational boundary.
function checkReadbackDates(record,started,finished){
  const zone=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',
    year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'});
  function dates(ms){
    const {year,month,day,hour}=Object.fromEntries(zone.formatToParts(ms).map(p=>[p.type,p.value]));
    const today=year+'-'+month+'-'+day;
    const operational=Number(hour)<4?new Date(Date.parse(today)-86400000).toISOString().slice(0,10):today;
    return {today,operational};
  }
  const first=dates(started),last=dates(finished);
  const today=record.sql_employee_week_civil_chicago.today;
  const service=record.sql_operational_day_0400_chicago.service_date;
  assert.ok(first.today<=today&&today<=last.today&&first.operational<=service&&service<=last.operational,
    'Readback dates outside original job');
}
function unpack(phase,{run,jobs,artifacts},candidate,base,directory){
  const id=String(run.id);
  assert.ok(Number.isSafeInteger(run.id));
  checkRun(run,jobs,id,candidate.commit,phase);
  assert.ok(jobs.jobs.every(j=>j.run_attempt===1),'Wrong job attempt');
  assert.ok(artifacts.total_count===artifacts.artifacts.length);
  const name=phase==='apply'?'current429-apply-receipt-'+id+'-1':'production-backup-migration-rehearsal-'+id;
  const selected=artifacts.artifacts.filter(a=>a.name===name);
  assert.equal(selected.length,1,'One original artifact required');
  const [a]=selected;
  assert.ok(a.expired===false&&Number.isSafeInteger(a.id)&&a.id>0);
  assert.ok(a.workflow_run.id===run.id&&a.workflow_run.head_sha===candidate.commit&&a.workflow_run.head_branch===run.head_branch);
  assert.ok(Number.isSafeInteger(a.size_in_bytes)&&a.size_in_bytes>0&&a.size_in_bytes<32*1024**2);
  assert.match(a.digest,/^sha256:[0-9a-f]{64}$/);
  const digest=a.digest.slice(7);
  execFileSync('python3',['-I','-B',helper,phase,join(base,name+'.zip'),digest,String(a.size_in_bytes),directory],
    {stdio:'pipe',timeout:30000,env:{PATH:process.env.PATH}});
  return {id:String(a.id),digest};
}

export function readFoundationHandoff(input,candidate,foundation){
  const source=resolve(input),base=dirname(source);
  const {rehearsal,apply}=JSON.parse(readSelectionFile(source));
  const originId=String(rehearsal.run.id),runId=String(apply.run.id);
  checkOrigin(originId,runId);
  const pins=witnessedPins();
  assert.ok(BigInt(originId)>BigInt(pins.backup_run_id));
  const directory=mkdtempSync(join(base,'.foundation-'));
  try{
    const old=unpack('rehearsal',rehearsal,candidate,base,directory);
    const current=unpack('apply',apply,candidate,base,directory);
    assert.notEqual(current.id,old.id);
    const load=name=>readSelectionFile(join(directory,name));
    const object=name=>JSON.parse(load(name+'.json'));
    const original=load('production-backup-migration-rehearsal.jsonl');
    const receipt=original.toString('utf8');
    assert.ok(Buffer.from(receipt).equals(original));
    const result=verifyCurrent429Result({receipt,candidate:candidate.commit,tree:candidate.tree,runId:originId});
    const envelope=object('production-backup-migration-rehearsal-attestation');
    const sign=rehearsal.jobs.jobs.find(j=>j.name==='sign_current429_vm');
    const installation=apply.jobs.jobs.find(j=>j.name==='apply_current429');
    const started=when(installation.started_at);
    // Historical evidence is evaluated at the original installation, not
    // at the time the operator reopens the completed run.
    checkEnvelope(original,envelope,object('current429-vm-cleanup'),originId,candidate.commit,started);
    const proof=envelope.attestation;
    assert.ok(typeof envelope.key_id==='string'&&envelope.key_id.length>0);
    assert.equal(proof.result_sha256,hash(stableJson(result)));
    assert.equal(proof.result_completed_at,result.completed_at);
    const attested=when(proof.attested_at);
    assert.ok(when(sign.started_at)-1000<attested&&attested<when(sign.completed_at)+1000&&
      when(sign.completed_at)<=started&&started<=when(installation.completed_at));
    const digest=hash(original);
    checkProductionReview(apply.approvals,runId,candidate.commit,digest,{origin:originId});
    const capture=result.teton438_target_capture;
    assert.ok(foundation.stage==='Foundation'&&foundation.entries===438&&foundation.selectionSha256===capture.plan_sha256);
    checkTeton438Outcome({directory,run:apply.run,jobs:apply.jobs,runId,origin:originId,artifactId:old.id,
      receiptSha256:digest,target:capture.target},candidate,foundation.ledgerSha256);
    const record=part=>object('current429-production-migration-commit-'+part);
    const attempt=record('attempt'),ack=record('acknowledged'),readback=record('readback'),verified=record('verified');
    checkReadbackDates(readback,started,when(installation.completed_at));
    const {project_ref,...applied}=verified;
    const log=load('current429-apply-receipt.jsonl');
    const journal=Buffer.from([attempt,ack,applied].map(r=>JSON.stringify(r)+'\n').join(''));
    assert.ok(log.equals(journal),'Apply log and separate records disagree');
    const archive={rehearsal_artifact_id:old.id,apply_artifact_id:current.id,
      rehearsal_archive_sha256:old.digest,apply_archive_sha256:current.digest,
      verified_rehearsal_receipt_sha256:digest,apply_receipt_sha256:hash(log)};
    // Keep unrelated job information and any incidental runner output out
    // of the private transfer. The full original archives remain separate.
    const {source_commit,source_tree,qualification_run_id,ok,backup_run_id,archive_digest}=result;
    const take=(obj,keys)=>Object.fromEntries(keys.map(k=>[k,obj[k]]));
    const target=take(capture.target,['ledger_count','ledger_head','ledger_sha256','source_catalog_counts',
      'teton_delta_verified','checked_routine_and_grant_delta','recovery_inventory_exact','event_guards_preserved']);
    target.catalog=take(capture.target.catalog,['counts','fingerprint']);
    const summary=take(capture,['scope','candidate_commit','candidate_tree','plan_sha256','archive_digest',
      'rollback_verified','original_data_preserved','runtime_admission','production_written']);
    const {predecessor_run,predecessor_plan_sha256,pending_plan_sha256,ledger_tuple_sha256,
      catalog_fingerprint,source_bindings_sha256}=pins;
    assert.equal(project_ref,pins.project_ref);
    return {schema:'custodial.foundation-handoff.v1',executionAuthorized:false,production_mutation_authorized:false,
      candidate:candidate.commit,tree:candidate.tree,runId,originId,archive,attempt,ack,readback,verified,
      result:{source_commit,source_tree,qualification_run_id,ok,backup_run_id,archive_digest,teton438_target_capture:{...summary,target}},
      pins:{predecessor_run,predecessor_plan_sha256,pending_plan_sha256,ledger_tuple_sha256,catalog_fingerprint,
        source_bindings_sha256,project_ref,backup_run_id,archive_digest,
        archive_source_identity:{migration_ledger_sha256:pins.archive_source_identity.migration_ledger_sha256}}};
  }finally{rmSync(directory,{recursive:true,force:true});}
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  try{
    assert.equal(process.argv.length,4);
    const candidate=verifiedSelectionIdentity();
    const foundation=reviewReleaseBoundaries().stages[1];
    const packet=readFoundationHandoff(process.argv[2],candidate,foundation);
    assert.ok(isDeepStrictEqual(verifiedSelectionIdentity(),candidate));
    const bytes=Buffer.from(JSON.stringify(packet)+'\n');
    saveSelectionFile(process.argv[3],bytes);
    assert.ok(readSelectionFile(process.argv[3]).equals(bytes));
    console.log(JSON.stringify({candidate,sha256:hash(bytes),executionAuthorized:false}));
  }catch{
    console.error('Foundation handoff refused. Check the original downloads, run evidence, private files and revision.');
    process.exitCode=1;
  }
}
