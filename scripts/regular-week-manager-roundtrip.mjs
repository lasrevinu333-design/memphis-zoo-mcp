import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {installStaticWeeklySha256HexAccelerator} from '../src/static-weekly-schedule-model.js';
import {rebuildRegularFrame,matchesRegularFrame,matchesRegularLunchRows} from '../src/regular-week-projection.js';
import {approvedManualManagerView} from '../src/approved-manual-manager-view.js';
installStaticWeeklySha256HexAccelerator(s=>createHash('sha256').update(s).digest('hex'));
// The driver supplies two original weeks and one or three later weeks.
// Never log the synthetic roster or work rows.
const series=process.argv.length===3 && process.argv[2]==='--series';
assert.ok(process.argv.length===2||series);
const rows=readFileSync(0,'utf8').split('\n').filter(line=>line.startsWith(series?'RW5:':'MGR:')).map(l=>JSON.parse(l.slice(4)));
assert.equal(rows.length,series?5:3);
// Compare against the reviewed week. A larger interval can contain every
// open row while incorrectly marking an employee's next assignment uncovered.
function expectedGaps(body,source,start){
 const names=new Map(source.version.assignments.map(a=>[a.locationCodeSnapshot,a.locationNameSnapshot]));
 const delta=Date.parse(start)-Date.parse(body.request.effectiveStart);
 const gaps=[];
 for(const row of [...body.openings,...body.coverage].filter(r=>r.kind==='uncovered')
  .sort((a,b)=>a.area.localeCompare(b.area)||a.date.localeCompare(b.date)||a.start.localeCompare(b.start))){
  const serviceDate=new Date(Date.parse(row.date)+delta).toISOString().slice(0,10);
  const area=names.get(row.area),prior=gaps.at(-1);
  assert.ok(area&&row.owner===null&&row.start<row.end);
  if(prior?.serviceDate===serviceDate&&prior.area===area&&prior.end===row.start)prior.end=row.end;
  else gaps.push({serviceDate,area,start:row.start,end:row.end});
 }
 return gaps.sort((a,b)=>a.serviceDate.localeCompare(b.serviceDate)||a.start.localeCompare(b.start)
  ||a.area.localeCompare(b.area)||a.end.localeCompare(b.end));
}
let count=0,gaps=0,loans=0,previous=null;
for(const {projection:p,lunch,source,body} of rows){
 const frame=rebuildRegularFrame(body,source,p.week_start);
 assert.equal(p.week_start,previous?new Date(Date.parse(previous)+86400000).toISOString().slice(0,10):source.serviceDate);
 assert.equal(p.publication_id,rows[0].projection.publication_id);
 assert.equal(p.version_id,rows[0].projection.version_id);
 previous=p.week_end;
 assert.ok(matchesRegularFrame(p,frame));
 assert.ok(lunch.length===7&&lunch.every(l=>l.document_identity===frame.lunchDocument.document_identity&&l.projection_id===p.projection_id));
 for(const [i,doc] of lunch.entries()){
  const day=new Date(Date.parse(p.week_start)+i*86400000).toISOString().slice(0,10);
  assert.equal(doc.service_date,day);
  assert.equal(doc.persistence_status,'PERSISTED');
  assert.ok(matchesRegularLunchRows(doc,frame.lunchDocument,day));
 }
 const view=approvedManualManagerView({source,snapshot:{projection_status:'current',current_publication:{publication_id:p.publication_id},
  latest_projection:p,week_start:p.week_start},lunchDocument:{...lunch[0],loans:lunch.flatMap(l=>l.loans),responsibilities:lunch.flatMap(l=>l.responsibilities)},
  projectionAvailability:frame.envelope.authority.projectionAvailability});
 assert.equal(view.days.length,7);
 assert.deepEqual(view.uncoveredWindows??[],expectedGaps(body,source,p.week_start));
 let checked=0;
 for(const row of p.assignments){
  const name=row.work_snapshot.locationNameSnapshot,code=row.work_snapshot.locationCodeSnapshot,w=row.work_snapshot.window;
  const day=view.days.find(d=>d.serviceDate===row.service_date);
  if(row.status==='open'){
   assert.ok(view.uncoveredWindows.some(g=>g.serviceDate===row.service_date&&g.area===name&&g.start<=w.start&&g.end>=w.end));
  }else{
   const periods=day.phases.filter(f=>f.start<w.end&&f.end>w.start);
   assert.ok(periods.length&&periods[0].start<=w.start&&periods.at(-1).end>=w.end);
   for(const f of periods){
    const owners=f.owners.filter(o=>o.groups.includes(code));
    assert.equal(owners.length,1);
    assert.equal(owners[0].personId,row.owner_person_id);
    assert.equal(owners[0].lunchGroups.includes(code),row.explanation.kind==='relief');
   }
  }
  checked++;
 }
 count+=checked;
 gaps+=(view.uncoveredWindows||[]).length;
 loans+=lunch.flatMap(l=>l.loans).length;
}
console.log('PASS Manager readback',JSON.stringify({weeks:rows.length,intervals:count,gaps,loans}));
