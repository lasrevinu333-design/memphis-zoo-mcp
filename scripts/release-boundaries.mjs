// Read-only review of four separate plans. Never combine their SQL, update
// the backup declaration, or use projections as evidence of installation.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {ledgerMetadataDigest,sourceBindingsDigest} from './backup-ledger-binding-v2.mjs';
import {readCurrent437TetonPlan,witnessedPins} from './current437-teton-forward-source.mjs';
import {release} from './teton438-release.mjs';
import {compileSchedulerPackage} from './scheduler-post438-package.mjs';
import {prepareSchedulerPlan} from './scheduler-post438-plan.mjs';
import {prepareRegularWeekPlan} from './regular-week-plan.mjs';
import {projectViewerTarget} from './viewer-plan.mjs';

const sha=data=>createHash('sha256').update(data).digest('hex');

export function reviewReleaseBoundaries(){
  assert.equal(arguments.length,0,'Offline review takes no inputs');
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
  return {scope:'OFFLINE_PROJECTIONS',backupRun:release.runId,foundationEndsAt:selected.entries,
    proposedAfterFoundation:i-selected.entries,stages,executionAuthorized:false,recoveryQualified:false};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  assert.equal(process.argv.length,2,'Review takes no arguments');
  console.log(JSON.stringify(reviewReleaseBoundaries(),null,2));
}
