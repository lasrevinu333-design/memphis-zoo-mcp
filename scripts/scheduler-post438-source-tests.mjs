import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {inspectStep,reviewSchedulerSources,reviewSchedulerSequence} from './scheduler-post438-source-review.mjs';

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

const sequence=reviewSchedulerSequence();
const names=readdirSync(new URL('../supabase/migrations/',import.meta.url));

test('bind the actual forward predecessor without substituting the fresh-install list',()=>{
  const b=sequence.predecessor;
  assert.equal(b.head,'20261130160100');
  assert.equal(b.count,437);
  assert.equal(b.retainedFiles,207);
  assert.equal(b.retainedVersions,207);
  assert.equal(b.historyOnly,230);
  assert.equal(b.retainedVersions+b.historyOnly,b.count);
  assert.deepEqual(sequence.foundation,expected.foundation);
  assert.deepEqual(sequence.sequence.filter(s=>s.version).map(s=>[s.step,s.version]),[
    [2,'20261215193500'],[3,'20261216043848'],[4,'20261216052624'],[16,'20261216173500'],[17,'20261216175500']]);
  assert.equal(sequence.unversionedSteps.length,19);
  assert.deepEqual(sequence.unversionedSteps,steps.filter(s=>s.file.startsWith('proposals/')).map(s=>s.step));
  assert.equal(sequence.executionAuthorized,false);
  assert.equal(sequence.sqlExecuted,false);
  assert.equal(sequence.sourceCoverage,'FOUNDATION_ONLY');
  assert.deepEqual(reviewSchedulerSequence({listNames:()=>[...names].reverse()}),sequence);
  assert.ok(!JSON.stringify(sequence).includes('BEGIN;'));
});

test('preserve exact reviewed bodies, locks and settings across 24 transitions',()=>{
  assert.equal(sequence.requiredPriorAuthority,'memphis-static-weekly-authority');
  assert.deepEqual(sequence.tableSteps,[1]);
  assert.deepEqual(sequence.authoritySteps,[16,17,19,20,22]);
  assert.deepEqual(sequence.temporaryUntilTransactionEnd,steps[0].temporary);
  assert.equal(sequence.sequence.length,steps.length);
  // Distinct sentinel values catch resets to server defaults or a hard-coded baseline.
  const base={search_path:'original path',lock_timeout:'original lock',statement_timeout:'original limit'};
  const state={...base};
  for(const [i,unit] of sequence.sequence.entries()){
    const s=steps[i];
    assert.equal(unit.step,i+1);
    assert.equal(unit.source,s.file);
    assert.equal(unit.rawSha256,s.sha256);
    assert.equal(unit.bodySha256,s.bodySha256);
    assert.equal(unit.statementCount,s.statementCount);
    const saved=new Map(unit.saveLocal.map(name=>[name,state[name]]));
    assert.equal(saved.size,unit.saveLocal.length);
    for(const assignment of s.settings){
      assert.ok(saved.has(assignment.name));
      state[assignment.name]=assignment.value;
    }
    for(const key of unit.restoreLocal){
      assert.ok(saved.has(key));
      state[key]=saved.get(key);
      saved.delete(key);
    }
    assert.equal(saved.size,0);
    assert.deepEqual(state,base);
  }
});

test('unlisted, missing, duplicate, malformed and backfilled numbered inputs stop the sequence',()=>{
  const last='20261216175500_manual_reminder_service_date.sql';
  for(const changed of [names.filter(n=>n!==last),[...names,'20261217000000_extra.sql'],
    [...names,'20261216175500_duplicate.sql'],[...names,'20261214000000_gap.sql'],
    names.filter(n=>n!==names[0]),[...names,'20261111000009_backdated.sql'],[...names,'unexpected.SQL'],[...names,'20261216175500_name.sql\n']]){
    assert.throws(()=>reviewSchedulerSequence({listNames:()=>changed}),/migration|numbered inputs/i);
  }
});

test('a same-version rename is rejected at each numbered follow-on anchor',()=>{
  for(const unit of sequence.sequence.filter(unit=>unit.version)){
    const original=unit.source.slice('supabase/migrations/'.length);
    assert.ok(names.includes(original));
    const renamed=names.map(name=>name===original?unit.version+'_renamed.sql':name);
    assert.throws(()=>reviewSchedulerSequence({listNames:()=>renamed}),/Unexpected numbered inputs/);
  }
});

const releaseNames=folder=>readdirSync(new URL('../release/'+folder+'/',import.meta.url));
test('reject unlisted SQL in any release folder, even under a different name or version',()=>{
  for(const folder of ['pending-reviewed-sql','inspections-rollback-sql','installed-source']){
    const original=releaseNames(folder);
    const list=names=>()=>reviewSchedulerSequence({
      listReleaseNames:key=>key===folder?names:releaseNames(key),
    });
    assert.deepEqual(list([...original].reverse())(),sequence);
    const first=original.find(n=>n.endsWith('.sql'));
    for(const extra of ['20261223000000_dated_fallback_copy.sql','20261223000001_proposed_extra.SQL',
      'unversioned.sql','20261215193500_standalone.sql.bak',first]){
      assert.throws(list([...original,extra]),/release SQL inventory/);
    }
    assert.throws(list(original.filter(n=>n!==first)),/release SQL inventory/);
    assert.throws(list(original.map(n=>n===first?'20261223000002_replaced.sql':n)),/release SQL inventory/);
  }
});

test('match each earlier review copy against the installed SQL without replaying it',()=>{
  let checked=0;
  for(const folder of ['pending-reviewed-sql','inspections-rollback-sql']){
    for(const file of releaseNames(folder)){
      if(file===sequence.foundation.source)continue;
      const path='release/'+folder+'/'+file;
      const changed=Buffer.concat([bytes(path),Buffer.from('\n')]);
      assert.throws(()=>reviewSchedulerSequence({readInput:f=>f===path?changed:bytes(f)}),
        /Earlier review copy differs/);
      checked++;
    }
  }
  assert.equal(checked,8);
  assert.deepEqual(reviewSchedulerSequence(),sequence);
});

test('reject drift in retained sources at the first and last binding and in the declaration',()=>{
  const file='release/production-backup-source-extension-v2.ledger437.active.json';
  const d=JSON.parse(bytes(file));
  for(const row of [d.source_bindings[0],d.source_bindings.at(-1)]){
    const victim='release/installed-source/'+row.source_file;
    assert.throws(()=>reviewSchedulerSequence({readInput:f=>f===victim?Buffer.from('different'):bytes(f)}),
      /Retained source mismatch/);
  }
  d.ledger[0].statement_sha256[0]='f'.repeat(64);
  assert.throws(()=>reviewSchedulerSequence({readInput:f=>f===file?Buffer.from(JSON.stringify(d)):bytes(f)}),
    /ledger digest changed/);
});

test('reject another inventory table or advisory key, lock class and key seed',()=>{
  for(const sql of ["LOCK TABLE public.some_table IN ACCESS EXCLUSIVE MODE;",
    "SELECT pg_advisory_xact_lock(hashtextextended('other',0));",
    "SELECT pg_advisory_lock(hashtextextended('memphis-static-weekly-authority',0));",
    "SELECT pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',1));"]){
    assert.throws(()=>inspectStep(Buffer.from(sql),false),/Unexpected .*lock/);
  }
});

test('a read failure at any step returns no partial sequence and never opens a later step',()=>{
  const cache=new Map();
  for(const stop of steps){
    const seen=[];
    const readInput=file=>{
      if(steps.some(s=>s.file===file))seen.push(file);
      if(file===stop.file)throw Error('source interruption');
      if(!cache.has(file))cache.set(file,bytes(file));
      return cache.get(file);
    };
    assert.throws(()=>reviewSchedulerSequence({readInput}),/source interruption/);
    assert.deepEqual(seen,steps.slice(0,stop.step).map(s=>s.file));
  }
});
