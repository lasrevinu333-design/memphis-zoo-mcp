import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {installStaticWeeklySha256HexAccelerator} from '../src/static-weekly-schedule-model.js';
import {rebuildRegularFrame,matchesRegularFrame,matchesRegularLunchRows} from '../src/regular-week-projection.js';
import {approvedManualManagerView} from '../src/approved-manual-manager-view.js';
installStaticWeeklySha256HexAccelerator(s=>createHash('sha256').update(s).digest('hex'));
// The PostgreSQL driver supplies the two original frames and a later week
// issued by a second manager. Never log the synthetic roster or work rows.
const rows=readFileSync(0,'utf8').split('\n').filter(line=>line.startsWith('MGR:')).map(l=>JSON.parse(l.slice(4)));
assert.equal(rows.length,3);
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
