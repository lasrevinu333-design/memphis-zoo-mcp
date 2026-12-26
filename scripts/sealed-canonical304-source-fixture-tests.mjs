import assert from 'node:assert/strict';
import './fixture-cgroup-memory-tests.mjs';
import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {selectCanonical304Source,verifyCanonical304Predecessors,withSealedCanonical304SourceFixture} from './fixtures/sealed-canonical304-source-fixture.mjs';
import {staffedRangeEmployee,coverAllTuesday} from './fixtures/canonical304-staffed-range.mjs';
import {readApprovedManualWeek} from './fixtures/historical-manual-week.mjs';
import {withStaffedCalendarDriver} from './canonical304-kernel-resource-view.mjs';
import {execFileSync} from 'node:child_process';
const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const {predecessors,refs}=verifyCanonical304Predecessors(root);let checks=1;
const scratch=mkdtempSync(resolve(tmpdir(),'custodial-304-source-hostile-'));
try{
 const dir='scripts/fixtures/sealed-repair',vendor=dir+'/canonical304-predecessor';mkdirSync(resolve(scratch,dir),{recursive:true});
 for(const file of ['CANONICAL304_PLAN.json','CANONICAL304_PREDECESSORS.json'])cpSync(resolve(root,dir,file),resolve(scratch,dir,file));
 cpSync(resolve(root,vendor),resolve(scratch,vendor),{recursive:true});verifyCanonical304Predecessors(scratch);checks++;
 for(const row of predecessors.files){
  const p=resolve(scratch,vendor,row.path),before=readFileSync(p);
  try{writeFileSync(p,Buffer.concat([before,Buffer.from('\n')]));assert.throws(()=>verifyCanonical304Predecessors(scratch),row.path);checks++;}
  finally{writeFileSync(p,before);}
 }
 for(const file of ['CANONICAL304_PLAN.json','CANONICAL304_PREDECESSORS.json']){
  const p=resolve(scratch,dir,file),before=readFileSync(p);
  try{writeFileSync(p,Buffer.concat([before,Buffer.from(' ')]));assert.throws(()=>verifyCanonical304Predecessors(scratch));checks++;}
  finally{writeFileSync(p,before);}
 }
 const p=resolve(scratch,vendor,predecessors.files[0].path),original=readFileSync(p);
 try{rmSync(p);assert.throws(()=>verifyCanonical304Predecessors(scratch));checks++;
  symlinkSync(resolve(root,vendor,predecessors.files[0].path),p);assert.throws(()=>verifyCanonical304Predecessors(scratch));checks++;
 }finally{if(existsSync(p))rmSync(p);writeFileSync(p,original);}
 const extra=resolve(scratch,vendor,'unknown-current-source.js');
 try{writeFileSync(extra,'unknown',{flag:'wx'});assert.throws(()=>verifyCanonical304Predecessors(scratch));checks++;}finally{rmSync(extra);}
 const source=resolve(scratch,vendor,'src'),moved=source+'-owned';renameSync(source,moved);symlinkSync(moved,source,'dir');
 try{assert.throws(()=>verifyCanonical304Predecessors(scratch));checks++;}finally{rmSync(source);renameSync(moved,source);}
 verifyCanonical304Predecessors(scratch);checks++;
}finally{rmSync(scratch,{recursive:true});}
const checkoutChanges=JSON.parse(readFileSync(resolve(root,'scripts/fixtures/canonical304-checkout-inverse.json')));
const protectedPaths=['src/shared-events-feed.js','src/static-weekly-coverall-access.js',...Object.keys(checkoutChanges)];
assert.equal(new Set(protectedPaths).size,30);
const currentSources=protectedPaths.map(path=>readFileSync(resolve(root,path),'utf8'));
for(const [i,path] of protectedPaths.entries()){
 const current=currentSources[i],original=selectCanonical304Source(path,current);
 assert.notEqual(original,current);
 assert.equal(Buffer.byteLength(original),refs.get(path).bytes);
 assert.throws(()=>selectCanonical304Source(path,current+' '),/Unknown current source/);
 assert.throws(()=>selectCanonical304Source(path,original),/Unknown current source/);
 assert.throws(()=>selectCanonical304Source(path,currentSources[(i+1)%protectedPaths.length]),/Unknown current source/);
 checks+=5;
}
// --check alone cannot resolve imports. Use the real driver, including its
// dynamic modules, with a pre-existing exclusive input file. It must stop
// exactly at the first attempted input write, before creating a database.
function checkHistoricalStartup(fixture,driver){
 // The activation loads these files after the initial source freeze.
 // Exercise the sealed readers themselves and bind every archived path.
 execFileSync(process.execPath,['--input-type=module','-e',[
  "import assert from 'node:assert/strict';",
  "import {createHash} from 'node:crypto';",
  "import {join,relative} from 'node:path';",
  "import {readdirSync,readFileSync} from 'node:fs';",
  "import {readApprovedManualWeek} from './src/approved-manual-week.js';",
  "import {readApprovedManualAbsenceObjective} from './src/approved-manual-absence.js';",
  "import {readApprovedManualGpsReference} from './src/approved-manual-gps.js';",
  "assert.equal(readApprovedManualAbsenceObjective().approval,'OWNER_APPROVED');",
  "assert.equal(readApprovedManualGpsReference(readApprovedManualWeek()).groups.length,23);",
  "const dir='config/schedules/manual-approved-20261030/';",
  "const sha=b=>createHash('sha256').update(b).digest('hex');",
  "const files=readdirSync(dir,{recursive:true,withFileTypes:true}).filter(f=>!f.isDirectory());",
  "const rows=files.map(f=>{assert.ok(f.isFile());const p=join(f.parentPath,f.name);return [relative(dir,p),sha(readFileSync(p))];});",
  "assert.equal(rows.length,23);",
  "assert.equal(sha(JSON.stringify(rows.sort())),'a42b0afbb39bd86ff9c4a1cc1a1fd1c9e105d05811026cbe6aed5af937453d68');"
 ].join('\n')],{cwd:fixture,timeout:30000,env:{TZ:'UTC',HOME:fixture,TMPDIR:fixture}});
 checks++;
 const output=resolve(fixture,'.check-startup'),input=output+'.INPUT.json';
 writeFileSync(input,'startup boundary',{flag:'wx',mode:0o600});
 const status=execFileSync(process.execPath,['--input-type=module','-e',[
  "import {pathToFileURL} from 'node:url';",
  "import assert from 'node:assert/strict';",
  "const path=process.argv[3]+'.INPUT.json';",
  "await assert.rejects(import(pathToFileURL(process.argv[1])),{code:'EEXIST',syscall:'open',path});",
  "process.stdout.write('input refused');"
 ].join('\n'),driver,'--out',output],{cwd:fixture,encoding:'utf8',timeout:60000,env:{TZ:'UTC',HOME:fixture,TMPDIR:fixture}});
 assert.equal(status,'input refused');
 assert.equal(readFileSync(input,'utf8'),'startup boundary');
 assert.ok(!existsSync(output));
 const retired='scripts/prepare-approved-manual-release-packet.mjs';
 assert.ok(!existsSync(resolve(root,retired)));
 assert.equal(readFileSync(resolve(fixture,retired),'utf8'),
  "export const PREPARATION_SQL=Object.freeze({interpret:'set local jit = off'});\n");
 checks++;
}
let fixturePath;
await withSealedCanonical304SourceFixture(root,async(fixture,receipt)=>{
 for(const [i,path] of protectedPaths.entries()){
  assert.equal(readFileSync(resolve(fixture,path),'utf8'),selectCanonical304Source(path,currentSources[i]));
  assert.equal(readFileSync(resolve(root,path),'utf8'),currentSources[i]);
  checks+=2;
 }
 fixturePath=fixture;assert.equal(receipt.historical_migrations,304);assert.equal(receipt.protected_source_refs,refs.size);
 const week=readApprovedManualWeek();
 for(let i=0;i<7;i++){
  const date='2026-12-'+(13+i);
  const person=week.referenceBindings.people.find(p=>p.employeeId===staffedRangeEmployee(week,date));
  for(const day of [i+6,i+7,i+8]){
   assert.ok(week.days.find(row=>row.weekday===day%7).employees.some(e=>e.name===person.approvedName));
  }
 }
 assert.equal(staffedRangeEmployee(week,'2026-12-13'),week.referenceBindings.people[0].employeeId);
 assert.notEqual(staffedRangeEmployee(week,'2026-12-14'),week.referenceBindings.people[0].employeeId);
 assert.throws(()=>staffedRangeEmployee({...week,referenceBindings:{people:week.referenceBindings.people.slice(0,1)}},'2026-12-14'),/Three scheduled shifts/);
 const original=readFileSync(resolve(fixture,'scripts/fixtures/sealed-repair/CANONICAL304_PLAN.json'));
 let local;
 await withStaffedCalendarDriver(fixture,async(driver,proof)=>{
  local=driver;
  const generated=readFileSync(resolve(fixture,'scripts/manual-period-repair-calendar-staffed-extension.mjs'),'utf8');
  assert.ok(generated.includes('coverAllTuesday(origin,historical.projections[0].week_end)'));
  assert.ok(generated.includes('assert.deepEqual(historicalAfter,historical)'));
  assert.equal(coverAllTuesday('2026-12-15','2026-12-20'),'2026-12-22');
  assert.equal(coverAllTuesday('2026-12-14','2026-12-13'),'2026-12-15');
  assert.equal(coverAllTuesday('2026-12-16','2026-12-20'),'2026-12-22');
  assert.throws(()=>coverAllTuesday('2026-12-15','2026-12-21'));
  assert.throws(()=>coverAllTuesday('2026-12-15','2026-12-13'));
  assert.throws(()=>coverAllTuesday('2026-02-29','2026-03-01'));
  for(let i=0;i<1461;i++){
   const ms=Date.UTC(2026,0,1)+i*86400000,day=offset=>new Date(ms+offset*86400000).toISOString().slice(0,10);
   const end=day(5-((new Date(ms).getUTCDay()+5)%7));
   const expected=Array.from({length:14},(_,j)=>day(j)).find(x=>x>end&&new Date(x+'T12:00Z').getUTCDay()===2);
   assert.equal(coverAllTuesday(day(0),end),expected);checks++;
  }
  assert.ok(proof.original_SQL_and_OOM_checks_unchanged);
  assert.equal(proof.calendar_plan_sha256,'8dc38f368bf01803c3f8d0aa8a225071b42021fcb790c374b4c10368e59f87c4');
  assert.equal(proof.resource_observer_only_successor,false);
  assert.ok(readFileSync(driver,'utf8').includes('CANONICAL304_CALENDAR_PLAN.json'));
  execFileSync(process.execPath,['--check',driver],{cwd:fixture});
  checkHistoricalStartup(fixture,driver);
  execFileSync(process.execPath,['--test','scripts/manual-period-staffing-history-tests.mjs'],{cwd:fixture});
 });
 assert.ok(!existsSync(local));
 assert.deepEqual(original,readFileSync(resolve(fixture,'scripts/fixtures/sealed-repair/CANONICAL304_PLAN.json')));
 assert.equal(receipt.genuine_predecessors,66);assert.equal(receipt.current319_or_production_admission,false);checks++;
});
assert.equal(existsSync(fixturePath),false);checks++;
await assert.rejects(()=>withSealedCanonical304SourceFixture(root,async fixture=>{
 fixturePath=fixture;throw new Error('owned child refused before any SQL');
}),/owned child refused/);checks++;
assert.equal(existsSync(fixturePath),false);checks++;
verifyCanonical304Predecessors(root);checks++;
console.log(JSON.stringify({status:'PASS_EXACT_HISTORICAL304_SOURCE_FIXTURE',checks,genuine_predecessors:66,
 original_plan_refs:refs.size,historical_pins_rewritten:false,actual_SQL:false,current319_or_production_admission:false,
 task_owned_fixtures_removed:true,app_build_install_or_phone:false}));
