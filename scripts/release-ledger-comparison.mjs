// Offline reconciliation only. Expected rows and bindings come from the same
// freshly compiled plan. No SQL, installation or recovery permission is inferred.
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';

export function compareReleaseLedger(bytes,rows,bindings,project,label,predecessor,
  ledgerMismatch=label+' ledger metadata mismatch'){
  assert.ok(Array.isArray(bindings),label+' source list required');
  const expected=project();
  assert.ok(Buffer.isBuffer(bytes)&&expected.bytes.equals(bytes),label+' plan mismatch');
  const plan=JSON.parse(expected.bytes);
  assert.ok(rows.length===plan.source_ledger_count||rows.length===plan.expected_target_ledger_count,
    'Unexpected ledger length');
  const before=rows.length===plan.source_ledger_count;
  assert.equal(expected.rows.length,plan.expected_target_ledger_count);
  assert.equal(expected.rows.length-plan.pending.length,plan.source_ledger_count);
  // Each proposed unit adds exactly one row and one original-file binding.
  // Historical rows may have no file. Never derive their count from row count.
  const atBoundary=list=>before?list.slice(0,-plan.pending.length):list;
  // Unlike the digest projections, strict comparison rejects extra fields.
  // Avoid printing captured data in assertion errors.
  assert.ok(isDeepStrictEqual(rows,atBoundary(expected.rows)),ledgerMismatch);
  assert.ok(isDeepStrictEqual(bindings,atBoundary(expected.bindings)),label+' source mismatch');
  return {match:before?predecessor:'TARGET_METADATA',executionAuthorized:false};
}
