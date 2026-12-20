import assert from 'node:assert/strict';
import {readFileSync,cpSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readApprovedManualWeek} from '../src/approved-manual-week.js';
import {readAcceptedSevenManualWeek} from '../src/accepted-seven-manual-week.js';
import {prepareApprovedManualSourceDraft} from '../src/approved-manual-source-draft.js';
import {currentManualVersion} from '../src/accepted-manual-week-selection.js';
import {withApprovedManualFixtureCapacities} from './fixtures/approved-manual-capacity-source.mjs';
import {canonicalAuthorityInput} from '../src/static-weekly-schedule-program.js';
const old=readApprovedManualWeek(),current=readAcceptedSevenManualWeek(old);
const referenceBytes=readFileSync(new URL('../'+current.referenceBindings.reference.path,import.meta.url));
const draft=prepareApprovedManualSourceDraft({week:current,referenceBytes});
assert.deepEqual(draft.restrictionConflicts,[]);
const source=withApprovedManualFixtureCapacities(draft.sourceDraft);
const slots=new Set(current.referenceBindings.people.map(p=>p.slotId));
for(const slot of source.slots)if(!slots.has(slot.id)&&!slot.contractorCapacity){
 slot.incumbencies=[];
 if(!source.version.vacantSlotIds.includes(slot.id))source.version.vacantSlotIds.push(slot.id);
}
source.version=currentManualVersion(current,source.version);
Object.assign(source.version,{id:'77000000-0000-4000-b000-000000000001',publicationId:'77000000-0000-4000-b000-000000000002',status:'published',effectiveStart:'2026-12-28'});
const input=canonicalAuthorityInput(source.version,source.slots,[],source.proximity,'2027-01-04');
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
