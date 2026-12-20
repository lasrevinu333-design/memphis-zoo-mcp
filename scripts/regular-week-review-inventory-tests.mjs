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
 assert.equal(result.units.length,15);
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
