import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync,existsSync,statSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {requireProductionReview} from './teton438-review.mjs';

const repo='lasrevinu333-design/memphis-zoo-mcp', ref='refs/heads/codex/custodial-429-rehearsal-preparation';
const login='lasrevinu333-design', sha='b'.repeat(40), run='99999999999';
const env={CURRENT429_SCOPE:'backup_only',CURRENT429_ORIGIN_ID:'',GITHUB_ACTIONS:'true', GITHUB_REPOSITORY:repo, GITHUB_REPOSITORY_ID:'1211694350',
  GITHUB_EVENT_NAME:'workflow_dispatch', GITHUB_JOB:'apply_current429', GITHUB_ACTOR:login,
  GITHUB_ACTOR_ID:'274282025', GITHUB_TRIGGERING_ACTOR:login, GITHUB_RUN_ID:run, GITHUB_SHA:sha,
  GITHUB_REF:ref, GITHUB_WORKFLOW_REF:repo+'/.github/workflows/production-backup-teton438-rehearsal.yml@'+ref,
  GITHUB_RUN_ATTEMPT:'1', CURRENT429_EXPECTED_CANDIDATE:sha, CURRENT429_PRODUCTION_APPLY:'true', GH_TOKEN:'fixture'};
const instant=Date.now(),at=ms=>new Date(instant-ms).toISOString();
const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).format(instant-5000);
const receipt=JSON.stringify({completed_at:at(4000),teton438_target_capture:{target:{
 current_chicago_week:Array.from({length:7},()=>({today:day,transaction_at:at(5000)}))}}})+'\n', digest=createHash('sha256').update(receipt).digest('hex');
const valid={state:'approved', user:{login,id:274282025,type:'User'},
  environments:[{id:30536069148,name:'custodial-production'}],comment:'apply '+run+' '+sha+' '+digest};
import {checkRun,checkEnvelope,checkOrigin,checkArtifact} from './teton438-promotion.mjs';
const origin='99999999998';
const principal={id:274282025,login};
const description={id:Number(origin),repository:{full_name:repo,id:1211694350},head_repository:{full_name:repo},
  actor:principal,triggering_actor:principal,head_sha:sha,head_branch:ref.slice(11),
  event:'workflow_dispatch',path:'.github/workflows/production-backup-teton438-rehearsal.yml',run_attempt:1,status:'completed',conclusion:'success'};
function jobs(id,promote=false){
 return {total_count:3,jobs:['rehearse','sign_current429_vm','apply_current429'].map((name,i)=>({
   name,run_id:Number(id),head_sha:sha,run_attempt:1,
   started_at:at([7000,3000,900][i]),completed_at:at([3500,1000,500][i]),status:'completed',conclusion:((i===2)===promote)?'success':'skipped',steps:[]}))};
}
const envelope={format:'memphis-zoo-release-migration-rehearsal-attestation.v1',algorithm:'hmac-sha256',signature:'c'.repeat(64),
 attestation:{workflow_ref:env.GITHUB_WORKFLOW_REF,repository:repo,receipt_sha256:digest,workflow_sha:sha,run_id:origin,
 run_attempt:'1',backup_run_id:'49631473940',result_completed_at:at(4000),attested_at:at(2000)}};
const cleanup={encrypted_scratch_closed:true,runner_restored:true};
test('separate completed jobs and original receipt, never a rerun, failed, ambiguous or mixed pair',()=>{
 checkOrigin(origin,run);checkRun(description,jobs(origin),origin,sha,'rehearsal');
 checkRun({...description,id:Number(run)},jobs(run,true),run,sha,'apply');
 for(const invalid of [run,'',null,'001','../','999999999999','0'])assert.throws(()=>checkOrigin(invalid,run));
 for(const patch of [{head_sha:'0'.repeat(40)},{id:Number(run)},{head_branch:'main'},{conclusion:'cancelled'},{event:'push'},
   {triggering_actor:{id:123,login}},{run_attempt:2},{path:'other'},{status:'in_progress'}])
   assert.throws(()=>checkRun({...description,...patch},jobs(origin),origin,sha,'rehearsal'));
 for(const j of [jobs(origin,true),jobs(run),{...jobs(origin),total_count:4}])assert.throws(()=>checkRun(description,j,origin,sha,'rehearsal'));
 const mixed=jobs(origin);mixed.jobs[2].steps=[{name:'unwanted'}];assert.throws(()=>checkRun(description,mixed,origin,sha,'rehearsal'));
});
test('refuse stale, altered, reversed and unclean source receipts',()=>{
 checkEnvelope(receipt,envelope,cleanup,origin,sha);
 for(const patch of [{run_id:run},{run_attempt:'2'},{result_completed_at:new Date(Date.now()-86402000).toISOString()},
  {attested_at:new Date(Date.now()+60000).toISOString()},{backup_run_id:'1'},{workflow_sha:'x'},{receipt_sha256:'x'}])
   assert.throws(()=>checkEnvelope(receipt,{...envelope,attestation:{...envelope.attestation,...patch}},cleanup,origin,sha));
 assert.throws(()=>checkEnvelope(receipt+'x',envelope,cleanup,origin,sha));
 assert.throws(()=>checkEnvelope(receipt,envelope,{...cleanup,runner_restored:false},origin,sha));
});
test('owner review binds both distinct jobs, signed bytes, artifact, branch and environment before use',async t=>{
 const folder=mkdtempSync(join(tmpdir(),'proof-'));t.after(()=>rmSync(folder,{recursive:true,force:true}));
 for(const [n,v] of [['production-backup-migration-rehearsal-attestation',envelope],['current429-vm-cleanup',cleanup]])writeFileSync(join(folder,n+'.json'),JSON.stringify(v));
 const vars={...env,CURRENT429_SIGNED_REHEARSAL_DIR:folder,CURRENT429_SCOPE:'teton_weekly',CURRENT429_ORIGIN_ID:origin};
 const artifact={name:'production-backup-migration-rehearsal-'+origin,id:77,expired:false,digest:'sha256:'+'c'.repeat(64),size_in_bytes:4096,workflow_run:{id:Number(origin),head_sha:sha,head_branch:description.head_branch}};
 const review={...valid,comment:['apply',run,origin,sha,digest].join(' ')};
 const fake=(rev=review,a=artifact,head=sha,set=jobs(origin))=>async url=>{
  if(url.endsWith('/'+run+'/approvals'))return Response.json([rev]);
  if(url.endsWith('/git/ref/heads/'+description.head_branch))return Response.json({object:{sha:head}});
  assert.ok(url.includes('/runs/'+origin));
  return Response.json(url.includes('/jobs?')?set:url.includes('/artifacts?')?{total_count:1,artifacts:[a]}:description);
 };
 assert.equal((await requireProductionReview(receipt,vars,fake())).original.artifact,'77');
 for(const change of [{workflow_run:{...artifact.workflow_run,head_branch:'other'}},{size_in_bytes:0},{size_in_bytes:32*1024**2}])
  await assert.rejects(requireProductionReview(receipt,vars,fake(review,{...artifact,...change})));
 for(const edit of [j=>j[0].started_at=at(3100),j=>j[0].completed_at=at(6200),
    j=>j[1].started_at=at(4600),j=>j[1].completed_at=at(3200),j=>j[0].run_attempt=2]){
   const copy=jobs(origin);edit(copy.jobs);
   await assert.rejects(requireProductionReview(receipt,vars,fake(review,artifact,sha,copy)));
 }
 for(const patch of [{CURRENT429_SCOPE:'backup_only'},{CURRENT429_SCOPE:'inspection_release'},{CURRENT429_ORIGIN_ID:''},
    {CURRENT429_ORIGIN_ID:run},{GITHUB_RUN_ATTEMPT:'2'},{GITHUB_TRIGGERING_ACTOR:'other'},
    {GITHUB_REF:'refs/heads/main'},{CURRENT429_PRODUCTION_APPLY:'false'}])
  await assert.rejects(requireProductionReview(receipt,{...vars,...patch},fake()));
 await assert.rejects(requireProductionReview(receipt,vars,fake({...review,user:{...review.user,id:1}})));
 for(const req of [fake(valid),fake({...review,environments:[{id:1,name:'custodial-production'}]}),
  fake(review,{...artifact,expired:true}),fake(review,{...artifact,workflow_run:{id:Number(run),head_sha:sha}}),fake(review,artifact,'0'.repeat(40))])
  await assert.rejects(requireProductionReview(receipt,vars,req));
});

import {prepareOriginalMigrationReceipt,writePrivateReceipt} from './original-release-migration-commit.mjs';
import {acknowledgedCommit,recordTeton438Readback,checkTeton438Outcome} from './teton438-outcome.mjs';
import {readCurrent437TetonPlan} from './current437-teton-forward-source.mjs';
import {SCHEMA_CATALOG_NAMES} from './schema-fingerprint-catalog.mjs';
import {release} from './teton438-release.mjs';

function syntheticApply(t){
  const directory=mkdtempSync(join(tmpdir(),'foundation-apply-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const file=name=>join(directory,'current429-production-migration-commit-'+name+'.json');
  const candidate={commit:sha,tree:'c'.repeat(40)};
  const sourceCounts={...Object.fromEntries(SCHEMA_CATALOG_NAMES.map(k=>[k,7])),
    recovery_schema_owners:1,private_schema_owners:3,sequence_grants:0};
  const plan=readCurrent437TetonPlan(),target={source_catalog_counts:sourceCounts,
    catalog:{fingerprint:'c'.repeat(64),counts:{...sourceCounts,functions:11,routine_grants:11}},
    ledger_sha256:'a'.repeat(64),ledger_count:438,ledger_head:plan.expected_target_ledger_head};
  const attempt={schema:'custodial.current429-original-migration-commit.v1',postgres_transaction_id:'98765',
    project_ref:release.projectRef,candidate_commit:sha,candidate_tree:candidate.tree,run_id:run,run_attempt:'1',
    verified_rehearsal_receipt_sha256:digest,rehearsal_run_id:origin,rehearsal_artifact_id:'77',
    backup_run_id:release.runId,archive_digest:release.archiveDigest,plan_sha256:plan.plan_sha256,
    source_catalog_fingerprint:release.sourceCatalog,source_ledger_sha256:release.sourceLedgerSha256,
    target_catalog_fingerprint:target.catalog.fingerprint,target_ledger_sha256:target.ledger_sha256,
    outcome:'UNKNOWN',retry_safe:false};
  const metadata='4'.repeat(64);
  const observed={original_transaction_readback:'COMMITTED',application_locks_release_verified:true,
    production_target_verified:true,target_ledger_metadata_sha256:metadata,
    sql_operational_day_0400_chicago:{service_date:'2026-12-25',status:'current',roster_rows:5,published:true,projection_bound:true},
    sql_employee_week_civil_chicago:{today:'2026-12-26',dates_checked:['2026-12-26','2026-12-27'],
      dates_missing_coverage:[],working_coverage:true,coverage_version:2,explicit_off_days:[]}};
  const evidence={directory,run:{...description,id:Number(run)},jobs:jobs(run,true),runId:run,
    origin,artifactId:'77',receiptSha256:digest,target};
  // The fixed readback predates 04:00 in Memphis. Keep the job on its actual fixture dates.
  Object.assign(evidence.jobs.jobs[2],{started_at:'2026-12-26T08:10:00Z',completed_at:'2026-12-26T08:11:00Z'});
  prepareOriginalMigrationReceipt(attempt,directory);
  writePrivateReceipt(directory,'current429-production-migration-commit-acknowledged.json',acknowledgedCommit(attempt));
  return {file,observed,evidence,attempt,candidate,
    finish:(probe=async()=>({ok:true,http_status:200}))=>recordTeton438Readback({
      directory,attempt,target,observed,probe,elapsed:()=>701}),
    check:(hash=metadata)=>checkTeton438Outcome(evidence,candidate,hash)};
}

test('a verified foundation readback requires the original transaction, dates, workflow and all four records',async t=>{
  const {file,finish,check,evidence}=syntheticApply(t);
  assert.throws(()=>check(),/Incomplete/);
  const result=await finish(async()=>{
    assert.ok(existsSync(file('readback')));
    assert.ok(!existsSync(file('verified')));
    assert.throws(()=>check(),/Incomplete/);
    return {ok:true,http_status:200};
  });
  assert.equal(result.protected_phone_schedule,'NOT_PROBED');
  assert.equal(result.retry_safe,false);
  assert.deepEqual(check(),{status:'MATCHED',executionAuthorized:false,retry_safe:false});
  for(const key of ['attempt','acknowledged','readback','verified'])assert.equal(statSync(file(key)).mode&0o777,0o600);
  await assert.rejects(finish(),{code:'EEXIST'});
  assert.throws(()=>check('7'.repeat(64)),/history mismatch/);
  for(const [key,value] of [['origin','1'],['artifactId','88'],['receiptSha256','1'.repeat(64)],
    ['runId',origin],['run',{...evidence.run,conclusion:'failure'}],['jobs',jobs(run)]]){
    const before=evidence[key];evidence[key]=value;assert.throws(()=>check());evidence[key]=before;
  }
  for(const [part,change] of [
    ['attempt',a=>a.retry_safe=true],['attempt',a=>a.outcome='COMMITTED'],['attempt',a=>a.plan_sha256='e'.repeat(64)],
    ['acknowledged',a=>a.postgres_transaction_id='98764'],['acknowledged',a=>a.production_target_verified=true],
    ['readback',a=>a.original_transaction_readback='UNRESOLVED'],['readback',a=>a.target_catalog_counts.tables++],
    ['verified',a=>a.schedule_api_liveness.ok=false],['verified',a=>a.ok=false],
    ['verified',a=>a.sql_employee_week_civil_chicago.dates_checked.pop()],['verified',a=>a.candidate_tree='0'.repeat(40)]]){
    const path=file(part),bytes=readFileSync(path),obj=JSON.parse(bytes);
    change(obj);writeFileSync(path,JSON.stringify(obj,null,2)+'\n');
    assert.throws(()=>check());writeFileSync(path,bytes);
  }
  assert.equal(check().status,'MATCHED');
  writeFileSync(file('unknown'),'{}');
  assert.throws(()=>check(),/conflicting/);
});

test('a failed HTTP probe preserves database evidence without writing a final receipt',async t=>{
  for(const [code,probe,known=false] of [[null,async()=>{throw Error('timeout');},null],[200,async()=>({ok:false,http_status:200})],
    [200,async()=>({ok:null,http_status:200}),null],
    [503,async()=>({ok:true,http_status:503})],[200,async()=>({ok:true,http_status:200,extra:true})]]){
    const {file,finish,check}=syntheticApply(t);
    await assert.rejects(finish(probe));
    const readback=JSON.parse(readFileSync(file('readback')));
    assert.equal(readback.phase,'DATABASE_VERIFIED');
    assert.equal(readback.retry_safe,false);
    const failure=JSON.parse(readFileSync(file('health-unverified')));
    assert.equal(failure.ok,false);
    assert.equal(failure.schedule_api_liveness.http_status,code);
    assert.equal(failure.schedule_api_liveness.ok,known);
    assert.equal(failure.phase,'HEALTH_UNVERIFIED');
    assert.equal(failure.retry_safe,false);
    assert.equal(existsSync(file('verified')),false);
    assert.throws(()=>check(),/Incomplete/);
  }
});

test('stale and partial schedule proofs, failed unlock and uncertain commit stop before a health request',async t=>{
  for(const change of [o=>o.original_transaction_readback='UNRESOLVED',o=>o.original_transaction_readback='ROLLED_BACK',
    o=>o.application_locks_release_verified=false,o=>o.production_target_verified=false,
    o=>o.sql_operational_day_0400_chicago.published=false,o=>o.sql_operational_day_0400_chicago.service_date='2026-12-24',
    o=>o.sql_employee_week_civil_chicago.dates_checked.reverse(),o=>o.sql_employee_week_civil_chicago.dates_missing_coverage.push('2026-12-26'),
    o=>o.sql_employee_week_civil_chicago.explicit_off_days.push('2026-12-28')]){
    const {file,finish,observed}=syntheticApply(t);change(observed);
    let probes=0;
    await assert.rejects(finish(async()=>{probes++;return {ok:true,http_status:200};}));
    assert.equal(probes,0);
    assert.equal(existsSync(file('readback')),false);
    assert.equal(existsSync(file('verified')),false);
  }
});

test('retained Foundation readback must fit the same original apply job and both Memphis dates',async t=>{
 const {finish,check,evidence}=syntheticApply(t);
 await finish();
 const job=evidence.jobs.jobs[2];
 const dates=(start,end)=>Object.assign(job,{started_at:start,completed_at:end});
 // The fixture reports Dec 26 with Dec 25 still operational.
 dates('2026-12-26T09:59:50Z','2026-12-26T10:00:20Z');
 assert.equal(check().status,'MATCHED');
 dates('2026-12-26T10:00:00Z','2026-12-26T10:04:00Z');
 assert.throws(check,/outside original job/);
 dates('2026-12-26T05:59:00Z','2026-12-26T05:59:59Z');
 assert.throws(check,/outside original job/);
 dates('2026-12-26T08:30:00Z','2026-12-26T08:00:00Z');
 assert.throws(check);
 dates('2026-12-26T08:00:00Z','2026-12-26T08:04:00Z');
 job.run_attempt=2;
 assert.throws(check);
});

test('the skipped job still belongs to the original attempt',()=>{
 const mixed=jobs(origin);
 mixed.jobs[2].run_attempt=2;
 assert.throws(()=>checkRun(description,mixed,origin,sha,'rehearsal'));
});
test('a qualification cannot precede its selected backup',()=>{
 for(const id of [release.runId,String(BigInt(release.runId)-1n)])assert.throws(()=>checkOrigin(id,run));
});
test('only normal transaction IDs can enter the retained database proof',async t=>{
 for(const id of ['1','2','4294967296','4294967297','4294967298','18446744073709551616']){
  const {attempt,finish,file}=syntheticApply(t);
  attempt.postgres_transaction_id=id;
  await assert.rejects(finish());
  assert.equal(existsSync(file('readback')),false);
 }
 const {attempt,finish}=syntheticApply(t);
 attempt.postgres_transaction_id='4294967299';
 assert.equal((await finish()).phase,'READBACK_VERIFIED');
});
test('elapsed time must fit inside the original apply job',async t=>{
 const {finish,check,file}=syntheticApply(t);
 await finish();
 const path=file('verified'),record=JSON.parse(readFileSync(path));
 for(const [elapsed_ms,ok] of [[60999,true],[61001,false],[900001,false]]){
  writeFileSync(path,JSON.stringify({...record,elapsed_ms},null,2)+'\n');
  if(ok)assert.equal(check().status,'MATCHED');else assert.throws(check);
 }
});

test('promotion and retention share an exact artifact origin and a bounded size',()=>{
 const original={id:11,expired:false,workflow_run:{id:description.id,head_sha:sha,head_branch:description.head_branch},
  size_in_bytes:32*1024**2-1,digest:'sha256:'+digest};
 checkArtifact(original,description);
 for(const patch of [{head_branch:'main'},{id:Number(run)},{head_sha:'a'.repeat(40)}])
  assert.throws(()=>checkArtifact({...original,workflow_run:{...original.workflow_run,...patch}},description));
 for(const size of [undefined,1.5,-1,32*1024**2])assert.throws(()=>checkArtifact({...original,size_in_bytes:size},description));
});
test('a long job cannot extend the frozen comparison and millisecond timestamps are precise',async t=>{
 const {finish,check,file,evidence}=syntheticApply(t);
 await finish();
 const path=file('verified'),record=JSON.parse(readFileSync(path));
 for(const [end,elapsed_ms,ok] of [['08:10:00.701',701,true],['08:10:00.701',702,false],['08:26:00',900001,false]]){
  evidence.jobs.jobs[2].completed_at='2026-12-26T'+end+'Z';
  writeFileSync(path,JSON.stringify({...record,elapsed_ms},null,2)+'\n');
  if(ok)assert.equal(check().status,'MATCHED');else assert.throws(check);
 }
});
