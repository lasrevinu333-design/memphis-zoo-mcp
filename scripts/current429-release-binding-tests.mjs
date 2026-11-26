import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import test from 'node:test';
import {assertBoundCurrent429Ledger, bindAppliedCurrent429, current429DeploymentPlan,
  resolveActiveReleaseSchemaTarget} from './current429-release-binding.mjs';
import {stableJsonFileSha256} from './disaster-recovery-crypto.mjs';
import {verifyExactPagesAssets} from './verify-exact-pages-assets.mjs';
import {buildRecordingPlan} from '../src/production-release-deployment-recorder.js';
import {assertSchemaAlignment} from '../src/schema-transition.js';

const candidateCommit = 'c'.repeat(40), candidateTree = 'd'.repeat(40);
const ledger = Array.from({length:433}, (_, i) => ({version:String(i+1).padStart(14,'0'),name:'synthetic',statements:['select 1']}));
ledger.at(-1).version = current429DeploymentPlan.ledger_head;
const target={checked_routine_and_grant_delta:true,recovery_inventory_exact:true,event_guards_preserved:true,
  current_chicago_week_coverage:{working_coverage:true},
  catalog:{fingerprint:'a'.repeat(64),counts:{functions:4}},
  ledger_count:433,ledger_head:ledger.at(-1).version,ledger_sha256:stableJsonFileSha256(ledger)};
const authorization={candidate_commit:candidateCommit,candidate_tree:candidateTree,
  archive_digest:current429DeploymentPlan.archive_digest,plan_sha256:current429DeploymentPlan.plan_sha256,
  rollback_verified:true,target};
const applied={ok:true,production_committed:true,production_target_verified:true,
  rollback_verified_in_rehearsal:true,run_attempt:'1',run_id:'123456789',
  backup_run_id:current429DeploymentPlan.backup_run_id,archive_digest:authorization.archive_digest,
  plan_sha256:authorization.plan_sha256,candidate_commit:candidateCommit,candidate_tree:candidateTree,
  verified_rehearsal_receipt_sha256:'e'.repeat(64),target_catalog_fingerprint:target.catalog.fingerprint,
  target_catalog_counts:target.catalog.counts,target_ledger_count:target.ledger_count,target_ledger_head:target.ledger_head,
  target_ledger_sha256:target.ledger_sha256,sql_employee_week_civil_chicago:{working_coverage:true},schedule_api_liveness:{ok:true}};

test('exact forward release requires the same rehearsed and applied catalog, ledger and usable Schedule',()=>{
  const bind=opts=>bindAppliedCurrent429({authorization,applied,candidateCommit,candidateTree,...opts});
  const accepted=bind();
  assert.equal(accepted.target_ledger_sha256, target.ledger_sha256);
  assertBoundCurrent429Ledger(ledger,accepted);
  const other=structuredClone(ledger);
  other[37].statements=['select 2'];
  assert.throws(()=>assertBoundCurrent429Ledger(other,accepted),/ledger data differs/);
  for(const replacement of [{ok:false},{production_target_verified:false},{run_attempt:'2'},
    {target_catalog_fingerprint:'b'.repeat(64)},{target_ledger_sha256:'f'.repeat(64)},
    {sql_employee_week_civil_chicago:{working_coverage:false}},{rollback_verified_in_rehearsal:false}]){
    assert.throws(()=>bind({applied:{...applied,...replacement}}));
  }
  assert.throws(()=>bind({authorization:{...authorization,rollback_verified:false}}));
  const staged=resolveActiveReleaseSchemaTarget(resolve(new URL('..',import.meta.url).pathname));
  assert.equal(staged.forward?.target_ledger_head??'STAGED',staged.forwardPending?'STAGED':current429DeploymentPlan.ledger_head);
});

const hash = bytes=>createHash('sha256').update(bytes).digest('hex');
test('the served Pages release bytes and manager consumers are bound to the same exact deployment',async()=>{
  const p=process.env.MZ_PAGES_FIXTURE_ROOT;
  if(!p)return;
  const commit=process.env.MZ_PAGES_FIXTURE_COMMIT;
  const url='https://example.invalid/Engine/';
  const read = file=>readFileSync(resolve(p,file));
  const releaseRaw=read('frontend-release-manifest.json');
  const fingerprint=JSON.parse(releaseRaw).schema_fingerprint;
  const deployment = read('frontend-deployment-manifest.json').toString().replace(/^---\nlayout: null\n---\n/,'')
    .replace('{{ site.github.build_revision }}',commit);
  let changed=null,reads=0;
  const run = ()=>verifyExactPagesAssets({releaseUrl:url+'frontend-release-manifest.json',
    deploymentUrl:url+'frontend-deployment-manifest.json',commit,expectedDigest:hash(releaseRaw),
    fetchImpl:async(uri,options)=>{
      assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
      const file=uri.pathname.slice('/Engine/'.length);
      assert.equal(uri.origin,'https://example.invalid');
      const bytes=file==='frontend-deployment-manifest.json'?deployment:read(file);
      if(file==='frontend-release-manifest.json')reads++;
      return new Response(file===changed || (changed==='late-manifest'&&reads>1&&file==='frontend-release-manifest.json')
        ?Buffer.concat([Buffer.from(bytes),Buffer.from('\n')]):bytes,{status:200});
    }});
  const verified=await run();
  assert.equal(verified.criticalAssetsVerified,14);
  const alignment=assertSchemaAlignment({backendManifest:{schema:{fingerprint}},
    frontendManifest:verified.frontend,deploymentManifest:verified.deployment});
  assert.equal(alignment.mode,'exact');
  for(const file of ['frontend-release-manifest.json','phone-assignments.js','manager-staffing-actions.mjs','late-manifest']){
    changed=file;reads=0;await assert.rejects(run(),/manifest differs|asset differs|changed during observation/);
  }
});

test('split recorder binds the scheduler deploy and tree, Pages manifest and full bound ledger across plan and apply',()=>{
  const split={scheduler_commit_sha:'d'.repeat(40),scheduler_tree_sha:'e'.repeat(40),
    scheduler_evidence_sha256:'b'.repeat(64),frontend_release_manifest_sha256:'c'.repeat(64),
    production_ledger_sha256:target.ledger_sha256,application_migration_source_sha256:'f'.repeat(64),
    backend_service_id:'srv-fixture-api',backend_deployment_id:'dep-fixture-api',
    scheduler_service_id:'srv-fixture-scheduler',scheduler_deployment_id:'dep-fixture-scheduler',
    scheduler_origin:'https://scheduler.example.invalid'};
  const targetRecord={release_id:'fixture-release',backend_commit:'a'.repeat(40),frontend_commit:'b'.repeat(40),
    migration_head:target.ledger_head,migration_manifest_sha256:'f'.repeat(64),environment_contract_version:'fixture',status:'deployed',
    details_json:{static_render_commit:split.scheduler_commit_sha,recovery_service_identity:{
      backend:{service_id:split.backend_service_id,deployment_id:split.backend_deployment_id},
      static_weekly_control_plane:{service_id:split.scheduler_service_id,deployment_id:split.scheduler_deployment_id,public_url:split.scheduler_origin}},
      production_ledger_sha256:target.ledger_sha256}};
  const live={ok:true,release_id:targetRecord.release_id,backend_commit_sha:targetRecord.backend_commit,
    frontend_commit_sha:targetRecord.frontend_commit,backend_tree_sha:'c'.repeat(40),backend_evidence_sha256:'a'.repeat(64),
    observed_production_schema_fingerprint:target.catalog.fingerprint,split_identity:split};
  const run=liveCheck=>buildRecordingPlan({target:targetRecord,liveCheck,
    provenance:{kind:'github-actions',repository:'synthetic/repo',workflow_sha:targetRecord.backend_commit,run_id:'100',run_attempt:'1',actor:'fixture'},
    runtimeConfigurationSha256:'9'.repeat(64)});
  const stable=run(live);
  assert.equal(stable.live_identity.split_identity.scheduler_tree_sha,split.scheduler_tree_sha);
  assert.notEqual(run({...live,split_identity:{...split,scheduler_tree_sha:'8'.repeat(40)}}).plan_sha256,stable.plan_sha256);
  for(const mutation of [{scheduler_deployment_id:'dep-other'},{production_ledger_sha256:'f'.repeat(64)},
    {application_migration_source_sha256:'e'.repeat(64)},{scheduler_origin:'https://wrong.example.invalid'}]){
    assert.throws(()=>run({...live,split_identity:{...split,...mutation}}));
  }
  assert.throws(()=>run({...live,split_identity:null}));
});

test('PostgREST readiness only reads the intended project and verifies all three exposed service-role endpoints',async()=>{
  const {current429PostgrestReady}=await import('../src/current429-rpc-readiness.js');
  const key='synthetic-service-role';
  const url='https://rqquvtjdmugpigbndmne.supabase.co';
  const paths=Object.fromEntries(['custodial_feedback_create_current_employee','custodial_assign_employee_device_at_epoch',
    'msg_set_memphis_thread_context_for_turn'].map(name=>['/rpc/'+name,{post:{}}]));
  let reads=0;
  const fetchImpl=async (target,options)=>{
    reads++;
    assert.equal(target.href,url+'/rest/v1/');
    assert.equal(options.method,'GET');
    assert.equal(options.redirect,'error');
    assert.equal(options.headers.authorization,'Bearer '+key);
    return Response.json({paths});
  };
  assert.equal(await current429PostgrestReady({url,key,fetchImpl}),true);
  assert.equal(await current429PostgrestReady({url:'https://foreign.example.invalid',key,fetchImpl}),false);
  assert.equal(reads,1);
  delete paths['/rpc/msg_set_memphis_thread_context_for_turn'];
  assert.equal(await current429PostgrestReady({url,key,fetchImpl}),false);
  assert.equal(reads,2);
});
