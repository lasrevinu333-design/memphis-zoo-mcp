// Reproduce historical publication records in isolated tests only.
// No current schedule, Manager action or deployment imports these builders.
import assert from 'node:assert/strict';
import {contentDigest,snapshotContractorCapacity} from '../../src/static-weekly-schedule-model.js';
import {canonicalAuthorityInput,postgresJsonbContentDigest as digest} from '../../src/static-weekly-schedule-program.js';
import {prepareApprovedManualCapacityTransition,prepareApprovedManualRosterTransition,projectApprovedManualRosterSnapshot} from '../../src/approved-manual-roster-transition.js';
import {prepareApprovedStaticTemplateProjection} from '../../src/static-weekly-recurring-staffing-adaptation.js';

const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const uuid=v=>{assert.equal(typeof v,'string');assert.match(v,/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);return v;};
const date=v=>{assert.match(v,/^[12]\d{3}-\d{2}-\d{2}$/);assert.equal(new Date(v+'T12:00Z').toISOString().slice(0,10),v);return v;};
const clone=structuredClone;

export function prepareApprovedManualActivationPackage({week,draft,snapshot,sourceId,versionId,templatePublicationId,templateId,packetId,managerId}){
 snapshot=projectApprovedManualRosterSnapshot(snapshot);
 for(const id of [sourceId,versionId,templatePublicationId,packetId,managerId])assert.match(id,UUID);
 assert.ok(typeof templateId==='string'&&templateId.length>0&&templateId.length<=128);
 const transition=prepareApprovedManualRosterTransition({week,draft,snapshot,effectiveStart:snapshot.serviceDate}),
  at=transition.serviceDate,end=new Date(Date.parse(at+'T12:00:00Z')+6*86400000).toISOString().slice(0,10),
  raw=structuredClone(transition.projectedSourceDraft),config=structuredClone(draft.ownerConfig);
 delete raw.publicationAuthority;Object.assign(raw.version,{id:versionId,publicationId:templatePublicationId,status:'published',effectiveStart:at});
 config.effectiveDate=at;
 for(const slot of raw.slots)if(slot.kind!=='CONTRACTOR_CAPACITY')slot.incumbencies=slot.incumbencies.filter(r=>r.effectiveStart<=end&&(r.effectiveEnd===null||r.effectiveEnd>at));
 const vacant=raw.slots.filter(s=>s.kind!=='CONTRACTOR_CAPACITY'&&!s.incumbencies.length).map(s=>s.id).sort();
 assert.ok(vacant.every(id=>raw.version.vacancyCapableSlotIds.includes(id)),'No missing live incumbent may become an invented vacancy');
 raw.version.vacantSlotIds=vacant;
 const source=canonicalAuthorityInput(raw.version,raw.slots,[],raw.proximity,at),roleSlotIds=week.referenceBindings.people.map(p=>p.slotId).sort(),
  template={templateId,staffingCount:8,source,roleSlotIds},binding={schema:'custodial.approved-static-template-binding.v1',
   templateId,staffingCount:8,sourceDigest:contentDigest(source),roleSlotIdsDigest:contentDigest(roleSlotIds),
   patternAuthority:'OWNER_APPROVED_OPERATIONAL_PATTERN',artifactSha256:week.zipSha256,
   ownerConfigDigest:contentDigest(config),patternPublicationStatus:'UNPUBLISHED_LOCAL_CANDIDATE'},
  feasibility=prepareApprovedStaticTemplateProjection({templates:[template],admittedBindings:[binding],
   currentSource:source,currentOwnerConfig:config,selection:{schema:'custodial.static-template-selection.v1',kind:'INITIAL_BASELINE',
    templateId,serviceDate:at,availablePersonIds:week.referenceBindings.people.map(p=>p.employeeId)}});
 assert.equal(feasibility.solverInvoked,false);assert.equal(feasibility.mapping.unchanged,true);
 assert.equal(feasibility.initialBaseline.projection.week_start,at);assert.equal(feasibility.initialBaseline.projection.week_end,end);
 assert.equal(feasibility.projectionAssignments.length,draft.sourceDraft.version.assignments.length,'Exact validated manual geometry retained');assert.equal(feasibility.lunch.lunches.length,40);
 const dates=[...new Set(feasibility.projectionAssignments.map(r=>r.service_date))].sort();
 assert.equal(dates.length,7);assert.equal(dates[0],at);assert.equal(dates[6],end);
 const body={schema:'custodial.approved-manual-activation-package.v1',packetId,sourceId,managerId,templateId,
  serviceDate:at,windowEnd:end,transition,source,ownerConfig:config,template,binding,feasibility,
  approvalEvidence:{classification:'OWNER_APPROVED_OPERATIONAL_PATTERN',artifactSha256:week.zipSha256,
   sourceReference:'config/schedules/manual-approved-20261030/packet#'+week.manifestSha256,
   ownerDecisionReference:'codex-chat:01a15718-2d88-7de1-8cec-6cdc241f0151; seven locked normal days; activate as soon as ready and verified'},
  weeklyBaselineChanged:false,historyRewrite:false,newEmployeeCreated:false,messengerPrincipalCreated:false,
  registered:false,publicationEligible:false,productionWritten:false};
 return{...body,packageDigest:digest(body)};
}

export function prepareApprovedManualCoverAllActivation({week,draft,snapshot,selection,
 sourceId,versionId,templatePublicationId,templateId,packetId,managerId}){
 snapshot=projectApprovedManualRosterSnapshot(snapshot);
 for(const id of [sourceId,versionId,templatePublicationId,packetId,managerId])uuid(id);
 assert.ok(typeof templateId==='string'&&templateId.length>0&&templateId.length<=128);
 assert.equal(snapshot.rosterSlots.length,22,'Fresh existing22-position snapshot required');
 const transition=prepareApprovedManualRosterTransition({week,draft,snapshot,effectiveStart:snapshot.serviceDate}),
  capacityTransition=prepareApprovedManualCapacityTransition({week,draft,snapshot,selection}),
  raw=clone(capacityTransition.projectedSourceDraft),config=clone(draft.ownerConfig),at=date(snapshot.serviceDate),
  end=new Date(Date.parse(at+'T12:00Z')+6*86400000).toISOString().slice(0,10);
 delete raw.publicationAuthority;Object.assign(raw.version,{id:versionId,publicationId:templatePublicationId,status:'published',effectiveStart:at});config.effectiveDate=at;
 for(const s of raw.slots)if(s.kind!=='CONTRACTOR_CAPACITY')s.incumbencies=s.incumbencies.filter(i=>i.effectiveStart<=end&&(i.effectiveEnd===null||i.effectiveEnd>at));
 raw.version.vacantSlotIds=raw.slots.filter(s=>s.kind!=='CONTRACTOR_CAPACITY'&&!s.incumbencies.length).map(s=>s.id).sort();
 assert.ok(raw.version.vacantSlotIds.every(id=>raw.version.vacancyCapableSlotIds.includes(id)));
 const source=canonicalAuthorityInput(raw.version,raw.slots,[],raw.proximity,at),roleSlotIds=week.referenceBindings.people.map(p=>p.slotId).sort(),
  template={templateId,staffingCount:8,source,roleSlotIds},binding={schema:'custodial.approved-static-template-binding.v1',templateId,staffingCount:8,
   sourceDigest:contentDigest(source),roleSlotIdsDigest:contentDigest(roleSlotIds),patternAuthority:'OWNER_APPROVED_OPERATIONAL_PATTERN',
   artifactSha256:week.zipSha256,ownerConfigDigest:contentDigest(config),patternPublicationStatus:'UNPUBLISHED_LOCAL_CANDIDATE'},
  feasibility=prepareApprovedStaticTemplateProjection({templates:[template],admittedBindings:[binding],currentSource:source,currentOwnerConfig:config,
   selection:{schema:'custodial.static-template-selection.v1',kind:'INITIAL_BASELINE',templateId,serviceDate:at,availablePersonIds:week.referenceBindings.people.map(p=>p.employeeId)}});
 assert.equal(feasibility.solverInvoked,false);assert.equal(feasibility.projectionAssignments.length,draft.sourceDraft.version.assignments.length,'Exact validated manual geometry retained');assert.equal(feasibility.lunch.lunches.length,40);
 const typed=source.slots.filter(s=>s.kind==='CONTRACTOR_CAPACITY');assert.equal(typed.length,8);
 for(const s of typed){assert.deepEqual(s.incumbencies,[]);assert.equal(snapshotContractorCapacity(s,at).personId,null);}
 const body={schema:'custodial.approved-manual-coverall-activation-data.v1',packetId,sourceId,managerId,templateId,serviceDate:at,windowEnd:end,
  transition,capacityTransition,source,sourceDigest:digest(source),ownerConfig:config,template,binding,feasibility,
  approvalEvidence:{classification:'OWNER_APPROVED_OPERATIONAL_PATTERN',artifactSha256:week.zipSha256,
   sourceReference:'config/schedules/manual-approved-20261030/packet#'+week.manifestSha256,
   ownerDecisionReference:'codex-chat:01a15718-2d88-7de1-8cec-6cdc241f0151; seven locked normal days; source-bound nonemployee capacity'},
  currentPositions:22,additionalCapacityPositions:8,prospectivePositions:30,newEmployees:0,weeklyBaselineChanged:false,
  registered:false,published:false,productionWritten:false};
 return {...body,activationDataDigest:digest(body)};
}
