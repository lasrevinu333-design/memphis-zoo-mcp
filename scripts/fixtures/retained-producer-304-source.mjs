import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {reverseSource252ProductionRoleOrderOnly} from '../source252-production-role-order-proof.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const aliases = {
  'release/production-migration-state.json': 'release/schema-evidence/SOURCE304_PREDECESSOR_PRODUCTION_MIGRATION_STATE.json',
  'supabase/canonical/migration-replay-order.json': 'release/fresh-only-replay/SOURCE304_REPLAY_ORDER.json',
  'supabase/canonical/schema-fingerprint-input.json': 'release/schema-evidence/SOURCE304_PREDECESSOR_CANONICAL_CATALOG.json',
  'supabase/canonical/schema-fingerprint.txt': 'release/schema-evidence/SOURCE304_PREDECESSOR_CANONICAL_FINGERPRINT.txt',
};

function historicalBytes(root, path) {
  const source = readFileSync(join(root, aliases[path] ?? path));
  const source252 = '20261010193211_native_private_custody_chunk_retention.sql';
  if (path === 'release/production-forward-source/' + source252) {
    assert.equal(digest(source), 'fffd25207dc1f7c1953bafe2dc23d4867c79724c4ed4f19995e36d3a71c95653');
    return Buffer.from(reverseSource252ProductionRoleOrderOnly(source.toString('utf8')));
  }
  if (path === 'release/production-forward-source/manifest.json') {
    assert.equal(digest(source), '2953e45aa0548b855342892243e626cdfe77ec89ad0985021f86b54973e8343b');
    const manifest = JSON.parse(source);
    const item = manifest.migrations.find(row => row.canonical_file === source252);
    assert.equal(item.forward_sha256, 'fffd25207dc1f7c1953bafe2dc23d4867c79724c4ed4f19995e36d3a71c95653');
    item.forward_sha256 = '4a961ebc7aefdfd99d04044fef0d7ceebc0f095783ff525491332244f329ce2a';
    return Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
  }
  return source;
}

// This historical regression consumes the complete 304-file qualification fixture
// retained by public commit 4c01835. The archived producer itself has 311 migrations.
export function withProducer304Source(root, run) {
  const bytes = readFileSync(new URL('./retained-producer-304-source.json', import.meta.url));
  assert.equal(digest(bytes), '0bc3f8680ea3fcf1b7af2eff47c31a4b41ca6530a6e617ce5dff50c2a8b66370');
  const entries = Object.entries(JSON.parse(bytes));
  assert.equal(entries.filter(([path]) => path.startsWith('supabase/migrations/')).length, 304);
  const fixture = mkdtempSync(join(tmpdir(), 'inspection-producer-history-'));
  try {
    for (const [path, expected] of entries) {
      const value = historicalBytes(root, path);
      assert.equal(digest(value), expected, path);
      const dest = join(fixture, path);
      mkdirSync(dirname(dest), {mode: 0o700, recursive: true});
      writeFileSync(dest, value, {mode: 0o600, flag: 'wx'});
    }
    return run(fixture);
  } finally {
    rmSync(fixture, {recursive: true, force: true});
  }
}
