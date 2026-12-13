// The Scheduler has a distinct forward deployment. Its 311-file release capture
// belongs to the old release, never to the current 317-file source directory.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync, readFileSync, readdirSync, realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {current429DeploymentPlan, resolveActiveReleaseSchemaTarget} from './current429-release-binding.mjs';
import {stageHistoricalReleasePlan} from './fixtures/stage-historical-release-plan.mjs';
import {readMigrationReplayPlan} from './migration-replay-order.mjs';
import {assertCapturedTargetCatalog, assertReleaseWorkflowSource} from './release-migration-workflow-preflight.mjs';

assert.equal(process.argv.length, 3);
const root = resolve(fileURLToPath(new URL('../',import.meta.url)));
assert.equal(process.cwd(),root);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function input(name) {
  const file = resolve(root,name);
  assert.equal(realpathSync(file),file);
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && stat.size > 0 && stat.size < 16*1024*1024);
  return readFileSync(file);
}
function verifyCheckout() {
  const directory = 'supabase/migrations';
  const files = readdirSync(directory).sort();
  assert.equal(files.length,317);
  const inventory = files.map(name => {
    assert.match(name,/^[0-9]{14}_[a-zA-Z0-9_]+\.sql$/);
    return [name,sha(input(directory+'/'+name))];
  });
  assert.equal(sha(JSON.stringify(inventory)),'7057e9330e4e832c25f82ac0e1cb25245c069cdacbd4c74752e989eb6eb20662');
  const capture = input('release/production-migration-state.json');
  assert.equal(sha(capture),'3862997b6ef4c68614adca4e137c7ad34fceafa6122551e3c70d0a067ca9765f');
  const state = JSON.parse(capture);
  assertCapturedTargetCatalog(state.target);
  const replay = input('supabase/canonical/migration-replay-order.json');
  assert.equal(sha(replay),state.source_binding.source_replay_manifest_sha256);
  assert.equal(state.target.source_authority_migration_count,311);
  const names = new Set(JSON.parse(replay).phases.flatMap(p=>p.files.map(f=>f.name)));
  assert.equal(names.size,311);
  assert.equal(files.filter(name=>!names.has(name)).length,6);
  // Normal apply must continue refusing this historical capture on this tree.
  const refusal = {code:'migration_replay_order_invalid',message:'The replay manifest omits or adds a migration.'};
  assert.throws(()=>readMigrationReplayPlan(root),refusal);
  assert.throws(()=>assertReleaseWorkflowSource(root),refusal);

  // A pending binding is valid for offline tests only. The deployment path
  // continues to require the verified database receipt and matching digest.
  const alignment = JSON.parse(input('release/schema-alignment-input.json')).current429_deployment;
  const plan = alignment.plan;
  assert.deepEqual(plan,current429DeploymentPlan);
  assert.equal(plan.backup_run_id,'47982306332');
  assert.equal(plan.archive_digest,'b9af0fe84aea83d1e9143198ee4f0ed00f8c58a338121297ca013fd74ea9191f');
  assert.equal(plan.ledger_count,437);
  assert.equal(plan.ledger_head,'20261130160100');
  const active = resolveActiveReleaseSchemaTarget(root);
  if (alignment.binding_sha256 === null) {
    assert.equal(active.forwardPending,true);
    assert.equal(active.forward,undefined);
  } else {
    assert.match(alignment.binding_sha256,/^[a-f0-9]{64}$/);
    assert.equal(active.profileQualification,'SIGNED_CURRENT429_POST_APPLY_READBACK');
    assert.equal(active.profileSha256,alignment.binding_sha256);
    assert.equal(active.forward.plan_sha256,plan.plan_sha256);
  }
  assert.equal(plan.plan_sha256,'7608a0e85ec69508b5ae63477428eba875c88a96d58760a3b67d0f898e5d608a');
  return plan.plan_sha256;
}

const plan = verifyCheckout();
const output = execFileSync(process.execPath,[
  '--max-old-space-size=128','scripts/current291-production-plan-source-tests.mjs','--historical-311',
],{cwd:root,encoding:'utf8',env:{PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C',TZ:'UTC',TMPDIR:tmpdir()}});
const receipts = output.trim().split('\n').map(line=>JSON.parse(line));
assert.equal(receipts.length,2);
assert.equal(receipts[0].status,'PASS_CURRENT311_SOURCE_ONLY_NO_DB');
assert.equal(receipts[0].production_authorized,false);
assert.equal(receipts[0].full_rehearsal,false);
assert.deepEqual(receipts[1],{scope:'sealed_historical_Build52_profile',current_checkout_apply_authorized:false});
const original = stageHistoricalReleasePlan(root,process.argv[2]);
assert.equal(verifyCheckout(),plan);
console.log(JSON.stringify({status:'HISTORICAL_SQL_INPUTS_SELECTED',...original,
  checkout_files:317,retained_source_files:311,old_capture_rejected_on_checkout:true,
  current_plan_sha256:plan,current_plan_applied:false,production_authorized:false}));
