import assert from 'node:assert/strict';
import {prepareCurrentWeekPreview} from '../src/accepted-seven-preview.js';
import {regularWeekSeed, reviewRegularWeek} from '../src/regular-week-model.mjs';

// Check the unchanged approved week against the editor. This is not the
// admission rule for a manager's later revision, absence or uncovered time.
const {week,compilerData,at}=prepareCurrentWeekPreview();
const seed=regularWeekSeed(week,'2027-03-08');
const index=new Map(seed.people.map(p=>[p.name,p.id]));
const times=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
const clock=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
const original=JSON.stringify(seed);
const codes=new Map(seed.groups.map(g=>[g.name,g.code]));
const active=(r,t)=>r.start<=t&&t<r.end;
assert.equal(index.size,7);
assert.equal(codes.size,23);
assert.equal(seed.groups.reduce((n,g)=>n+g.score,0),136);
assert.equal(compilerData.lunchCoveragePolicy.loans.length,35);
function verify(plan){
  const result=reviewRegularWeek(seed,plan);
  assert.deepEqual(result.issues,[]);
  assert.deepEqual(result.gaps,[]);
  assert.deepEqual(result.counts,[6,6,5,4,5,5,4]);
  assert.equal(result.assignments.length,323);
  assert.equal(result.lunches.length,35);
  let reliefMinutes=0,areaMinutes=0;
  const onCall=new Map();
  for(const [i,d] of week.days.entries()){
    const day=plan.days[i],date='2027-03-'+String(8+i).padStart(2,'0');
    const rows=result.coverage.filter(x=>x.date===date);
    const employees=new Map(d.employees.map(p=>[index.get(p.name),p]));
    for(const {recipient,coverer,start,end,groups} of d.lunches){
      const owner=index.get(recipient),relief=index.get(coverer);
      assert.notEqual(owner,relief);
      assert.equal(times(end)-times(start),60);
      assert.deepEqual(employees.get(owner).lunch,{start,end});
      const helper=employees.get(relief);
      assert.ok(helper.shift.start<=start&&helper.shift.end>=end);
      assert.ok(helper.lunch.start>=end||helper.lunch.end<=start);
      assert.deepEqual(result.lunches.filter(l=>l.date===date&&l.owner===owner),
        [{date,weekday:d.weekday,owner,start,end,relief}]);
      for(const group of groups){
        const area=codes.get(group);
        for(let m=times(start);m<times(end);m++){
          const t=clock(m),matches=rows.filter(x=>x.area===area&&active(x,t));
          assert.equal(matches.length,1);
          assert.equal(matches[0].kind,'relief');
          assert.equal(matches[0].forId,owner);
          assert.equal(matches[0].owner,relief);
          reliefMinutes++;
        }
      }
    }
    for(const shift of day.shifts){
      const person=employees.get(shift.id);
      assert.deepEqual({start:shift.start,end:shift.end},person.shift);
      assert.equal(shift.lunch,person.lunch.start);
    }
    // The compiler sees the real starting hour for each group, even when
    // another employee begins later. Check all boundaries as half-open.
    const earliest=Math.min(...d.employees.map(p=>times(p.shift.start)));
    for(let m=earliest-1;m<=times(d.checkedWindow.end);m++){
      const time=clock(m),preview=at(d.day,time);
      const current=rows.filter(x=>active(x,time));
      const byArea=new Map(current.map(x=>[x.area,x]));
      assert.equal(byArea.size,current.length);
      assert.equal(current.length,preview.owners.length);
      if(active(d.checkedWindow,time))assert.equal(current.length,23);
      for(const o of preview.owners){
        const row=byArea.get(o.locationCode);
        assert.equal(row?.owner,o.employeeId,date+' '+time+' '+o.locationCode);
        const person=employees.get(o.employeeId);
        assert.ok(active(person.shift,time)&&!active(person.lunch,time));
        if(o.reason==='ON_CALL_LUNCH_RELIEF_ONLY'){
          assert.equal(o.locationCode,'HERPETARIUM');
          assert.equal(o.employee,'Alijah Collins');
          assert.equal(row.kind,'relief');
          onCall.set(d.weekday,(onCall.get(d.weekday)??0)+1);
        }
        areaMinutes++;
      }
    }
  }
  assert.deepEqual(onCall,new Map([[5,60],[6,60],[0,60]]));
  assert.equal(areaMinutes,100020);
  assert.equal(reliefMinutes,9660);
  assert.deepEqual(result.changes,[]);
  return {lunches:result.lunches.length,areaMinutes,reliefMinutes,assignments:result.assignments.length};
}
const checks=verify(structuredClone(seed.plan));
const bad=[
  d=>{delete d[0].areas.TETON;},
  d=>{d[0].shifts[0].lunch='08:45';},
  d=>{d[0].shifts[0].relief=d[0].shifts[0].id;},
  d=>{d[4].areas.HERPETARIUM[0].owner=index.get('Alijah Collins');},
  d=>{d[5].areas.CAT_COUNTRY.at(-1).owner=null;},
  d=>{d[0].areas.TETON[0].owner=index.get('Derrick Henderson');},
  d=>{d[0].areas.TETON.push({start:'17:01',owner:null});},
  d=>{d[0].areas.TETON[0].start='05:01';},
  d=>{d[0].areas.TETON.shift();},
  d=>{d[6].areas.TETON[0].start='00:01';},
  d=>{d[0].areas.TETON.unshift({...d[0].areas.TETON[0]});},
  d=>{d[0].areas.TETON[1].start='13:59';},
  d=>{d[0].areas.TETON[1].start='14:00.5';},
  d=>{d[0].shifts[0].relief=null;},
  d=>{d[0].shifts.pop();},
  d=>{d[0].shifts.push({...d[0].shifts[0]});},
];
const invalidFormat=new Map([
  [0,'The schedule has an unexpected format.'],[12,'Invalid assignment or time.'],[15,'Unknown or repeated employee.']
]);
for(const [i,mutate] of bad.entries()){
  const plan=structuredClone(seed.plan);
  mutate(plan.days);
  assert.notDeepEqual(plan,seed.plan);
  assert.throws(()=>verify(plan),invalidFormat.has(i)?{message:invalidFormat.get(i)}:{code:'ERR_ASSERTION'});
}
// A deliberate gap is different from the original, but still publishable.
const partial=structuredClone(seed.plan);
partial.days[0].areas.TETON[0].owner=null;
const review=reviewRegularWeek(seed,partial);
assert.deepEqual(review.issues,[]);
assert.deepEqual(review.gaps.map(g=>[g.date,g.area,g.start,g.end]),[['2027-03-08','TETON','05:00','14:00']]);
assert.equal(JSON.stringify(seed),original);
console.log(JSON.stringify({status:'PASS',...checks,changedPlansDetected:bad.length,publication:false}));
