// Read-only source tests. The historical replay and the populated upgrade
// have different predecessors. Never use a source count as a ledger count.
import {archiveRows428} from '../current428-archive.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstatSync, readFileSync, readdirSync, realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {withCaptured311ReleaseFixture} from './captured311-release.mjs';
import {readMigrationReplayPlan} from '../migration-replay-order.mjs';
import {assertReleaseWorkflowSource} from '../release-migration-workflow-preflight.mjs';
import {reviewSchedulerSequence} from '../scheduler-post438-source-review.mjs';

const checkout = fileURLToPath(new URL('../../',import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const inventoryHash = rows => sha(JSON.stringify(rows));

export function checkDatabaseInventory(rows) {
  const review = reviewSchedulerSequence();
  assert.equal(review.executionAuthorized,false);
  assert.equal(review.sqlExecuted,false);
  assert.equal(review.sourceCoverage,'FOUNDATION_ONLY');
  assert.equal(review.predecessor.count,437);
  assert.equal(review.sequenceSha256,'d5d761312599a07a484290b3682fd1e8c179fe03e219ad300c170b2235196911');
  const numbered = review.sequence.filter(item => item.version !== null);
  assert.deepEqual(numbered.map(item => item.step),[2,3,4,16,17]);
  assert.equal(review.unversionedSteps.length,19);
  assert.equal(rows.length,328);
  assert.equal(new Set(rows.map(([name])=>name.slice(0,14))).size,rows.length);
  assert.equal(inventoryHash(rows.slice(0,322)),'485f99bd3fcb5b9aeb63bad47d5df28333fb9ae6f4a0bf55c8ee7a8f3a72f36e');
  assert.equal(inventoryHash(rows.slice(0,323)),'929378a3c19875768cc9868f70ac3c4527781884796e80a963655c8d72c66b82');
  assert.equal(rows[322][0],review.foundation.source);
  assert.deepEqual(rows.slice(323),numbered.map(item => [
    item.source.slice('supabase/migrations/'.length),item.rawSha256,
  ]));
  assert.equal(inventoryHash(rows),'3ef9cf6ec4abc4298f6298e55606fcc97aa04954308c88f161e1518a6021b79e');
}

export function readDatabaseInventory() {
  const dir = resolve(checkout,'supabase/migrations');
  assert.equal(realpathSync(dir),dir);
  const rows = readdirSync(dir).sort().map(name => {
    assert.match(name,/^\d{14}_[a-zA-Z0-9_]+\.sql$/);
    const file = resolve(dir,name);
    const stat = lstatSync(file);
    assert.ok(stat.isFile() && stat.nlink===1 && stat.size>0 && stat.size<16*1024*1024);
    return [name,sha(readFileSync(file))];
  });
  // Reconstruct only the historical *inventory*. The three superseded
  // sources are archived checksums and cannot become migration paths.
  assert.equal(rows.length,325);
  rows.push(...archiveRows428(checkout,rows.map(([name])=>name)));
  rows.sort(([a],[b])=>a<b?-1:a>b?1:0);
  checkDatabaseInventory(rows);
  return rows;
}

export async function checkHistoricalReplay() {
  const root = resolve(checkout);
  assert.equal(process.cwd(),root);
  const rows = readDatabaseInventory();
  const refusal = {code:'migration_replay_order_invalid',message:'The replay manifest omits or adds a migration.'};
  assert.throws(()=>readMigrationReplayPlan(root),refusal);
  assert.throws(()=>assertReleaseWorkflowSource(root),refusal);
  const replay = await withCaptured311ReleaseFixture(root, async fixture => {
    const plan = readMigrationReplayPlan(fixture);
    assert.equal(plan.manifestSha256,'84ac9ee339abf929a2d50c411b0c69b4cb05699f71fa13ee9ddb17606cd5dabe');
    assert.equal(plan.files.length,311);
    const capture = assertReleaseWorkflowSource(fixture);
    assert.equal(capture.sourceCount,235);
    assert.equal(capture.pendingCount,177);
    assert.equal(capture.targetCount,412);
    const byName = new Map(rows);
    for (const name of plan.files)
      assert.equal(sha(readFileSync(resolve(fixture,'supabase/migrations',name))),byName.get(name));
    assert.deepEqual(readFileSync(resolve(fixture,'release/production-migration-state.json')),
      readFileSync(resolve(root,'release/production-migration-state.json')));
    return plan;
  });
  const selected = new Set(replay.files);
  assert.equal(selected.size,311);
  const retained = rows.filter(([name]) => !selected.has(name));
  assert.equal(retained.length,17);
  assert.deepEqual(retained.slice(11),rows.slice(322));
  assert.deepEqual(readDatabaseInventory(),rows);
  return replay;
}
