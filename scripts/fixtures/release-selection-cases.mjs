// Independent, synthetic observations. Nothing here reads a hosted database,
// opens a backup, executes a SQL body or creates an installed-source copy.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {chmodSync,linkSync,mkdtempSync,readFileSync,rmSync,statSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {prepareFollowOnPackage,openFollowOnPackage} from '../release-boundaries.mjs';
import {readSelectionFile,saveSelectionFile} from '../release-selection-file.mjs';
import {readCurrent437TetonPlan} from '../current437-teton-forward-source.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const read=path=>readFileSync(new URL('../../'+path,import.meta.url));

function captureFixture(plans){
  const {ledger:rows,source_bindings:bindings}=JSON.parse(read('release/production-backup-source-extension-v2.active.json'));
  const sources=new Map(bindings.map(s=>[s.source_file,read('release/installed-source/'+s.source_file)]));
  const [foundation]=readCurrent437TetonPlan().pending;
  for(const u of [foundation,...plans.flatMap(p=>p.plan.pending)]){
    const raw=read(u.source??'release/pending-reviewed-sql/'+u.file);
    assert.equal(sha(raw),u.sha256);
    const name=u.file.slice(15,-4);
    sources.set(u.file,raw);
    rows.push({version:u.version,name,statement_sha256:[sha(raw)]});
    bindings.push({ledger_version:u.version,ledger_name:name,statement_index:0,
      source_location:'retained_installed',source_file:u.file,sql_sha256:sha(raw)});
  }
  assert.equal(sources.size,253);
  return count=>{
    const called=[];
    return {called,observation:{rows:structuredClone(rows.slice(0,count)),bindings:structuredClone(bindings.slice(0,count-230)),
      readSource(file,location){
        assert.equal(location,'retained_installed');
        called.push(file);
        return sources.get(file);
      }}};
  };
}

function ownerFixture(plan,observation,called){
  let step=0,rolled=false;
  const ledger=observation.rows.slice(),events=[];
  const context={currentRole:'postgres',sessionRole:'postgres',isolation:'serializable',backend:565,transaction:'19423'};
  const settings={lock_timeout:'5s',statement_timeout:'3min',search_path:'pg_catalog, public'};
  const owner={
    async acquireSessionLock(){
      assert.deepEqual(called,observation.bindings.map(s=>s.source_file));
      events.push('lock');return true;
    },
    async beginSerializable(){events.push('begin');},
    async context(){return {...context};},
    async ledger(){return ledger;},
    async settings(){return {...settings};},
    async body(text){
      const u=plan.pending[step++];
      assert.equal(sha(text),u.bodySha256);events.push('body');return u.statementCount;
    },
    async restore(sql,value){
      assert.ok(plan.pending[step-1].restore.some(r=>r.sql===sql&&settings[r.key]===value));return value;
    },
    async append(entry){
      const u=plan.pending[step-1];
      assert.equal(entry.version,u.version);
      assert.equal(entry.statements.length,1);
      assert.equal(sha(entry.statements[0]),sha(read(u.source)));
      ledger.push({version:entry.version,name:entry.name,statement_sha256:entry.statements.map(sha)});
      return 1;
    },
    async rollback(){ledger.splice(observation.rows.length);rolled=true;events.push('rollback');},
    async rollbackSession(id){
      assert.ok(rolled);assert.equal(id,context.transaction);
      const {backend,currentRole,sessionRole}=context;
      return {backend,currentRole,sessionRole,outcome:'ROLLED_BACK'};
    },
    async releaseSessionLock(){events.push('unlock');return true;},
    async discard(){events.push('discard');}
  };
  return {owner,events};
}

export function checkFollowOnPackage(){
  let state;
  function fixture(){
    if(!state){
      const bytes=prepareFollowOnPackage(),pkg=JSON.parse(bytes);
      const reader=openFollowOnPackage(bytes);
      state={bytes,pkg,reader,capture:captureFixture(pkg.plans)};
    }
    return state;
  }
  test('the package pins the clean checkout and only the three unmodified follow-on plans',()=>{
    const {reader,bytes,pkg}=fixture();
    assert.equal(reader.summary.packageSha256,sha(bytes));
    assert.deepEqual(pkg.plans.map(p=>p.stage),['Scheduler','Manager','Viewer']);
    assert.deepEqual(pkg.plans.map(p=>p.plan.pending.length),[24,20,1]);
    assert.deepEqual(pkg.plans.map(p=>sha(JSON.stringify(p.plan)+'\n')),pkg.review.stages.slice(2).map(s=>s.planSha256));
    assert.equal(pkg.executionAuthorized,false);
    assert.equal(pkg.production_mutation_authorized,false);
    assert.doesNotMatch(JSON.stringify(reader.summary),/"(sql|body|pending|project_ref|source_file)"\s*:/);
    assert.throws(()=>openFollowOnPackage(bytes.subarray(0,-1)),/package mismatch/);
  });
  for(const [index,stage,start,end] of [[0,'Scheduler',438,462],[1,'Manager',462,482],[2,'Viewer',482,483]]){
    test(stage+' selection checks all earlier originals, runs one plan and verifies rollback',async()=>{
      const {reader,capture,pkg}=fixture(),{called,observation}=capture(start);
      const {events,owner}=ownerFixture(pkg.plans[index].plan,observation,called);
      const answer=await reader.checkIsolated(stage,observation,owner);
      assert.equal(answer.units,end-start);assert.equal(answer.verifiedSources,start-230);
      assert.equal(answer.executionAuthorized,false);assert.equal(answer.rollbackVerified,true);
      assert.equal(answer.stage,stage);assert.equal(answer.packageSha256,reader.summary.packageSha256);
      assert.deepEqual(events,[...Array(4).fill('lock'),'begin',...Array(end-start).fill('body'),'rollback',...Array(4).fill('unlock')]);
    });
    test(stage+' selection stops before owner access for any skip, replay or partial history',async()=>{
      const {reader,capture}=fixture();
      for(const n of new Set([437,start-1,start+1,end,483])){
        const {observation,called}=capture(n);
        await assert.rejects(reader.checkIsolated(stage,observation,null),/starting ledger/);
        assert.equal(called.length,0);
      }
      const {observation,called}=capture(start);
      observation.bindings.reverse();
      await assert.rejects(reader.checkLocalClient(stage,observation,null),/starting source/);
      assert.equal(called.length,0);
    });
    test(stage+' selection never substitutes packaged SQL for a missing or damaged original',async()=>{
      const {reader,capture}=fixture();
      for(const bad of [null,Buffer.from('wrong')]){
        const {observation}=capture(start),last=observation.bindings.at(-1).source_file;
        const read=observation.readSource;
        observation.readSource=(file,location)=>file===last?bad:read(file,location);
        await assert.rejects(reader.checkIsolated(stage,observation,null),/original SQL/);
      }
    });
  }
  test('no implicit selection, injected stage, missing evidence or changed observation can reach a client',async()=>{
    const {reader,capture}=fixture();
    const {observation}=capture(438);
    for(const name of [undefined,'Foundation','all','scheduler',0,'__proto__']){
      await assert.rejects(reader.checkLocalClient(name,observation,null),/Expected Scheduler/);
    }
    await assert.rejects(reader.checkIsolated('Scheduler',{},null),/predecessor/);
    const read=observation.readSource;
    observation.readSource=(...args)=>{observation.rows.length=0;return read(...args);};
    await assert.rejects(reader.checkLocalClient('Scheduler',observation,null),/starting ledger/);
  });
  test('selection rechecks the observation after asynchronous preparation and before touching the owner',async()=>{
    const {reader,capture}=fixture(),{observation,called}=capture(438);
    let accesses=0;
    const owner={async acquireSessionLock(){accesses++;throw Error('Unexpected owner access');},async discard(){}};
    const visit=reader.checkIsolated('Scheduler',observation,owner);
    observation.bindings.pop();
    await assert.rejects(visit,/starting source/);
    assert.equal(accesses,0);assert.equal(called.length,0);
  });
  test('private packages refuse overwrite, aliases and broad permissions',()=>{
    const dir=mkdtempSync(join(tmpdir(),'schedule-selection-')),file=join(dir,'selection');
    try{
      const bytes=Buffer.from('private fixture');
      saveSelectionFile(file,bytes);
      assert.ok(bytes.equals(readSelectionFile(file)));
      assert.equal(statSync(file).mode&0o777,0o600);
      assert.throws(()=>saveSelectionFile(file,Buffer.from('other')),{code:'EEXIST'});
      assert.ok(bytes.equals(readSelectionFile(file)));
      chmodSync(file,0o644);assert.throws(()=>readSelectionFile(file));chmodSync(file,0o600);
      symlinkSync(file,file+'.sym');assert.throws(()=>readSelectionFile(file+'.sym'));
      linkSync(file,file+'.link');assert.throws(()=>readSelectionFile(file));
      chmodSync(dir,0o755);assert.throws(()=>saveSelectionFile(file+'.public',bytes));
    }finally{rmSync(dir,{recursive:true,force:true});}
  });
}
