import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const source=readFileSync(new URL('../proposals/regular-week-calendar.review.sql',import.meta.url),'utf8');
import {reviewCalendarSegments} from './regular-week-calendar-review.mjs';
const {proposed:candidate,predecessor,successor,executionAuthorized}=reviewCalendarSegments();
test('the reviewed PG17 definition is recoverable byte for byte',()=>{
 const inverse=candidate.replace(/  IF \(SELECT count\(\*\)>0 AND bool_and\([\s\S]*?UNVERIFIED_SEGMENTS','date',d\);END IF;\n/,'');
 assert.equal(inverse.split('$function$')[1],source.split('$calendar$')[1]);
 assert.equal(createHash('sha256').update(inverse).digest('hex'),predecessor);
 assert.notEqual(successor,predecessor);
 assert.equal(executionAuthorized,false);
});
test('a current header with no segments must stop before lunch, CURRENT or extension',()=>{
 const loop=candidate.slice(candidate.indexOf('FOR i IN 0..least'),candidate.indexOf('lunch:=public.static_weekly_v8'));
 const check=loop.match(/IF \(SELECT ([^;]+?)\s+FROM public\.static_weekly_v6_read_schedule_segments\(d\) seg\) IS NOT TRUE\s+THEN RETURN result\|\|jsonb_build_object\('state','REVIEW','reason','UNVERIFIED_SEGMENTS','date',d\);END IF;/);
 assert.ok(check,'Missing current-day segment check');
 // Exercise the exact aggregate in isolation. SQLite supports these tuple
 // comparisons. This is not a PL/pgSQL installation or parser check.
 const db=new DatabaseSync(':memory:');
 try{
  db.aggregate('bool_and',{start:1,step:(a,v)=>a&&v});
  db.exec('CREATE TABLE rows(governed,projection_status,version_id,publication_id,projection_id,service_date,assigned_employee_id,status)');
  const read=db.prepare('SELECT ('+check[1]+") IS TRUE AS ready FROM rows seg CROSS JOIN (SELECT 'projection' AS projection_id,'version' AS version_id,'publication' AS publication_id,'2027-01-01' AS service_date,1 AS governed,'current' AS projection_status) day_state");
  const open=[1,'current','version','publication','projection','2027-01-01',null,'OPEN'];
  const insert=db.prepare('INSERT INTO rows VALUES(?,?,?,?,?,?,?,?)');
  assert.equal(read.get().ready,0);
  insert.run(...open);assert.equal(read.get().ready,1);
  for(const [key,value] of [0,'stale_staffing_change','old',null,'other','2026-12-31'].entries()){
   insert.run(...open.with(key,value));assert.equal(read.get().ready,0);
   db.exec('DELETE FROM rows WHERE rowid>1');
  }
  insert.run(...open.with(6,'worker').with(7,'ASSIGNED'));assert.equal(read.get().ready,1);
 }finally{db.close();}
});
