import assert from 'node:assert/strict';
import {readCurrentWeekSource} from '../src/accepted-seven-manual-week.js';
import {regularWeekSeed, reviewRegularWeek, replaceShift, dateForWeekday} from '../src/regular-week-model.mjs';
const {week}=readCurrentWeekSource(),start='2027-03-10';
const seed=regularWeekSeed(week,start),review=plan=>reviewRegularWeek(seed,plan);
const exact=review(structuredClone(seed.plan));
assert.deepEqual(exact.issues,[]);
assert.deepEqual(exact.gaps,[]);
assert.deepEqual(exact.counts,[6,6,5,4,5,5,4]);
assert.equal(exact.assignments.length,323);
assert.equal(exact.lunches.length,35);
assert.equal(exact.changes.length,0);
assert.equal(new Set(exact.assignments.map(a=>a.area)).size,23);
assert.equal(dateForWeekday(start,1),'2027-03-15');
assert.equal(dateForWeekday('2027-11-01',0),'2027-11-07');
assert.throws(()=>dateForWeekday('2027-02-29',0));
assert.equal(new Set(exact.assignments.map(a=>a.date)).size,7);
assert.equal(seed.groups.reduce((s,g)=>s+g.score,0),136);
const id=name=>seed.people.find(p=>p.name.startsWith(name)).id;
const copy=()=>structuredClone(seed.plan);
const changed=copy(),mon=changed.days[0],shift=mon.shifts.find(s=>s.id===id('Karen'));
replaceShift(mon,shift.id,{...shift,start:'05:15',lunch:'09:45'});
assert.ok(review(changed).changes.length>0);
assert.equal(review(changed).assignments.find(a=>a.area==='ZAMBEZI'&&a.weekday===1).start,'05:15');
assert.equal(review(changed).lunches.find(a=>a.owner===shift.id&&a.weekday===1).end,'10:45');
const thursday=copy(),thu=thursday.days[3];
const kathy=thu.shifts.find(s=>s.id===id('Kathy'));
kathy.relief=null;
const partial=review(thursday);
assert.deepEqual(partial.issues,[]);
assert.equal(partial.gaps.length,6);
assert.ok(partial.gaps.every(g=>g.date==='2027-03-11'&&g.start==='10:00'&&g.end==='11:00'));
const empty=copy();
empty.days[0].areas.TETON[0].owner=null;
assert.ok(review(empty).gaps.some(g=>g.area==='TETON'&&g.start==='05:00'&&g.end==='14:00'));
for(const edit of [
 d=>d.areas.HERPETARIUM[0].owner=id('Alijah'),
 d=>d.areas.AQUARIUM[0].owner=id('Tammy'),
 d=>d.areas.TETON[0].owner=id('Kathy'),
 d=>d.shifts[0].lunch='22:01',
 d=>d.shifts[0].relief=d.shifts[0].id,
 d=>d.areas.TETON[0].start='17:01',
 d=>d.shifts.push({...d.shifts[0]}),
 d=>d.areas.TETON[0].owner='fictitious',
 d=>delete d.areas.AQUARIUM
]){
 const plan=copy();edit(plan.days[3]);let rejected=false;
 try{rejected=review(plan).issues.length>0;}catch{rejected=true;}assert.ok(rejected,edit.toString());
}
for(const count of [1,2]){
 const hires=Array.from({length:count},(_,n)=>({employeeId:'10000000-0000-4000-8000-00000000000'+n,slotId:'20000000-0000-4000-8000-00000000000'+n,
  hireId:'30000000-0000-4000-8000-00000000000'+n,displayName:'Test hire '+n,effectiveStart:start}));
 const expanded=regularWeekSeed(week,start,hires);
 const plan=structuredClone(expanded.plan);
 for(const [n,hire] of hires.entries()){
  const d=plan.days[0],area=['AQUARIUM','EXPO'][n];
  d.shifts.push({id:hire.employeeId,start:'08:00',end:'17:00',lunch:'12:00',relief:id('Karen')});
  d.areas[area][0].owner=hire.employeeId;
 }
 const v=reviewRegularWeek(expanded,plan);
 assert.deepEqual(v.issues,[]);assert.equal(v.counts[0],6+count);assert.equal(v.lunches.length,35+count);
 assert.ok(hires.every(h=>v.assignments.some(x=>x.owner===h.employeeId)));
 assert.throws(()=>regularWeekSeed(week,start,[{...hires[0],effectiveStart:'2027-04-01'}]));
}
const late=copy(),early=late.days[0].shifts.find(s=>s.id===id('Tammy'));
replaceShift(late.days[0],early.id,{...early,start:'05:30'});
assert.ok(review(late).gaps.some(g=>g.date==='2027-03-15'&&g.area==='TETON'&&g.start==='05:00'&&g.end==='05:30'),
 'A later start must leave the original opening uncovered.');
for(const [person,area] of [['Karen','CHINA'],['Kathy','AQUARIUM']]){
 const plan=copy(),d=plan.days[1],s=d.shifts.find(s=>s.id===id(person));
 d.areas[area][0]={owner:s.id,start:s.start};
 assert.ok(review(plan).issues.some(i=>i.reason.includes(person+' cannot take')),person+' regular geography');
}
const off=copy(),vacant=off.days[3];
for(const s of [...vacant.shifts])replaceShift(vacant,s.id,null);
const emptyDay=review(off);
assert.equal(emptyDay.issues.length,0);
assert.equal(emptyDay.assignments.filter(a=>a.weekday===4).length,0);
assert.equal(emptyDay.gaps.filter(a=>a.weekday===4).length,23);
for(const g of emptyDay.gaps.filter(a=>a.weekday===4)){
 assert.equal(g.start,seed.plan.days[3].areas[g.area][0].start);
 assert.equal(g.end,seed.windows[3].end);
}
console.log('PASS accepted seven, editable shifts and relief, gaps, restrictions, DST, eight and nine real-identity fixtures');
