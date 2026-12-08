// Source-only Foundation check for the reviewed Inspections release. The
// historical SQL profile and the signed deployment have separate authorities.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {inspectionReleaseManifestSha256,inspectionReplayPredecessor,readMigrationReplayPlan} from './migration-replay-order.mjs';
import {assertCapturedTargetCatalog,assertReleaseWorkflowSource} from './release-migration-workflow-preflight.mjs';
import {resolveActiveReleaseSchemaTarget} from './current429-release-binding.mjs';

assert.equal(process.argv.length,2);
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

// The release binder verifies the original signed artifacts and commits the
// exact digest. Require its validated readback from this dispatch only.
const target=resolveActiveReleaseSchemaTarget(root);
assert.ok(target.forward && target.profileQualification==='SIGNED_CURRENT429_POST_APPLY_READBACK',
 'The signed 437-migration deployment readback is required before Foundation qualification');
const expected={
 run_id:'47949463259',run_attempt:'1',backup_run_id:'47698206266',
 candidate_commit:'7db666a020e129f1e36c3f7731544c4d61de8652',
 candidate_tree:'72d5e3fbae5702c0c5b425c173d264c13edc3810',
 target_ledger_count:437,target_ledger_head:'20261130160100',
};
for(const [key,value] of Object.entries(expected)){
 assert.equal(target.forward[key],value,'Deployment readback does not match the reviewed dispatch: '+key);
}
console.log(JSON.stringify({status:'PASS_INSPECTIONS_RELEASE_SOURCE_ONLY',historical_source:311,current_source:332,
 signed_ledger_count:target.forward.target_ledger_count,SQL_execution:false,production_authorized:false}));
