import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { splitSchemaStatements } from './isolated-event-owner-schema.mjs';
import { verifyArchivedLedgerV2 } from './backup-ledger-binding-v2.mjs';
import { readVerifiedMigrationTargetCaptureSource } from './disaster-recovery-archive.mjs';
import { readVerifiedImmutableArchiveOwnerProfile } from './immutable-private-owner-profile.mjs';

const file = '20261214131300_teton_weekly_and_manager_browser.sql';
const sqlDigest = 'b2c77ff04067be2f38a15062624276b7cc47dad7118da5315c99e392c9a48343';
const bodyDigest = 'c1db40bf0ba37c95eb8bf36e5dcb08e1122ef5aa184e530ded1c14b33fad6efd';
const planDigest = '9ba55eb48f4b05100977cc78f5ddc0cd682d6103e63ead9df6b180cac4b246a6';
const sourcePinsSha256 = '73a9b5c12b549a31c98467e49ca9736951c23e87d4d2e1ab0e153e5ac9a6958a'; // Bound only by the offline post-437 source preparer.
const sha = value => createHash('sha256').update(value).digest('hex');

function originalBytes(relative, limit) {
  const path = new URL(relative, import.meta.url);
  const st = lstatSync(path);
  assert.ok(st.isFile() && st.nlink === 1 && st.size > 0 && st.size <= limit);
  return readFileSync(path);
}

export function readCurrent437TetonPlan() {
  const canonical = originalBytes('../supabase/migrations/' + file, 65536);
  const reviewed = originalBytes('../release/pending-reviewed-sql/' + file, 65536);
  assert.deepEqual(reviewed, canonical);
  assert.equal(sha(reviewed), sqlDigest);
  const sql = new TextDecoder('utf-8', {fatal:true}).decode(reviewed);
  const {statements, psqlGuards} = splitSchemaStatements(sql);
  const keyword = s => s.tokens[0].value.toLowerCase();
  assert.equal(psqlGuards, 0);
  assert.deepEqual([keyword(statements[0]), keyword(statements.at(-1))], ['begin','commit']);
  assert.equal(statements[0].tokens.length, 2);
  assert.equal(statements.at(-1).tokens.length, 2);
  const forbidden = new Set(['begin','start','commit','end','rollback','abort','savepoint','release','prepare']);
  assert.ok(statements.length > 2 && statements.slice(1,-1).every(s => !forbidden.has(keyword(s))));
  const body = sql.slice(statements[0].end, statements.at(-1).tokens[0].start);
  assert.equal(body[0], '\n');
  assert.equal(sha(body.slice(1)), bodyDigest);
  const version = file.slice(0,14);
  assert.equal(sha(JSON.stringify([[file,version,sqlDigest]])), planDigest);
  return Object.freeze({pending:Object.freeze([Object.freeze({file,version,sql,body,sha256:sqlDigest})]),
    plan_sha256:planDigest,expected_target_ledger_count:438,expected_target_ledger_head:version});
}

// Compare the normal collector's full version/name/statements rows. Its caller
// remains responsible for authenticated capture, catalog comparison and rollback.
export function assertCurrent438TetonAppend(originalLedger, targetLedger) {
  const item=readCurrent437TetonPlan().pending[0];
  assert.equal(originalLedger.length,437);
  assert.equal(originalLedger.at(-1)?.version,'20261130160100');
  assert.equal(targetLedger.length,438);
  assert.deepEqual(targetLedger.slice(0,437),originalLedger);
  assert.ok(originalLedger.every((row,i)=>row.version<item.version && (!i || originalLedger[i-1].version<row.version)));
  assert.deepEqual(targetLedger.at(-1),{version:item.version,name:item.file.slice(15,-4),statements:[item.sql]});
}

export function witnessedPins() {
  assert.match(sourcePinsSha256 ?? '', /^[a-f0-9]{64}$/, '437 signed backup and original release recording required');
  const bytes = originalBytes('../release/current437-teton-source-pins.json', 16384);
  assert.equal(sha(bytes), sourcePinsSha256);
  const pins = JSON.parse(bytes);
  assert.equal(pins.schema, 'custodial.teton-post437-forward-source.v1');
  assert.equal(pins.predecessor_run, '49283051392');
  assert.equal(pins.predecessor_plan_sha256, '7608a0e85ec69508b5ae63477428eba875c88a96d58760a3b67d0f898e5d608a');
  assert.equal(pins.pending_plan_sha256, planDigest);
  assert.equal(pins.production_mutation_authorized, false);
  return pins;
}

function inspectSealedMetadata(archive) {
  const pins = witnessedPins();
  // The project's authenticated archive context and original member handles are
  // required. An extracted JSON summary or independently assembled object cannot enter.
  const original = readVerifiedMigrationTargetCaptureSource(archive);
  const {sourceBinding:src, binding, catalog, ledger} = original;
  verifyArchivedLedgerV2({summary:src.summary,binding,catalog,ledger});
  const completion=catalog.constraints.filter(r=>r.schema_name==='public' && r.table_name==='completion_responses' &&
    r.constraint_type==='c' && r.validated===false);
  assert.deepEqual(completion,[{schema_name:'public',table_name:'completion_responses',
    constraint_name:'completion_responses_client_completion_id_uuid',constraint_type:'c',validated:false,
    definition:"CHECK (client_completion_id IS NULL OR client_completion_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'::text) NOT VALID"}]);
  const sourceTables=new Set(catalog.tables.filter(r=>r.schema_name==='custodial_leadership_private').map(r=>r.table_name));
  for(const table of ['manager_inspection_results','manager_inspection_messenger_receipts','insights_archive_previews','insights_archived_sessions'])
    assert.ok(sourceTables.has(table),'Original recorded 437 table missing');

  assert.equal(src.archive_digest,pins.archive_digest);
  assert.equal(src.project_ref,pins.project_ref);
  assert.equal(binding.captured_migration_head,'20261130160100');
  assert.equal(binding.captured_ledger_count,437);
  assert.equal(binding.catalog_fingerprint,pins.catalog_fingerprint);
  assert.equal(binding.ledger_sha256,pins.ledger_tuple_sha256);
  assert.equal(binding.ledger_contract.source_bindings_sha256,pins.source_bindings_sha256);
  assert.deepEqual(binding.ledger_contract.deployed_release,pins.deployed_release);
  for (const [key,value] of Object.entries(pins.archive_source_identity)) assert.equal(src.source_identity[key],value,key);
  assert.equal(src.source_identity.release.release_id,pins.deployed_release.release_id);
  assert.equal(src.source_identity.release.details_json.current429_apply_run_id,pins.predecessor_run);
  assert.equal(src.source_identity.release.details_json.current429_plan_sha256,pins.predecessor_plan_sha256);
  return {pins,original};
}

// The shortest qualification reads the authenticated named catalog and ledger only.
export function readVerifiedCurrent437TetonSourceMetadata(archive) {
  const {pins,original}=inspectSealedMetadata(archive);
  assert.equal(readVerifiedMigrationTargetCaptureSource(archive),original);
  return Object.freeze({scope:'original_signed_source_metadata_only',archive_digest:pins.archive_digest,
    source_ledger_count:437,source_ledger_head:original.binding.captured_migration_head,
    source_catalog_fingerprint:original.binding.catalog_fingerprint,source_tuple_sha256:original.binding.ledger_sha256,
    pending_plan_sha256:planDigest,production_mutation_authorized:false});
}

export function readVerifiedCurrent437TetonForwardQualificationSource(archive) {
  const {pins,original}=inspectSealedMetadata(archive);
  const {sourceBinding:src,binding,ledger}=original;
  assert.deepEqual(readVerifiedImmutableArchiveOwnerProfile(archive),{id:'immutable-private-current-postgres',actor:'postgres'});
  const plan=readCurrent437TetonPlan(), next=plan.pending[0];
  assert.ok(next.version>binding.captured_migration_head &&
    ledger.every(row=>row.version!==next.version && row.name!==file.slice(15,-4)));
  const assertCurrent=()=>{
    assert.deepEqual(witnessedPins(),pins);
    assert.equal(readVerifiedMigrationTargetCaptureSource(archive),original);
    assert.deepEqual(readVerifiedImmutableArchiveOwnerProfile(archive),{id:'immutable-private-current-postgres',actor:'postgres'});
    assert.deepEqual(readCurrent437TetonPlan(),plan);
  };
  assertCurrent();
  return Object.freeze({...plan,source_ledger_count:437,source_ledger_head:binding.captured_migration_head,
    source_ledger_file_sha256:src.source_identity.migration_ledger_sha256,source_catalog_fingerprint:binding.catalog_fingerprint,
    archive_digest:src.archive_digest,source_inventory:{baseline:437,forward_files:[next.file]},production_mutation_authorized:false,assertCurrent});
}
