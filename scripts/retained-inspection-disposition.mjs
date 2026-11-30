import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { stableJson } from './disaster-recovery-crypto.mjs';

// The whole original review is retained privately. Its content hash is public.
// Reconstructing it on a new restore requires every reviewed tuple and snapshot.
const original = {
  "run": 46336985593,
  "backup": 41769104306,
  "archive": "2dd0146f64d910fca19016c8915467b83f386daa8802daa1a71a4a75ddeef3dc",
  "project": "rqquvtjdmugpigbndmne",
  "restore": {
    "restore_id": "a5be8f0f-6c9a-401a-b73d-7815acd137a8",
    "authority_generation": "1",
    "final_manifest_sha256": "a73e04acb35d518be1f84f3d6507d63f9121d49051d7bf0646a3f84994e79dcd"
  },
  "result": {
    "artifact": "inspections-diagnostic-46336985593/reconciliation.cms",
    "bytes": 18121,
    "sha256": "79f3a832490c63e7510434268436c988e7e27dfba8aef96ff82c0bc65993f633"
  },
  "snapshots_sha256": "5403aaa8c3863442156d677862d88365970597684244571d5bb0f243205c2941"
};
export const retainedDispositionSha256 = 'fbb35d8a6cd822f7191ad816d04e6392caaa604da44b24385b46f98f15b4fd26';

export function retainedDisposition(diagnostic) {
  const snapshots = createHash('sha256')
    .update(stableJson(diagnostic.pre_restore_snapshot_metadata)).digest('hex');
  assert.equal(snapshots, original.snapshots_sha256, 'The original pre-restore snapshots must match');
  const reviewed = {
    schema: 'custodial.Root-reviewed-isolated-restore-disposition.v1',
    state: 'ROOT_REVIEWED_EXACT_NINE_EXPECTED_EMPTY_TARGET_POPULATION_DIFFERENCES',
    original_run: original.run,
    original_restore_identity: original.restore,
    original_result: original.result,
    backup_run: original.backup,
    archive_digest: original.archive,
    project_ref: original.project,
    expected_manifest_database_tables: 219,
    expected_manifest_database_rows: 80335,
    expected_storage_sql_tables: 10,
    ACCEPTED_LOSS_authorized: false,
    production_change_authorized_by_this_receipt: false,
    decisions: diagnostic.open_discrepancies.map(tuple => ({
      category: tuple.category, disposition: 'RESOLVED',
      resolution: tuple.category === 'release_identity'
        ? 'The disposable target started with its one local release identity. The signed archive restores five release identities.'
        : 'The signed archive populated an empty category in the disposable database. Native text import matched before the isolated authority invalidation.',
      exact_original_discrepancy: tuple,
      evidence: {
        original_metadata: original.result,
        archive_digest: original.archive,
        native_text_import: diagnostic.manifest.native_text_import,
        storage_sql: diagnostic.manifest.storage_sql,
        comparison_before_authority_invalidation: true,
      },
    })),
  };
  return stableJson(reviewed);
}
