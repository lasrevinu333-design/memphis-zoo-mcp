import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {resolveActiveReleaseSchemaTarget} from './current429-release-binding.mjs';

assert.equal(process.argv.length,2);
const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
assert.equal(process.cwd(),root);
// The release binder verifies the original signed artifacts and commits the
// exact digest. Require its validated readback from this dispatch only.
const target=resolveActiveReleaseSchemaTarget(root);
assert.ok(target.forward && target.profileQualification==='SIGNED_CURRENT429_POST_APPLY_READBACK',
 'The signed 437-migration deployment readback is required before Foundation qualification');
// The authority inventory pins the canonical binding bytes. Both original
// artifact identities and the promotion receipt are verified by the collector.
const {run_id,rehearsal_run_id,apply_artifact_id,rehearsal_artifact_id}=target.forward;
for(const id of [run_id,rehearsal_run_id,apply_artifact_id,rehearsal_artifact_id])assert.match(id,/^[1-9][0-9]{0,18}$/);
assert.ok(BigInt(run_id)>BigInt(rehearsal_run_id) && BigInt(rehearsal_run_id)>48992642681n);
assert.notEqual(apply_artifact_id,rehearsal_artifact_id);
const expected={
 run_attempt:'1',backup_run_id:'47982306332',
 candidate_commit:'ee97f50d114d52a7e022d89e4a471d6303ee57d1',
 candidate_tree:'6d43c667a4a9c00e63c4c4420e7d5bcb2fc79c0c',
 target_ledger_count:437,target_ledger_head:'20261130160100',
};
for(const [key,value] of Object.entries(expected)){
 assert.equal(target.forward[key],value,'Deployment readback does not match the reviewed dispatch: '+key);
}
console.log(JSON.stringify({status:'PASS_INSPECTIONS_SIGNED_READBACK',
 signed_ledger_count:target.forward.target_ledger_count,SQL_execution:false,production_authorized:false}));
