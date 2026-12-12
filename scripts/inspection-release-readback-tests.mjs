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
const expected={
 run_id:'48992642681',run_attempt:'1',backup_run_id:'47982306332',
 candidate_commit:'39cec5a458e6bae2281ee6bb41ee26705345ae53',
 candidate_tree:'7340c14e102126bcbe8339977caf22fba04244ec',
 target_ledger_count:437,target_ledger_head:'20261130160100',
};
for(const [key,value] of Object.entries(expected)){
 assert.equal(target.forward[key],value,'Deployment readback does not match the reviewed dispatch: '+key);
}
console.log(JSON.stringify({status:'PASS_INSPECTIONS_SIGNED_READBACK',
 signed_ledger_count:target.forward.target_ledger_count,SQL_execution:false,production_authorized:false}));
