import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import pg from 'pg';

// Read only the pinned extension contract of migration 179 on the isolated database.
// The service role, ACL and extension bind before the function-body checks.
const env = process.env;
const url = new URL(env.SUPABASE_DB_URL);
assert.equal(url.hostname, '127.0.0.1');
assert.match(env.GITHUB_RUN_ID, /^[1-9]\d*$/);
assert.equal(url.pathname, '/mz_schema_rebuild_' + env.GITHUB_RUN_ID);
const file = '20261110061622_custodial_activation_digest_callsite_retention.sql';
const source = readFileSync(join(env.RUNNER_TEMP, 'inspection-candidate', 'supabase/migrations', file), 'utf8');
assert.equal(createHash('sha256').update(source).digest('hex'), '88e26d3b6c9a11b54c9482880beb282d3af5aa82353ba1dd2115f539fcdab745');
const expected = JSON.parse(source.match(/expected_crypto jsonb\s*:?=\s*\$(\w+)\$(.*?)\$\1\$/i)[2]);
const start = source.indexOf("select jsonb_build_object('extname'");
const end = source.indexOf(';', start);
assert.ok(start >= 0 && end > start);
const statement = source.slice(start, end).replace('into strict observed_crypto from', 'as observed from');
const db = new pg.Client({connectionString: url.toString()});
await db.connect();
try {
  await db.query('BEGIN READ ONLY');
  const {rows} = await db.query(statement);
  assert.equal(rows.length, 1);
  const observed = rows[0].observed;
  assert.deepEqual(Object.keys(observed).sort(), Object.keys(expected).sort());
  // Only the fixed extension's owner and ACL metadata can leave the guest.
  const differences = Object.keys(expected).filter(k => JSON.stringify(expected[k]) !== JSON.stringify(observed[k]));
  const allowed = ['owner', 'proacl', 'schema_acl', 'control_plane_execute', 'control_plane_schema_usage', 'extversion'];
  const metadata = Object.fromEntries(allowed.map(k => [k, observed[k]]));
  console.log(JSON.stringify({migration:file, scope:'restored_source_before_replay', differences, metadata}));
} finally {
  try {await db.query('ROLLBACK');} finally {await db.end();}
}
