import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstatSync,readFileSync} from 'node:fs';
import {verifyArchivedLedgerV2} from './backup-ledger-binding-v2.mjs';
import {readVerifiedMigrationTargetCaptureSource,readVerifiedArchiveSourceBinding} from './disaster-recovery-archive.mjs';
import {readVerifiedImmutableArchiveOwnerProfile} from './immutable-private-owner-profile.mjs';
import {splitSchemaStatements} from './isolated-event-owner-schema.mjs';
import {readVerifiedCurrent428ForwardQualificationSource} from './current428-forward-qualification-source.mjs';
import {current429ApplicationSchemaSha256} from './immutable-current429-realtime-types.mjs';
import {current429BackupDigest} from './immutable-current429-recurring-receipt-source.mjs';

export const current429 = Object.freeze({
  runId:'47698206266',
  artifactId:'16007906748',
  ciphertextBytes:104279120,
  ciphertextSha256:'e1208b6a97d929d51fd3691afa3815c668adbde436bb4eab94a118329278bc6d',
  archiveDigest:current429BackupDigest,
  producerCommit:'75c5ef7badbd4e0298830a53460ec38aaf404c20',
  producerTree:'1b68053e55857f2ea8bc8b3eb04cc6e37f2f71dc',
  projectRef:'rqquvtjdmugpigbndmne',
  sourceCount:429,
  sourceHead:'20261122145828',
  sourceLedgerSha256:'9ecf46a88a43308ec6c0f862ffbf803ae3366ab88f838e276c79dcefc8fd35fc',
  sourceTupleSha256:'abc5633aace4c2993ac4acefe61c7f8f56de561a33a15564e382a0a235f6012a',
  sourceCatalog:'52104aa4ab0ada870ac17d6ad7d3bc014a374873c7ca0c54e179e01b632e0f3d',
});

const refs=Object.freeze([
 ['20261126010759_rebind_installed_gps_and_dashboard_restore_inventory.sql','a765fd1ae80601543fc8995f74c6e3780ddb4915ece679d9ebbed6d6eda0b63f'],
 ['20261126010800_custodial_feedback_create_current_employee.sql','6d2a67a70a7491223f3fd8ef07020f63c56fcb12d22f2511b5f008617c821175'],
 ['20261126010801_custodial_phone_assignment_epoch_and_initial_fill.sql','2e3599a820939bc09fad971511eaf93dc319605c57963cc120b9aca18d8f3f45'],
 ['20261126010802_msg_set_memphis_thread_context_for_turn.sql','ddf25785324f8c3b2e28d239705e1162e3630d58752f965905d0a1acf9cfbe8a'],
].map(Object.freeze));
const sha=value=>createHash('sha256').update(value).digest('hex');

function transactionBody(sql) {
  const {statements,psqlGuards}=splitSchemaStatements(sql);
  assert.equal(psqlGuards,0);
  const keyword=statement=>statement?.tokens[0]?.value.toLowerCase();
  assert.equal(keyword(statements[0]),'begin');
  assert.equal(keyword(statements.at(-1)),'commit');
  assert.equal(statements[0].tokens.length,2);
  assert.equal(statements.at(-1).tokens.length,2);
  assert.ok(statements.length>2);
  for(const statement of statements.slice(1,-1))
    assert.ok(!['begin','start','commit','end','rollback','abort','savepoint','release','prepare'].includes(keyword(statement)));
  return sql.slice(statements[0].end,statements.at(-1).tokens[0].start);
}

function readPinnedPlan(directory, files, startingCount) {
  const pending=files.map(([file,digest])=>{
    const path=new URL('../release/'+directory+'/'+file,import.meta.url);
    const state=lstatSync(path);
    assert.ok(state.isFile()&&state.nlink===1&&state.size>0&&state.size<65536);
    const bytes=readFileSync(path);
    assert.equal(sha(bytes),digest,'Exact reviewed forward bytes required');
    const sql=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    return Object.freeze({file,version:file.slice(0,14),sha256:digest,sql,body:transactionBody(sql)});
  });
  return Object.freeze({pending:Object.freeze(pending),
    plan_sha256:sha(JSON.stringify(pending.map(({file,version,sha256})=>[file,version,sha256]))),
    expected_target_ledger_count:startingCount+pending.length,expected_target_ledger_head:pending.at(-1).version});
}

export function readCurrent429Plan() {
  return readPinnedPlan('pending-reviewed-sql',refs,current429.sourceCount);
}

// The rollback-only scope and the integrated release share these two exact inputs.
export function readInspectionRollbackPlan() {
  return readPinnedPlan('inspections-rollback-sql',[
    ['20261129170000_manager_inspections.sql','ef086ca41e286c2027fc863f835b4e6f1ac5cb6ae27dd1a5a8e0cffbf6cebe27'],
    ['20261129170100_manager_inspection_feedback.sql','c7bbbe047eb2364a0ada74a50096cb5d7f29401d973cdc18664f64d45ce14249'],
  ],433);
}

// Production and qualification derive the same ordered, byte-bound eight-migration plan.
export function readInspectionReleasePlan() {
  const additions=readPinnedPlan('pending-reviewed-sql',[
    ['20261130160000_insights_selected_test_records.sql','d311aa0457d531e7ffaf9f12e0d0d14ec316129f24c70dcb782775de34c4fca1'],
    ['20261130160100_manager_inspection_history_pages.sql','315b1817511a2a1898a2bf89aafcbe743e953eefb7fdb855146c8cb3e7cb740a'],
  ],435);
  const pending=Object.freeze([...readCurrent429Plan().pending,...readInspectionRollbackPlan().pending,...additions.pending]);
  assert.ok(pending.every((row,i)=>i===0||row.version>pending[i-1].version));
  return Object.freeze({pending,plan_sha256:sha(JSON.stringify(pending.map(({file,version,sha256})=>[file,version,sha256]))),
    expected_target_ledger_count:current429.sourceCount+pending.length,expected_target_ledger_head:pending.at(-1).version});
}

// Check the exact backup pins after authenticating and validating the archive.
export function assertCurrent429ForwardMetadata({sourceBinding:s,binding}) {
  assert.equal(s.archive_digest,current429.archiveDigest);
  assert.equal(s.project_ref,current429.projectRef);
  assert.equal(s.source_identity.application_schema_sha256,current429ApplicationSchemaSha256);
  assert.equal(s.source_identity.backup_tool_commit,current429.producerCommit);
  assert.equal(s.source_identity.backup_tool_tree,current429.producerTree);
  assert.equal(s.source_identity.migration_ledger_sha256,current429.sourceLedgerSha256);
  assert.equal(binding.captured_migration_head,current429.sourceHead);
  assert.equal(binding.captured_ledger_count,current429.sourceCount);
  assert.equal(binding.ledger_sha256,current429.sourceTupleSha256);
  assert.equal(binding.catalog_fingerprint,current429.sourceCatalog);
}

export function readVerifiedCurrent429ForwardQualificationSource(archive) {
  const original=readVerifiedMigrationTargetCaptureSource(archive);
  const {sourceBinding,binding,catalog,ledger}=original;
  verifyArchivedLedgerV2({summary:sourceBinding.summary,binding,catalog,ledger});
  assertCurrent429ForwardMetadata(original);
  const owner={id:'immutable-private-current-postgres',actor:'postgres'};
  assert.deepEqual(readVerifiedImmutableArchiveOwnerProfile(archive),owner);
  const plan=readCurrent429Plan();
  assert.ok(plan.pending.every(item=>item.version>current429.sourceHead&&
    !ledger.some(row=>row.version===item.version||row.name===item.file.slice(15,-4))));
  const assertCurrent=()=>{
    assert.equal(readVerifiedMigrationTargetCaptureSource(archive),original);
    assert.deepEqual(readVerifiedImmutableArchiveOwnerProfile(archive),owner);
    assert.deepEqual(readCurrent429Plan(),plan);
  };
  assertCurrent();
  return Object.freeze({...plan,archive_digest:current429.archiveDigest,
    source_ledger_count:current429.sourceCount,source_ledger_head:current429.sourceHead,
    source_ledger_file_sha256:current429.sourceLedgerSha256,source_catalog_fingerprint:current429.sourceCatalog,
    source_inventory:{baseline:current429.sourceCount,forward_files:plan.pending.map(item=>item.file)},
    production_mutation_authorized:false,assertCurrent});
}

export function readPrivateForwardQualificationSource(archive) {
  return readVerifiedArchiveSourceBinding(archive).archive_digest===current429.archiveDigest
    ? readVerifiedCurrent429ForwardQualificationSource(archive)
    : readVerifiedCurrent428ForwardQualificationSource(archive);
}
