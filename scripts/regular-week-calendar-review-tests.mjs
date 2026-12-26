import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const source=readFileSync(new URL('../proposals/regular-week-calendar.review.sql',import.meta.url),'utf8');
import {reviewCalendarSegments} from './regular-week-calendar-review.mjs';
const {proposed:candidate,predecessor,successor,executionAuthorized}=reviewCalendarSegments();
test('the reviewed PG17 definition is recoverable byte for byte',()=>{
 const inverse=candidate.replace(/  BEGIN\n  IF \(SELECT count\(\*\)>0 AND bool_and\([\s\S]*?UNVERIFIED_SEGMENTS','date',d\);END IF;\n  EXCEPTION WHEN SQLSTATE 'ZWS07' THEN [^\n]+\n  END;\n/,'');
 assert.equal(inverse.split('$function$')[1],source.split('$calendar$')[1]);
 assert.equal(createHash('sha256').update(inverse).digest('hex'),predecessor);
 assert.notEqual(successor,predecessor);
 assert.equal(executionAuthorized,false);
});
test('a current header needs every effective occurrence once, including genuine UNCOVERED work',()=>{
 const loop=candidate.slice(candidate.indexOf('FOR i IN 0..least'),candidate.indexOf('lunch:=public.static_weekly_v8'));
 const check=loop.match(/IF \(SELECT ([^;]+?)\) IS NOT TRUE\s+THEN RETURN result\|\|jsonb_build_object\('state','REVIEW','reason','UNVERIFIED_SEGMENTS','date',d\);END IF;/);
 assert.ok(check,'Missing current-day segment check');
 // Execute the emitted predicate, substituting the two input relations only.
 const sql=check[1].replace('public.static_weekly_v6_read_schedule_segments(d)','rows')
   .replaceAll('public.weekly_schedule_occurrences','stored');
 const db=new DatabaseSync(':memory:');
 try{
  db.aggregate('bool_and',{start:1,step:(a,v)=>a&&v});
  db.exec(`CREATE TABLE rows(governed,projection_status,version_id,publication_id,projection_id,service_date,
    assigned_employee_id,status,segment_id);
   CREATE TABLE stored(occurrence_id PRIMARY KEY,projection_id,service_date,publication_id,version_id,state,owner_person_id_snapshot);
   INSERT INTO stored VALUES ('old','replaced','2027-01-01','publication','version','created','former'),
    ('next','projection','2027-01-02','publication','version','open',null),
    ('retired','projection','2027-01-01','publication','version','cancelled',null)`);
  const read=db.prepare(`SELECT (SELECT ${sql}) IS TRUE AS ready FROM (SELECT 'projection' AS projection_id,'version' AS version_id,
    'publication' AS publication_id,'2027-01-01' AS service_date,1 AS governed,'current' AS projection_status) day_state`);
  const open=[1,'current','version','publication','projection','2027-01-01',null,'OPEN','id0'];
  const insert=db.prepare('INSERT INTO rows VALUES(?,?,?,?,?,?,?,?,?)');
  const save=db.prepare('INSERT INTO stored VALUES(?,?,?,?,?,?,?)');
  const ready=(expected,label)=>assert.equal(read.get().ready,expected,label);
  ready(0,'no records');
  for(let i=0;i<92;i++)save.run('id'+i,'projection','2027-01-01','publication','version','open',null);
  ready(0,'blank reader');
  for(let i=0;i<91;i++)insert.run(...open.with(8,'id'+i));
  ready(0,'91 of 92');
  for(const other of ['id0','old','next','retired','absent',null]){
   insert.run(...open.with(8,other));ready(0,'same count substitution '+other);
   db.exec('DELETE FROM rows WHERE rowid=92');
  }
  for(const [key,value] of [0,'stale_staffing_change','old',null,'other','2026-12-31','worker','ASSIGNED'].entries()){
   insert.run(...open.with(8,'id91').with(key,value));ready(0,'wrong binding or owner '+key);
   db.exec('DELETE FROM rows WHERE rowid=92');
  }
  insert.run(...open.with(8,'id91'));ready(1,'all 92 rows truly open');
  insert.run(...open);ready(0,'extra duplicate');db.exec('DELETE FROM rows WHERE rowid=93');
  db.exec("UPDATE stored SET state='created',owner_person_id_snapshot='worker' WHERE occurrence_id='id0'");
  ready(0,'reader falsely declares assigned duty open');
  db.exec("UPDATE rows SET status='ASSIGNED',assigned_employee_id='worker' WHERE segment_id='id0'");
  ready(1,'dated correction');
  db.exec("UPDATE rows SET assigned_employee_id='different' WHERE segment_id='id0'");
  ready(0,'wrong employee');
  db.exec("UPDATE rows SET assigned_employee_id=null WHERE segment_id='id0'; UPDATE stored SET owner_person_id_snapshot=null WHERE occurrence_id='id0'");
  ready(1,'nonemployee assigned capacity');
  db.exec("UPDATE rows SET status='REVIEW' WHERE segment_id='id0'; UPDATE stored SET state='review' WHERE occurrence_id='id0'");
  ready(1,'review retained');
 }finally{db.close();}
});

test('every live segment consumer sees one validated set before owner or area filtering',async()=>{
 const {reviewSegmentReader}=await import('./regular-week-calendar-review.mjs');
 const {original,proposed,predecessorBody,successorBody,executionAuthorized}=reviewSegmentReader();
 assert.equal(executionAuthorized,false);
 assert.equal(predecessorBody,'99a8267b0ea653bfb475734a6730a8478b90840441a3ef956ec4abc1ba7c5aa7');
 assert.equal(createHash('sha256').update(original).digest('hex'),predecessorBody);
 assert.equal(createHash('sha256').update(proposed.split('$body$')[1]).digest('hex'),successorBody);
 assert.match(proposed,/rows:=public\.custodial_dated_rows\('segments',p_service_date\);\s+IF rows IS NULL THEN/);
 assert.match(proposed,/p_service_date<public\.sch_service_date\(now\(\)\) THEN\s+return query select \* from public\.static_weekly_v6_read_schedule_segments_dated_base/);
 assert.match(proposed,/ERRCODE='ZWS07'[\s\S]*return query select \* from jsonb_to_recordset\(rows\)/);
 assert.doesNotMatch(proposed,/\b(grant|revoke|insert|delete|update)\b/i);
 const sql=proposed.match(/OR \((SELECT count\(\*\)>0[^;]+)\) IS NOT TRUE THEN/)[1]
  .replace(/jsonb_to_recordset\(rows\) as seg\([^)]+\)/,'rows seg').replaceAll('public.weekly_schedule_occurrences','stored');
 const db=new DatabaseSync(':memory:');
 try{
  db.aggregate('bool_and',{start:1,step:(a,v)=>a&&v});
  db.function('to_char',(time,mask)=>{assert.equal(mask,'HH24:MI:SS');return time;});
  db.exec(`CREATE TABLE day_state(governed,projection_status,version_id,publication_id,projection_id,service_date);
   INSERT INTO day_state VALUES(1,'current','v','p','x','2027-01-16');
   CREATE TABLE stored(occurrence_id PRIMARY KEY,projection_id,service_date,publication_id,version_id,state,owner_person_id_snapshot,
    owner_kind,location_code_snapshot,coverage_start,coverage_end);
   INSERT INTO stored VALUES ('a','x','2027-01-16','p','v','open',null,null,'AQUARIUM','09:00:00','11:30:00'),
    ('b','x','2027-01-16','p','v','created','worker','EMPLOYEE','AQUARIUM','11:30:00','15:00:00'),
    ('c','x','2027-01-16','p','v','open',null,null,'AQUARIUM','15:00:00','15:30:00');
   CREATE TABLE rows AS SELECT d.*,o.occurrence_id AS segment_id,o.owner_person_id_snapshot AS assigned_employee_id,
    CASE WHEN state='created' THEN 'ASSIGNED' ELSE 'OPEN' END AS status,coalesce(o.owner_kind,'OPEN') AS owner_type,
    location_code_snapshot AS group_code,coverage_start,coverage_end FROM day_state d CROSS JOIN stored o`);
  const ready=db.prepare('SELECT ('+sql+') IS TRUE AS ready FROM day_state');
  assert.equal(ready.get().ready,1);
  for(const change of ["DELETE FROM rows","DELETE FROM rows WHERE segment_id='b'",
    "UPDATE rows SET segment_id='a' WHERE segment_id='c'","UPDATE rows SET group_code='OTHER'",
    "UPDATE rows SET coverage_end='12:00:00'","UPDATE rows SET owner_type='COVERALL'",
    "UPDATE rows SET status='OPEN',owner_type='OPEN',assigned_employee_id=null","UPDATE rows SET projection_id='previous'"]){
   db.exec('BEGIN;'+change);assert.equal(ready.get().ready,0,change);db.exec('ROLLBACK');
  }
 }finally{db.close();}
});
