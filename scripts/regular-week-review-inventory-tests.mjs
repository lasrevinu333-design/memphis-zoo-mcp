import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {reviewWeekInputs} from './regular-week-review-inventory.mjs';

const folder=new URL('../proposals/',import.meta.url);
const names=readdirSync(folder);
const read=file=>readFileSync(new URL(file,folder));

test('keep the separate proposal outside the 24-unit plan and deployments',()=>{
 const result=reviewWeekInputs();
 assert.equal(result.predecessor.prospectiveEntries,24);
 assert.equal(result.predecessor.expectedLedgerCount,462);
 assert.equal(result.executionAuthorized,false);
 assert.equal(result.installedState,'UNVERIFIED');
 assert.equal(result.units.length,22);
 assert.deepEqual(result.units[18].requires,['regular-week-initial-calendar.review.sql',
  'regular-week-absence-accept.review.sql','regular-week-coverall.review.sql']);
 assert.deepEqual(result.units[19].requires,['regular-week-roster.review.sql']);
 assert.equal(result.units[19].file,'regular-week-employee-day.review.sql');
 assert.equal(result.units[18].file,'regular-week-roster.review.sql');
 assert.deepEqual(result.units.find(u=>u.file==='regular-week-initial-calendar.review.sql').requires,
  ['regular-week-issuance.review.sql']);
 assert.deepEqual(result.units.find(u=>u.file==='regular-week-issuance.review.sql').requires,
  ['regular-week-calendar.review.sql']);
 assert.deepEqual(result.units.find(u=>u.file==='regular-week-calendar.review.sql').requires,
  ['regular-week-manager-repeat.review.sql']);
 assert.deepEqual(result.units.find(u=>u.file==='regular-week-manager-repeat.review.sql').requires,
  ['regular-week-manager-publication.review.sql']);
 assert.deepEqual(result.units.find(u=>u.file==='regular-week-manager-publication.review.sql').requires,
  ['regular-week-coverall.review.sql']);
 assert.deepEqual(result.units.find(u=>u.file==='regular-week-coverall.review.sql').requires,
  ['regular-week-absence-accept.review.sql']);
 assert.deepEqual(result.units.find(u=>u.file==='regular-week-absence-accept.review.sql').requires,
  ['regular-week-absence-stage.review.sql']);
 assert.deepEqual(result.units.find(u=>u.file==='regular-week-absence-stage.review.sql').requires,
  ['regular-week-absence-pair.review.sql']);
 assert.deepEqual(result.units.find(u=>u.file==='regular-week-absence-pair.review.sql').requires,
  ['regular-week-absence-basis.review.sql','regular-week-lunch.review.sql']);
 assert.deepEqual(result.units.find(u=>u.file==='regular-week-absence-basis.review.sql').requires,
  ['regular-week-continuation.review.sql']);
 assert.deepEqual(result.units.filter(u=>u.rollbackOnly).map(u=>u.file),[
  'recurring-current-roster.review.sql','regular-week-lunch-interval.review.sql']);
 assert.equal(result.additionalTables.length,6);
 assert.ok(result.units.every(u=>!u.selected&&u.version===null));
 assert.ok(!JSON.stringify(result).includes('CREATE '));
});
test('reject drift, missing and unclassified sources without executing SQL',()=>{
 assert.throws(()=>reviewWeekInputs([...names,'regular-week-other.review.sql'],read),/membership/);
 for(const {file} of reviewWeekInputs().units){
  assert.throws(()=>reviewWeekInputs(names.filter(n=>n!==file),read),/membership/);
  assert.throws(()=>reviewWeekInputs(names,f=>f===file?Buffer.concat([read(f),Buffer.from(' ')]):read(f)),/source changed/);
 }
 assert.throws(()=>reviewWeekInputs(names,f=>f==='regular-week-lunch-interval.review.sql'
  ?Buffer.from(read(f).toString().replace('ROLLBACK;','COMMIT;')):read(f)),/source changed/);
});

test('reserve Manager week proposal names even for case variants, drafts and stale copies',()=>{
 for(const name of ['regular-week-extra.review.SQL','Regular-week-extra.review.sql','regular-week-extra.review.sql.bak',
  'regular-week-publication.review.sql ','regular-manager-hires.review.sql~','recurring-current-roster.review.SQL',
  'regular-week-other','regular_week_new.sql','REGULAR-week-future.SQL','regular-week-new\n.review.sql']){
  assert.throws(()=>reviewWeekInputs([...names,name],read),/membership/,name);
 }
 assert.deepEqual(reviewWeekInputs([...names,'other-project.sql'],read),reviewWeekInputs());
});

test('report the ordered statements and local settings without selecting either rollback check',async()=>{
 const {reviewWeekBoundaries}=await import('./regular-week-review-inventory.mjs');
 const inventory=reviewWeekInputs(),result=reviewWeekBoundaries();
 assert.equal(result.executionAuthorized,false);
 assert.equal(result.installedState,'UNVERIFIED');
 assert.equal(result.recoveryBound,false);
 assert.deepEqual(result.predecessor,inventory.predecessor);
 assert.deepEqual(result.excluded,inventory.units.filter(u=>u.rollbackOnly));
 assert.deepEqual(result.steps.map(s=>s.file),inventory.units.filter(u=>!u.rollbackOnly).map(u=>u.file));
 assert.deepEqual(result.steps.map(s=>s.statementCount),[23,20,5,6,8,4,13,20,9,5,6,14,7,4,4,6,8,10,4,4]);
 assert.equal(result.restorations,54);
 assert.equal(result.statements,180);
 assert.deepEqual(result.inheritedIfFlattened,[{step:7,setting:'search_path',fromStep:6}]);
 for(const [i,s] of result.steps.entries()){
  const input=inventory.units[i];
  assert.equal(s.step,i+1);
  assert.equal(s.sha256,input.sha256);
  assert.equal(s.version,null);
  assert.equal(s.selected,false);
  assert.deepEqual(s.requires,input.requires);
  assert.match(s.bodySha256,/^[0-9a-f]{64}$/);
  const expected={lock_timeout:'5s',statement_timeout:i===4?'40s':'30s'};
  if(i===5||i>=7)expected.search_path='pg_catalog,public';
  assert.deepEqual(s.settings,expected);
  assert.deepEqual(s.restore,Object.keys(expected).reverse());
 }
 assert.ok(!/CREATE |ALTER TABLE|BEGIN;|COMMIT;|ROLLBACK;/i.test(JSON.stringify(result)));
 assert.throws(()=>reviewWeekBoundaries({}),/arguments/);
});
