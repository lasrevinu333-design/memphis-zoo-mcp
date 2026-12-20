import assert from 'node:assert/strict';
import {createStaticWeeklyControlPlane} from '../src/static-weekly-control-plane.js';
import {createSyntheticRegisteredCurrentCorrectionReductionFixture} from './fixtures/registered-current-correction-reduction.mjs';
import {RECURRING_CORRECTION_BINDING_SCHEMA,recurringCorrectionWitness,
 requireMatchingRecurringCorrectionWitness} from '../src/static-weekly-recurring-correction-binding.js';

// Existing evidence can be verified without enabling its compiler or
// loading alternate templates into an active manager operation.
const fixture=createSyntheticRegisteredCurrentCorrectionReductionFixture(6);
const binding={schema:RECURRING_CORRECTION_BINDING_SCHEMA,sourceId:fixture.correctionSource.source_id,
 canonicalDigest:fixture.correctionWitness.canonicalDigest};
const verify=(override={})=>requireMatchingRecurringCorrectionWitness(fixture.correctionWitness,
 recurringCorrectionWitness({binding,snapshot:fixture.managerSnapshot,patternSource:fixture.publishedSource,
  correctionSource:fixture.correctionSource,effectiveWeek:fixture.effectiveDate,expectedRevision:fixture.expectedRevision,
  recurringGeneration:1,effectivePublicationId:fixture.managerSnapshot.current_publication.publication_id,...override}));
let checks=0;
assert.deepEqual(verify(),fixture.correctionWitness);checks++;
const retired=structuredClone(fixture.managerSnapshot);
retired.sources=retired.sources.filter(row=>row.source_id!==binding.sourceId);
assert.throws(()=>verify({snapshot:retired}),{code:'static_weekly_recurring_correction_source_unavailable'});checks++;
const changed=structuredClone(fixture.managerSnapshot);
changed.sources.find(row=>row.source_id===binding.sourceId).source_digest='f'.repeat(64);
assert.throws(()=>verify({snapshot:changed}),{code:'static_weekly_recurring_correction_source_unavailable'});checks++;
const rebound={...fixture.correctionSource,source_id:'81000000-0000-4000-8000-000000000098'};
assert.throws(()=>verify({correctionSource:rebound}),{code:'static_weekly_recurring_correction_source_unavailable'});checks++;
assert.throws(()=>verify({recurringGeneration:2}),{code:'static_weekly_recurring_correction_authority_changed'});checks++;

const reads=[];
const cp=createStaticWeeklyControlPlane({
 database:{connect(){assert.fail('No schedule lookup allowed');}},
 get recurringCorrectionSourceBinding(){reads.push('binding');return binding;},
 get recurringCandidatePreparer(){reads.push('compiler');return ()=>assert.fail('Retired preview ran');},
});
try{
 assert.deepEqual(reads,[],'Startup must not even read obsolete selectors');checks++;
 assert.equal('previewRecurringStaffing' in cp,false);checks++;
 assert.equal('confirmRecurringStaffing' in cp,false);checks++;
 assert.equal(typeof cp.getRecurringConfirmationStatus,'function');checks++;
}finally{await cp.close();}
console.log(JSON.stringify({status:'PASS',checks,scope:'Prior evidence checked in isolation, no alternate selection or compiler in the current scheduler'}));
