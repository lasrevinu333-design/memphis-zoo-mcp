import {release} from './teton438-release.mjs';
import {parseJsonValueStream} from './json-value-stream.mjs';
import {checkScheduleJobs} from './teton438-calendar.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

const repo='lasrevinu333-design/memphis-zoo-mcp';
const branch='codex/custodial-429-rehearsal-preparation';
const workflow='.github/workflows/production-backup-teton438-rehearsal.yml';
const owner='lasrevinu333-design';
export const productionEnvironment=30536069148;
const sha=b=>createHash('sha256').update(b).digest('hex');
const id=/^[1-9][0-9]{0,18}$/;
export function checkOrigin(origin,apply){
  assert.match(origin,id);
  assert.match(apply,id);
  assert.ok(BigInt(origin)>BigInt(release.runId),'Qualification must follow the selected backup');
  assert.ok(BigInt(origin)<BigInt(apply),'Separate earlier signed rehearsal required');
}
export function checkRun(run,jobs,runId,candidate,phase){
  assert.ok(['rehearsal','apply'].includes(phase));
  assert.match(runId,id);assert.match(candidate,/^[a-f0-9]{40}$/);
  assert.equal(String(run.id),runId);
  assert.equal(run.repository.full_name,repo);assert.equal(run.repository.id,1211694350);
  assert.equal(run.head_repository.full_name,repo);
  assert.equal(run.path,workflow);assert.equal(run.event,'workflow_dispatch');
  for(const who of [run.actor,run.triggering_actor]){
    assert.equal(who.login,owner);assert.equal(who.id,274282025);
  }
  assert.equal(run.head_branch,branch);assert.equal(run.head_sha,candidate);
  assert.equal(run.run_attempt,1);assert.equal(run.status,'completed');assert.equal(run.conclusion,'success');
  const expected=phase==='rehearsal'
    ?{rehearse:'success',sign_current429_vm:'success',apply_current429:'skipped'}
    :{rehearse:'skipped',sign_current429_vm:'skipped',apply_current429:'success'};
  assert.equal(jobs.total_count,3);assert.equal(jobs.jobs.length,3);
  for(const [name,conclusion] of Object.entries(expected)){
    const matches=jobs.jobs.filter(j=>j.name===name);
    assert.equal(matches.length,1);const j=matches[0];
    assert.equal(j.run_attempt,1,'Wrong job attempt');
    assert.equal(j.status,'completed');assert.equal(j.conclusion,conclusion);
    assert.equal(String(j.run_id),runId);assert.equal(j.head_sha,candidate);
    if(conclusion==='skipped')assert.equal(j.steps.length,0);
  }
}
// Promotion and the later archive reader must accept the same artifact
// metadata. Only the archive reader has the ZIP to verify its raw bytes.
export function checkArtifact(a,run){
  assert.ok(a.expired===false&&Number.isSafeInteger(a.id)&&a.id>0);
  assert.ok(a.workflow_run.id===run.id&&a.workflow_run.head_sha===run.head_sha&&
    a.workflow_run.head_branch===run.head_branch,'Wrong artifact origin');
  assert.ok(Number.isSafeInteger(a.size_in_bytes)&&a.size_in_bytes>0&&a.size_in_bytes<32*1024**2);
  assert.match(a.digest,/^sha256:[0-9a-f]{64}$/);
}
export function checkEnvelope(receipt,envelope,cleanup,origin,candidate,now=Date.now()){
  assert.deepEqual(cleanup,{encrypted_scratch_closed:true,runner_restored:true});
  assert.equal(envelope.format,'memphis-zoo-release-migration-rehearsal-attestation.v1');
  assert.equal(envelope.algorithm,'hmac-sha256');assert.match(envelope.signature,/^[a-f0-9]{64}$/);
  const proof=envelope.attestation;
  assert.equal(proof.repository,repo);assert.equal(proof.workflow_ref,repo+'/'+workflow+'@refs/heads/'+branch);
  assert.equal(proof.workflow_sha,candidate);assert.equal(proof.run_id,origin);assert.equal(proof.run_attempt,'1');
  assert.equal(proof.backup_run_id,'49631473940');assert.equal(proof.receipt_sha256,sha(receipt));
  const t=Date.parse(proof.result_completed_at),at=Date.parse(proof.attested_at);
  assert.ok(t<=at && at<=now && now-t<86400000,'Expired or invalid rehearsal time');
}
// Reconcile the original GitHub occurrence and its immutable artifact. The SQL
// entry point also checks the HMAC, database snapshot, rollback and plan.
export async function requireOrigin(receipt,env=process.env,request=fetch){
  const origin=env.CURRENT429_ORIGIN_ID,apply=env.GITHUB_RUN_ID,candidate=env.GITHUB_SHA;
  checkOrigin(origin,apply);
  const dir=env.CURRENT429_SIGNED_REHEARSAL_DIR;
  const load=name=>JSON.parse(readFileSync(resolve(dir,name+'.json'),'utf8'));
  const envelope=load('production-backup-migration-rehearsal-attestation');
  checkEnvelope(receipt,envelope,load('current429-vm-cleanup'),origin,candidate);
  const get=async path=>{
    const r=await request('https://api.github.com/repos/'+repo+'/'+path,{
      headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+env.GH_TOKEN},
      redirect:'error',signal:AbortSignal.timeout(10000)});
    assert.equal(r.status,200);assert.ok(!r.headers.get('link'));return r.json();
  };
  const prefix='actions/runs/'+origin;
  const [run,jobs,artifacts,ref]=await Promise.all([get(prefix),get(prefix+'/attempts/1/jobs?per_page=100'),
     get(prefix+'/artifacts?per_page=100'),get('git/ref/heads/'+branch)]);
  assert.equal(ref.object.sha,candidate,'Hosted candidate moved');
  checkRun(run,jobs,origin,candidate,'rehearsal');
  checkScheduleJobs(parseJsonValueStream(receipt,'438 rehearsal receipt').at(-1),jobs,envelope.attestation);
  assert.equal(artifacts.total_count,artifacts.artifacts.length);
  const rows=artifacts.artifacts.filter(a=>a.name==='production-backup-migration-rehearsal-'+origin);
  assert.equal(rows.length,1);
  const a=rows[0];
  checkArtifact(a,run);
  return {origin,artifact:String(a.id),archive_digest:a.digest};
}
