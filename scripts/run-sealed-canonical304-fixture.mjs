// Historical baseline only; actual current source has separate required tests.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {dirname,resolve} from 'node:path';
import {lstatSync,mkdtempSync,readdirSync,writeFileSync} from 'node:fs';
import {validateOwnedDiskParent} from './ci-fresh-owned-disk.mjs';
import {exportCiFreshOnlyFailureEvidence} from './ci-fresh-only-replay.mjs';
import {prepareCanonical304CalendarSuccessor} from './fixtures/canonical304-calendar-successor.mjs';
import {withSealedCanonical304SourceFixture} from './fixtures/sealed-canonical304-source-fixture.mjs';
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
 const calendar=prepareCanonical304CalendarSuccessor(fixture);
 console.log(JSON.stringify({status:'CANONICAL304_CALENDAR_TEST_SUCCESSOR_SELECTED',plan:calendar.plan,extension:calendar.extension,SQL_executed:false}));
 const result=spawnSync(process.execPath,[...process.execArgv,calendar.driver,'--out',out],
  {cwd:fixture,env:{...process.env,TMPDIR:diskTmp},stdio:'inherit'});
 if(result.error||result.signal||result.status!==0){
  for(const name of readdirSync(diskTmp).filter(name=>/^custodial-ci-fixture-[A-Za-z0-9]+$/.test(name))){
   const directory=resolve(diskTmp,name),s=lstatSync(directory);
   assert.ok(s.isDirectory()&&!s.isSymbolicLink());
   exportCiFreshOnlyFailureEvidence(directory);
  }
 }
 calendar.verify();
 assert.equal(result.error,undefined);assert.equal(result.signal,null,'Canonical304 calendar test was interrupted');
 assert.equal(result.status,0,'Canonical304 calendar rehearsal failed; no acceptance');
});
