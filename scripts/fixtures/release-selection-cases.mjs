import {checkRoutineInventory} from './release-catalog-cases.mjs';
import {fixtureState} from './release-rollback-cases.mjs';
// Independent, synthetic observations. Nothing here reads a hosted database,
// opens a backup, executes a SQL body or creates an installed-source copy.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {existsSync,writeFileSync,chmodSync,linkSync,mkdtempSync,readFileSync,rmSync,statSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {prepareFollowOnPackage,openFollowOnPackage} from '../release-boundaries.mjs';
import {stageRetention} from '../release-source-retention.mjs';
import {readSelectionFile,saveSelectionFile} from '../release-selection-file.mjs';
import {readCurrent437TetonPlan} from '../current437-teton-forward-source.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const read=path=>readFileSync(new URL('../../'+path,import.meta.url));

function captureFixture(plans){
  const {ledger:rows,source_bindings:bindings}=JSON.parse(read('release/production-backup-source-extension-v2.ledger437.active.json'));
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
    async checkDeferredConstraints(){events.push('constraints');return true;},
    async reboundInventory(){return fixtureState(462).records.find(r=>r.name==='public.custodial_release_authority_restore_inventory');},
    async scheduleRecords(){return fixtureState(ledger.length);},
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
  test('all added signatures and service grants agree with the selected originals',()=>{
    checkRoutineInventory(fixture().pkg.plans);
  });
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
      const originals=observation.bindings.map(s=>s.source_file);
      assert.deepEqual(called,[...originals,...originals]);
      assert.equal(answer.units,end-start);assert.equal(answer.verifiedSources,start-230);
      assert.ok(answer.scheduleTablesCompared>0);
      assert.equal(answer.applicationTablesCompared,answer.sourceCatalog.counts.tables);
      assert.ok(answer.applicationTablesCompared>answer.scheduleTablesCompared);
      const {sourceCatalog:a,targetCatalog:b}=answer;
      assert.match(a.fingerprint,/^[a-f0-9]{64}$/);assert.match(b.fingerprint,/^[a-f0-9]{64}$/);
      assert.notEqual(a.fingerprint,b.fingerprint);
      assert.equal(b.counts.functions-a.counts.functions,[31,48,0][index]);
      assert.equal(b.counts.routine_grants-a.counts.routine_grants,[31,48,0][index]);
      assert.doesNotMatch(JSON.stringify(answer),/definition|fixture_viewer|CREATE OR REPLACE|schema_name/);
      assert.equal(answer.executionAuthorized,false);assert.equal(answer.rollbackVerified,true);
      assert.equal(answer.stage,stage);assert.equal(answer.packageSha256,reader.summary.packageSha256);
      assert.deepEqual(events,[...Array(4).fill('lock'),'begin',...Array(end-start).fill('body'),'constraints','rollback',...Array(4).fill('unlock')]);
    });
    test(stage+' refuses a retained original changed while the check is running',async()=>{
      const {reader,capture,pkg}=fixture(),{called,observation}=capture(start);
      const {events,owner}=ownerFixture(pkg.plans[index].plan,observation,called);
      const rollback=owner.rollback,read=observation.readSource;
      const last=observation.bindings.at(-1).source_file;
      owner.rollback=async()=>{
        await rollback();
        observation.readSource=(file,location)=>file===last?Buffer.from('changed'):read(file,location);
      };
      await assert.rejects(reader.checkIsolated(stage,observation,owner),/Captured original SQL mismatch/);
      assert.deepEqual(events.slice(-5),['rollback',...Array(4).fill('unlock')]);
      assert.equal(events.filter(event=>event==='body').length,end-start);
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
  function targetCapture(start,end){
    const {observation}=fixture().capture(end);
    const additions=observation.bindings.slice(start-230).map(b=>({
      version:b.ledger_version,name:b.ledger_name,
      statements:[observation.readSource(b.source_file,b.source_location).toString('utf8')]}));
    return {rows:observation.rows,additions};
  }
  test('Scheduler qualification reopens original archives, 208 retained files and the checked selection',async()=>{
    const {sampleResult,syntheticHandoff}=await import('./teton438-handoff-cases.mjs');
    const {summarizeCurrentWeekCoverage}=await import('../capture-teton438.mjs');
    const {readSchedulerQualification}=await import('../scheduler-post438-handoff.mjs');
    const {reader,bytes,capture,pkg}=fixture();
    const {observation,called}=capture(438);
    const {owner}=ownerFixture(pkg.plans[0].plan,observation,called);
    const proof=await reader.checkIsolated('Scheduler',observation,owner);
    const result=sampleResult(summarizeCurrentWeekCoverage);
    const {commit,tree}=reader.summary.candidate;
    result.source_commit=commit;result.source_tree=tree;
    result.current428_baseline.application_data_tables=proof.applicationTablesCompared;
    const cap=result.teton438_target_capture;
    Object.assign(cap,{candidate_commit:commit,candidate_tree:tree,application_tables_preserved:proof.applicationTablesCompared});
    cap.target.catalog=proof.sourceCatalog;
    const counts=proof.sourceCatalog.counts;
    cap.target.source_catalog_counts={...counts,functions:counts.functions-4,routine_grants:counts.routine_grants-4};
    await syntheticHandoff(result,async({input,directory,packet})=>{
      const selection=join(directory,'selection'),retained=join(directory,'retained'),comparison=join(directory,'comparison');
      reader.saveRetainedStage('Foundation',capture(437).observation,targetCapture(437,438),retained);
      const encoded=Buffer.from(JSON.stringify(proof)+'\n');
      saveSelectionFile(comparison,encoded);
      saveSelectionFile(selection,bytes);
      const report=readSchedulerQualification({selection,input,retained,comparison,
        expectedComparison:sha(encoded),expectedFoundation:sha(JSON.stringify(packet)+'\n')});
      assert.equal(report.targetMetadata,reader.summary.stages[2].ledgerSha256);
      assert.equal(report.executionAuthorized,false);
      assert.equal(report.publicationVerified,false);
      assert.equal(report.recoveryQualified,false);
      assert.equal(report.retry_safe,false);
      assert.doesNotMatch(JSON.stringify(report),/statement_sha256|source_file|employee_id|project_ref/);
    });
  });
  test('retention reopens all four separate captures with the full ordered originals on disk',()=>{
    const {reader,capture}=fixture();
    const root=mkdtempSync(join(tmpdir(),'retention-'));
    try{
      let previous=capture(437).observation;
      for(const {stage,entries,sources} of reader.summary.stages.slice(1)){
        const dir=join(root,stage);
        const captured=targetCapture(previous.rows.length,entries);
        const expected=capture(entries).observation;
        reader.saveRetainedStage(stage,previous,captured,dir);
        const opened=reader.readRetainedStage(stage,dir);
        assert.deepEqual(opened.rows,expected.rows);
        assert.deepEqual(opened.bindings,expected.bindings);
        assert.equal(opened.bindings.length,sources);
        assert.equal(statSync(dir).mode&0o777,0o700);
        const marker=JSON.parse(readSelectionFile(join(dir,'capture.json')));
        for(const key of ['executionAuthorized','production_mutation_authorized','recoveryQualified'])assert.equal(marker[key],false);
        assert.equal(marker.packageSha256,reader.summary.packageSha256);
        for(const {source_file:file,source_location:location} of opened.bindings){
          assert.equal(statSync(join(dir,file)).mode&0o777,0o600);
          assert.ok(opened.readSource(file,location).equals(expected.readSource(file,location)));
        }
        assert.throws(()=>opened.readSource(opened.bindings[0].source_file,'proposal'),/Unknown/);
        assert.throws(()=>opened.readSource('../other','retained_installed'),/Unknown/);
        previous=opened;
      }
      assert.equal(previous.rows.length,483);
      assert.equal(previous.bindings.length,253);
    }finally{rmSync(root,{recursive:true,force:true});}
  });
  test('retention checks raw ledger rows in order and rejects invented historical statements',()=>{
    const {reader}=fixture(),{rows,additions}=targetCapture(437,438);
    const raw=rows.slice(0,437).map(({version,name})=>({version,name,statements:['synthetic']}));
    raw.push(...additions);
    assert.throws(()=>reader.captureStageLedger('Foundation',raw),/ledger mismatch/);
    assert.throws(()=>reader.retainVerifiedFoundation({ledger:raw}),/ledger mismatch/);
    assert.throws(()=>reader.retainVerifiedFoundation({ledger:rows}),/Unexpected captured ledger row/);
    assert.throws(()=>reader.captureStageLedger('Foundation',raw.slice(1)),/Complete/);
    assert.throws(()=>reader.captureStageLedger('Unknown',raw),/Unknown/);
    for(const bad of [{extra:true},{statements:[]},{statements:['first','second']},{statements:[null]},{statements:['\ud800']}]){
      assert.throws(()=>reader.captureStageLedger('Foundation',[{...raw[0],...bad},...raw.slice(1)]),/Unexpected|Invalid/);
    }
    // A small synthetic history exercises the complete raw-reader case without
    // inventing the 230 historical originals absent from the active declaration.
    const sample=raw.slice(-2),targetRows=sample.map(({version,name,statements})=>({version,name,statement_sha256:statements.map(sha)}));
    const small=stageRetention({},()=>({previous:{entries:1},target:{entries:2},targetRows}));
    const normalized=small.captureStageLedger('sample',sample);
    assert.deepEqual(normalized,{rows:targetRows,additions});
    assert.throws(()=>small.captureStageLedger('sample',sample.reverse()),/ledger mismatch/);
    sample[0].statements[0]='changed';
    assert.equal(normalized.additions[0].statements[0],readCurrent437TetonPlan().pending[0].sql);
  });
  test('retention refuses partial, reordered, stale, body-only or mutated inputs before writing',()=>{
    const {reader,capture}=fixture(),dir=mkdtempSync(join(tmpdir(),'retention-')),path=join(dir,'capture');
    const {observation:previous,called}=capture(438);
    const save=(c,p=previous)=>reader.saveRetainedStage('Scheduler',p,c,path);
    try{
      for(const change of [c=>c.rows.reverse(),c=>c.rows.pop(),c=>c.rows[0].statement_sha256[0]=sha('wrong'),
        c=>c.additions.reverse(),c=>c.additions.pop(),c=>c.additions[1]=c.additions[0],
        c=>c.additions[0].statements[0]=fixture().pkg.plans[0].plan.pending[0].body,
        c=>c.additions[0].name+='x',c=>c.additions[0].statements.push('extra')]){
        const input=targetCapture(438,462);change(input);assert.throws(()=>save(input),/Captured|Exactly|Unexpected/);
      }
      assert.equal(called.length,0);
      const input=targetCapture(438,462);
      assert.throws(()=>save(input,capture(437).observation),/starting ledger/);
      assert.throws(()=>save(input,{...previous,readSource:()=>null}),/original SQL/);
      assert.throws(()=>save(input,{...previous,readSource:(...args)=>{
        input.additions[0].statements[0]='changed';return previous.readSource(...args);
      }}),/target changed/);
      assert.equal(existsSync(path),false);
    }finally{rmSync(dir,{recursive:true,force:true});}
  });
  test('retention rejects incomplete or changed captures before handing off a connection',async()=>{
    const {reader,capture}=fixture(),root=mkdtempSync(join(tmpdir(),'retention-')),dir=join(root,'capture');
    const previous=capture(437).observation,input=targetCapture(437,438);
    const save=()=>reader.saveRetainedStage('Foundation',previous,input,dir);
    const reopen=()=>reader.readRetainedStage('Foundation',dir);
    let accesses=0;
    const owner={async acquireSessionLock(){accesses++;throw Error('Unexpected owner access');},async discard(){}};
    try{
      const opened=save();
      const marker=join(dir,'capture.json'),bytes=readSelectionFile(marker);
      const file=join(dir,opened.bindings.at(-1).source_file),original=readSelectionFile(file);
      assert.throws(save,{code:'EEXIST'});
      assert.ok(readSelectionFile(marker).equals(bytes));
      assert.throws(()=>reader.readRetainedStage('Scheduler',dir),/unexpected source/);
      const extra=join(dir,'extra');
      writeFileSync(extra,'x');assert.throws(reopen,/unexpected source/);rmSync(extra);
      chmodSync(file,0o644);assert.throws(reopen,/private/);chmodSync(file,0o600);
      linkSync(file,join(root,'alias'));assert.throws(reopen,/private/);rmSync(join(root,'alias'));
      rmSync(file);assert.throws(reopen,/unexpected source/);
      symlinkSync(marker,file);assert.throws(reopen);rmSync(file);
      writeFileSync(file,'changed',{mode:0o600});
      assert.throws(reopen,/SQL changed/);
      await assert.rejects(reader.checkIsolated('Scheduler',opened,owner),/SQL changed/);
      writeFileSync(file,original);
      const forged=JSON.parse(bytes);forged.candidate.commit='0'.repeat(40);
      writeFileSync(marker,JSON.stringify(forged)+'\n');
      assert.throws(reopen,/Wrong release capture/);
      writeFileSync(marker,bytes);
      const running=reader.checkIsolated('Scheduler',reopen(),owner);
      rmSync(marker);
      await assert.rejects(running,/unexpected source/);
      assert.throws(reopen,/unexpected source/);
      assert.equal(accesses,0);
    }finally{rmSync(root,{recursive:true,force:true});}
  });
}
