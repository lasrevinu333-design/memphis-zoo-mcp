import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {installStaticWeeklySha256HexAccelerator} from '../src/static-weekly-schedule-model.js';
import {prepareApprovedManualRosterTransition} from '../src/approved-manual-roster-transition.js';
import {currentSevenPeriod} from './fixtures/current-seven-period.mjs';
import {prepareAcceptedManualPatternSourceData} from '../src/accepted-manual-pattern-preparation.js';
import {postgresJsonbContentDigest as digest} from '../src/static-weekly-schedule-program.js';

installStaticWeeklySha256HexAccelerator(value=>createHash('sha256').update(value).digest('hex'));
const day='2027-01-04',id=n=>'18100000-0000-4000-8000-'+String(n).padStart(12,'0');
const {week,source,draft,people}=currentSevenPeriod(day);
const snapshot={
 schema:'custodial.manual-live-roster-readback.v1',serviceDate:day,authorityRevision:14,
 parentPublication:{publicationId:source.version.publicationId,versionId:source.version.id,sourceId:id(1),effectiveStart:day},
 rosterSlots:source.slots.map((s,i)=>({slotId:s.id,label:s.label||'Position '+i,slotCode:'P'+i,
  incumbencies:s.incumbencies.map(row=>({...row,incumbencyId:id(100+i)}))})),
 employees:[...people.values()].map((p,i)=>({employeeId:p.employeeId,displayName:p.approvedName,employeeCode:'EMP'+(200+i),
  active:true,hasMessenger:true}))
};
const prepare=snapshot=>prepareApprovedManualRosterTransition({week,draft,snapshot,effectiveStart:day});
const occupied=s=>s.rosterSlots.filter(p=>p.incumbencies.length);
const [first,second]=occupied(snapshot);
assert.equal(occupied(snapshot).length,7);
const original=structuredClone(snapshot),clean=prepare(snapshot);
assert.equal(clean.unchanged.length,7);
assert.deepEqual(clean.transfers,[]);
assert.equal(clean.productionWritten,false);
assert.deepEqual(prepare(snapshot),clean);
assert.deepEqual(snapshot,original);
const repeated=structuredClone(snapshot);
occupied(repeated)[1].incumbencies[0].incumbencyId=first.incumbencies[0].incumbencyId;
const before=structuredClone(repeated);
assert.throws(()=>prepare(repeated),/incumbency ID must be unique/);
assert.deepEqual(repeated,before);

// A valid earlier assignment can precede another at the date boundary.
// The history keeps its own record ID even if the person moves positions.
const history=structuredClone(snapshot);
const previous={...first.incumbencies[0],incumbencyId:id(405),effectiveStart:'2026-12-07',effectiveEnd:day};
occupied(history)[1].incumbencies.unshift(previous);
const result=prepare(history);
assert.deepEqual(result.unchanged,clean.unchanged);
const ranges=result.projectedSourceDraft.slots.find(s=>s.id===second.slotId).incumbencies;
assert.equal(ranges.length,2);
assert.equal(ranges[0].personId,first.incumbencies[0].personId);
assert.equal(ranges[0].effectiveEnd,day);
const duplicate=structuredClone(history);
occupied(duplicate)[1].incumbencies[0].incumbencyId=first.incumbencies[0].incumbencyId;
assert.throws(()=>prepare(duplicate),/incumbency ID must be unique/);
const overlap=structuredClone(history);
occupied(overlap)[1].incumbencies[0].effectiveEnd='2027-01-05';
assert.throws(()=>prepare(overlap),/Overlapping/);
assert.deepEqual(prepare(snapshot),clean);
console.log('PASS unique roster records across positions, preserved previous assignment and unchanged seven-person plan');

const args={week,snapshot,currentSourceRecord:{source_id:id(1),canonical_source:source,source_digest:digest(source)},
 sourceId:id(2),versionId:id(3),templatePublicationId:id(4),templateId:'test-existing-capacity'};
const beforePrepare=digest(args);
const current=prepareAcceptedManualPatternSourceData(args);
assert.equal(current.transition.unchanged.length,7);
assert.equal(current.source.version.assignments.length,323);
assert.equal(current.source.version.slotAvailability.length,35);
assert.equal(current.newCapacityPositions,0);
assert.equal(current.optimizerInvoked,false);
assert.deepEqual(current.source.slots.filter(s=>s.contractorCapacity),source.slots.filter(s=>s.contractorCapacity));
assert.deepEqual(current.source.proximity,source.proximity);
assert.equal(current.productionWritten,false);
assert.equal(digest(args),beforePrepare);
assert.throws(()=>prepareAcceptedManualPatternSourceData({...args,referenceBytes:Buffer.from('unrelated prior source')}));
const wrong={...week,dataDigest:'b'.repeat(64)};
assert.throws(()=>prepareAcceptedManualPatternSourceData({...args,week:wrong}),/Current seven-person/);
assert.deepEqual(prepareAcceptedManualPatternSourceData(args),current);
console.log('PASS current activation with 323 assignments and 35 lunches, no prior packet and no additional capacity');
