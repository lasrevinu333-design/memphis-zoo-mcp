// The original application remains deployed between schema installation and
// service rollout. Use its real identity. Never infer an application upgrade.
// Input must come from the separate verified service-profile and retained-stage
// readers. This comparison has no network, activation or file-writing path.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {ledgerMetadataDigest,sourceBindingsDigest,validateBackupLedgerDeclarationV2}
  from './backup-ledger-binding-v2.mjs';
const hash=/^[0-9a-f]{64}$/;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const stages=new Map([
  [438,['custodial.teton438-verified-deployment.v1','9ba55eb48f4b05100977cc78f5ddc0cd682d6103e63ead9df6b180cac4b246a6']],
  [462,['custodial.scheduler462-verified-deployment.v1','234f051460a132691850c8d80740ea8254d959c8d7f5cd5049348d59491be259']]
]);

export function prepareScheduleBackupCandidate({prior,binding,release,retained,observedRawLedgerSha256,observedCatalog}){
  validateBackupLedgerDeclarationV2(prior);
  assert.equal(prior.observed_ledger_count,437);
  assert.equal(prior.activation_status,'active');
  assert.deepEqual(prior,JSON.parse(readFileSync(new URL('../release/production-backup-source-extension-v2.ledger437.active.json',import.meta.url))));
  assert.equal(release.status,'deployed');
  for(const [k,v] of Object.entries(prior.deployed_release))assert.equal(release[k],v,'Application identity changed');
  const n=binding.target_ledger_count;
  assert.ok(stages.has(n));
  assert.deepEqual([binding.schema,binding.plan_sha256],stages.get(n));
  assert.equal(binding.candidate_commit,'a3877cec2ed325291e077ceb9cec07054476e04a');
  assert.equal(binding.candidate_tree,'a862e4a2ba5ae74b010700b2822ad33f69467bbe');
  assert.match(binding.run_id,/^[1-9][0-9]{0,18}$/);
  assert.equal(binding.run_attempt,'1');
  assert.match(binding.postgres_transaction_id,/^[1-9][0-9]{0,19}$/);
  assert.match(observedCatalog,hash);
  assert.match(observedRawLedgerSha256,hash);
  assert.equal(binding.target_ledger_sha256,observedRawLedgerSha256);
  assert.equal(binding.target_catalog_fingerprint,observedCatalog);
  assert.notEqual(observedCatalog,prior.observed_catalog_fingerprint);
  const ledger=structuredClone(retained.rows);
  const source_bindings=structuredClone(retained.bindings);
  assert.equal(ledger.length,n);
  assert.equal(ledger.at(-1).version,binding.target_ledger_head);
  assert.deepEqual(ledger.slice(0,437),prior.ledger);
  assert.deepEqual(source_bindings.slice(0,207),prior.source_bindings);
  const ledger_sha256=ledgerMetadataDigest(ledger),source_bindings_sha256=sourceBindingsDigest(source_bindings);
  assert.equal(ledger_sha256,binding.target_ledger_metadata_sha256);
  assert.equal(source_bindings.length,n===438?208:232);
  if(n===438)assert.match(binding.verified_readback_sha256,hash);
  else {
    assert.equal(binding.package_sha256,'2f663ce8b6664e4856d660b8c5082fae717b1d8375b8d5a32fb9f4a1ed058aa4');
    assert.match(binding.verified_sha256,hash);
    assert.equal(binding.source_bindings_sha256,source_bindings_sha256);
    assert.equal(binding.retained_originals,source_bindings.length);
    assert.equal(binding.original_transaction_readback,'COMMITTED');
    assert.equal(binding.production_target_verified,true);
    assert.equal(binding.application_locks_release_verified,true);
    assert.equal(binding.retry_safe,false);
    assert.equal(binding.publication_verified,false);
  }
  const result={...structuredClone(prior),activation_status:'candidate',ledger,ledger_sha256,source_bindings,
    source_bindings_sha256,observed_ledger_count:n,observed_ledger_head:binding.target_ledger_head,
    observed_catalog_fingerprint:observedCatalog};
  validateBackupLedgerDeclarationV2(result);
  for(const record of source_bindings){
    const bytes=retained.readSource(record.source_file,record.source_location);
    assert.ok(Buffer.isBuffer(bytes)&&sha(bytes)===record.sql_sha256,'Original source missing or changed');
  }
  assert.deepEqual(retained.rows,ledger);
  assert.deepEqual(retained.bindings,source_bindings);
  return result;
}
