import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {reviewSchedulerSequence, reviewSchedulerSources} from './scheduler-post438-source-review.mjs';
import {compileSchedulerPackage, verifySchedulerPackage, saveSchedulerPackage} from './scheduler-post438-package.mjs';

const sequence=reviewSchedulerSequence();
const review=reviewSchedulerSources();
const read=path=>readFileSync(new URL('../'+path,import.meta.url));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const bytes=compileSchedulerPackage();
const candidate=JSON.parse(bytes);

test('a separate 24-step package is reproducible and does not widen the original release',()=>{
  const receipt=verifySchedulerPackage(bytes);
  assert.equal(receipt.sha256,hash(bytes));
  assert.equal(receipt.executionAuthorized,false);
  assert.equal(receipt.format,'custodial.scheduler.post438.source.v1');
  assert.equal(receipt.steps,24);
  assert.equal(receipt.restorations,23);
  assert.deepEqual(receipt.unversionedSteps,sequence.unversionedSteps);
  assert.equal(candidate.requiredFoundation.count,438);
  assert.equal(candidate.requiredFoundation.plan,sequence.foundation.plan);
  assert.equal(candidate.requiredFoundation.backupRun,'49631473940');
  assert.equal(candidate.sequenceSha256,sequence.sequenceSha256);
  assert.equal(candidate.executionAuthorized,false);
  assert.equal(candidate.transaction.authorityBeforeBegin,sequence.requiredPriorAuthority);
  assert.deepEqual(candidate.transaction.temporaryUntilEnd,sequence.temporaryUntilTransactionEnd);
  assert.equal(candidate.transaction.ledgerWithinTransaction,true);
  assert.equal(candidate.units.length,24);
  assert.equal(review.sourceCoverage,'FOUNDATION_ONLY');
  assert.equal(candidate.units.filter(u=>u.version!==null).length,5);
  assert.ok(compileSchedulerPackage().equals(bytes));
});

test('each packaged body has exactly its original boundaries and reconstructs the full source',()=>{
  let count=0;
  for(const [i,u] of candidate.units.entries()){
    const s=sequence.sequence[i],original=read(s.source);
    assert.equal(u.step,i+1);
    assert.equal(u.source,s.source);
    assert.equal(u.version,s.version);
    assert.equal(hash(u.body),s.bodySha256);
    assert.equal(hash(original),u.rawSha256);
    assert.ok(Buffer.from(u.prefix+u.body+u.suffix).equals(original));
    assert.equal(!!u.prefix,review.steps[i].wrapped);
    assert.equal(!!u.suffix,review.steps[i].wrapped);
    count+=s.statementCount;
  }
  assert.equal(count,141);
  assert.equal(candidate.units.filter(u=>u.prefix).length,21);
});

test('restore caller settings in reverse order before the next step, including search_path',()=>{
  const defaults={lock_timeout:'13s',statement_timeout:'4min',search_path:'"Test, One", pg_catalog'};
  const running={...defaults};
  for(const [i,u] of candidate.units.entries()){
    assert.deepEqual(running,defaults);
    const saved={...running};
    for(const setting of review.steps[i].settings)running[setting.name]=setting.value;
    assert.deepEqual(u.restore.map(r=>r.key),sequence.sequence[i].restoreLocal);
    for(const {key,sql} of u.restore){
      assert.equal(sql,"select pg_catalog.set_config('"+key+"', $1, true)");
      running[key]=saved[key];
    }
  }
  assert.deepEqual(running,defaults);
});

test('corrupt, incomplete, widened or reordered packages cannot be verified',()=>{
  for(const damage of [p=>p.units.pop(),p=>p.units.reverse(),p=>p.units[1].body+='\nCOMMIT;',
    p=>p.units[0].version='20261215190000',p=>p.units[19].restore.pop(),p=>p.executionAuthorized=true,
    p=>p.requiredFoundation.count=437,p=>p.transaction.authorityBeforeBegin=null,p=>p.units[0].suffix='']){
    const changed=JSON.parse(bytes);
    damage(changed);
    assert.throws(()=>verifySchedulerPackage(Buffer.from(JSON.stringify(changed)+'\n')),/package mismatch/);
  }
  assert.throws(()=>verifySchedulerPackage(bytes.subarray(0,bytes.length-1)),/package mismatch/);
});

test('atomic no-overwrite publication, private file and readback from outside the repository',t=>{
  const path=mkdtempSync(join(tmpdir(),'custodial-package-test-'));
  t.after(()=>rmSync(path,{recursive:true,force:true}));
  const target=join(path,'private.json');
  const script=fileURLToPath(new URL('scheduler-post438-package.mjs',import.meta.url));
  const run=arg=>spawnSync(process.execPath,[script,arg,target],{cwd:path,encoding:'utf8'});
  const first=run('--prepare');
  assert.equal(first.status,0,first.stderr);
  assert.equal(statSync(target).mode&0o077,0);
  assert.ok(readFileSync(target).equals(bytes));
  const verified=run('--verify');
  assert.equal(verified.status,0,verified.stderr);
  assert.equal(verified.stdout,first.stdout);
  assert.ok(!first.stdout.includes('CREATE '));
  assert.equal(run('--apply').status,1);
  writeFileSync(target,'retained');
  assert.equal(run('--verify').status,1);
  assert.throws(()=>saveSchedulerPackage(target),/EEXIST/);
  assert.equal(readFileSync(target,'utf8'),'retained');
  assert.deepEqual(readdirSync(path),['private.json']);
});

test('ledger planning preserves the exact 437 prefix, whole statements and unallocated version ranges',()=>{
  const {ledgerPlan:p}=verifySchedulerPackage(bytes);
  assert.equal(p.status,'INCOMPLETE');
  assert.equal(p.projected438,'c681bfc04e83426c9bd41f1c1c18f0ecb9ab80d45c709f9a30e21bd14b97bc7d');
  assert.equal(p.bindingIfRetained,'8cc2fd0b743fda7d37fb9db40e19dcdef325059f7d5ba7bc7b04c3cac94eb4f4');
  assert.deepEqual(p.numbered.map(r=>r.step),[2,3,4,16,17]);
  for(const r of p.numbered){
    const u=candidate.units[r.step-1];
    assert.equal(u.source,'supabase/migrations/'+r.version+'_'+r.name+'.sql');
    assert.deepEqual(r.statement_sha256,[hash(read(u.source))]);
  }
  assert.deepEqual(p.missing,[
    {after:'20261214131300',before:'20261215193500',steps:[1]},
    {after:'20261216052624',before:'20261216173500',steps:[5,6,7,8,9,10,11,12,13,14,15]},
    {after:'20261216175500',before:null,steps:[18,19,20,21,22,23,24]}
  ]);
  assert.deepEqual(p.missing.flatMap(r=>r.steps),candidate.unversionedSteps);
});
