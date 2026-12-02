import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstatSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {resolveReleaseSchemaTarget} from './production-target-schema-profile.mjs';
import {stableJsonFileSha256} from './disaster-recovery-crypto.mjs';

export const current429DeploymentPlan = Object.freeze({
  backup_run_id: '46469424669',
  archive_digest: '14d1aed54b83374d44f9c1a7de758625e0dcb6637be1d3142af04fccbdef7e62',
  plan_sha256: '7608a0e85ec69508b5ae63477428eba875c88a96d58760a3b67d0f898e5d608a',
  ledger_count: 437,
  ledger_head: '20261130160100',
});
export const current429ReleaseBindingPath = 'release/current429-verified-deployment.json';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = /^[0-9a-f]{64}$/;
const commit = /^[0-9a-f]{40}$/;

export function bindAppliedCurrent429({authorization, applied, candidateCommit, candidateTree, authenticatedRun}) {
  const target = authorization?.target;
  assert.equal(applied.ok, true, 'Confirmed successful production application required');
  assert.equal(applied.production_committed, true);
  assert.equal(applied.production_target_verified, true);
  assert.equal(applied.rollback_verified_in_rehearsal, true);
  assert.equal(authorization.rollback_verified, true);
  assert.equal(applied.sql_employee_week_civil_chicago?.working_coverage, true);
  assert.equal(applied.schedule_api_liveness?.ok, true);
  assert.equal(authenticatedRun?.repository, 'lasrevinu333-design/memphis-zoo-mcp');
  assert.equal(authenticatedRun.workflow, '.github/workflows/production-backup-migration-rehearsal.yml');
  assert.equal(authenticatedRun.workflow_sha,candidateCommit);
  assert.equal(authenticatedRun.run_attempt,'1');
  assert.equal(authenticatedRun.rehearsal_verified,true);
  assert.equal(authenticatedRun.apply_verified,true);
  assert.equal(applied.run_attempt, authenticatedRun.run_attempt);
  assert.equal(applied.run_id, authenticatedRun.run_id);
  assert.equal(applied.verified_rehearsal_receipt_sha256,authenticatedRun.rehearsal_receipt_sha256);
  assert.match(applied.run_id, /^[1-9][0-9]*$/);
  assert.equal(applied.candidate_commit, candidateCommit);
  assert.equal(applied.candidate_tree, candidateTree);
  assert.equal(authorization.candidate_commit, candidateCommit);
  assert.equal(authorization.candidate_tree, candidateTree);
  assert.equal(authorization.plan_sha256, current429DeploymentPlan.plan_sha256);
  assert.equal(authorization.archive_digest, current429DeploymentPlan.archive_digest);
  assert.equal(target.inspection_release_objects_verified,true);
  assert.equal(target.inspection_inventory_verified,true);
  assert.equal(target.original_rows_preserved,true);
  assert.equal(target.checked_routine_and_grant_delta, true);
  assert.equal(target.recovery_inventory_exact, true);
  assert.equal(target.event_guards_preserved, true);
  assert.equal(target.current_chicago_week_coverage?.working_coverage, true);
  assert.equal(applied.target_catalog_fingerprint, target.catalog.fingerprint);
  assert.deepEqual(applied.target_catalog_counts, target.catalog.counts);
  assert.equal(applied.target_ledger_count, target.ledger_count);
  assert.equal(applied.target_ledger_head, target.ledger_head);
  assert.equal(applied.target_ledger_sha256, target.ledger_sha256);
  const binding = {
    schema: 'custodial.current429-verified-deployment.v1',
    backup_run_id: applied.backup_run_id,
    archive_digest: applied.archive_digest,
    plan_sha256: applied.plan_sha256,
    run_id: applied.run_id,
    run_attempt: applied.run_attempt,
    rehearsal_artifact_id: authenticatedRun.rehearsal_artifact_id,
    apply_artifact_id: authenticatedRun.apply_artifact_id,
    apply_receipt_sha256: authenticatedRun.apply_receipt_sha256,
    candidate_commit: applied.candidate_commit,
    candidate_tree: applied.candidate_tree,
    verified_rehearsal_receipt_sha256: applied.verified_rehearsal_receipt_sha256,
    target_catalog_fingerprint: applied.target_catalog_fingerprint,
    target_catalog_counts: applied.target_catalog_counts,
    target_ledger_sha256: applied.target_ledger_sha256,
    target_ledger_metadata_sha256: applied.target_ledger_metadata_sha256,
    target_ledger_count: applied.target_ledger_count,
    target_ledger_head: applied.target_ledger_head,
  };
  return validateAppliedCurrent429Binding(binding);
}

export function validateAppliedCurrent429Binding(binding) {
  assert.equal(binding?.schema, 'custodial.current429-verified-deployment.v1');
  assert.equal(binding.backup_run_id, current429DeploymentPlan.backup_run_id);
  assert.equal(binding.archive_digest, current429DeploymentPlan.archive_digest);
  assert.equal(binding.plan_sha256, current429DeploymentPlan.plan_sha256);
  assert.equal(binding.target_ledger_count, current429DeploymentPlan.ledger_count);
  assert.equal(binding.target_ledger_head, current429DeploymentPlan.ledger_head);
  assert.match(binding.run_id, /^[1-9][0-9]*$/);
  assert.equal(binding.run_attempt,'1');
  for (const name of ['rehearsal_artifact_id','apply_artifact_id']) assert.match(binding[name],/^[1-9][0-9]*$/);
  assert.notEqual(binding.rehearsal_artifact_id,binding.apply_artifact_id);
  for (const name of ['candidate_commit','candidate_tree']) assert.match(binding[name], commit);
  for (const name of ['verified_rehearsal_receipt_sha256','apply_receipt_sha256','target_catalog_fingerprint','target_ledger_sha256','target_ledger_metadata_sha256'])
    assert.match(binding[name], digest);
  const counts = binding.target_catalog_counts;
  assert.ok(Number.isSafeInteger(counts?.functions) && counts.functions > 0);
  assert.ok(Object.values(counts).every(value => Number.isSafeInteger(value) && value >= 0));
  return binding;
}

export function assertBoundCurrent429Ledger(rows, binding) {
  assert.equal(rows.length, binding.target_ledger_count);
  assert.equal(rows.at(-1)?.version, binding.target_ledger_head);
  assert.equal(stableJsonFileSha256(rows), binding.target_ledger_sha256, 'Production ledger data differs from the signed apply readback');
}

export function resolveActiveReleaseSchemaTarget(root) {
  const source = resolveReleaseSchemaTarget(root);
  const input = JSON.parse(readFileSync(resolve(root, 'release/schema-alignment-input.json')));
  if (!input.current429_deployment) return source;
  assert.deepEqual(input.current429_deployment.plan, current429DeploymentPlan);
  const expectedDigest = input.current429_deployment.binding_sha256;
  if (expectedDigest == null) return {...source, forwardPending: true};
  const path = resolve(root, current429ReleaseBindingPath);
  assert.equal(lstatSync(path).isFile(), true);
  const bytes = readFileSync(path);
  assert.equal(sha(bytes), expectedDigest, 'Exact current429 release evidence bytes required');
  const forward = validateAppliedCurrent429Binding(JSON.parse(bytes));
  return {...source, forward, deploymentCatalog: null, deploymentFingerprint: forward.target_catalog_fingerprint,
    deploymentCounts: forward.target_catalog_counts, profileSha256: expectedDigest,
    profilePath: current429ReleaseBindingPath, profileQualification: 'SIGNED_CURRENT429_POST_APPLY_READBACK'};
}
