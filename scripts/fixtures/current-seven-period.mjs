import assert from 'node:assert/strict';
import {readCurrentWeekSource} from '../../src/accepted-seven-manual-week.js';
import {prepareCurrentManualSourceDraft} from '../../src/approved-manual-source-draft.js';
import {canonicalAuthorityInput} from '../../src/static-weekly-schedule-program.js';
import {currentManualVersion,readApprovedManualWeekForSource} from '../../src/accepted-manual-week-selection.js';

// A disposable published example built exclusively from the approved
// runtime and activation facts. No historical schedule file is required.
export function currentSevenPeriod(frameStart){
 const {week}=readCurrentWeekSource(),draft=prepareCurrentManualSourceDraft(week);
 const raw=structuredClone(draft.sourceDraft);
 assert.equal(raw.slots.filter(s=>s.contractorCapacity).length,0);
 // These synthetic capacity records have no incumbent. Only a confirmed
 // dated arrangement supplies actual duty hours.
 for(let n=1;n<=8;n++){
  const id='71000000-0000-4000-8000-'+String(n).padStart(12,'0');
  raw.slots.push({id,capacityId:id,label:'CoverAll0'+n,kind:'CONTRACTOR_CAPACITY',
   contractorCapacity:true,incumbencies:[],contractorAvailability:Array.from({length:7},(_,dayOfWeek)=>({
    dayOfWeek,shift:{start:'08:00',end:'17:00'},qualifications:['custodial','general'],restrictions:[],
    acceptedRouteAnchorLocationId:raw.version.assignments[0].locationId,acceptedRouteProvenance:'synthetic staging point',
    qualificationProvenance:'fixture',restrictionProvenance:'fixture',productiveCapacityProvenance:'fixture',
    maxServiceEffortMinutes:1227,maxServiceEffortProvenance:'fixture'}))});
 }
 const version={...currentManualVersion(week,raw.version),id:'00000000-0000-4000-8000-000000001001',
  publicationId:'00000000-0000-4000-8000-000000001002',status:'published',effectiveStart:frameStart};
 const people=new Map(week.referenceBindings.people.map(p=>[p.slotId,p]));
 assert.equal(people.size,7);
 const vacant=version.vacancyCapableSlotIds.filter(slot=>!people.has(slot)).sort();
 assert.equal(vacant.length,2);
 assert.deepEqual([...version.vacantSlotIds].sort(),vacant);
 for(const slot of raw.slots.filter(s=>!s.contractorCapacity)){
  const person=people.get(slot.id);
  assert.deepEqual(slot.incumbencies,[],'Unexpected occupied position before fixture enrollment');
  if(!person)continue;
  slot.incumbencies=[{personId:person.employeeId,displayName:person.approvedName,effectiveStart:frameStart,effectiveEnd:null}];
 }
 const source=canonicalAuthorityInput(version,raw.slots,[],raw.proximity,frameStart);
 readApprovedManualWeekForSource(source);
 return {week,source,draft,people};
}
