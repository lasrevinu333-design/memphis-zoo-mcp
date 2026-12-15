import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseJsonValueStream} from './json-value-stream.mjs';
import {summarizeCurrentWeekCoverage} from './current428-rollback-target.mjs';
import {release as current429} from './teton438-release.mjs';
import {readCurrent437TetonPlan,readVerifiedCurrent437TetonForwardQualificationSource} from './current437-teton-forward-source.mjs';
import {assertManagerRegistry,assertTeton438Catalog,readTeton438Registry,executeTeton438Plan} from './teton438-target.mjs';


import {readInspectionReleasePlan} from './current429-forward-qualification-source.mjs';
import {verifyInspectionReleaseTarget} from './inspection-release-readback.mjs';
import {verifyInspectionRollbackCapture} from './manager-inspection-rollback-readback.mjs';

const hash=/^[a-f0-9]{64}$/;
const commit=/^[a-f0-9]{40}$/;

export function verifyCurrent429Result({receipt, candidate, tree, runId, inspectSuccessor=false, integrated=false}) {
  const result=parseJsonValueStream(receipt,'429 rehearsal receipt').at(-1);
  assert.ok(!integrated && !inspectSuccessor);
  const plan=readCurrent437TetonPlan();
  assert.ok(!(integrated&&inspectSuccessor));
  assert.match(candidate,commit);
  assert.equal(result?.source_commit,candidate);
  assert.match(tree,commit,'A verified candidate Git tree is required');
  assert.equal(result.source_tree,tree,'The VM receipt must match the candidate Git tree');
  assert.equal(String(result.qualification_run_id),String(runId));
  assert.equal(result.backup_run_id,current429.runId);
  assert.equal(result.archive_digest,current429.archiveDigest);
  assert.equal(result.ok,true);
  assert.equal(result.disposable_database_restore_outcome,'RESULT_RETURNED');
  assert.equal(result.provider_verified,true);
  assert.equal(result.isolated_reconciliation_observed,true);
  assert.equal(result.cleanup_checked,true);
  const scratch=result.scratch;
  assert.equal(scratch?.layout,'owned_local_volume');
  assert.equal(scratch.volume_removed,true);
  assert.ok(Number.isSafeInteger(scratch.samples)&&scratch.samples>=2);
  assert.ok(Number.isSafeInteger(scratch.minimum_bytes)&&scratch.minimum_bytes>=12*1024**3);
  assert.ok(Number.isSafeInteger(scratch.minimum_inodes)&&scratch.minimum_inodes>=64*1024);
  for(const kind of ['pgdata','wal']){
    const first=scratch.admission?.[kind],last=scratch.final?.[kind],lowest=scratch.minimum?.[kind];
    assert.ok(first&&last&&lowest&&/^[A-Za-z0-9_/-]{1,24}$/.test(first.filesystem_type)
      &&!['tmpfs','ramfs'].includes(first.filesystem_type));
    assert.equal(last.filesystem_type,first.filesystem_type);
    assert.equal(lowest.filesystem_type,first.filesystem_type);
    assert.ok([first.free_bytes,last.free_bytes,lowest.free_bytes,first.free_inodes,last.free_inodes,lowest.free_inodes]
      .every(n=>Number.isSafeInteger(n)&&n>0));
    assert.ok(first.free_bytes>=scratch.minimum_bytes&&first.free_inodes>=scratch.minimum_inodes);
    assert.ok(lowest.free_bytes<=Math.min(first.free_bytes,last.free_bytes)
      &&lowest.free_inodes<=Math.min(first.free_inodes,last.free_inodes));
  }
  assert.equal(result.production_restore_performed,false);
  const paused=result.current428_baseline;
  assert.equal(result.scope,'backup_only');
  assert.equal(paused.scope,'original_owner_paused_restore_readback');
  assert.equal(paused.archive_digest,current429.archiveDigest);
  assert.equal(paused.ledger_count,437);
  assert.equal(paused.ledger_head,current429.sourceHead);
  assert.equal(paused.restored_recipes,52);
  assert.equal(paused.registry_rows,7820);
  assert.equal(paused.forwards_applied,false);
  assert.equal(paused.reconciliation_required,true);
  assert.deepEqual(paused.open_discrepancies,[]);
  assert.ok(Number.isSafeInteger(paused.application_data_tables) && paused.application_data_tables>0);
  assert.match(paused.application_data_sha256,hash);
  const capture=result.teton438_target_capture;
  assert.equal(capture.application_tables_preserved,paused.application_data_tables);
  assert.equal(capture.scope,'isolated_teton438_rollback_target');
  assert.equal(capture.archive_digest,current429.archiveDigest);
  assert.equal(capture.candidate_commit,candidate);
  assert.equal(capture.candidate_tree,result.source_tree);
  assert.equal(capture.plan_sha256,plan.plan_sha256);
  assert.equal(capture.rollback_verified,true);
  assert.equal(capture.original_data_preserved,true);
  assert.equal(capture.target.teton_delta_verified,true);
  assert.match(capture.target.registry_sha256,hash);
  assert.equal(capture.production_written,false);
  assert.equal(capture.target.checked_routine_and_grant_delta,true);
  assert.equal(capture.target.recovery_inventory_exact,true);
  assert.equal(capture.target.event_guards_preserved,true);
  assert.match(capture.target.event_guard_sha256,hash);
  assert.equal(capture.target.ledger_count,plan.expected_target_ledger_count);
  assert.equal(capture.target.ledger_head,plan.expected_target_ledger_head);
  assert.match(capture.target.ledger_sha256,hash);
  assert.match(capture.target.catalog.fingerprint,hash);
  assert.notEqual(capture.target.catalog.fingerprint,current429.sourceCatalog);
  const schedule=summarizeCurrentWeekCoverage(capture.target.current_chicago_week,{requireVersion2:true});
  assert.deepEqual(capture.target.current_chicago_week_coverage,schedule);
  assert.equal(schedule.working_coverage,true,'Usable signed Chicago week required');
  assert.equal(Object.hasOwn(capture,'inspection_successor'),inspectSuccessor,'Rehearsal receipt must match the requested scope');
  if(integrated)verifyInspectionReleaseTarget(capture.target);
  if(inspectSuccessor)verifyInspectionRollbackCapture(capture);
  assert.match(result.completed_at,/^\d{4}-\d\d-\d\dT/);
  return result;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [candidate,tree]=execFileSync('git',['rev-parse','HEAD','HEAD^{tree}'],{
    cwd:new URL('..',import.meta.url),encoding:'utf8',
  }).trim().split('\n');
  assert.equal(candidate,process.env.GITHUB_SHA,'The verifier checkout must match the workflow commit');
  verifyCurrent429Result({receipt:readFileSync(process.env.RELEASE_MIGRATION_REHEARSAL_RECEIPT,'utf8'),
    candidate,tree,runId:process.env.GITHUB_RUN_ID,
    integrated:process.env.INSPECTION_RELEASE_CAPTURE==='true',inspectSuccessor:process.env.INSPECTION_ROLLBACK_CAPTURE==='true'});
  console.log('Verified rollback receipt for the requested migration scope.');
}
