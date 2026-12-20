import assert from 'node:assert/strict';
import {currentSevenPeriod} from './fixtures/current-seven-period.mjs';
import {prepareCurrentWeekPreview} from '../src/accepted-seven-preview.js';
import {regularWeekSeed,reviewRegularWeek} from '../src/regular-week-model.mjs';
import {openings,prepareRegularProjection,rebuildRegularFrame} from '../src/regular-week-projection.js';
import {postgresJsonbContentDigest as digest} from '../src/static-weekly-schedule-program.js';

const start='2027-03-08',second='2027-03-15';
const {week,source:parent}=currentSevenPeriod(start);
const {compilerData}=prepareCurrentWeekPreview();
const seed=regularWeekSeed(week,start);
const {issues,coverage,lunches}=reviewRegularWeek(seed,seed.plan);
assert.deepEqual(issues,[]);
const request={schema:'custodial.regular-week-draft.v1',people:seed.people.map(({id,name})=>({id,name})),
  sourceDigest:seed.sourceDigest,plan:seed.plan,effectiveStart:start,binding:{effectiveStart:start,publishedThrough:'2027-03-21'}};
const packet={schema:'custodial.regular-week-publication.v1',request,coverage,lunches,openings:openings(coverage),
  windows:seed.windows,people:seed.people,qualifiedHireIds:[],reviewedDigest:digest({request,coverage,lunches})};
const original=JSON.stringify({packet,parent});
const {source,frames}=prepareRegularProjection(packet,parent);
assert.equal(frames.length,2);
const reopened=rebuildRegularFrame(packet,source,second);

assert.deepEqual(reopened,frames[1]);
assert.equal(JSON.stringify({packet,parent}),original,'Projection must not change the approved source');
assert.equal(compilerData.createsMandatoryInheritedCleaningRoutes,false);

const byName=new Map(seed.people.map(p=>[p.name,p]));
const byGroup=new Map(seed.groups.map(g=>[g.name,g.code]));
function checkFrame({frameStart,envelope}){
  const rows=envelope.assignments;
  assert.equal(rows.length,coverage.length+2);
  assert.equal(envelope.metrics.uncovered,2);
  const gaps=rows.filter(r=>r.status==='open');
  assert.deepEqual(gaps.map(r=>[r.service_date,r.work_snapshot.locationCodeSnapshot,
    r.work_snapshot.window.start,r.work_snapshot.window.end,r.owner_person_id]).sort(),
    ['CHINA','EVENT_CENTER'].map(code=>[frameStart,code,'07:00','08:00',null]));
  let familyIntervals=0,handoffs=0;
  for(const [i,d] of week.days.entries()){
    const date=new Date(Date.parse(frameStart)+i*86400000).toISOString().slice(0,10);
    const dated=rows.filter(r=>r.service_date===date);
    assert.ok(dated.length>0&&dated.every(r=>r.day_of_week===d.weekday));
    const stages=compilerData.plannedClosingOwnership[d.weekday];
    assert.equal(stages.length,d.phases.length-1);
    for(const [j,stage] of stages.entries()){
      const phase=d.phases[j+1];
      assert.equal(stage.start,phase.start);
      assert.equal(stage.end,phase.end);
      assert.equal(Object.keys(stage.owners).length,23);
      for(const [group,name] of Object.entries(phase.owners)){
        const code=byGroup.get(group),person=byName.get(name);
        const shift=d.employees.find(e=>e.name===name).shift;
        assert.ok(shift.start<=phase.start&&shift.end>=phase.end);
        assert.equal(stage.owners[code],person.position);
        const matching=dated.filter(({work_snapshot:w})=>w.locationCodeSnapshot===code
          &&w.window.start<phase.end&&w.window.end>phase.start);
        assert.equal(matching.length,1);
        const row=matching[0],w=row.work_snapshot;
        assert.ok(w.window.start<=phase.start&&w.window.end>=phase.end);
        assert.equal(row.status,'assigned');
        assert.equal(row.owner_person_id,person.id);
        assert.equal(row.optimized_owner_slot_id,person.position);
        assert.equal(w.ownerSlotId,person.position);
        familyIntervals++;
      }
    }
    for(const {time,group,from,to} of d.transfers){
      const match=dated.filter(row=>row.work_snapshot.locationCodeSnapshot===byGroup.get(group));
      const prior=match.filter(row=>row.work_snapshot.window.end===time);
      const next=match.filter(row=>row.work_snapshot.window.start===time);
      assert.equal(prior.length,1);
      assert.equal(next.length,1);
      assert.equal(prior[0].owner_person_id,byName.get(from).id);
      assert.equal(next[0].owner_person_id,byName.get(to).id);
      assert.equal(next[0].work_snapshot.coveragePurpose,'INHERITED_ALERTS_AND_ISSUES_ONLY');
      handoffs++;
    }
  }
  assert.equal(handoffs,162);
  assert.equal(familyIntervals,414);
  return {familyIntervals,handoffs,datedDays:week.days.length};
}
const checked=checkFrame(frames[0]);
assert.deepEqual(checkFrame(reopened),checked);
const mondayTeton=rows=>rows.find(r=>r.dayOfWeek===1&&r.locationCodeSnapshot==='TETON'&&r.window.start==='14:00');
const wrongOwner=(rows,weekday,area)=>{
  const work=rows.find(r=>r.dayOfWeek===weekday&&r.locationCodeSnapshot===area&&r.window.end==='17:00');
  assert.ok(work);
  work.ownerSlotId=seed.people.find(p=>p.position!==work.ownerSlotId).position;
};
const malformed=[
  rows=>{const i=rows.indexOf(mondayTeton(rows));assert.ok(i>=0);rows.splice(i,1);},
  rows=>wrongOwner(rows,1,'TETON'),
  rows=>{mondayTeton(rows).window.end='14:15';},
  rows=>wrongOwner(rows,6,'CAT_COUNTRY'),
  rows=>{rows.find(r=>r.dayOfWeek===5&&r.locationCodeSnapshot==='HERPETARIUM'&&r.window.end==='16:00').ownerSlotId=null;},
  rows=>{rows.push(structuredClone(mondayTeton(rows)));},
  rows=>{mondayTeton(rows).window.start='14:01';}
];
for(const mutate of malformed){
  const changed=structuredClone(source);
  mutate(changed.version.assignments);
  assert.notDeepEqual(changed,source);
  assert.throws(()=>rebuildRegularFrame(packet,changed,second),{code:'regular_week_projection_invalid'});
}
assert.equal(JSON.stringify({packet,parent}),original);
console.log(JSON.stringify({status:'PASS',...checked,weeks:2,openingsPerWeek:2,
  malformedPoliciesRejected:malformed.length,sourceMutated:false,publication:false}));
