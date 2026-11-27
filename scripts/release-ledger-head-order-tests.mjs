import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { stableJson } from "./disaster-recovery-crypto.mjs";
import { resolveReleaseMigrationSource } from "./production-forward-source.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const state = JSON.parse(readFileSync(new URL("../release/production-migration-state.json", import.meta.url)));
const source = readFileSync(new URL("./apply-release-migration-plan.mjs", import.meta.url), "utf8");
const start = source.indexOf("  const expectedVersions = new Set([");
const end = source.indexOf("  const outlookAfter =", start);
assert.ok(start >= 0 && end > start);
const guard = new vm.Script(source.slice(start, end), { filename: "release-ledger-guard" });

function run(before, plan, target, mutate = () => {}) {
  const rows = before.concat(plan.map(item => ({
    version: item.source_migration_version, name: item.phase, statements: [item.sql],
  }))).sort((a, b) => a.version.localeCompare(b.version));
  const fixture = { state: { target }, plan,
    beforeLedger: { rows: before, rowCount: before.length },
    afterLedger: { rows: structuredClone(rows), rowCount: rows.length } };
  mutate(fixture);
  guard.runInNewContext({ ...fixture, stableJson }, { timeout: 1000 });
}

const plan = state.pending_migrations.map(item => ({
  ...item, sql: resolveReleaseMigrationSource(root, item).sql,
}));
const before = Array.from({ length: state.observed_production.production_ledger_count - 1 }, (_, i) => ({
  version: "200001" + String(i + 1).padStart(8, "0"), name: "synthetic", statements: [],
}));
before.push({ version: state.observed_production.ledger_head, name: state.observed_production.source_migration_name, statements: [] });
assert.ok(plan.length > 0);
assert.deepEqual(state.target.execution_tail, {
  file: plan.at(-1).file, version: plan.at(-1).source_migration_version, role: "last_applied_member",
});
run(before, plan, state.target);
for (const mutate of [
  fixture => fixture.afterLedger.rowCount--,
  fixture => fixture.afterLedger.rows.pop(),
  fixture => fixture.afterLedger.rows[0].version = "20991231235959",
  fixture => fixture.afterLedger.rows.push(fixture.afterLedger.rows[0]),
  fixture => fixture.afterLedger.rows.at(-1).statements = ["changed SQL"],
  fixture => fixture.afterLedger.rows.at(-1).name = "different-phase",
]) {
  assert.throws(() => run(before, plan, state.target, mutate), /ledger did not advance/);
}

// Independently exercise a backdated last-executed migration as in the retained October plan.
const historical = [
  { source_migration_version: "20261006211215", phase: "later_version", sql: "select 1" },
  { source_migration_version: "20261005115223", phase: "execution_tail", sql: "select 2" },
];
const target = { source_migration_version: historical[0].source_migration_version, production_ledger_count: 2 };
run([], historical, target);
assert.throws(() => run([], historical, { ...target, source_migration_version: historical[1].source_migration_version }),
  /ledger did not advance/);
console.log(JSON.stringify({ status: "LEDGER_HEAD_VS_EXECUTION_ORDER_PASS", checks: 10,
  pending_migrations: plan.length, source_only: true, production: false }));
