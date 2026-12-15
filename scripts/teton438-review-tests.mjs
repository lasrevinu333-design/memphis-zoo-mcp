import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,rmSync,symlinkSync} from 'node:fs';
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
const receipt='synthetic receipt\n', digest=createHash('sha256').update(receipt).digest('hex');
const valid={state:'approved', user:{login,id:274282025,type:'User'},
  environments:[{id:30536069148,name:'custodial-production'}],comment:'apply '+run+' '+sha+' '+digest};
import {writeFileSync} from 'node:fs';
import {checkRun,checkEnvelope,checkOrigin} from './teton438-promotion.mjs';
const origin='99999999998';
const principal={id:274282025,login};
const description={id:Number(origin),repository:{full_name:repo,id:1211694350},head_repository:{full_name:repo},
  actor:principal,triggering_actor:principal,head_sha:sha,head_branch:ref.slice(11),
  event:'workflow_dispatch',path:'.github/workflows/production-backup-teton438-rehearsal.yml',run_attempt:1,status:'completed',conclusion:'success'};
function jobs(id,promote=false){
 return {total_count:3,jobs:['rehearse','sign_current429_vm','apply_current429'].map((name,i)=>({
   name,run_id:Number(id),head_sha:sha,status:'completed',conclusion:((i===2)===promote)?'success':'skipped',steps:[]}))};
}
const envelope={format:'memphis-zoo-release-migration-rehearsal-attestation.v1',algorithm:'hmac-sha256',signature:'c'.repeat(64),
 attestation:{workflow_ref:env.GITHUB_WORKFLOW_REF,repository:repo,receipt_sha256:digest,workflow_sha:sha,run_id:origin,
 run_attempt:'1',backup_run_id:'49631473940',result_completed_at:new Date(Date.now()-2000).toISOString(),attested_at:new Date(Date.now()-1000).toISOString()}};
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
 const artifact={name:'production-backup-migration-rehearsal-'+origin,id:77,expired:false,digest:'sha256:'+'c'.repeat(64),workflow_run:{id:Number(origin),head_sha:sha}};
 const review={...valid,comment:['apply',run,origin,sha,digest].join(' ')};
 const fake=(rev=review,a=artifact,head=sha)=>async url=>{
  if(url.endsWith('/'+run+'/approvals'))return Response.json([rev]);
  if(url.endsWith('/git/ref/heads/'+description.head_branch))return Response.json({object:{sha:head}});
  assert.ok(url.includes('/runs/'+origin));
  return Response.json(url.includes('/jobs?')?jobs(origin):url.includes('/artifacts?')?{total_count:1,artifacts:[a]}:description);
 };
 assert.equal((await requireProductionReview(receipt,vars,fake())).original.artifact,'77');
 for(const patch of [{CURRENT429_SCOPE:'backup_only'},{CURRENT429_SCOPE:'inspection_release'},{CURRENT429_ORIGIN_ID:''},
    {CURRENT429_ORIGIN_ID:run},{GITHUB_RUN_ATTEMPT:'2'},{GITHUB_TRIGGERING_ACTOR:'other'},
    {GITHUB_REF:'refs/heads/main'},{CURRENT429_PRODUCTION_APPLY:'false'}])
  await assert.rejects(requireProductionReview(receipt,{...vars,...patch},fake()));
 await assert.rejects(requireProductionReview(receipt,vars,fake({...review,user:{...review.user,id:1}})));
 for(const req of [fake(valid),fake({...review,environments:[{id:1,name:'custodial-production'}]}),
  fake(review,{...artifact,expired:true}),fake(review,{...artifact,workflow_run:{id:Number(run),head_sha:sha}}),fake(review,artifact,'0'.repeat(40))])
  await assert.rejects(requireProductionReview(receipt,vars,req));
});
