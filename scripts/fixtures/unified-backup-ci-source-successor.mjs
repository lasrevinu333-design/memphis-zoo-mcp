import {beforeReaderUpdate,requireReaderInput,verifyReaderInputs} from './reader-inputs.mjs';
import {beforeCurrent429CommitReceipts} from './current429-commit-receipt-workflow.mjs';
// Local integrated-source bookkeeping only. No SQL, runtime, release or device admission.
import {beforeDedicatedRoute} from './isolated-custodial-route.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const sha=value=>createHash('sha256').update(value).digest('hex');
const raw=readFileSync(new URL('./unified-backup-ci-source-successor.json',import.meta.url));
assert.equal(sha(raw),'4f5bcc602c8657ee9d46150fc708a1091b6ca3a4ca5437681ea4ffbe6844ec0a');
const doc=JSON.parse(raw);
assert.equal(doc.historical_pins_rewritten,false);assert.equal(doc.SQL_executed,false);assert.equal(doc.release_admission,false);
const successors=readFileSync(new URL('./unified-backup-rehearsal-successors.json',import.meta.url));
assert.equal(sha(successors),'35cd33c8db075fa8c52a955dab31ebf22d670eead1cc8d1b8803de411dddce7c');
const revisions=JSON.parse(successors);
// The package manager changed only cross-spawn's version, URL and integrity.
export const previousLockPin = '0abad3f9217f49630e2fa709f9b5a46e11f4847c944cb3d9b4cdcc30d20e4915  package-lock.json';
export const securityLockPin = 'fbb1ed49e3d2479d8e5012dbe4d7116761b37c30ea85f919bd8978bf80a227d9  package-lock.json';
const securityWorkflowPins = {
  "foundation-security-gate.yml": [
    "1332cb1c2e31f90073e84358f5c3a90574f6915f3b53fb4d53fb46c6b887feca",
    "f7c4d2e3a34574fe3de588a98a2aa1286f5432ce35672822308b8779dd270770"
  ],
  "custodial-production-repair.yml": [
    "44cffc98c84fae4a8045378e438cb42ff4e2b28b96616e98553483d7e497d418",
    "11ceed4359f23c705704c4e7892bc6bf09792ed1891e2b092a0e29a585048f0b"
  ]
};
// Preserve both job bodies, command order and the independent secondary-disk
// check. Reconstruct the prior routing only for this exact reviewed file.
export const recoveryFoundationSha='c557fe7ab889074d4bb18d50874c939cbaded2cbeb8ebae727cd50420e9e1c48';
// The secondary disk check, private directory creation and all original
// commands must remain byte-exact. Reconstruct only the known predecessor.
export const foundationTempSha='50ee720f88f0924b9d3ed933748063e4a33b35cf926da444dca67edb3aa7b0f6';
// Only the fixed-week test command changed. Reconstruct its historical
// spelling for comparison only after checking the complete current input.
const fixedWeekPackage = 'd9504a4597e6573a58cb694f7747a6a9e4fadecbcc3cd4196832205e7944d542';
const priorPackage = 'e5a9a68367a1d81cdd0342be1c4db10b7b9d457f147fbf85726d4961c4a490ba';
const fixedWeekWorkflows = new Map([
  ['foundation-security-gate.yml','602ec49ba7145ce4d88ecdab613b0da816897ed9ed896ce6dd0a0749b278932d'],
  ['custodial-production-repair.yml','f051208b7e2fa9ce437b65391eb47db40dfc2f8d9da76fe0839ac4c3540b9b52'],
]);
function beforeFixedWeekWorkflow(source,name) {
  source=beforeReaderUpdate('.github/workflows/'+name,source);
  source=beforeDedicatedRoute('.github/workflows/'+name,source);
  if (sha(source)!==fixedWeekWorkflows.get(name)) return source;
  const prior=source.replace(fixedWeekPackage+'  package.json',priorPackage+'  package.json');
  assert.equal(sha(prior),name==='foundation-security-gate.yml'?foundationTempSha:securityWorkflowPins[name][0]);
  return prior;
}
// Live input boundary. Historical transforms alone also recognize their own
// predecessors, so never use successful normalization as proof of currency.
export function reviewedFixedWeekPredecessor(source,name,packageBytes){
  source=requireReaderInput('.github/workflows/'+name,source);
  packageBytes=requireReaderInput('package.json',packageBytes);
  if(name==='foundation-security-gate.yml'){
    const current=beforeDedicatedRoute('.github/workflows/'+name,source);
    assert.notEqual(current,source,'Exact current fixed-week runner routing required');
    source=current;
  }
  assert.equal(sha(source),fixedWeekWorkflows.get(name),'Exact current fixed-week workflow required');
  assert.equal(sha(packageBytes),fixedWeekPackage,'Exact current fixed-week package required');
  const previous=beforeFixedWeekWorkflow(source,name);
  assert.equal(sha(previous),name==='foundation-security-gate.yml'?foundationTempSha:securityWorkflowPins[name][0]);
  assert.equal(previous.replace(priorPackage+'  package.json',fixedWeekPackage+'  package.json'),source);
  return previous;
}
export function beforeFoundationTemp(source,name) {
  source = beforeFixedWeekWorkflow(source,name);
  if (name !== 'foundation-security-gate.yml' || sha(source) !== foundationTempSha) return source;
  const added = `          # Source-only fixtures also use Node's default temporary directory.
          test "$(realpath -e "$ci_sql_parent")" = "$ci_sql_parent"
          test "$(stat -c '%d:%u:%a' "$ci_sql_parent")" = "$(stat -c %d /mnt):$(id -u):700"
          export TMPDIR="$ci_sql_parent"
`;
  assert.equal(source.split(added).length,3);
  const old = source.replaceAll(added,'');
  assert.equal(sha(old),recoveryFoundationSha);
  return old;
}
export function beforeRecoveryFoundationRoute(source,name) {
  source = beforeFoundationTemp(source,name);
  if (name !== 'foundation-security-gate.yml' || sha(source) !== recoveryFoundationSha) return source;
  const route = "(github.ref == 'refs/heads/codex/mod-full-name-20261114' || (github.repository == 'lasrevinu333-design/memphis-zoo-mcp' && github.repository_id == '1211694350' && github.actor_id == '274282025' && github.triggering_actor == github.actor && github.run_attempt == '1' && github.ref == 'refs/heads/codex/custodial-429-rehearsal-preparation'))";
  assert.equal(source.split(route).length, 3);
  const old = source.replaceAll(route, "github.ref == 'refs/heads/codex/mod-full-name-20261114'");
  assert.equal(sha(old), securityWorkflowPins[name][0]);
  return old;
}
export function beforeCrossSpawnUpdate(source, name) {
  source = beforeRecoveryFoundationRoute(source,name);
  const pair = securityWorkflowPins[name];
  if (!pair || sha(source) !== pair[0]) return source;
  assert.equal(source.split(securityLockPin).length, 2);
  const prior = source.replace(securityLockPin, previousLockPin);
  assert.equal(sha(prior), pair[1]);
  return prior;
}
export function historicalInput(path,source){
 source=beforeReaderUpdate(path,source);
 // Only the exact offline workflow can be compared with the earlier backup contract.
 if(path==='.github/workflows/backup-source-contracts.yml' && sha(source)==='a43350f89cfe29a5175b519046a0a3e8450d904a701b386bdba60bf19a3281b1'){
  // Only this exact successor can be compared with the earlier nine-suite job.
  const end=source.indexOf('            scripts/regular-week-plan-tests.mjs');
  assert.ok(end>0);
  source=source.slice(0,end).replace('Check proposed Scheduler, Manager and Viewer changes without applying SQL',
    'Check proposed Scheduler and Manager changes without applying SQL')+'            scripts/regular-week-plan-tests.mjs\n';
  assert.equal(sha(source),'4299f6efe4173f91892b2fd91f2f03d52a85f6f520748fd07de3f41fa5089c0a');
 }
 if(path==='.github/workflows/backup-source-contracts.yml' &&
    sha(source)==='4299f6efe4173f91892b2fd91f2f03d52a85f6f520748fd07de3f41fa5089c0a'){
  const prior=source.slice(0,source.indexOf('      - name: Check proposed Scheduler and Manager changes without applying SQL'))
    .replaceAll("      - 'proposals/**'\n      - 'docs/regular-week-review.md'\n",'');
  assert.equal(sha(prior),'0ba34f378d8a054810b3b5bd3f4d96632e990fc860666a83ec64e743df70f67c');
  return prior;
 }
 if(path==='package.json' && sha(source)===fixedWeekPackage){
  source=source.replace('"test:schedule-fixed-week-route": "node scripts/schedule-fixed-week-route-tests.mjs"',
    '"test:restroom-rebalance-route": "node scripts/restroom-rebalance-route-tests.mjs"');
  assert.equal(sha(source),priorPackage);
 }
 if (path.startsWith('.github/workflows/')) source=beforeCrossSpawnUpdate(source,path.slice('.github/workflows/'.length));
 if(path==='.github/workflows/production-backup-migration-rehearsal.yml')source=beforeCurrent429CommitReceipts(source);
 const revision=revisions[path];
 if(!revision || sha(source)!==revision.sha256)return source;
 const lines=source.match(/[^\n]*\n|[^\n]+$/g);
 for(const edit of [...revision.edits].reverse())lines.splice(edit.at,edit.remove,...edit.restore);
 const prior=lines.join('');assert.equal(sha(prior),revision.historical_sha256);
 return prior;
}
export function restoreUnifiedBackupPackage(bytes){
 const text=bytes.toString(),known=historicalInput('package.json',text);
 if(known!==text)bytes=Buffer.from(known);
 if(sha(bytes)!==doc.package.current_sha256)return bytes;
 const value=JSON.parse(bytes);for(const [name,command]of Object.entries(doc.package.added_scripts)){
  assert.equal(value.scripts[name],command);delete value.scripts[name];
 }
 const prior=Buffer.from(JSON.stringify(value,null,2)+'\n');assert.equal(sha(prior),doc.package.prior_sha256);return prior;
}
export function restoreUnifiedBackupWorkflow(source,name){
 source=historicalInput('.github/workflows/'+name,source);
 const row=doc.workflows.find(x=>x.name===name);if(!row||sha(source)!==row.current_sha256)return source;
 for(const hunk of row.hunks){assert.equal(source.split(hunk.current).length,2);source=source.replace(hunk.current,()=>hunk.prior);}
 assert.equal(sha(source),row.prior_sha256);return source;
}
export function verifyUnifiedBackupCiInputs(root){
 verifyReaderInputs(root);
 const packageBytes=readFileSync(new URL('package.json',root));
 assert.equal(sha(requireReaderInput('package.json',packageBytes)),fixedWeekPackage,'Exact current fixed-week package required');
 assert.equal(sha(historicalInput('package.json',packageBytes.toString())),doc.package.current_sha256);
 assert.equal(sha(restoreUnifiedBackupPackage(packageBytes)),doc.package.prior_sha256);
 for(const row of doc.workflows){const source=readFileSync(new URL('.github/workflows/'+row.name,root),'utf8');
  if(fixedWeekWorkflows.has(row.name))reviewedFixedWeekPredecessor(source,row.name,packageBytes);
  assert.equal(sha(historicalInput('.github/workflows/'+row.name,source)),row.current_sha256);assert.equal(sha(restoreUnifiedBackupWorkflow(source,row.name)),row.prior_sha256);}
 return Object.freeze({status:'PASS_EXACT_INTEGRATED_SOURCE_LINEAGE_ONLY',added_scripts:9,workflows:doc.workflows.length,historical_pins_rewritten:false,SQL_executed:false,release_admission:false});
}

// This comparison only accepts the exact launcher that scopes the child
// mask and reports aggregate diagnostics. Never run the previous launcher.
export function beforeOwnedFixturePermissions(path,source){
 if(path!=='scripts/current-owned-sql-ci-entry.py'||sha(source)!=='7d5289349cdae61a1dcf3fc060ad248408545533b7067a8282a703abce853763')return source;
 const prior=source.toString('utf8')
  .replace(/# The database runs as uid 100\.[\s\S]*?relay\.chmod\(0o755\)\n/,'')
  .replace(/# The historical constructors[\s\S]*?never change the runner mask\.\n/,'')
  .replace('stderr=subprocess.STDOUT,umask=0o022)','stderr=subprocess.STDOUT)')
  .replace(/summary=({[^\n]+})\nif result\.returncode:[\s\S]*?print\(json\.dumps\(summary\)\)/,'print(json.dumps($1))');
 assert.equal(sha(prior),'49c613dea7f3e4f74be796a50dbde9043bda6ca24e86ebf01c2895e14b46080a');
 return prior;
}

export function beforeArchiveReader(path,source){
 source=beforeOwnedFixturePermissions(path,source);
 // Compare the exact prior fixture reader from the pinned historical record.
 // This text is never run or used to select files.
 if(path==='scripts/current-owned-sql-ci-entry.py'&&sha(source)==='49c613dea7f3e4f74be796a50dbde9043bda6ca24e86ebf01c2895e14b46080a'){
  source=source.toString('utf8');
  const row=doc.qualified_sources.find(x=>x.path===path);
  const prior=row.hunks.find(h=>h.current.includes(' actual=sorted(')).current;
  const start=source.indexOf(' # Stage only the original 322-file regression.');
  const oldStart=prior.indexOf(' actual=sorted('),end='  if row in selected[';
  assert.ok(start>=0&&oldStart>=0&&source.indexOf(end,start)>start&&prior.indexOf(end,oldStart)>oldStart);
  source=source.slice(0,start)+prior.slice(oldStart,prior.indexOf(end,oldStart))+source.slice(source.indexOf(end,start));
  assert.equal(sha(source),row.current_sha256);
 }
 return source;
}
export function restoreUnifiedQualifiedSource(path,source){
 source=beforeArchiveReader(path,source);
 const row=doc.qualified_sources.find(x=>x.path===path);
 if(!row||sha(source)!==row.current_sha256)return source;
 for(const hunk of row.hunks){assert.equal(source.split(hunk.current).length,2);source=source.replace(hunk.current,()=>hunk.prior);}
 assert.equal(sha(source),row.prior_sha256);return source;
}

// Execution checks use today's declared package inputs. The surrounding job
// layout is still projected to its independently verified historical shape.
export function currentUnifiedPackageRegressionView(source){
 const path='.github/workflows/foundation-security-gate.yml';
 const current=readFileSync(new URL('../../'+path,import.meta.url),'utf8');
 reviewedFixedWeekPredecessor(current,'foundation-security-gate.yml',readFileSync(new URL('../../package.json',import.meta.url)));
 const approved=doc.workflows.find(row=>row.name==='foundation-security-gate.yml');
 assert.equal(sha(historicalInput(path,current)),approved.current_sha256);
 const pins=/^          [a-f0-9]{64}  package(?:-lock)?\.json$/gm;
 const declared=current.match(pins),historical=source.match(pins);
 assert.equal(declared?.length,2);assert.equal(historical?.length,2);
 for(const [i,name] of ['package.json','package-lock.json'].entries()){
  assert.ok(declared[i].endsWith('  '+name)&&historical[i].endsWith('  '+name));
  source=source.replace(historical[i],declared[i]);
 }
 // The historical layout keeps the prior recorder pin. The actual execution
 // boundary must verify the runner that is present in the live checkout.
 const recorder='scripts/run-isolated-release-recorder-tests.mjs';
 const oldPin='          9c330f91a9795187cbfb1edb92f2283b121935b609169e33effdb07f52e88e12  '+recorder;
 const actualPin='          '+sha(readFileSync(new URL('../../'+recorder,import.meta.url)))+'  '+recorder;
 assert.equal(source.split(oldPin).length,2);
 assert.equal(current.split(actualPin).length,2);
 source=source.replace(oldPin,actualPin);
 return source;
}
