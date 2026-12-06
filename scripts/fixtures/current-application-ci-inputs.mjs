// Current service inputs and their exact pre-CoverAll predecessors. Historical
// projections have no runtime effect and are admitted only for known bytes.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {restoreSplitFoundationWorkflow} from '../foundation-ci-split-layout.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const packagePin='96c15bb157f90f9985c5b2e2a1152c5689d670cfc3a4464216822d29396001cd',previousPackage='fda67843739193dded328d2ff03a01559b15e6f1a835dd0a7ffd137ac58ace4d',lockPin='0abad3f9217f49630e2fa709f9b5a46e11f4847c944cb3d9b4cdcc30d20e4915',previousLock='3b9f30421adbcd7261d37756b533df03372403e633ed7073a9e7703c03ab4204';
const inspectionPackage='c7834a4286c6a5e0ab105bc3e1f812b220edc54971c71e87e9149285cb32d71e';
const recorderPin='8384db9ddcc3ccce64283d505edb540b22a2a36ef68cc2f93c45cef17de0dc2a  scripts/production-release-recorder-database-tests.mjs';
const priorRecorderPin='c2b5f2f3324cd7615844cfb3c458c4e1febc11ce7e8c4f05368567fce1e64cfe  scripts/production-release-recorder-database-tests.mjs';
const inspectionWorkflows={
  "foundation-security-gate.yml": "a6f06c42856312d3489a30a99eef0c6b36df443940481a4aa2088f862b755eb4",
  "custodial-production-repair.yml": "17a9748151f22bc5663c51f939cfe71266e96bb6084b602f93539d2d9da510e6"
};
const workflows={
  "foundation-security-gate.yml": [
    "7ee7eae188fba685987c9ad6da2c7b2366221ee4cd61f99f9e249449ccbb9913",
    "27874ab563fda9f14c686e4c7a097fc2a88eb24993529f144e2f7e5501f05779"
  ],
  "custodial-production-repair.yml": [
    "1f8675cfdc828f2034c252b98c51c0932fd30ba63fa026d050b68e085c4943dd",
    "a08a53a6f914808e409acfe9d91fccc255d4ba849ce4b56d59e79fe9348d2fad"
  ]
};

// Historical fixtures keep the previously reviewed disk route. The live job
// also accepts an owner push on the dedicated full-qualification branch.
function priorFoundationRoute(source) {
 // The current layout has its own direct tests. Only its exact verified form
 // selects the original workflow file for the historical contract tests.
 source=restoreSplitFoundationWorkflow(source,'foundation-security-gate.yml');
 if (sha(source) !== '43f1e18dcd727ede4914a532223a6fce7e8981250b78c9357c0a3baf52889277') return source;
 const original = "github.ref == 'refs/heads/codex/mod-full-name-20261114'";
 const extended = "(github.ref == 'refs/heads/codex/mod-full-name-20261114' || (github.repository == 'lasrevinu333-design/memphis-zoo-mcp' && github.triggering_actor == github.actor && github.ref == 'refs/heads/codex/manager-inspections-full-qualification'))";
 assert.equal(source.split(extended).length,2);
 const prior = source.replace(extended,original);
 assert.equal(sha(prior),'a6f06c42856312d3489a30a99eef0c6b36df443940481a4aa2088f862b755eb4');
 return prior;
}

export function applicationWorkflow(source,name){
 if(name==="foundation-security-gate.yml") source=priorFoundationRoute(source);
 if(sha(source)===inspectionWorkflows[name]){
  const pin=inspectionPackage+'  package.json';
  assert.equal(source.split(pin).length,2);
  assert.equal(source.split(recorderPin).length,2);
  source=source.replace(pin,packagePin+'  package.json').replace(recorderPin,priorRecorderPin);
  assert.equal(sha(source),workflows[name][0]);
 }
 const pair=workflows[name];
 if(!pair || sha(source)!==pair[0])return source;
 const prior=source.replace(packagePin+'  package.json',previousPackage+'  package.json')
   .replace(lockPin+'  package-lock.json',previousLock+'  package-lock.json');
 assert.equal(sha(prior),pair[1]);
 return prior;
}

export function applicationPackage(bytes){
 // Manager Inspections adds two independent test commands to the API package.
 // Reconstruct its unchanged parent for the historical Basecamp wiring test.
 if(sha(bytes)===inspectionPackage){
  const pkg=JSON.parse(bytes);
  assert.equal(pkg.scripts['test:manager-inspections'],'node --test scripts/manager-inspection-http-tests.mjs && node scripts/manager-inspection-database-tests.mjs && node scripts/manager-inspection-feedback-tests.mjs');
  assert.equal(pkg.scripts['test:manager-inspections:browser-db'],'node scripts/manager-inspection-browser-database-tests.mjs');
  delete pkg.scripts['test:manager-inspections'];
  delete pkg.scripts['test:manager-inspections:browser-db'];
  bytes=Buffer.from(JSON.stringify(pkg,null,2)+'\n');
  assert.equal(sha(bytes),packagePin);
 }
 if(sha(bytes)!==packagePin)return bytes;
 const pkg=JSON.parse(bytes);
 assert.equal(pkg.dependencies['@pdf-lib/fontkit'],'1.1.1');
 delete pkg.dependencies['@pdf-lib/fontkit'];
 pkg.scripts['test:gemini-console']=pkg.scripts['test:gemini-console'].replace(' && node scripts/gemini-turn-cancellation-tests.mjs','');
 pkg.scripts['test:employee-notifications']=pkg.scripts['test:employee-notifications'].replace(' && node scripts/employee-notification-shutdown-tests.mjs','');
 const prior=Buffer.from(JSON.stringify(pkg,null,2)+'\n');
 assert.equal(sha(prior),previousPackage);
 return prior;
}

export function currentApplicationRegressionView(projected,original){
 const inspections=sha(priorFoundationRoute(original))===inspectionWorkflows['foundation-security-gate.yml'];
 if(!inspections && sha(original)!==workflows['foundation-security-gate.yml'][0])return projected;
 const expectedPackage=inspections?inspectionPackage:packagePin;
 const current=projected.replace(previousPackage+'  package.json',expectedPackage+'  package.json')
   .replace(previousLock+'  package-lock.json',lockPin+'  package-lock.json');
 for(const pin of [expectedPackage+'  package.json',lockPin+'  package-lock.json'])assert.equal(current.split(pin).length,2);
 if(inspections){
  assert.equal(current.split(priorRecorderPin).length,2);
  return current.replace(priorRecorderPin,recorderPin);
 }
 return current;
}

// The dated-schedule regression added ten assertions and pinned its new owner source.
export function beforeDatedScheduleTests(path, source) {
  if (path === 'scripts/static-weekly-manager-operation-tests.mjs' &&
      sha(source) === '299d3786a79fb58a0164c92cfb263d333871af9628dbad4ae7b2ef36ed890a52') {
    const prior = source.replace('ffe6cd222b4858ff96751567bcf2325ade237aa1ac88a1c1b2e903335a90e483',
                                 '5ceffc972ea3c23ae27b47db5974e4d707923e1431ec8200a55117514ca242f6')
      .replace(",'/static-weekly/projections/outcomes/owned-original','/static-weekly/DATED-transition/operations/exact-key/'", '')
      .replace(",['/static-weekly/dated-transition/operations/','GET'],['/static-weekly/dated-transition/operations/a/b','GET']", '');
    assert.equal(sha(prior), '063c06a02969f9f73e7a4752cd1c7ae338c5e66e1a0ab86ac93bbf7c26de925e');
    return prior;
  }
  if (path !== 'scripts/static-weekly-manager-ingress-ci-tests.mjs' ||
      sha(source) !== '92d4fed33cb090f5459b2d55eaef15a874bd8c98a9a39d080af495cd69ed7859') return source;
  const prior = source.replace('proof.currentChecks,88', 'proof.currentChecks,78')
    .replace('ffe6cd222b4858ff96751567bcf2325ade237aa1ac88a1c1b2e903335a90e483',
             '5ceffc972ea3c23ae27b47db5974e4d707923e1431ec8200a55117514ca242f6');
  assert.equal(sha(prior), '590bd245ca21812c9d32b0132061af8a974234793c0253266d9a5dcfa912d6b9');
  return prior;
}

const revisions = readFileSync(new URL('./qualified-ingress-wiring-inputs.json',import.meta.url));
assert.equal(sha(revisions),'cfc76c74233d1fa374888fe8ef19e38bd18273d44b6af79daf278fc1e31359e2');
const historicalInputs = JSON.parse(revisions);

// Recover a prior wiring input only after identifying the complete reviewed
// successor. Current checks execute their original, unmodified files.
export function ingressInputPredecessor(path, source) {
 // Only the exact regression that adds the client-close race can project back
 // to the previous PostgreSQL 17 fixture for historical ingress comparisons.
 if (path === 'scripts/restore-mutation-gate-tests.mjs' && sha(source) === 'd24f557e80832cdd4d353748c2f5786db801af2243a54be95d6e3b5091b1f084') {
   const start = source.indexOf('// The peer can disconnect while the lease RPC');
   const end = source.indexOf('const disconnectCalls = [];', start);
   assert.ok(start >= 0 && end > start);
   source = source.slice(0,start) + source.slice(end);
   assert.equal(sha(source),'7bee3191482b9fa0e06b9928462233bd6056a3c2cce9fb81da41bc3827ef3089');
 }
 if (path === 'scripts/restore-mutation-gate-tests.mjs' && sha(source) === '7bee3191482b9fa0e06b9928462233bd6056a3c2cce9fb81da41bc3827ef3089') {
   source=source.replace('backend_pid: 9876, virtual_transaction: "0/9"','backend_pid: 9876, virtual_transaction: "3/9"');
   assert.equal(sha(source),'ee13999541ead4829621bda7ac689d6084ecaa13bd2516f7d36daa4a7971ad4c','Exact pre-PostgreSQL 17 fixture required');
 }

 if (path === '.github/workflows/production-backup-migration-rehearsal.yml' &&
     sha(source) === '2a92105df0916ddbbe3cd3e7e8eae18cc5d168477ac05cd638535a9a295dffed') {
   // Historical caller tests use the exact job before the retained-archive route.
   // Current workflow and both entry points are checked directly by CI.
   source = source.slice(0, source.indexOf('\n  retained_inspection_capture:'))
     .replace('          - retained_input_preflight\n          - retained_reviewed_target_capture\n', '')
     .replace("    if: github.ref != 'refs/heads/codex/manager-inspections-preflight' && inputs.rehearsal_scope != 'retained_input_preflight' && inputs.rehearsal_scope != 'retained_reviewed_target_capture'\n", '');
   assert.equal(sha(source), 'e593afe601c677e9bbe7f77d75b5ba9f67cf668691cf194bff667f32e3c0e365');
 }
 const revision = historicalInputs[path];
 if (!revision || sha(source) !== revision.current_sha256) return source;
 const lines = source.match(/[^\n]*\n|[^\n]+$/g);
 for (const edit of [...revision.changes].reverse()) {
  lines.splice(edit.start, edit.remove, ...edit.prior);
 }
 const prior = lines.join('');
 assert.equal(sha(prior),revision.prior_sha256);
 return prior;
}
