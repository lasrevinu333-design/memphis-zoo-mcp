// Keep the archived plan, its runner, and all sealed inputs intact. In the
// owned disposable fixture, register the reviewed calendar assertion under a
// separate plan. The only change to the child runner is its plan filename.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstatSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {basename,resolve} from 'node:path';

const originalPlan='scripts/fixtures/sealed-repair/CANONICAL304_PLAN.json';
const originalDriver='scripts/sealed-repair-canonical-database-tests.mjs';
const calendarPlan='scripts/fixtures/sealed-repair/CANONICAL304_CALENDAR_PLAN.json';
const calendarDriver='scripts/sealed-repair-canonical-calendar-database-tests.mjs';
// Exact scripts/manual-period-repair-database-extension.mjs from
// bc2d753ba6149aaae23f34a3731de6420b241d6e, kept beside its predecessor.
const calendarModule='scripts/manual-period-repair-calendar-extension.mjs';
const staffedModule='scripts/manual-period-repair-calendar-staffed-extension.mjs';
const selector='scripts/fixtures/canonical304-staffed-range.mjs';
const pins=new Map([
 [staffedModule,'cb9c158a24816d87cd3410fa4f43f2fcb8a450612d012c91c5cced1c180b1ce1'],
 [selector,'a343c6758388944656649861510d1322dca24a687b3727cd88f3c2602fef4a66'],
 [originalPlan,'4d0ce42a8777bb6493e14ed43207cacd03a80463204c3f9e98182d487c7c4c2d'],
 [originalDriver,'fbf7fce4da266a3dd07cae3c1fc9edc6fdaef3a8c2836a0034dab6e01a67da51'],
 [calendarModule,'ae86dd8d6a71bb85a92a356774cf8c503ace5d8e29f5842782ac48f3e79d20a9'],
 [calendarDriver,'321839b978ed2fd0154856cb7e5d6c62ee14b88647e1cf7084573898d82ce283'],
 [calendarPlan,'8dc38f368bf01803c3f8d0aa8a225071b42021fcb790c374b4c10368e59f87c4'],
]);
function reference(path,bytes){
 const sha256=createHash('sha256').update(bytes).digest('hex');
 assert.equal(sha256,pins.get(path),'Unexpected canonical304 calendar input: '+path);
 return {path,bytes:bytes.length,sha256};
}

export function prepareCanonical304CalendarSuccessor(fixture){
 assert.equal(realpathSync(fixture),fixture);
 assert.match(basename(fixture),/^custodial-source-only-304-[a-zA-Z0-9]{6}$/);
 const read=path=>{
  const file=resolve(fixture,path);
  assert.equal(realpathSync(file),file);
  assert.ok(lstatSync(file).isFile());
  const bytes=readFileSync(file);
  reference(path,bytes);
  return bytes;
 };
 const initial=read(originalPlan);
 const plan=JSON.parse(initial);
 const source=read(originalDriver).toString('utf8');
 assert.equal(source.split(originalPlan).length,2);
 const driver=Buffer.from(source.replace(originalPlan,calendarPlan));
 const prior=read(calendarModule);
 const fixed='employeeId:week.referenceBindings.people[0].employeeId,startDate:add(origin,6),endDate:add(origin,8)';
 assert.equal(prior.toString('utf8').split(fixed).length,2);
 const firstTuesday="add(origin,(2-new Date(origin+'T12:00Z').getUTCDay()+7)%7)";
 assert.equal(prior.toString('utf8').split(firstTuesday).length,2);
 const staffed=Buffer.from("import {staffedRangeEmployee,coverAllTuesday} from './fixtures/canonical304-staffed-range.mjs';\n"+
  prior.toString('utf8').replace(fixed,'employeeId:staffedRangeEmployee(week,origin),startDate:add(origin,6),endDate:add(origin,8)')
   .replace(firstTuesday,'coverAllTuesday(origin,historical.projections[0].week_end)'));
 const extension=reference(staffedModule,staffed);
 const manual=plan.modules.filter(row=>row.id==='manual_period');
 assert.equal(manual.length,1);
 assert.equal(manual[0].path,'scripts/manual-period-repair-database-extension.mjs');
 Object.assign(manual[0],extension);
 plan.protectedSources.push(reference(originalPlan,initial),reference(calendarDriver,driver),
  reference(calendarModule,prior),reference(selector,read(selector)),extension);
 const encoded=Buffer.from(JSON.stringify(plan,null,2)+'\n');
 const ref=reference(calendarPlan,encoded);
 for(const [name,bytes] of [[calendarPlan,encoded],[calendarDriver,driver],[staffedModule,staffed]]){
  writeFileSync(resolve(fixture,name),bytes,{flag:'wx',mode:0o600});
 }
 const verify=()=>{for(const name of pins.keys())read(name);};
 verify();
 return {driver:resolve(fixture,calendarDriver),plan:ref,extension,verify};
}
