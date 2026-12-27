import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkRollbackCases,fixtureState,checkRecordCases} from './fixtures/release-rollback-cases.mjs';
import {checkLedgerCases} from './fixtures/release-ledger-cases.mjs';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {prepareRegularWeekPlan,readRegularWeekPlan,compareRegularWeekLedger} from './regular-week-plan.mjs';
import {bindRegularWeekTransaction,bindSchedulerTransaction} from './scheduler-post438-transaction.mjs';
import {compileSchedulerPackage} from './scheduler-post438-package.mjs';
import {prepareSchedulerPlan} from './scheduler-post438-plan.mjs';
import {readCurrent437TetonPlan} from './current437-teton-forward-source.mjs';
import {ledgerMetadataDigest} from './backup-ledger-binding-v2.mjs';
import {reviewWeekBoundaries} from './regular-week-review-inventory.mjs';

const hash=value=>createHash('sha256').update(value).digest('hex');
const raw=file=>readFileSync(new URL('../'+file,import.meta.url));
const row=u=>({version:u.version,name:u.file.slice(15,-4),statement_sha256:[hash(u.sql)]});
const source=prepareSchedulerPlan(compileSchedulerPackage());
const previous=JSON.parse(source);
const before=[...JSON.parse(raw('release/production-backup-source-extension-v2.ledger437.active.json')).ledger,
  row(readCurrent437TetonPlan().pending[0]),...previous.pending.map(row)];
const reviewed=reviewWeekBoundaries();
const bytes=prepareRegularWeekPlan(),plan=readRegularWeekPlan(bytes);
const bound=await bindRegularWeekTransaction(bytes);

test('separate ordered proposal extends the exact reviewed 462 rows and no rollback inputs',()=>{
  assert.equal(plan.source_ledger_count,462);
  assert.equal(plan.source_ledger_sha256,ledgerMetadataDigest(before));
  assert.equal(plan.predecessorSha256,hash(source));
  assert.equal(plan.expected_target_ledger_count,482);
  assert.equal(plan.expected_target_ledger_sha256,ledgerMetadataDigest([...before,...plan.pending.map(row)]));
  assert.equal(plan.executionAuthorized,false);
  assert.equal(plan.production_mutation_authorized,false);
  assert.equal(plan.recovery.selected,false);
  assert.equal(plan.recovery.recoveryQualified,false);
  assert.equal(plan.preservation.tables.length,7);
  assert.equal(plan.pending.length,20);
  assert.deepEqual(plan.pending.map(u=>u.source),reviewed.steps.map(s=>'proposals/'+s.file));
  assert.deepEqual(plan.excluded,reviewed.excluded.map(s=>'proposals/'+s.file));
  for(const [i,u] of plan.pending.entries()){
    assert.ok(u.version>(i?plan.pending[i-1].version:previous.expected_target_ledger_head));
    assert.equal(raw(u.source).toString(),u.sql);
    assert.equal(u.sha256,hash(u.sql));
    assert.equal(hash(u.body),reviewed.steps[i].bodySha256);
    assert.equal(u.statementCount,reviewed.steps[i].statementCount);
    assert.deepEqual(u.restore.map(r=>r.key),reviewed.steps[i].restore);
  }
});
test('incomplete, altered, activated and cross-stage plans fail before any owner access',async()=>{
  assert.throws(()=>bindSchedulerTransaction(bytes),/mismatch/);
  await assert.rejects(bindRegularWeekTransaction(source),/mismatch/);
  for(const change of [
    p=>p.pending.pop(),p=>p.pending.reverse(),p=>p.executionAuthorized=true,
    p=>p.pending[0].version=p.pending[1].version,p=>p.pending[0].sql+=' ',
    p=>p.pending[1].body+=' ',p=>p.pending[5].restore.pop(),p=>p.recovery.selected=true,
    p=>p.preservation.tables.pop(),p=>p.source_ledger_sha256=previous.source_ledger_sha256,
  ]){
    const altered=JSON.parse(bytes);change(altered);
    assert.throws(()=>readRegularWeekPlan(Buffer.from(JSON.stringify(altered)+'\n')),/mismatch/);
  }
});

const locks=['memphis-zoo-release-migration-plan','memphis-zoo-application-mutation-admission',
  'memphis-zoo-application-mutation-fence','memphis-static-weekly-authority'];
const initial={lock_timeout:'11s',statement_timeout:'120s',search_path:'"test,prior", public'};
function fixture(fault){
  const settings={...initial},log=[],rows=structuredClone(before);
  let step=0;
  const owner={
    async acquireSessionLock(key){log.push(key);return true;},
    async releaseSessionLock(key){log.push('release '+key);return true;},
    async beginSerializable(){assert.deepEqual(log,locks);log.push('begin');},
    async context(){return {backend:99,transaction:'112',currentRole:'postgres',
      sessionRole:fault==='role'&&step===20?'changed':'postgres',isolation:'serializable'};},
    async ledger(){return fault==='stale'?rows.slice(0,-1):rows;},
    async checkDeferredConstraints(){return true;},
    async scheduleRecords(){return fixtureState(rows.length);},
    async settings(stmt){assert.equal(stmt,previous.transaction.captureSettings);return {...settings};},
    async body(body){
      const u=plan.pending[step],unit=reviewed.steps[step++];
      assert.equal(hash(body),unit.bodySha256);assert.deepEqual(settings,initial);
      Object.assign(settings,unit.settings);
      if(step===20&&fault==='last')throw Error('late failure');
      return u.statementCount;
    },
    async restore(sql,value){
      const key=plan.pending[step-1].restore.find(r=>r.sql===sql).key;
      assert.equal(value,initial[key]);
      if(!(fault==='drift'&&step===6&&key==='search_path'))settings[key]=value;
      return value;
    },
    async append(entry){
      assert.deepEqual(settings,initial);
      const u=plan.pending[step-1];
      assert.deepEqual(entry,{version:u.version,name:u.file.slice(15,-4),statements:[raw(u.source).toString()]});
      rows.push(row(u));
      if(fault==='wrongRow'&&step===20)rows.at(-1).name='wrong';
      return 1;
    },
    async rollbackSession(id){
      assert.equal(id,'112');
      return {backend:99,currentRole:'postgres',sessionRole:'postgres',outcome:'ROLLED_BACK'};
    },
    async rollback(){log.push('rollback');rows.splice(before.length);Object.assign(settings,initial);if(fault==='lost')throw Error('rollback unknown');},
    async discard(){log.push('discard');}
  };
  return {owner,log,rows,get step(){return step;}};
}
test('the 20 changes stay in one transaction with all 54 settings restored and no commit',async()=>{
  const f=fixture();
  const result=await bound.checkIsolated(f.owner);
  assert.equal(result.result,'ROLLED_BACK');assert.equal(result.executionAuthorized,false);
  assert.equal(result.units,20);assert.equal(result.restored,54);
  assert.deepEqual(f.log,[...locks,'begin','rollback',...locks.toReversed().map(k=>'release '+k)]);
  assert.deepEqual(f.rows,before);
});
test('reject the wrong predecessor, inherited search path, late failure, role change and wrong final ledger',async()=>{
  for(const [fault,at,reason] of [['stale',0,/migration count/],['drift',6,/Settings changed/],
    ['last',20,/late failure/],['role',20,/role required/],['wrongRow',20,/migration metadata/]]){
    const f=fixture(fault);
    await assert.rejects(bound.checkIsolated(f.owner),reason);
    assert.equal(f.step,at);assert.deepEqual(f.rows,before);assert.equal(f.log[5],'rollback');
  }
  const f=fixture('lost');await assert.rejects(bound.checkIsolated(f.owner),/rollback unknown/);
  assert.equal(f.log.at(-1),'discard');
});

test('operating notes track the release order, rollback exclusions and transaction totals',()=>{
  const notes=raw('docs/regular-week-review.md').toString();
  const sources=[...notes.matchAll(/^\| ([a-z-]+\.review\.sql) \|/gm)].map(m=>'proposals/'+m[1]);
  assert.deepEqual(sources,[...plan.pending.map(u=>u.source),...plan.excluded]);
  const sum=field=>plan.pending.reduce((n,u)=>n+field(u),0);
  const text=notes.replace(/\s+/g,' ');
  assert.ok(text.includes('the '+sources.length+' sources'));
  assert.ok(text.includes(plan.pending.length+' ordered proposals'));
  assert.ok(text.includes(sum(u=>u.statementCount)+' statements and '+sum(u=>u.restore.length)+' local settings'));
});

const after=[...before,...plan.pending.map(row)];
const binding=u=>({ledger_version:u.version,ledger_name:u.file.slice(15,-4),statement_index:0,
  source_location:'retained_installed',source_file:u.file,sql_sha256:hash(u.sql)});
const earlier=[...JSON.parse(raw('release/production-backup-source-extension-v2.ledger437.active.json')).source_bindings,
  binding(readCurrent437TetonPlan().pending[0]),...previous.pending.map(binding)];
const later=[...earlier,...plan.pending.map(binding)];
test('a later read must match one complete boundary, including ordered statement hashes',()=>{
  assert.deepEqual(compareRegularWeekLedger(bytes,before,earlier),{match:'SCHEDULER_METADATA',executionAuthorized:false});
  assert.deepEqual(compareRegularWeekLedger(bytes,after,later),{match:'TARGET_METADATA',executionAuthorized:false});
  for(let n=before.length+1;n<after.length;n++)
    assert.throws(()=>compareRegularWeekLedger(bytes,after.slice(0,n),later),/Unexpected ledger length/);
  for(const rows of [before.slice(0,-1),[...after,after.at(-1)]])
    assert.throws(()=>compareRegularWeekLedger(bytes,rows,rows.length===before.length?earlier:later),/Unexpected ledger length/);
  for(const rows of [before.toReversed(),after.with(-1,after.at(-2)),
    after.with(-1,{...after.at(-1),statement_sha256:[hash(plan.pending.at(-1).body)]})])
    assert.throws(()=>compareRegularWeekLedger(bytes,rows,rows.length===before.length?earlier:later),/ledger metadata mismatch/);
});
checkLedgerCases('Regular week',compareRegularWeekLedger,{bytes,before,after,earlier,later});

checkRollbackCases('Manager',bound,fixture);

checkRecordCases('Manager',bound,fixture);
