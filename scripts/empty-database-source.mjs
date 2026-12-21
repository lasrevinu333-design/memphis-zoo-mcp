import {createHash} from 'node:crypto';
import {lstatSync,readFileSync,realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import {readMigrationReplayPlan} from './migration-replay-order.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function reject(message) {
  throw Object.assign(new Error(message),{code:'migration_replay_order_invalid'});
}

// The ordinary disposable rebuild consumes original SQL. The separately
// selected fresh-only constructor owns its overrides and atomic modes.
export function readEmptyDatabaseSource(root) {
  const plan = readMigrationReplayPlan(root);
  const manifestPath = resolve(root,'supabase/canonical/migration-replay-order.json');
  if (realpathSync(manifestPath)!==manifestPath || lstatSync(manifestPath).nlink!==1)
    reject('Unexpected replay manifest file.');
  const manifest = readFileSync(manifestPath);
  if (hash(manifest)!==plan.manifestSha256) reject('Replay manifest changed during selection.');
  const rows = JSON.parse(manifest).phases.flatMap(phase=>phase.files);
  const byName = new Map();
  const versions = new Set();
  for (const {name,sha256} of rows) {
    const version = name.slice(0,14);
    if (versions.has(version)) reject('Ambiguous migration version '+version);
    versions.add(version);
    const file = resolve(root,'supabase/migrations',name);
    const stat = lstatSync(file);
    if (realpathSync(file)!==file || !stat.isFile() || stat.nlink!==1) reject('Unexpected migration file '+name);
    const bytes = readFileSync(file);
    if (hash(bytes)!==sha256) reject('Migration changed during selection: '+name);
    const text = bytes.toString('utf8');
    if (!Buffer.from(text).equals(bytes)) reject('Migration is not valid UTF-8: '+name);
    byName.set(name,text);
  }
  return Object.freeze({
    names:plan.files,
    sql(name) {
      if (!byName.has(name)) reject('Migration was not selected: '+name);
      return byName.get(name);
    },
  });
}
