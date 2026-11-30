import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstatSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {resolveActiveReleaseSchemaTarget} from './current429-release-binding.mjs';
import {fingerprintSchemaCatalog} from './schema-fingerprint-catalog.mjs';

export function readMonitoredApplication(root, catalogRoot) {
  const canonicalInput = JSON.parse(readFileSync(join(root,'release/monitored-application.json'),'utf8'));
  // A missing forward declaration must never activate the historical controller target.
  const schemaTarget = resolveActiveReleaseSchemaTarget(root);
  assert.ok(schemaTarget.forwardPending || schemaTarget.forward, 'Monitored release requires the selected forward plan');
  assert.match(canonicalInput.frontend_commit_sha, /^[a-f0-9]{40}$/);
  assert.match(canonicalInput.frontend_release_manifest_sha256, /^[a-f0-9]{64}$/);
  const catalogPath = join(catalogRoot,'supabase/canonical/schema-fingerprint-input.json');
  const fingerprintPath = join(catalogRoot,'supabase/canonical/schema-fingerprint.txt');
  assert.ok(lstatSync(catalogPath).isFile() && lstatSync(fingerprintPath).isFile());
  const bytes = readFileSync(catalogPath);
  const digest = createHash('sha256').update(bytes).digest('hex');
  assert.equal(digest,'988a56fca0d09f2b0cc08c25895d53e8b21ed83d79186b13d7f8707334c093c0',
    'Monitored application catalog differs from the reviewed capture');
  const applicationFingerprint = fingerprintSchemaCatalog(JSON.parse(bytes)).fingerprint;
  assert.equal(readFileSync(fingerprintPath,'utf8').trim(), applicationFingerprint);
  return {canonicalInput, schemaTarget, applicationFingerprint};
}
