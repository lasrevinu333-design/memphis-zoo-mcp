import assert from 'node:assert/strict';
import {copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readMonitoredApplication} from './monitored-application.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const catalog = resolve(process.argv[2]);
const current = readMonitoredApplication(root,catalog);
const alignment = JSON.parse(readFileSync(join(root,'release/schema-alignment-input.json'),'utf8'));
const schemaDir = 'supabase/canonical';
const fingerprintFile = 'schema-fingerprint.txt';
const catalogFile = 'schema-fingerprint-input.json';
assert.equal(current.applicationFingerprint,readFileSync(join(catalog,schemaDir,fingerprintFile),'utf8').trim());
assert.match(current.canonicalInput.frontend_commit_sha,/^[0-9a-f]{40}$/);
assert.match(current.canonicalInput.frontend_release_manifest_sha256,/^[0-9a-f]{64}$/);
if (alignment.current429_deployment.binding_sha256 === null) {
  assert.equal(current.schemaTarget.forwardPending,true);
  assert.equal(current.schemaTarget.forward,undefined);
} else {
  assert.equal(current.schemaTarget.forward.archive_digest,alignment.current429_deployment.plan.archive_digest);
}

const scratch = mkdtempSync(join(tmpdir(),'custodial-monitor-inputs-'));
try {
  mkdirSync(join(scratch,schemaDir),{recursive:true});
  const dataPath = join(scratch,schemaDir,catalogFile);
  const stampPath = join(scratch,schemaDir,fingerprintFile);
  writeFileSync(dataPath,'{}');
  writeFileSync(stampPath,current.applicationFingerprint);
  assert.throws(()=>readMonitoredApplication(root,scratch),/reviewed capture/);
  writeFileSync(dataPath,readFileSync(join(catalog,schemaDir,catalogFile)));
  writeFileSync(stampPath,'0'.repeat(64));
  assert.throws(()=>readMonitoredApplication(root,scratch),{code:'ERR_ASSERTION'});

  const controller = join(scratch,'controller');
  mkdirSync(join(controller,'release'),{recursive:true});
  symlinkSync(join(root,'supabase'),join(controller,'supabase'),'dir');
  for (const name of ['production-target-schema-profile.json','monitored-application.json']) {
    copyFileSync(join(root,'release',name),join(controller,'release',name));
  }
  for (const change of [
    input=>delete input.current429_deployment,
    input=>{input.current429_deployment.plan.backup_run_id='45645963579';},
    input=>{input.current429_deployment.plan.archive_digest='0'.repeat(64);},
  ]) {
    const input=structuredClone(alignment);
    change(input);
    writeFileSync(join(controller,'release/schema-alignment-input.json'),JSON.stringify(input));
    assert.throws(()=>readMonitoredApplication(controller,catalog),{code:'ERR_ASSERTION'});
  }
} finally {
  rmSync(scratch,{recursive:true,force:true});
}
console.log(JSON.stringify({status:'PASS',archive:alignment.current429_deployment.plan.backup_run_id,
  application_fingerprint:current.applicationFingerprint,negative_controls:5}));
