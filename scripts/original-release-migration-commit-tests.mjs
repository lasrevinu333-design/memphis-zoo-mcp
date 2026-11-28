import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {EventEmitter} from "node:events";
import { observeUnacknowledgedMigration, prepareOriginalMigrationReceipt, submitOriginalMigrationCommit } from "./original-release-migration-commit.mjs";

const attempt = Object.freeze({ authorization_id: "synthetic-authorization", postgres_transaction_id: "49",
  outcome: "UNKNOWN", retry_safe: false });
const never = () => new Promise(() => {});

async function temporary(t) {
  const path = await mkdtemp(join(tmpdir(), "custodial-original-migration-test-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test("the original transaction is recorded privately and a subsequent attempt cannot replace it", async t => {
  const directory = await temporary(t);
  const file = join(directory, "build52-production-migration-commit-attempt.json");
  assert.equal(prepareOriginalMigrationReceipt(attempt, directory), directory);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.throws(() => prepareOriginalMigrationReceipt({ ...attempt, postgres_transaction_id: "50" }, directory), { code: "EEXIST" });
  assert.deepEqual(JSON.parse(await readFile(file)), { ...attempt, phase: "PREPARED_FOR_COMMIT" });
});

test("first notice and independent original readback both precede settlement of the old connection", {timeout: 2000}, async t => {
  const directory = await temporary(t);
  const calls = [];
  const original = { end: () => { calls.push("old-close"); return never(); },
    connection: { stream: { destroy: () => calls.push("old-cutoff") } } };
  const observer = {
    async connect() { calls.push("observer-connected"); },
    async query(sql, ids) {
      assert.match(sql, /pg_xact_status/);
      assert.deepEqual(ids, ["49"]);
      calls.push("original-read");
      return { rowCount: 1, rows: [{status:"committed"}] };
    },
    async end() { calls.push("observer-closed"); }
  };
  const notices = [];
  await observeUnacknowledgedMigration({ attempt, directory, original, observer,
    timeoutMs: 100, assertIdentity: async (db, opts) => {
      assert.equal(db, observer); assert.equal(opts.migrationAuthority, true);
    }, report: receipt => { calls.push(receipt.original_transaction_readback); notices.push(receipt); } });
  assert.deepEqual(calls.slice(0,3), ["UNRESOLVED","old-close","observer-connected"]);
  assert.ok(calls.indexOf("COMMITTED") < calls.indexOf("old-cutoff"));
  assert.deepEqual(notices.map(r => [r.postgres_transaction_id,r.retry_safe]), [["49",false],["49",false]]);
  assert.deepEqual(JSON.parse(await readFile(join(directory,"build52-production-migration-commit-unknown.json"))), notices[1]);
});

test("an observer stuck connecting and stuck closing returns unresolved within the bound and cannot issue a late query", {timeout: 2000}, async t => {
  const directory = await temporary(t);
  let gotConnection, reads = 0, checks = 0, cutoffs = 0;
  const observer = { connect: () => new Promise(r => { gotConnection = r; }), query() { reads++; }, end: never,
    connection: { stream: { destroy() { cutoffs++; } } } };
  const notices = [];
  await observeUnacknowledgedMigration({ attempt, directory, original: {async end(){}}, observer,
    timeoutMs: 30, assertIdentity: async () => { checks++; }, report: r => notices.push(r) });
  gotConnection();
  await new Promise(r => setImmediate(r));
  assert.equal(checks, 0); assert.equal(reads, 0); assert.equal(cutoffs, 2);
  assert.deepEqual(notices.map(r=>r.original_transaction_readback), ["UNRESOLVED","UNRESOLVED"]);
  assert.equal(JSON.parse(await readFile(join(directory,"build52-production-migration-commit-unknown.json"))).retry_safe,false);
});

for (const status of ["aborted","in progress"]) {
  test("original readback handles "+status, async t => {
    const directory = await temporary(t);
    const observer = {async connect(){},async end(){},async query(){return {rowCount:1,rows:[{status}]};}};
    const notices = [];
    await observeUnacknowledgedMigration({attempt,directory,original:{async end(){}},observer,assertIdentity:async()=>{},report:r=>notices.push(r)});
    assert.equal(notices.at(-1).original_transaction_readback, status === "aborted" ? "ROLLED_BACK" : "UNRESOLVED");
    assert.equal(notices.at(-1).retry_safe,false);
  });
}

test("silent COMMIT has one submission and a bounded acknowledgement wait", async () => {
  const calls = [];
  const client = { query(sql) { calls.push(sql); return never(); },
    connection: { stream: { destroy() { calls.push("closed"); } } } };
  await assert.rejects(submitOriginalMigrationCommit(client, 15), /deadline/);
  assert.deepEqual(calls, ["commit", "closed"]);
});

test('transport error settles the pending COMMIT and late errors remain owned', async () => {
  const client = new EventEmitter();
  let submissions = 0;
  client.query = statement => {
    assert.equal(statement, 'commit');
    submissions++;
    queueMicrotask(() => client.emit('error', new Error('original disconnected')));
    return never();
  };
  await assert.rejects(submitOriginalMigrationCommit(client), /original disconnected/);
  client.emit('error', new Error('late error during close'));
  assert.equal(submissions, 1);
});

test('a ROLLBACK command tag cannot acknowledge the original COMMIT', async () => {
  await assert.rejects(submitOriginalMigrationCommit({query:async()=>({command:'ROLLBACK'})}), /not acknowledged/);
});
