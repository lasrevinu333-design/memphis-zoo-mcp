import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {canonicalJson} from './static-weekly-schedule-model.js';
import {readCurrentWeekSource} from './accepted-seven-manual-week.js';
import {approvedManualRecurringFrame} from './approved-manual-recurring-period.js';
import {readApprovedManualWeekForSource} from './accepted-manual-week-selection.js';
import {approvedManualMaterializationFrame} from './approved-manual-recurring-transport.js';

const uuid=value=>assert.match(value,/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const date=value=>{
  assert.match(value,/^[1-9]\d{3}-\d{2}-\d{2}$/);
  assert.equal(new Date(value+'T12:00:00Z').toISOString().slice(0,10),value);
};
const rangeOrder=(a,b)=>a.effectiveStart.localeCompare(b.effectiveStart);
const overlapping=(row,start,end)=>row.effectiveStart<end&&(row.effectiveEnd===null||row.effectiveEnd>start);

// Only the activation reader supplies complete position histories. Its
// historical employee list is deliberately NOT a source of eligible hires.
// Never turn an empty frame, contractor position or old roster row into a job.
export function regularVacancyReview({roster,registered,published,effectiveStart}){
  const {authorityRevision,serviceDate,parentPublication,rosterSlots}=roster;
  const {sourceId,versionId,publicationId,effectiveStart:origin}=parentPublication;
  date(origin);date(serviceDate);date(effectiveStart);
  assert.ok(origin<=serviceDate&&serviceDate<=effectiveStart);
  assert.equal(roster.schema,'custodial.manual-live-roster-readback.v1');
  assert.ok(Number.isSafeInteger(authorityRevision)&&authorityRevision>=0);
  for(const id of [sourceId,versionId,publicationId])uuid(id);
  assert.equal(registered.source_id,sourceId);
  assert.equal(published.source_id,sourceId);
  assert.equal(published.publication_id,publicationId);
  assert.equal(published.version_id,versionId);
  assert.equal(published.authority_revision,authorityRevision);
  const seed=registered.compiler_input,source=published.compiler_input;
  assert.equal(seed.serviceDate,origin);assert.equal(seed.version.effectiveStart,origin);
  assert.equal(source.serviceDate,effectiveStart);
  assert.equal(source.version.id,versionId);assert.equal(source.version.publicationId,publicationId);
  assert.equal(source.version.effectiveStart,origin);assert.equal(source.version.status,'published');
  if(source.version.effectiveEnd!==null){date(source.version.effectiveEnd);assert.ok(effectiveStart<source.version.effectiveEnd);}
  // Validate the original registration unchanged. The dated source can contain
  // later occupants, but may not change the approved assignments or policy.
  const marker=seed.version.regularWeekRevision;
  const reference=marker?readCurrentWeekSource():null;
  const week=reference?.week??readApprovedManualWeekForSource(seed);
  const regular=new Map(week.referenceBindings.people.map(p=>[p.slotId,p]));
  const roles=seed.version.vacancyCapableSlotIds.filter(id=>!regular.has(id));
  assert.equal(roles.length,2);
  if(marker){
    const hash=v=>createHash('sha256').update(canonicalJson(v)).digest('hex');
    const fixed=reference.fixed;
    assert.equal(marker.schema,'custodial.regular-week-revision.v1');
    assert.match(marker.reviewedDigest,/^[0-9a-f]{64}$/);
    assert.equal(marker.reviewedDigest,seed.version.lunchCoveragePolicy.sourceDigest);
    assert.equal(hash(marker.referenceRatings),fixed.manualGroupRatingAuthority);
    assert.equal(hash(marker.qualificationReference),fixed.slotAvailability);
    assert.equal(hash(seed.proximity),reference.proximity);
    assert.equal(hash([...seed.version.vacancyCapableSlotIds].sort()),fixed.vacancyCapableSlotIds);
    for(const key of ['manualPolicyDeltaSha256','manualNormalRestrictionAuthority','manualAreaScopeDefinitions','namedAbsentSlotIds'])
      assert.equal(hash(seed.version[key]),fixed[key]);
    assert.deepEqual(source.version.regularWeekRevision,marker);
    assert.equal(seed.version.id,versionId);assert.equal(seed.version.publicationId,publicationId);
    assert.ok(marker.people.length>=7&&marker.people.length<=9);
    assert.equal(new Set(marker.people.map(p=>p.id)).size,marker.people.length);
    assert.deepEqual(marker.people.slice(0,7),week.referenceBindings.people.map(p=>({id:p.employeeId,name:p.approvedName,position:p.slotId})));
    for(const p of marker.people.slice(7)){
      uuid(p.id);assert.ok(roles.includes(p.position)&&!regular.has(p.position));
      regular.set(p.position,{employeeId:p.id,approvedName:p.name});
    }
    assert.deepEqual([...seed.version.vacantSlotIds].sort(),roles.filter(s=>!regular.has(s)).sort());
  }else assert.ok(!source.version.regularWeekRevision);
  for(const k of ['assignments','slotAvailability','lunchCoveragePolicy','manualGroupRatingAuthority',
    'manualNormalRestrictionAuthority','manualAreaScopeDefinitions','manualPolicyDeltaSha256','namedAbsentSlotIds',
    'vacancyCapableSlotIds'])assert.deepEqual(source.version[k],seed.version[k]);
  assert.deepEqual(source.proximity,seed.proximity);
  // Same full roster shape as the admitted transition, including positions
  // that have only historical relevance. Compare windows as [start,end).
  assert.equal(rosterSlots.length,30);
  const bySlot=new Map(),incumbencies=new Set(),byPerson=new Map();
  for(const slot of rosterSlots){
    uuid(slot.slotId);
    assert.ok(!bySlot.has(slot.slotId)&&Array.isArray(slot.incumbencies));
    const ranges=[...slot.incumbencies].sort(rangeOrder);
    for(const [index,row] of ranges.entries()){
      uuid(row.incumbencyId);uuid(row.personId);date(row.effectiveStart);
      assert.ok(!incumbencies.has(row.incumbencyId));incumbencies.add(row.incumbencyId);
      if(row.effectiveEnd!==null){date(row.effectiveEnd);assert.ok(row.effectiveEnd>row.effectiveStart);}
      if(index)assert.ok(ranges[index-1].effectiveEnd!==null&&ranges[index-1].effectiveEnd<=row.effectiveStart);
      if(row.effectiveEnd===null||row.effectiveEnd>effectiveStart){
        const other=byPerson.get(row.personId)??[];
        other.push(row);byPerson.set(row.personId,other);
      }
    }
    bySlot.set(slot.slotId,{label:slot.label,ranges});
  }
  for(const rows of byPerson.values()){
    rows.sort(rangeOrder);
    for(let i=1;i<rows.length;i++)assert.ok(rows[i-1].effectiveEnd!==null&&rows[i-1].effectiveEnd<=rows[i].effectiveStart);
  }
  const frame=marker?approvedManualRecurringFrame(origin,effectiveStart).frameStart:approvedManualMaterializationFrame(published,effectiveStart);
  const end=new Date(Date.parse(frame+'T12:00Z')+7*86400000).toISOString().slice(0,10);
  const dated=new Map(source.slots.map(s=>[s.id,s])),empty=[];
  assert.equal(dated.size,source.slots.length);assert.equal(dated.size,seed.slots.length);
  for(const slot of seed.slots){
    const {incumbencies:registeredRanges,...metadata}=slot;
    const {incumbencies:current,...actual}=dated.get(slot.id);
    const {label,ranges}=bySlot.get(slot.id);
    assert.deepEqual(actual,metadata);assert.equal(label,slot.label);
    assert.ok(typeof label==='string'&&label.trim()&&!/[\x00-\x1f\x7f]/.test(label));
    if(slot.contractorCapacity){assert.deepEqual(ranges,[]);assert.deepEqual(current,[]);continue;}
    const expected=ranges.filter(r=>overlapping(r,frame,end)).map(({incumbencyId,...range})=>range);
    assert.deepEqual(current,expected);
    if(!current.length)empty.push(slot.id);
    const owner=regular.get(slot.id);
    if(owner){
      const person=current.find(r=>r.effectiveStart<=effectiveStart&&(r.effectiveEnd===null||effectiveStart<r.effectiveEnd));
      assert.equal(person?.personId,owner.employeeId);assert.equal(person.displayName,owner.approvedName);
    }else assert.ok(roles.includes(slot.id));
  }
  assert.deepEqual([...source.version.vacantSlotIds].sort(),empty.sort());
  const positions=[...roles].sort().map(slotId=>{
    const {label,ranges}=bySlot.get(slotId);
    const conflict=ranges.find(r=>r.effectiveEnd===null||r.effectiveEnd>effectiveStart);
    return {slotId,label,status:!conflict?'AVAILABLE_FOR_REVIEW':conflict.effectiveStart>effectiveStart?'FUTURE_OCCUPANT':'OCCUPIED',
      conflictStart:conflict?.effectiveStart??null,conflictEnd:conflict?.effectiveEnd??null};
  });
  return {schema:'custodial.regular-vacancies.v1',serviceDate,effectiveStart,authorityRevision,
    publicationId,versionId,sourceId,positions,hireAuthorized:false};
}
