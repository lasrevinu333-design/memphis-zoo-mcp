import assert from 'node:assert/strict';
import {cpSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {currentSevenPeriod} from './fixtures/current-seven-period.mjs';

const {week:current,source:input,draft,people}=currentSevenPeriod('2027-01-04');
assert.deepEqual(draft.restrictionConflicts,[]);
assert.equal(people.size,7);
assert.equal(input.slots.filter(s=>s.contractorCapacity).length,8);
assert.equal(input.version.vacantSlotIds.length,2);
const temp=mkdtempSync(join(tmpdir(),'weekly-source-'));
try{
 // Only approved current schedule inputs. No prior packet, registration or prior templates.
 for(const path of ['src','package.json','config/schedules/accepted-seven-20261115']){
  cpSync(new URL('../'+path,import.meta.url),join(temp,path),{recursive:true});
 }
 const mod=await import(pathToFileURL(join(temp,'src/accepted-manual-week-selection.js')));
 const load=mod.readApprovedManualWeekForSource;
 assert.deepEqual(load(input),current);
 assert.equal(input.version.assignments.length,323);
 const reordered=structuredClone(input);reordered.version.vacancyCapableSlotIds.reverse();
 assert.deepEqual(load(reordered),current);
 for(const field of ['slotAvailability','lunchCoveragePolicy','assignments','manualGroupRatingAuthority',
  'manualNormalRestrictionAuthority','manualAreaScopeDefinitions','manualPolicyDeltaSha256','namedAbsentSlotIds','vacancyCapableSlotIds']){
  const bad=structuredClone(input);
  if(Array.isArray(bad.version[field]))bad.version[field].push(null);
  else bad.version[field]=null;
  assert.throws(()=>load(bad),undefined,field);
 }
 const moved=structuredClone(input);moved.proximity=[];
 assert.throws(()=>load(moved));
 const blank=structuredClone(input);
 blank.version.assignments[0].ownerSlotId=blank.version.vacantSlotIds[0];assert.throws(()=>load(blank));
 const admission=await import(pathToFileURL(join(temp,'src/approved-manual-employment-admission.js')));
 const records=admission.readOwnerConfirmedEmploymentAdmissionData();
 assert.equal(records.employees.length,2);assert.equal(Object.hasOwn(records,'launchRoster'),false);
 for(const [i,row] of records.employees.entries()){
  const employee=current.referenceBindings.people.find(p=>p.employeeId===row.employeeId);
  assert.equal(employee.slotId,row.slotId);
  const request=admission.prepareApprovedManualEmploymentAdmission({employeeId:row.employeeId,
   requestId:'18000000-0000-4000-8000-00000000001'+i,managerId:'18000000-0000-4000-8000-000000000020',
   expectedAuthorityRevision:42,expectedEmploymentRevision:0});
  assert.equal(request.status,'PREPARED_NOT_ADMITTED');
  assert.equal(request.command.fact.ownerEvidenceSha256,records.source.sha256);
  assert.equal(request.command.fact.firstServiceDate,null);
  assert.deepEqual(request.command.fact.approvedLunch,row.approvedLunch);
 }
 const employment=join(temp,'config/schedules/accepted-seven-20261115/employment-facts.json');
 writeFileSync(employment,'{}');
 assert.throws(()=>admission.readOwnerConfirmedEmploymentAdmissionData(),/Dated owner facts changed/);
 console.log('PASS two approved employee records without an archived roster and altered evidence rejected');
 const facts=join(temp,'config/schedules/accepted-seven-20261115/runtime-facts.json');
 writeFileSync(facts,'{}');
 assert.throws(()=>load(input));
 console.log('PASS independent current week, seven identities, 323 assignments, 12 rejected alterations');
}finally{rmSync(temp,{recursive:true,force:true});}
