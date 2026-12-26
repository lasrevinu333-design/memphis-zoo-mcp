// Only these exact routing, evidence-output, historical-source caller and CI
// wall-budget successors may be projected for historical workflow contracts.
// This grants no SQL/runtime admission. Original checks, per-test limits,
// resource/storage guards and image/checksums remain required.
import {beforeDedicatedRoute} from './isolated-custodial-route.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {restoreSplitFoundationWorkflow} from '../foundation-ci-split-layout.mjs';
const sha=value=>createHash('sha256').update(value).digest('hex');
const current='e1dc3b5a7dbc4d4ed350db52e314f3ed6fbe3e7ccded2d945aad454c07c2749b';
const previous='7d3b6cd5e5f8992f625e0ea12a3432c83099f8bb4c8192c494362552bd3ae61e';
const routing="    runs-on: ${{ github.event_name == 'push' && github.actor == 'lasrevinu333-design' && github.ref == 'refs/heads/codex/mod-full-name-20261114' && 'custodial-foundation-isolated' || 'ubuntu-24.04' }}";
const evidence='          node scripts/scheduler-reported-boundaries-tests.mjs "$RUNNER_TEMP/scheduler-reported-boundaries-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}.json"';
const canonical304='          node scripts/sealed-canonical304-source-fixture-tests.mjs\n          TMPDIR="$ci_sql_parent" node --max-old-space-size=384 scripts/run-sealed-canonical304-fixture.mjs --out "$RUNNER_TEMP/approved-manual-activation-sql"';
const canonical304Prior='          node --max-old-space-size=384 scripts/sealed-repair-canonical-database-tests.mjs --out "$RUNNER_TEMP/approved-manual-activation-sql"';
const legacy='          TMPDIR="$ci_sql_parent" node scripts/run-sealed-legacy-scheduler-database-tests.mjs';
const legacyPrior='          npm run --silent test:static-weekly-scheduler:database';
export function restoreFoundationPcRunnerWorkflow(source,name){
 source=restoreSplitFoundationWorkflow(source,name);
 if(name==='foundation-security-gate.yml'&&sha(source)==='4ff403c1cc51c42224d6ab3807b7d9cea8f60d03b263262b4bdb216ea2232ad7'){
  // Exact current observer successor; frozen canonical304 driver/SQL unchanged.
  const nextLauncher=beforeDedicatedRoute('scripts/run-sealed-canonical304-fixture.mjs',readFileSync(new URL('../run-sealed-canonical304-fixture.mjs',import.meta.url),'utf8'));
  assert.equal(sha(nextLauncher),'f482e41c54934b3f02b5111bc204ad0f8dbeee960b146942b98c6e9904bcbd92');
  const launcher=nextLauncher.replaceAll('withStaffedCalendarDriver','withCanonical304KernelResourceDriver');
  const kernel=readFileSync(new URL('../canonical304-kernel-resource-view.mjs',import.meta.url),'utf8');
  assert.equal(sha(kernel),'7896317c69554c9df37c2ff403c49579596b4bf79aeb3625f033be4012a96d8c');
  const previousKernel=kernel.replace("export async function withStaffedCalendarDriver(root,run){\n const {prepareCanonical304CalendarSuccessor}=await import('./fixtures/canonical304-calendar-successor.mjs');\n const selected=prepareCanonical304CalendarSuccessor(root);\n return withOwnedDriver(root,run,selected);\n}\nexport async function withCanonical304KernelResourceDriver(root,run){\n return withOwnedDriver(root,run,null);\n}\nasync function withOwnedDriver(root,run,selected){\n root=resolve(root);assert.equal(realpathSync(root),root);assert.equal(typeof run,'function');\n const original=regular(root,'scripts/sealed-repair-canonical-database-tests.mjs'),contract=regular(root,'scripts/fixture-cgroup-memory-contract.mjs');\n const originalBytes=readFileSync(original);assert.equal(sha(readFileSync(contract)),contractSha,'Exact current memory contract required');\n let {driver,proof}=deriveCanonical304KernelResourceDriver(originalBytes);\n if(selected){\n  const initial='scripts/fixtures/sealed-repair/CANONICAL304_PLAN.json';\n  const scheduled='scripts/fixtures/sealed-repair/CANONICAL304_CALENDAR_PLAN.json';\n  assert.equal(selected.plan.path,scheduled);\n  assert.equal(driver.toString().split(initial).length,2);\n  assert.equal(readFileSync(selected.driver,'utf8'),originalBytes.toString().replace(initial,scheduled));\n  const joined=Buffer.from(driver.toString().replace(initial,scheduled));\n  assert.deepEqual(Buffer.from(joined.toString().replace(scheduled,initial)),driver);\n  proof=Object.freeze({...proof,resource_observer_only_successor:false,calendar_plan_sha256:selected.plan.sha256,\n   observer_driver_sha256:proof.derived_driver_sha256,derived_driver_sha256:sha(joined)});\n  driver=joined;\n }\n","export async function withCanonical304KernelResourceDriver(root,run){\n root=resolve(root);assert.equal(realpathSync(root),root);assert.equal(typeof run,'function');\n const original=regular(root,'scripts/sealed-repair-canonical-database-tests.mjs'),contract=regular(root,'scripts/fixture-cgroup-memory-contract.mjs');\n const originalBytes=readFileSync(original);assert.equal(sha(readFileSync(contract)),contractSha,'Exact current memory contract required');\n const {driver,proof}=deriveCanonical304KernelResourceDriver(originalBytes);\n").replace('if(selected)selected.verify();','');
  assert.equal(sha(launcher),'891aa241cef8162e1763068a9fd2d9edb035441c8de0a86c33b1046a1240ded4');
  // Reconstruct the exact pre-placement launcher. No driver, SQL or resource change.
  const placed="  // On the dedicated four-vCPU Foundation runner, keep the fixture client\n  // on two distinct cores. PostgreSQL keeps its original Docker limits.\n  const command=[process.execPath,...process.execArgv,driver,'--out',out];\n  if(process.env.GITHUB_ACTIONS==='true' && process.env.GITHUB_EVENT_NAME==='push'\n      && process.env.GITHUB_REPOSITORY==='lasrevinu333-design/memphis-zoo-mcp'\n      && process.env.GITHUB_REF==='refs/heads/codex/custodial-429-rehearsal-preparation'\n      && process.env.GITHUB_RUN_ATTEMPT==='1'){\n   assert.equal(process.env.RUNNER_NAME,'custodial-foundation-zorin','Unexpected Foundation runner');\n   const siblings=cpu=>readFileSync('/sys/devices/system/cpu/cpu'+cpu+'/topology/thread_siblings_list','utf8').trim();\n   assert.notEqual(siblings(0),siblings(2),'Distinct cores required');\n   const placement=spawnSync('/usr/bin/taskset',['-c','0,2',process.execPath,'-p',\n    \"require('node:fs').readFileSync('/proc/self/status','utf8').match(/^Cpus_allowed_list:\\\\s*(.+)$/m)[1]\"],\n    {encoding:'utf8',timeout:5000});\n   assert.ok(!placement.error && !placement.signal && placement.status===0 && placement.stdout.trim()==='0,2',\n    'Actual CPU placement must be verified before the historical fixture starts');\n   command.unshift('/usr/bin/taskset','-c','0,2');\n   console.log(JSON.stringify({fixture:'canonical304',client_cpus:[0,2]}));\n  }\n  return spawnSync(command[0],command.slice(1),\n   {cwd:fixture,env:{...process.env,TMPDIR:diskTmp},stdio:'inherit'});";
  assert.equal(launcher.split(placed).length,2);
  const original=launcher.replace(placed,"  return spawnSync(process.execPath,[...process.execArgv,driver,'--out',out],\n   {cwd:fixture,env:{...process.env,TMPDIR:diskTmp},stdio:'inherit'});").replace("import {readFileSync,lstatSync,","import {lstatSync,");
  assert.equal(sha(original),'42bee2609d2011741455b37cfe361819ccd04d78223b61628eef2778f6e5dbc7');
  assert.equal(sha(previousKernel),'2bc4777d641f84331fa7f88e980f5c6656f2936d716452cb22c8e0b3aaaf9f29');
  assert.equal(sha(readFileSync(new URL('../fixture-cgroup-memory-contract.mjs',import.meta.url))),'6809f2075d489359a35af840db0bf09ae58a0995d6d3b93b6ab0e3fd352e8d86');
  assert.equal(sha(readFileSync(new URL('../run-retained-release-provenance-tests.mjs',import.meta.url))),
   '6f49f7bc0d09a984e17ea747683d5cc266896319e05bd98a1eeabc7669ec7f20');
  const from='          TMPDIR="$ci_sql_parent" node scripts/run-retained-release-provenance-tests.mjs\n';
  assert.equal(source.split(from).length,2);
  source=source.replace(from,'          npm run --silent test:integrated-backend-authority-release-provenance\n');
  assert.equal(sha(source),'e4c8aae8f2b440ebc706169387ebd11e81690faaab00cbb78d0d4f337d5c9bd9');
 }
 if(name==='foundation-security-gate.yml'&&sha(source)==='e4c8aae8f2b440ebc706169387ebd11e81690faaab00cbb78d0d4f337d5c9bd9'){
  // Verify the executable current caller before reproducing the retained
  // workflow view. Both unchanged SQL orders remain in the original command.
  assert.equal(sha(readFileSync(new URL('../run-sealed-legacy-scheduler-database-tests.mjs',import.meta.url))),
   '0bd9b7c56e0424d76ab9322c3a6bfaebc5b1c5b19ec44c76d3b1c8cc75ec2108');
  const from='          TMPDIR="$ci_sql_parent" node scripts/run-sealed-legacy-scheduler-database-tests.mjs --integrated-suite-order\n';
  assert.equal(source.split(from).length,2);
  source=source.replace(from,'          npm run --silent test:integrated-backend-authority-suite-order\n');
  assert.equal(sha(source),current,'complete prior workflow must be reproduced');
 }
 if(name!=='foundation-security-gate.yml'||sha(source)!==current)return source;
 assert.equal(source.split(routing).length,2);
 assert.equal(source.split(evidence).length,2);
 assert.equal(source.split(canonical304).length,2);
 assert.equal(source.split(legacy).length,2);
 assert.equal(source.split('    timeout-minutes: 60').length,2);
 const prior=source.replace(routing,'    runs-on: ubuntu-24.04').replace(evidence,'          node scripts/scheduler-reported-boundaries-tests.mjs').replace(canonical304,canonical304Prior).replace(legacy,legacyPrior).replace('    timeout-minutes: 60','    timeout-minutes: 35');
 assert.equal(sha(prior),previous,'entire genuine prior Foundation workflow preserved');
 return prior;
}
