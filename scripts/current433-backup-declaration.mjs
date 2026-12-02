import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {ledgerMetadataDigest,sourceBindingsDigest,validateBackupLedgerDeclarationV2} from './backup-ledger-binding-v2.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const releaseKeys=['release_id','backend_commit','frontend_commit','migration_head','migration_manifest_sha256'];
const tail=[
 ['20261126010759_rebind_installed_gps_and_dashboard_restore_inventory.sql','a765fd1ae80601543fc8995f74c6e3780ddb4915ece679d9ebbed6d6eda0b63f'],
 ['20261126010800_custodial_feedback_create_current_employee.sql','6d2a67a70a7491223f3fd8ef07020f63c56fcb12d22f2511b5f008617c821175'],
 ['20261126010801_custodial_phone_assignment_epoch_and_initial_fill.sql','2e3599a820939bc09fad971511eaf93dc319605c57963cc120b9aca18d8f3f45'],
 ['20261126010802_msg_set_memphis_thread_context_for_turn.sql','ddf25785324f8c3b2e28d239705e1162e3630d58752f965905d0a1acf9cfbe8a'],
];
const plan='e4c75bc238aaf08c64ac6205bfd2c7910d99e59608b532a1e98e698e0e76ecde';
const inspectedTail=[...tail,
 ['20261129170000_manager_inspections.sql','ef086ca41e286c2027fc863f835b4e6f1ac5cb6ae27dd1a5a8e0cffbf6cebe27'],
 ['20261129170100_manager_inspection_feedback.sql','c7bbbe047eb2364a0ada74a50096cb5d7f29401d973cdc18664f64d45ce14249'],
 ['20261130160000_insights_selected_test_records.sql','d311aa0457d531e7ffaf9f12e0d0d14ec316129f24c70dcb782775de34c4fca1'],
 ['20261130160100_manager_inspection_history_pages.sql','315b1817511a2a1898a2bf89aafcbe743e953eefb7fdb855146c8cb3e7cb740a'],
];
const inspectionPlan='7608a0e85ec69508b5ae63477428eba875c88a96d58760a3b67d0f898e5d608a';
export function prepareCurrent433BackupDeclaration(options){
  return prepareBackupDeclaration(options,plan,tail);
}
export function prepareCurrent437BackupDeclaration(options){
  assert.equal(sha(options.runtimeContract),'503396d7eb21196870d625fa321d5574e8e0f3b61a4ac1c3a34a691e6184645f','Exact deployed 437 runtime contract required');
  return prepareBackupDeclaration(options,inspectionPlan,inspectedTail);
}
function prepareBackupDeclaration({prior, binding, recordedRelease, readSource},expectedPlan,sources) {
  validateBackupLedgerDeclarationV2(prior);
  assert.equal(prior.activation_status,'active');
  assert.equal(prior.observed_ledger_count,429);
  assert.equal(prior.ledger_sha256,'abc5633aace4c2993ac4acefe61c7f8f56de561a33a15564e382a0a235f6012a');
  assert.equal(binding.schema,'custodial.current429-verified-deployment.v1');
  assert.equal(binding.plan_sha256,expectedPlan);
  assert.equal(binding.target_ledger_count,prior.observed_ledger_count+sources.length);
  assert.equal(binding.target_ledger_head,sources.at(-1)[0].slice(0,14));
  assert.match(binding.run_id,/^[1-9][0-9]*$/);
  assert.equal(binding.run_attempt,'1');
  assert.equal(recordedRelease.status,'deployed');
  assert.equal(recordedRelease.migration_head,binding.target_ledger_head);
  assert.equal(recordedRelease.details_json.current429_plan_sha256,expectedPlan);
  assert.equal(recordedRelease.details_json.current429_apply_run_id,binding.run_id);
  assert.equal(recordedRelease.details_json.production_ledger_sha256,binding.target_ledger_sha256);
  assert.equal(recordedRelease.details_json.observed_production_schema_fingerprint,binding.target_catalog_fingerprint);
  const services=recordedRelease.details_json.recovery_service_identity;
  assert.equal(services.backend.deployment_commit,recordedRelease.backend_commit);
  assert.equal(services.static_weekly_control_plane.deployment_commit,recordedRelease.details_json.static_render_commit);
  assert.notEqual(services.backend.service_id,services.static_weekly_control_plane.service_id);
  for(const role of ['backend','static_weekly_control_plane']){
    assert.match(services[role].service_id,/^srv-[a-z0-9]+$/);
    assert.match(services[role].deployment_id,/^dep-[a-z0-9]+$/);
  }
  const staged=sources.map(([source_file,sql_sha256])=>{
    assert.equal(sha(readSource(source_file)),sql_sha256,'The exact reviewed SQL archive file is required');
    return {ledger_version:source_file.slice(0,14),ledger_name:source_file.slice(15,-4),
      statement_index:0,source_location:'retained_installed',source_file,sql_sha256};
  });
  const ledger=[...prior.ledger,...staged.map(row=>({version:row.ledger_version,name:row.ledger_name,
    statement_sha256:[row.sql_sha256]}))];
  const ledgerSha=ledgerMetadataDigest(ledger);
  assert.equal(ledgerSha,binding.target_ledger_metadata_sha256,'Signed installed ledger metadata differs from reviewed SQL lineage');
  const sourceBindings=[...prior.source_bindings,...staged];
  const next={...prior,observed_ledger_count:binding.target_ledger_count,observed_ledger_head:binding.target_ledger_head,
    observed_catalog_fingerprint:binding.target_catalog_fingerprint,ledger,ledger_sha256:ledgerSha,
    source_bindings:sourceBindings,source_bindings_sha256:sourceBindingsDigest(sourceBindings),
    deployed_release:Object.fromEntries(releaseKeys.map(key=>[key,recordedRelease[key]]))};
  validateBackupLedgerDeclarationV2(next);
  return next;
}
