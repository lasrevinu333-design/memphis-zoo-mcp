import assert from 'node:assert/strict';
import {witnessedPins} from './current437-teton-forward-source.mjs';
export const release=Object.freeze({
  "runId": "49631473940",
  "archiveDigest": "67238f11fcf47050248653733271bef8bf04c516ecea9939238dcd70d3a2138f",
  "projectRef": "rqquvtjdmugpigbndmne",
  "sourceCount": 437,
  "sourceHead": "20261130160100",
  "sourceLedgerSha256": "4f0660ea9531ae7fc7debc535015c1f5c057a23ba4d0f51565bc7f028ded3850",
  "sourceTupleSha256": "3511f022c90c4fc606163b7c271c008b7c2467c5f9fb121fd4a0a4006f7fa305",
  "sourceCatalog": "92614a0dd598ecc261d634e00819cd045bb42acb50418b7222471559b08fc850"
});
const p=witnessedPins();
assert.equal(release.runId,p.backup_run_id);
assert.equal(release.archiveDigest,p.archive_digest);
assert.equal(release.projectRef,p.project_ref);
assert.equal(release.sourceLedgerSha256,p.archive_source_identity.migration_ledger_sha256);
assert.equal(release.sourceTupleSha256,p.ledger_tuple_sha256);
assert.equal(release.sourceCatalog,p.catalog_fingerprint);
