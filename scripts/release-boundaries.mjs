// Read-only review of four separate plans. Never combine their SQL, update
// the backup declaration, or use projections as evidence of installation.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {ledgerMetadataDigest,sourceBindingsDigest} from './backup-ledger-binding-v2.mjs';
import {readCurrent437TetonPlan,witnessedPins} from './current437-teton-forward-source.mjs';
import {release} from './teton438-release.mjs';
import {checkTeton438Outcome} from './teton438-outcome.mjs';
import {stableJsonFileSha256} from './disaster-recovery-crypto.mjs';
import {compileSchedulerPackage} from './scheduler-post438-package.mjs';
import {prepareSchedulerPlan} from './scheduler-post438-plan.mjs';
import {prepareRegularWeekPlan} from './regular-week-plan.mjs';
import {projectViewerTarget} from './viewer-plan.mjs';
import {readSelectionFile,saveSelectionFile,selectionIdentity,verifiedSelectionIdentity}
  from './release-selection-file.mjs';
import {recheckRetention,stageRetention} from './release-source-retention.mjs';
import {bindSchedulerTransaction,bindRegularWeekTransaction,bindViewerTransaction}
  from './scheduler-post438-transaction.mjs';

const sha=data=>createHash('sha256').update(data).digest('hex');

function projectSequence(){
  const pins=witnessedPins(),foundation=readCurrent437TetonPlan();
  const scheduler=prepareSchedulerPlan(compileSchedulerPackage());
  const manager=prepareRegularWeekPlan();
  const {bytes:viewer,rows,bindings}=projectViewerTarget();
  const plans=[['Scheduler',scheduler,24],['Manager',manager,20],['Viewer',viewer,1]];
  // Compare each independently reconstructed stage against the final projection.
  // The first 437 rows have 207 retained originals. Do not infer more coverage.
  let i=release.sourceCount,j=207;
  function boundary(stage){
    return {stage,entries:i,head:rows[i-1].version,sources:j,
      ledgerSha256:ledgerMetadataDigest(rows.slice(0,i)),
      bindingsSha256:sourceBindingsDigest(bindings.slice(0,j))};
  }
  const base=boundary('Backup declaration');
  assert.equal(base.entries,437);
  assert.equal(base.head,release.sourceHead);
  assert.equal(base.ledgerSha256,release.sourceTupleSha256);
  assert.equal(base.bindingsSha256,pins.source_bindings_sha256);
  const stages=[base];
  function append(stage,plan,count){
    assert.equal(plan.pending.length,count);
    for(const {file,version,sha256,sql} of plan.pending){
      assert.equal(sha(sql),sha256);
      const name=file.slice(15,-4);
      assert.equal(file,version+'_'+name+'.sql');
      assert.ok(version>rows[i-1].version);
      assert.ok(isDeepStrictEqual(rows[i],{version,name,statement_sha256:[sha256]}),stage+' ledger mismatch');
      assert.ok(isDeepStrictEqual(bindings[j],{ledger_version:version,ledger_name:name,statement_index:0,
        source_location:'retained_installed',source_file:file,sql_sha256:sha256}),stage+' source mismatch');
      i++;j++;
    }
    const target=boundary(stage);
    assert.equal(target.entries,plan.expected_target_ledger_count);
    assert.equal(target.head,plan.expected_target_ledger_head);
    stages.push(target);
    return target;
  }
  assert.equal(foundation.plan_sha256,pins.pending_plan_sha256);
  const selected=append('Foundation',foundation,1);
  selected.selectionSha256=foundation.plan_sha256;
  for(const [stage,bytes,count] of plans){
    const plan=JSON.parse(bytes),previous=stages.at(-1);
    assert.equal(plan.executionAuthorized,false);
    assert.equal(plan.production_mutation_authorized,false);
    assert.equal(plan.status,'PROPOSED_ONLY');
    assert.equal(plan.source_ledger_count,previous.entries);
    assert.equal(plan.source_ledger_head,previous.head);
    assert.equal(plan.source_ledger_sha256,previous.ledgerSha256);
    if(stage==='Scheduler'){
      assert.equal(plan.foundation.backupRun,release.runId);
      assert.equal(plan.foundation.archiveDigest,release.archiveDigest);
      assert.equal(plan.foundation.target,previous.head);
      assert.ok(!rows.some(r=>plan.excluded_source_versions.includes(r.version)));
    }else{
      assert.equal(plan.predecessorSha256,previous.planSha256);
      assert.equal(plan.source_bindings_sha256,previous.bindingsSha256);
    }
    const target=append(stage,plan,count);
    assert.equal(target.ledgerSha256,plan.expected_target_ledger_sha256);
    assert.equal(target.bindingsSha256,plan.expected_target_bindings_sha256);
    target.planSha256=sha(bytes);
  }
  assert.equal(i,rows.length);
  assert.equal(j,bindings.length);
  const review={scope:'OFFLINE_PROJECTIONS',backupRun:release.runId,foundationEndsAt:selected.entries,
    proposedAfterFoundation:i-selected.entries,stages,executionAuthorized:false,recoveryQualified:false};
  return {review,plans,rows,bindings};
}

export function reviewReleaseBoundaries(){
  assert.equal(arguments.length,0,'Offline review takes no inputs');
  return projectSequence().review;
}

function assemble(){
  const candidate=selectionIdentity();
  const {review,plans,rows,bindings}=projectSequence();
  assert.deepEqual(verifiedSelectionIdentity(),candidate,'Candidate changed during assembly');
  const pkg={schema:'custodial.schedule.post438.selection.v1',candidate,review,
    executionAuthorized:false,production_mutation_authorized:false,
    plans:plans.map(([stage,bytes])=>{
      const plan=JSON.parse(bytes);
      assert.ok(bytes.equals(Buffer.from(JSON.stringify(plan)+'\n')),'Noncanonical plan');
      return {stage,plan};
    })};
  const bytes=Buffer.from(JSON.stringify(pkg)+'\n');
  const summary={...review,candidate,packageSha256:sha(bytes),packageBytes:bytes.length};
  return {bytes,plans,rows,bindings,summary};
}

export function prepareFollowOnPackage(){
  assert.equal(arguments.length,0);
  return assemble().bytes;
}

// Each call selects one explicitly requested rollback-only check. No stage
// is ever inferred from a count, selected by default, or automatically retried.
export function openFollowOnPackage(bytes){
  assert.ok(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=8*1024*1024,'Invalid selection');
  const {bytes:original,plans,rows,bindings,summary}=assemble();
  assert.ok(original.equals(bytes),'Schedule release package mismatch');
  const binders=new Map([['Scheduler',bindSchedulerTransaction],['Manager',bindRegularWeekTransaction],
    ['Viewer',bindViewerTransaction]]);
  function stageTransition(stage){
    const index=summary.stages.findIndex(s=>s.stage===stage);
    assert.ok(index>0,'Unknown retention stage');
    const previous=summary.stages[index-1],target=summary.stages[index];
    return {previous,target,priorRows:rows.slice(0,previous.entries),priorBindings:bindings.slice(0,previous.sources),
      targetRows:rows.slice(0,target.entries),targetBindings:bindings.slice(0,target.sources)};
  }
  function checkPredecessor(observed,{priorRows,priorBindings}){
    recheckRetention(observed);
    assert.ok(observed&&Array.isArray(observed.rows)&&Array.isArray(observed.bindings)
      &&typeof observed.readSource==='function','Complete captured predecessor required');
    assert.ok(isDeepStrictEqual(observed.rows,priorRows),'Wrong starting ledger. Reconcile before retrying');
    assert.ok(isDeepStrictEqual(observed.bindings,priorBindings),'Wrong starting source records');
  }
  function readPredecessor(observed,transition,keep=false){
    checkPredecessor(observed,transition);
    const originals=[];
    for(const source of transition.priorBindings){
      const data=observed.readSource(source.source_file,source.source_location);
      assert.ok(Buffer.isBuffer(data)&&sha(data)===source.sql_sha256,'Captured original SQL mismatch');
      if(keep)originals.push(Buffer.from(data));
    }
    checkPredecessor(observed,transition);
    return originals;
  }
  async function run(method,stage,observed,owner){
    const index=plans.findIndex(([name])=>name===stage);
    assert.ok(index>=0&&binders.has(stage),'Expected Scheduler, Manager or Viewer');
    const transition=stageTransition(stage);
    const {previous,target}=transition;
    checkPredecessor(observed,transition);
    const bound=await binders.get(stage)(plans[index][1]);
    assert.deepEqual(verifiedSelectionIdentity(),summary.candidate,'Stale release candidate');
    // Manager and Viewer load their own reviewed modules asynchronously.
    // The caller may have changed observations before those promises settled.
    // Keep the final comparisons and file reads synchronous up to owner entry.
    readPredecessor(observed,transition);
    const result=await bound[method](owner);
    assert.ok(result.result==='ROLLED_BACK'&&result.rollbackVerified===true&&result.executionAuthorized===false);
    assert.ok(Number.isSafeInteger(result.scheduleTablesCompared)&&result.scheduleTablesCompared>0,
      'Missing schedule comparison');
    assert.ok(result.applicationTablesCompared===result.sourceCatalog.counts.tables
      &&result.applicationTablesCompared>=result.scheduleTablesCompared,'Incomplete application record comparison');
    assert.equal(result.planHash,target.planSha256);
    assert.equal(result.targetMetadata,target.ledgerSha256);
    // A successful rollback does not prove that the retained originals or
    // checkout still match. Reopen them before reporting this result.
    readPredecessor(observed,transition);
    assert.deepEqual(verifiedSelectionIdentity(),summary.candidate,'Stale release candidate');
    return {...result,stage,packageSha256:summary.packageSha256,verifiedSources:previous.sources};
  }
  const retention=stageRetention(summary,stageTransition,readPredecessor);
  function retainVerifiedFoundation({evidence,previous,ledger,directory}){
    // The full ledger is independently collected after the workflow. A
    // projected history or a matching count cannot replace these bytes.
    const capture=retention.captureStageLedger('Foundation',ledger);
    assert.equal(stableJsonFileSha256(ledger.slice(0,release.sourceCount)),release.sourceLedgerSha256);
    assert.equal(stableJsonFileSha256(ledger),evidence.target.ledger_sha256);
    checkTeton438Outcome(evidence,summary.candidate,ledgerMetadataDigest(capture.rows));
    return retention.saveRetainedStage('Foundation',previous,capture,directory);
  }
  return Object.freeze({summary:structuredClone(summary),
    ...retention,retainVerifiedFoundation,
    checkIsolated:(stage,observed,owner)=>run('checkIsolated',stage,observed,owner),
    checkLocalClient:(stage,observed,client)=>run('checkLocalClient',stage,observed,client)});
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  try{
    const [action,file]=process.argv.slice(2);
    if(process.argv.length===2)console.log(JSON.stringify(reviewReleaseBoundaries(),null,2));
    else{
      assert.ok(process.argv.length===4&&['--prepare','--verify'].includes(action));
      if(action==='--prepare'){
        const {bytes,summary}=assemble();
        saveSelectionFile(file,bytes);
        console.log(JSON.stringify(summary,null,2));
      }else console.log(JSON.stringify(openFollowOnPackage(readSelectionFile(file)).summary,null,2));
    }
  }catch(e){
    // Suppress private paths, database identities, expected values and raw SQL.
    console.error(e.code==='EEXIST'?'Destination already exists':
      'Release selection refused. Check the clean revision, original inputs and private package.');
    process.exitCode=1;
  }
}
