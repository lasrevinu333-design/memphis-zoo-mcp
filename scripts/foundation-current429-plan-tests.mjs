// Foundation is testing a pre-apply checkout. Its 311-file release capture
// belongs to the old release, never to the active migration directory.
import {readDatabaseInventory} from './fixtures/database-checkout-sources.mjs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync, readFileSync, realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {current429, readInspectionReleasePlan} from './current429-forward-qualification-source.mjs';
import {readCurrent437TetonPlan,witnessedPins} from './current437-teton-forward-source.mjs';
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
  const allInputs = readDatabaseInventory();
  // The full digest, the previous 322 and 323 digests and all five separate
  // Scheduler inputs were checked before selecting the foundation prefix.
  const inventory = allInputs.slice(0,323);
  const files = inventory.map(([file])=>file);
  const capture = input('release/production-migration-state.json');
  assert.equal(sha(capture),'3862997b6ef4c68614adca4e137c7ad34fceafa6122551e3c70d0a067ca9765f');
  const state = JSON.parse(capture);
  assertCapturedTargetCatalog(state.target);
  const replay = input('supabase/canonical/migration-replay-order.json');
  assert.equal(sha(replay),state.source_binding.source_replay_manifest_sha256);
  assert.equal(state.target.source_authority_migration_count,311);
  const names = new Set(JSON.parse(replay).phases.flatMap(p=>p.files.map(f=>f.name)));
  assert.equal(names.size,311);
  assert.equal(files.filter(name=>!names.has(name)).length,12);
  // Normal apply must continue refusing this historical capture on this tree.
  const refusal = {code:'migration_replay_order_invalid',message:'The replay manifest omits or adds a migration.'};
  assert.throws(()=>readMigrationReplayPlan(root),refusal);
  assert.throws(()=>assertReleaseWorkflowSource(root),refusal);

  const plan = readInspectionReleasePlan();
  assert.equal(current429.runId,'47982306332');
  assert.equal(current429.sourceCount,429);
  assert.equal(plan.pending.length,8);
  assert.equal(plan.expected_target_ledger_count,437);
  assert.equal(plan.plan_sha256,'7608a0e85ec69508b5ae63477428eba875c88a96d58760a3b67d0f898e5d608a');
  const next = readCurrent437TetonPlan(), pins = witnessedPins();
  assert.equal(pins.predecessor_plan_sha256,plan.plan_sha256);
  assert.equal(pins.pending_plan_sha256,next.plan_sha256);
  assert.equal(next.expected_target_ledger_count,438);
  assert.equal(next.pending.length,1);
  assert.deepEqual(inventory.at(-1),[next.pending[0].file,next.pending[0].sha256]);
  assert.equal(sha(JSON.stringify(inventory.slice(0,-1))),'485f99bd3fcb5b9aeb63bad47d5df28333fb9ae6f4a0bf55c8ee7a8f3a72f36e');
  return next.plan_sha256;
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
  checkout_files:328,active_directory_files:325,archived_files:3,foundation_files:323,separate_scheduler_files:5,retained_source_files:311,old_capture_rejected_on_checkout:true,
  current_plan_sha256:plan,current_plan_applied:false,production_authorized:false}));
