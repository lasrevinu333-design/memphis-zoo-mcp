// Historical, synthetic test data only. No connection, CLI or release operator.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {prepareApprovedManualCoverAllActivation} from '../../src/approved-manual-coverall-workflow.js';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export function createPacketPreparationIds(draft){
 const legacy=draft.sourceDraft.slots.filter(s=>s.contractorCapacity===true);assert.equal(legacy.length,8);assert.ok(legacy.every(s=>s.kind!=='CONTRACTOR_CAPACITY'));
 const packetId=randomUUID();return {packetId,sourceId:randomUUID(),versionId:randomUUID(),templatePublicationId:randomUUID(),templateId:'approved-manual-coverall-'+packetId,
  selection:legacy.map((s,n)=>({legacy_slot_id:s.id,new_capacity_id:randomUUID(),capacity_code:`CoverAll${String(n+1).padStart(2,'0')}`}))};
}
export function buildApprovedManualReleasePacket({week,draft,snapshot,target,ids,expectedDate,expectedRevision}){
 assert.equal(snapshot.schema,'custodial.manual-live-roster-readback.v1');assert.equal(snapshot.serviceDate,expectedDate);assert.equal(snapshot.authorityRevision,expectedRevision);
 assert.equal(snapshot.rosterSlots.length,22);assert.ok(UUID.test(target.managerId));
 const allIds=[ids.packetId,ids.sourceId,ids.versionId,ids.templatePublicationId,...ids.selection.map(s=>s.new_capacity_id)];
 assert.equal(new Set(allIds).size,12);for(const id of allIds)assert.match(id,UUID);
 assert.ok(ids.selection.every(x=>!snapshot.rosterSlots.some(s=>s.slotId===x.new_capacity_id)&&!snapshot.employees.some(e=>e.employeeId===x.new_capacity_id)));
 const data=prepareApprovedManualCoverAllActivation({week,draft,snapshot,selection:ids.selection,sourceId:ids.sourceId,versionId:ids.versionId,
  templatePublicationId:ids.templatePublicationId,templateId:ids.templateId,packetId:ids.packetId,managerId:target.managerId});
 assert.equal(data.feasibility.solverInvoked,false);assert.equal(data.feasibility.projectionAssignments.length,draft.sourceDraft.version.assignments.length,'Exact validated manual geometry retained');assert.equal(data.feasibility.lunchDocument.loans.length,40);
 assert.equal(data.newEmployees,0);assert.equal(data.registered,false);assert.equal(data.published,false);return data;
}
