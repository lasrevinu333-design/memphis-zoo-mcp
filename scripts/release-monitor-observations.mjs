import assert from 'node:assert/strict';

export function assertSchedulerObservation(scheduler, schedulerAttestation, applicationAttestation) {
  for (const key of ['release_id','frontend_commit_sha','schema_fingerprint']) {
    assert.equal(schedulerAttestation[key], applicationAttestation[key], `scheduler ${key} differs from the signed application identity`);
  }
  assert.equal(scheduler.ok, true, 'static weekly scheduler readiness is not green');
  assert.equal(scheduler.data?.ready, true, 'static weekly scheduler authority is not ready');
  assert.equal(scheduler.data?.solver?.available, true, 'static weekly HiGHS solver is unavailable');
  for (const field of ['release_id','backend_commit_sha','backend_tree_sha','frontend_commit_sha','schema_fingerprint']) {
    assert.equal(scheduler.release_identity?.[field], schedulerAttestation[field], `static weekly scheduler ${field} is not the signed exact scheduler identity`);
  }
}
