import assert from 'node:assert/strict';
import {removeContextBatchConsumer} from '../immutable-context-batch-source.mjs';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {beforeDecember7Schedule,compactInspectionWorkflow} from './rehearsal-shell-source.mjs';

const sha=text=>createHash('sha256').update(text).digest('hex');
const bytes=readFileSync(new URL('../../release/installed-source/20261205_ordinary_catalog_diagnostic_inverse.json',import.meta.url),'utf8');
assert.equal(sha(bytes),'0dd084dda37ae2993a3357cd5583770adbbe1a63499f70f8d2ba4b95d5692959');
const packetBytes=readFileSync(new URL('../../release/installed-source/20261205_streamed_packet_inverse.json',import.meta.url),'utf8');
assert.equal(sha(packetBytes),'ae60620035b2da6baa28f5e7a19c76735e8915b2b485034f227ee082e4d94bfb');
const keyedBytes=readFileSync(new URL('../../release/installed-source/20261205_streamed_keyed_inverse.json',import.meta.url),'utf8');
assert.equal(sha(keyedBytes),'57fbf3881c96cb5a723dab4360b1e6b86eea8c08dbbea09031ff297130262853');
const batchBytes=readFileSync(new URL('../../release/installed-source/20261206_keyed_readback_batch_inverse.json',import.meta.url),'utf8');
assert.equal(sha(batchBytes),'2a5188efd2bea7481c73973ba4799c3d8dbc8d7213dd0d6c523446505af74186');
const budgetBytes=readFileSync(new URL('../../release/installed-source/20261207_secondary_vm_proof_budget_inverse.json',import.meta.url),'utf8');
assert.equal(sha(budgetBytes),'bc0a93c8b265e3d26b4f8e1cecc47e3a2bc9269746408f5e1f245e5164d81ab5');
const revisions=[JSON.parse(budgetBytes).files, JSON.parse(batchBytes).files, JSON.parse(keyedBytes).files, JSON.parse(packetBytes).files, JSON.parse(bytes).files];

export function beforeOrdinaryCatalogDiagnostic(name, source) {
  if (name==='scripts/immutable-private-data-import.mjs' && sha(source)==='d1ff09c1cb16f616702c04f275863800c57f57b46b975fa87dd308bb2e3a5875') {
    source=removeContextBatchConsumer(source);
  }
  if (name==='.github/workflows/production-backup-migration-rehearsal.yml' || name==='scripts/run-official-local-storage-rehearsal.mjs') source=beforeDecember7Schedule(source);
  if(name==='.github/workflows/production-backup-migration-rehearsal.yml' && sha(source)==='b169aa4268b72fddfb6fa51b6f6fccc4817e9dd2276a6e4785f4f6dab4de38bd') source=compactInspectionWorkflow(source);
  for (const files of revisions) {
    const revision=files[name];
    if (!revision || sha(source)!==revision.current_sha256) continue;
    for (const h of [...revision.reverse_hunks].reverse()) {
      assert.equal(source.slice(h.start,h.end),h.current);
      source=source.slice(0,h.start)+h.previous+source.slice(h.end);
    }
    assert.equal(sha(source),revision.previous_sha256);
  }
  return source;
}
