import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {inspectStep,reviewSchedulerSources} from './scheduler-post438-source-review.mjs';

const bytes = file=>readFileSync(new URL('../'+file,import.meta.url));
const expected=reviewSchedulerSources();
const {steps}=expected;

test('distinguish the exact foundation from all later reviewed inputs',()=>{
  assert.equal(expected.foundation.target,'20261214131300');
  assert.equal(expected.sourceCoverage,'FOUNDATION_ONLY');
  assert.deepEqual(expected.excludedFromFoundation,Array.from({length:24},(_,i)=>i+1));
  assert.deepEqual(steps.filter(s=>!s.wrapped).map(s=>s.step),[2,16,17]);
  assert.equal(steps.reduce((n,x)=>n+x.statementCount,0),141);
  assert.equal(steps[0].temporary.length,5);
  assert.deepEqual(steps.filter(s=>s.locks.length).map(s=>s.step),[1,16,17,19,20,22]);
  assert.equal(expected.settingsInheritedIfFlattened.length,30);
  assert.deepEqual(expected.settingsInheritedIfFlattened.filter(s=>s.setting==='search_path').map(s=>s.step),[21,22,23,24]);
  assert.equal(expected.sqlExecuted,false);
});

test('every missing file and every changed file invalidates the ordered inputs',()=>{
  const data=new Map(steps.map(s=>[s.file,bytes(s.file)]));
  for (const {file} of steps){
    assert.throws(()=>reviewSchedulerSources(f=>{
      if(f===file)throw Error('missing '+f);
      return data.get(f);
    }),e=>e.message==='missing '+file);
    assert.throws(()=>reviewSchedulerSources(f=>f===file?Buffer.concat([data.get(f),Buffer.from(' ')]):data.get(f)),
      /Reviewed bytes required/);
  }
});

test('each body independently matches its full file without the outer delimiters',()=>{
  for(const {file,bodySha256,wrapped} of steps){
    const sql=bytes(file).toString('utf8');
    const body=wrapped?sql.replace(/^[\s\S]*?^\s*BEGIN\s*;/im,'').replace(/^COMMIT\s*;\s*$/im,''):sql;
    assert.equal(createHash('sha256').update(body).digest('hex'),bodySha256,file);
  }
});

test('keep procedural bodies, comment text, quoted strings and temporary table clauses',()=>{
  const inside="\n/* outer /* COMMIT; */ end */ DO $proc$ BEGIN PERFORM 'ROLLBACK;'; END $proc$;\n"+
    "CREATE TEMP TABLE prior_work ON COMMIT DROP AS SELECT 'COMMIT;';\n-- COMMIT;\n";
  const framed=inspectStep(Buffer.from('-- original\nBEGIN;'+inside+'COMMIT;\n'),true);
  assert.deepEqual(framed,inspectStep(Buffer.from(inside),false));
  assert.equal(framed.statementCount,2);
  assert.deepEqual(framed.temporary,['prior_work']);
});

test('reject nested transaction control, unbounded settings and incomplete SQL',()=>{
  for (const clause of ['BEGIN;','SAVEPOINT x;','COMMIT;','ROLLBACK;','END;','START TRANSACTION;',
    'SET statement_timeout=0;','SET LOCAL other_setting=1;', 'CREATE TEMP TABLE x (i int);','DO $bad$BEGIN;']){
    assert.throws(()=>inspectStep(Buffer.from('BEGIN; SELECT 1; '+clause+' COMMIT;'),true),clause);
  }
  for (const wrong of ['BEGIN; SELECT 1;', 'SELECT 1; COMMIT;', 'BEGIN; COMMIT;', 'BEGIN TRANSACTION; SELECT 1; COMMIT;'])
    assert.throws(()=>inspectStep(Buffer.from(wrong),true),wrong);
});
