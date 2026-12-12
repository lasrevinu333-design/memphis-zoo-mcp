import { realpathSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  materializeVerifiedArchive, openVerifiedRestoreTableData, decodeRestoreTableRowLine,
  postgresTextColumnsLineEncoding, readVerifiedArchiveSourceBinding, readVerifiedStorageUploadInventory,
  assertVerifiedStorageUploadCurrent,
} from './disaster-recovery-archive.mjs';
import { requireSigningKey } from './disaster-recovery-crypto.mjs';
import { freshLocalStorageArchiveBinding, storageOwnerPrincipalId } from './disaster-recovery-storage.mjs';
import { requireOriginalStorageSize } from './backup-storage-object.mjs';

const source = Object.freeze({
  archive_digest: 'b9af0fe84aea83d1e9143198ee4f0ed00f8c58a338121297ca013fd74ea9191f',
  backup_tool_commit: '75c5ef7badbd4e0298830a53460ec38aaf404c20',
  backup_tool_tree: '1b68053e55857f2ea8bc8b3eb04cc6e37f2f71dc',
  migration_head: '20261122145828',
  migration_ledger_count: 429,
  migration_ledger_sha256: '9ecf46a88a43308ec6c0f862ffbf803ae3366ab88f838e276c79dcefc8fd35fc',
});
const expected = Object.freeze({ storage_bucket_count: 3, storage_object_count: 1, storage_bytes: 146239 });
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function requireMatch(condition) {
  if (!condition) throw new Error('Signed Storage metadata does not match the approved input.');
}

export function checkSource(binding, profile) {
  requireMatch(binding.archive_digest === source.archive_digest && profile.sourceBinding === binding
    && profile.source_profile === 'immutable-private-fresh-postgres'
    && profile.owner_profile?.id === 'immutable-private-current-postgres' && profile.owner_profile.actor === 'postgres'
    && binding.summary.format === 'memphis-zoo-disaster-recovery.v4');
  for (const [key, value] of Object.entries(source)) {
    if (key !== 'archive_digest') requireMatch(binding.source_identity[key] === value);
  }
  for (const [key, value] of Object.entries(expected)) requireMatch(binding.summary[key] === value);
}

const ownerCounts = () => ({ both_null: 0, legacy_only: 0, owner_id_only: 0, both_same: 0 });

// Pure DATA projection. Only the branded, signed caller below can produce the diagnostic receipt.
export function classifyRows(buckets, objects, inventory, totals) {
  requireMatch(buckets.length === totals.storage_bucket_count && objects.length === totals.storage_object_count
    && inventory.bucketRecords.length === buckets.length && inventory.objectRecords.length === objects.length);
  const expectedBuckets = new Set(inventory.bucketRecords.map(row => row.id));
  const visibility = new Map();
  const byBucket = { public: 0, private: 0 };
  const ownership = { public: ownerCounts(), private: ownerCounts() };
  for (const row of buckets) {
    requireMatch(typeof row.id === 'string' && row.id.length > 0 && expectedBuckets.delete(row.id)
      && (row.public === 'true' || row.public === 'false'));
    const kind = row.public === 'true' ? 'public' : 'private';
    visibility.set(row.id,kind);
    byBucket[kind]++;
  }
  requireMatch(expectedBuckets.size === 0);
  const originals = new Map(inventory.objectRecords.map(row => [row.object_id,row]));
  let bytes = 0;
  for (const row of objects) {
    const original = originals.get(row.id);
    const kind = visibility.get(row.bucket_id);
    requireMatch(uuid.test(row.id) && original && kind && typeof row.name === 'string'
      && original.bucket_id === row.bucket_id && original.name === row.name && originals.delete(row.id));
    requireMatch(Object.hasOwn(row,'owner') && Object.hasOwn(row,'owner_id'));
    for (const field of ['owner','owner_id']) {
      requireMatch(row[field] === null || (typeof row[field] === 'string' && uuid.test(row[field]) && row[field].trim() === row[field]));
    }
    storageOwnerPrincipalId(row);
    const category = row.owner === null
      ? (row.owner_id === null ? 'both_null' : 'owner_id_only')
      : (row.owner_id === null ? 'legacy_only' : 'both_same');
    ownership[kind][category]++;
    requireMatch(typeof row.metadata === 'string' && original.size_bytes === requireOriginalStorageSize({metadata:JSON.parse(row.metadata)}));
    bytes += original.size_bytes;
  }
  requireMatch(originals.size === 0 && Number.isSafeInteger(bytes) && bytes === totals.storage_bytes);
  return { bucket_count: buckets.length, buckets_by_visibility: byBucket, object_count: objects.length, object_bytes: bytes,
    objects_by_visibility_and_owner: ownership, signed_totals_match: true,
    original_matches_single_private_double_null: objects.length === 1 && ownership.private.both_null === 1 };
}

async function readOriginalRows(archive, name, count) {
  const data = openVerifiedRestoreTableData(archive, 'storage', name);
  const rows = [];
  try {
    requireMatch(data.table.row_count === String(count) && data.table.data_encoding === postgresTextColumnsLineEncoding);
    const lines=createInterface({input:data.stream,crlfDelay:Infinity});
    for await (const line of lines) {
      requireMatch(rows.length < count);
      rows.push(JSON.parse(decodeRestoreTableRowLine(line, data.table)));
    }
    await data.verified;
    requireMatch(rows.length === count);
    return rows;
  } finally {
    await data.close();
  }
}

export async function projectVerifiedRows(archive, totals) {
  const binding = readVerifiedArchiveSourceBinding(archive);
  const inventory = readVerifiedStorageUploadInventory(archive);
  requireMatch(inventory.sourceBinding === binding);
  const buckets = await readOriginalRows(archive,'buckets',totals.storage_bucket_count);
  const objects = await readOriginalRows(archive,'objects',totals.storage_object_count);
  const counts = classifyRows(buckets,objects,inventory,totals);
  assertVerifiedStorageUploadCurrent(archive);
  requireMatch(readVerifiedArchiveSourceBinding(archive) === binding);
  return counts;
}

export async function measureArchive(archive) {
  const binding = readVerifiedArchiveSourceBinding(archive);
  checkSource(binding,freshLocalStorageArchiveBinding(archive));
  const counts = await projectVerifiedRows(archive,expected);
  requireMatch(readVerifiedArchiveSourceBinding(archive) === binding);
  return { schema:'custodial.current429-signed-storage-metadata.v1', backup_run_id:'47982306332', ...source, ...counts };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let phase = 'workflow';
  try {
    const env = process.env;
    requireMatch(env.GITHUB_REPOSITORY === 'lasrevinu333-design/memphis-zoo-mcp'
      && env.GITHUB_REF === 'refs/heads/codex/custodial-429-rehearsal-preparation'
      && env.GITHUB_ACTOR === 'lasrevinu333-design' && env.GITHUB_TRIGGERING_ACTOR === env.GITHUB_ACTOR
      && env.GITHUB_RUN_ATTEMPT === '1' && /^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID)
      && /^[a-f0-9]{40}$/.test(env.GITHUB_SHA) && env.CURRENT429_EXPECTED_CANDIDATE === env.GITHUB_SHA
      && env.BACKUP_RUN_ID === '47982306332' && env.PRIVATE_REHEARSAL_SECONDARY_VM === 'true'
      && env.CURRENT429_STORAGE_METADATA_ONLY === 'true' && env.REHEARSAL_SCOPE === 'backup_only'
      && env.PRIVATE_CURRENT429_FORWARD_CAPTURE === 'true' && env.OFFICIAL_LOCAL_STORAGE_PROVIDER === 'true'
      && env.DEPLOY_CURRENT429_IF_VERIFIED === 'false');
    phase = 'encrypted-workspace';
    const work=realpathSync(env.RUNNER_TEMP), plaintext=realpathSync(env.RESTORE_SOURCE_DIR);
    const prefix='/mnt/actions-runner/.signed-current429.'+env.GITHUB_RUN_ID+'.';
    requireMatch(work.startsWith(prefix) && /^[a-zA-Z0-9]{8}\/encrypted\/work$/.test(work.slice(prefix.length))
      && plaintext.startsWith(work+'/') && /^rehearsal-plaintext\.[a-zA-Z0-9]{8}\/production-backup$/.test(plaintext.slice(work.length+1))
      && realpathSync(env.TMPDIR)===resolve(work,'../process-tmp')
      && statSync(work).dev === statSync(plaintext).dev && statSync(work).dev === statSync(env.TMPDIR).dev
      && statSync(work).dev !== statSync('/mnt/actions-runner').dev);
    phase = 'signature';
    const archive=materializeVerifiedArchive({ sourceDir:plaintext, archiveVerifyKey:requireSigningKey(env.RESTORE_ARCHIVE_VERIFY_KEY,'RESTORE_ARCHIVE_VERIFY_KEY'),
      archiveVerifyKeyId:env.RESTORE_ARCHIVE_VERIFY_KEY_ID, supportedFormats:['memphis-zoo-disaster-recovery.v4'],
      requiredEntries:['backup-summary.json','inventory/table-catalog.json','inventory/storage-buckets.json','inventory/storage-objects.json'] });
    phase = 'signed-metadata';
    let report;
    try { report = await measureArchive(archive); } finally { archive.cleanup(); }
    console.log(JSON.stringify({...report, diagnostic_run_id:env.GITHUB_RUN_ID, diagnostic_attempt:1, diagnostic_commit:env.GITHUB_SHA}));
  } catch {
    console.error('Signed Storage metadata diagnostic refused at ' + phase + '.');
    process.exitCode=1;
  }
}
