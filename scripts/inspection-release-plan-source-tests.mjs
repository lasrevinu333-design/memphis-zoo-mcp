// Check historical and current source inventories before the owned SQL suite.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {inspectionReleaseManifestSha256,inspectionReplayPredecessor,readMigrationReplayPlan} from './migration-replay-order.mjs';
import {assertCapturedTargetCatalog,assertReleaseWorkflowSource} from './release-migration-workflow-preflight.mjs';
import {readTargetCaptureSourceClosure,assertTargetCapturePendingPlan} from './release-migration-target-capture.mjs';
import {stageHistoricalReleasePlan} from './fixtures/stage-historical-release-plan.mjs';

assert.equal(process.argv.length,3);
const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
assert.equal(process.cwd(),root);
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const plan=readMigrationReplayPlan(root);
assert.equal(plan.manifestSha256,inspectionReleaseManifestSha256);
assert.equal(plan.files.length,332);
const stateBytes=readFileSync(resolve(root,'release/production-migration-state.json'));
assert.equal(digest(stateBytes),'3862997b6ef4c68614adca4e137c7ad34fceafa6122551e3c70d0a067ca9765f');
const state=JSON.parse(stateBytes);
assertCapturedTargetCatalog(state.target);
const {predecessor,append}=inspectionReplayPredecessor(readFileSync(resolve(root,'supabase/canonical/migration-replay-order.json')));
assert.equal(append.length,21);
assert.equal(state.target.source_authority_migration_count,311);
assert.equal(digest(predecessor),state.source_binding.source_replay_manifest_sha256);

// Require the exact preflight rejection. No other refusal can satisfy this test.
assert.throws(()=>assertReleaseWorkflowSource(root),{
 code:'ERR_ASSERTION',actual:digest(predecessor),expected:plan.manifestSha256,
 message:/^Release capture covers 311 migrations; the candidate contains 332\./,
});
const output=execFileSync(process.execPath,[
 '--max-old-space-size=128','scripts/current291-production-plan-source-tests.mjs','--historical-311',
],{cwd:root,encoding:'utf8',env:{PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C',TZ:'UTC',TMPDIR:tmpdir()}});
const receipts=output.trim().split('\n').map(line=>JSON.parse(line));
assert.equal(receipts.length,2);
assert.equal(receipts[0].status,'PASS_CURRENT311_SOURCE_ONLY_NO_DB');
assert.equal(receipts[0].production_authorized,false);
assert.equal(receipts[0].full_rehearsal,false);
assert.deepEqual(receipts[1],{scope:'sealed_historical_Build52_profile',current_checkout_apply_authorized:false});
console.log(JSON.stringify({historical_source_verified:311,current_source_rejected_old_capture:true,production_authorized:false}));

const closure=readTargetCaptureSourceClosure(root);
assert.equal(closure.canonical_source_count,332);
assert.equal(closure.pending.length,198);
assert.equal(state.pending_migrations.length,177);
assertTargetCapturePendingPlan(closure.pending,state.pending_migrations,closure);
const selected=stageHistoricalReleasePlan(root,process.argv[2]);
console.log(JSON.stringify({status:'HISTORICAL_SQL_INPUTS_SELECTED',...selected,
 current_source_files:332,current_pending:198,SQL_execution:false,production_authorized:false}));
