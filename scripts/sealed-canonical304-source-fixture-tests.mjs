import assert from 'node:assert/strict';
import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {prepareCanonical304CalendarSuccessor} from './fixtures/canonical304-calendar-successor.mjs';
import {verifyCanonical304Predecessors,withSealedCanonical304SourceFixture} from './fixtures/sealed-canonical304-source-fixture.mjs';
import {staffedRangeEmployee,coverAllTuesday} from './fixtures/canonical304-staffed-range.mjs';
import {readApprovedManualWeek} from '../src/approved-manual-week.js';
const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const {predecessors,refs}=verifyCanonical304Predecessors(root);let checks=1;
// The source verifier creates two disposable copies of the checked-out tree.
// Use the Actions work disk when the caller has not selected another TMPDIR.
if (!process.env.TMPDIR && process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_TEMP) {
 const parent=process.env.RUNNER_TEMP;
 assert.equal(resolve(parent),parent,'Actions temporary directory must be absolute');
 process.env.TMPDIR=parent;
}
const scratchRoot=resolve(tmpdir());
const scratch=mkdtempSync(resolve(scratchRoot,'custodial-304-source-hostile-'));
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
let fixturePath;
await withSealedCanonical304SourceFixture(root,async(fixture,receipt)=>{
 fixturePath=fixture;assert.equal(dirname(fixture),scratchRoot);assert.equal(receipt.historical_migrations,304);assert.equal(receipt.protected_source_refs,refs.size);
 assert.equal(receipt.genuine_predecessors,94);assert.equal(receipt.current319_or_production_admission,false);checks++;
 // The sealed plan predates the current off-site privacy change.
 const gps='src/gps-map-history.js';
 const originalGps=readFileSync(resolve(fixture,gps));
 assert.deepEqual(originalGps,readFileSync(resolve(root,'scripts/fixtures/sealed-repair/canonical304-predecessor',gps)));
 assert.notDeepEqual(originalGps,readFileSync(resolve(root,gps)));
 assert.equal(predecessors.files.find(row=>row.path===gps).git_commit,'5844c5e992314619b792f1f4a7117adb295115d2');checks++;
 const original=resolve(fixture,'scripts/fixtures/sealed-repair/CANONICAL304_PLAN.json');
 const archived=JSON.parse(readFileSync(original));
 const modulePath=resolve(fixture,'scripts/manual-period-repair-calendar-extension.mjs');
 const bytes=readFileSync(modulePath);
 try{
  writeFileSync(modulePath,Buffer.concat([bytes,Buffer.from(' ')]));
  assert.throws(()=>prepareCanonical304CalendarSuccessor(fixture),/Unexpected canonical304 calendar input/);checks++;
 }finally{writeFileSync(modulePath,bytes);}
 const selected=prepareCanonical304CalendarSuccessor(fixture);
 const plan=JSON.parse(readFileSync(resolve(fixture,selected.plan.path)));
 const originalDriver=readFileSync(resolve(fixture,'scripts/sealed-repair-canonical-database-tests.mjs'),'utf8');
 assert.equal(readFileSync(selected.driver,'utf8'),originalDriver.replace('CANONICAL304_PLAN.json','CANONICAL304_CALENDAR_PLAN.json'));
 assert.deepEqual(plan.protectedSources.slice(0,archived.protectedSources.length),archived.protectedSources);
 assert.equal(plan.protectedSources.length,archived.protectedSources.length+5);
 assert.deepEqual(plan.modules,archived.modules.map(row=>row.id==='manual_period'?{...row,...selected.extension}:row));
 assert.deepEqual({...plan,modules:archived.modules,protectedSources:archived.protectedSources},archived);
 assert.deepEqual(JSON.parse(readFileSync(original)),archived);checks++;
 assert.throws(()=>prepareCanonical304CalendarSuccessor(fixture),{code:'EEXIST'});checks++;
 execFileSync(process.execPath,['--check',selected.driver],{cwd:fixture});
 execFileSync(process.execPath,['--test','scripts/manual-period-staffing-history-tests.mjs'],{cwd:fixture});checks++;
 const generated=readFileSync(resolve(fixture,selected.extension.path),'utf8');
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
 execFileSync(process.execPath,['--check',selected.extension.path],{cwd:fixture});
 for(const path of [original,selected.driver,modulePath,resolve(fixture,selected.extension.path),
     resolve(fixture,'scripts/fixtures/canonical304-staffed-range.mjs'),resolve(fixture,selected.plan.path)]){
  const retained=readFileSync(path);
  try{writeFileSync(path,Buffer.concat([retained,Buffer.from(' ')]));
   assert.throws(selected.verify,/Unexpected canonical304 calendar input/);checks++;
  }finally{writeFileSync(path,retained);}
 }
 selected.verify();checks++;
});
assert.equal(existsSync(fixturePath),false);checks++;
await assert.rejects(()=>withSealedCanonical304SourceFixture(root,async fixture=>{
 fixturePath=fixture;throw new Error('owned child refused before any SQL');
}),/owned child refused/);checks++;
assert.equal(existsSync(fixturePath),false);checks++;
verifyCanonical304Predecessors(root);checks++;
console.log(JSON.stringify({status:'PASS_EXACT_HISTORICAL304_SOURCE_FIXTURE',checks,genuine_predecessors:predecessors.files.length,
 original_plan_refs:refs.size,historical_pins_rewritten:false,actual_SQL:false,current319_or_production_admission:false,
 task_owned_fixtures_removed:true,app_build_install_or_phone:false}));
