// Historical baseline only; actual current source has separate required tests.
import assert from 'node:assert/strict';
import {lastSchedulingMarker} from './canonical304-last-operation.mjs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {dirname,resolve} from 'node:path';
import {readFileSync,lstatSync,mkdtempSync,readdirSync,writeFileSync} from 'node:fs';
import {validateOwnedDiskParent} from './ci-fresh-owned-disk.mjs';
import {exportCiFreshOnlyFailureEvidence} from './ci-fresh-only-replay.mjs';
import {withSealedCanonical304SourceFixture} from './fixtures/sealed-canonical304-source-fixture.mjs';
import {withStaffedCalendarDriver} from './canonical304-kernel-resource-view.mjs';
assert.equal(process.argv.length,4);assert.equal(process.argv[2],'--out');
const out=resolve(process.argv[3]);assert.equal(out,process.argv[3],'Exact absolute evidence output required');
assert.equal(lstatSync(out,{throwIfNoEntry:false}),undefined,'New evidence path only; never reuse a consumed rehearsal');
// Explicitly provisioned secondary storage, outside runner.temp: failed
// originals must survive runner cleanup. Upload only the existing bounded
// receipt exporter, never the PostgreSQL-owned live data directory.
const diskParent=process.env.TMPDIR;
const parent=validateOwnedDiskParent(diskParent);
assert.notEqual(parent.parentIdentity.dev,lstatSync('/').dev,'Actual secondary disk required');
const diskTmp=mkdtempSync(resolve(diskParent,'canonical304-'));
const diskIdentity=validateOwnedDiskParent(diskTmp);
writeFileSync(resolve(diskTmp,'EXPLICIT_PRIVATE_TMPDIR.json'),JSON.stringify({schema:'custodial.canonical304-private-disk-input.v1',
 parent:diskIdentity.parentIdentity,filesystem:diskIdentity.filesystem,SQL_executed:false,production_admission:false},null,2)+'\n',{flag:'wx',mode:0o600});
const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
await withSealedCanonical304SourceFixture(root,async(fixture,receipt)=>{
 console.log(JSON.stringify({status:'EXACT_HISTORICAL304_SOURCE_SELECTED',...receipt,SQL_executed:false}));
 const result=await withStaffedCalendarDriver(fixture,async(driver,proof)=>{
  console.log(JSON.stringify(proof));
  // On the dedicated four-vCPU Foundation runner, keep the fixture client
  // on two distinct cores. PostgreSQL keeps its original Docker limits.
  const command=[process.execPath,...process.execArgv,driver,'--out',out];
  if(process.env.GITHUB_ACTIONS==='true' && process.env.GITHUB_EVENT_NAME==='push'
      && process.env.GITHUB_REPOSITORY==='lasrevinu333-design/memphis-zoo-mcp'
      && process.env.GITHUB_REF==='refs/heads/codex/custodial-429-rehearsal-preparation'
      && process.env.GITHUB_RUN_ATTEMPT==='1'){
   assert.equal(process.env.GITHUB_JOB,'validate');
   assert.equal(process.env.RUNNER_ENVIRONMENT,'self-hosted');
   assert.match(process.env.GITHUB_RUN_ID||'',/^[1-9][0-9]*$/);
   assert.equal(process.env.RUNNER_NAME,'custodial-438-validate-'+process.env.GITHUB_RUN_ID,'Unexpected Foundation runner');
   const siblings=cpu=>readFileSync('/sys/devices/system/cpu/cpu'+cpu+'/topology/thread_siblings_list','utf8').trim();
   assert.notEqual(siblings(0),siblings(2),'Distinct cores required');
   const placement=spawnSync('/usr/bin/taskset',['-c','0,2',process.execPath,'-p',
    "require('node:fs').readFileSync('/proc/self/status','utf8').match(/^Cpus_allowed_list:\\s*(.+)$/m)[1]"],
    {encoding:'utf8',timeout:5000});
   assert.ok(!placement.error && !placement.signal && placement.status===0 && placement.stdout.trim()==='0,2',
    'Actual CPU placement must be verified before the historical fixture starts');
   command.unshift('/usr/bin/taskset','-c','0,2');
   console.log(JSON.stringify({fixture:'canonical304',client_cpus:[0,2]}));
  }
  return spawnSync(command[0],command.slice(1),
   {cwd:fixture,env:{...process.env,TMPDIR:diskTmp},stdio:'inherit'});
 });
 if(result.error||result.signal||result.status!==0){
  console.log(JSON.stringify({fixture:'canonical304',lastSchedulingMarker:lastSchedulingMarker(out)}));
  for(const name of readdirSync(diskTmp).filter(name=>/^custodial-ci-fixture-[A-Za-z0-9]+$/.test(name))){
   const directory=resolve(diskTmp,name),s=lstatSync(directory);
   assert.ok(s.isDirectory()&&!s.isSymbolicLink());
   exportCiFreshOnlyFailureEvidence(directory);
  }
 }
 assert.equal(result.error,undefined);assert.equal(result.signal,null,'Original canonical304 test was interrupted');
 assert.equal(result.status,0,'Original canonical304 rehearsal failed; no acceptance');
});
