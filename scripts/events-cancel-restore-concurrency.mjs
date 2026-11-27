import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { setTimeout } from "node:timers/promises";

const container = String(process.env.EVENT_TRANSITION_TEST_CONTAINER || "");
if (!/^mz_schema_rebuild_[a-zA-Z0-9_]+$/.test(container)) {
  throw new Error("EVENT_TRANSITION_TEST_CONTAINER must name an owned disposable schema-rebuild container.");
}
const database = String(process.env.EVENT_TRANSITION_TEST_DATABASE || container);
if (!/^mz_schema_rebuild_[a-zA-Z0-9_]+$/.test(database)) throw new Error("Disposable test database required.");
const q = (value) => `'${String(value).replaceAll("'", "''")}'`;
const psqlArgs = (sql, application) => ["exec", "-i",
  ...(application ? ["-e", `PGAPPNAME=${application}`] : []), container, "psql", "-X", "-A", "-t",
  "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-U", "supabase_admin", "-d", database,
  ...(sql ? ["-c", sql] : [])];
const sql = (statement) => execFileSync("docker", psqlArgs(statement), { encoding: "utf8" }).trim();

const managers = sql(`select manager_id::text from public.ops_manager_managers where active
  and revoked_at is null and not is_system_principal
  and roles && array['OPS_MANAGER','CUSTODIAL_MANAGER','DIRECTOR','SECURITY_ADMIN']::text[]
  order by manager_id limit 2;`).split("\n");
assert.equal(managers.length, 2, "Two active named managers are required for the race fixture");
const [venue, group] = sql(`select id::text||'|'||location_group_id::text from public.event_venues
  where venue_code='ZOO_FOOTPRINT' and active limit 1;`).split("|");
assert.ok(venue && group);
const event = JSON.parse(sql(`select public.app_apply_event_command('create',null,
  jsonb_build_object('event_name','Disposable simultaneous cancellation',
    'location_group_id',${q(group)}::uuid,'event_scope','ZOO_WIDE',
    'primary_venue_id',${q(venue)}::uuid,'venue_ids',jsonb_build_array(${q(venue)}::uuid),
    'display_location','Zoo Footprint','status','SCHEDULED','needs_review',false,
    'event_date','2026-11-01','end_date','2026-11-01','start_time','09:00:00','end_time','11:00:00',
    'start_instant_utc','2026-11-01T15:00:00.000Z','end_instant_utc','2026-11-01T17:00:00.000Z',
    'operation_id',${q(randomUUID())}::uuid,'actor_manager_id',${q(managers[0])}::uuid),null,null)::text;`));
const call = (manager, operation) => `select public.app_transition_event_cancellation(
  ${q(event.id)}::uuid,'cancel',1,${q(operation)}::uuid,${q(manager)}::uuid,'simultaneous manager race')::text;`;
const firstOperation = randomUUID();
const secondOperation = randomUUID();
function startSession(statement, application) {
  const child = spawn("docker", psqlArgs(statement, application));
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  child.stdin.on("error", () => {});
  const settled = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (status) => resolve({ status, stdout, stderr }));
  });
  settled.catch(() => {});
  return { child, settled, output: () => stdout };
}
async function waitFor(evidence, message) {
  const deadline = performance.now() + 5_000;
  while (performance.now() < deadline) {
    if (evidence()) return;
    await setTimeout(50);
  }
  throw new Error(message);
}
const winnerName = `event_cancel_winner_${firstOperation}`;
const waiterName = `event_cancel_waiter_${secondOperation}`;
function blockedByOriginal() {
  return sql(`
    select exists(
      select 1 from pg_stat_activity waiter join pg_stat_activity winner
        on winner.pid=any(pg_blocking_pids(waiter.pid))
      where waiter.application_name=${q(waiterName)} and winner.application_name=${q(winnerName)}
        and waiter.wait_event_type='Lock'
    );`) === "t";
}
const winner = startSession(null, winnerName);
let waiter;
let secondSqlstate;
try {
  winner.child.stdin.write(`begin; set local idle_in_transaction_session_timeout='15s'; ${call(managers[0], firstOperation)}
\\echo ORIGINAL_EVENT_CANCELLATION_LOCKED
`);
  await waitFor(() => winner.output().includes("ORIGINAL_EVENT_CANCELLATION_LOCKED"),
    "Original cancellation did not reach the held transaction.");
  assert.equal(blockedByOriginal(), false, "A delayed second session cannot supply lock-wait evidence.");
  waiter = startSession("set statement_timeout='10s'; " + call(managers[1], secondOperation), waiterName);
  await waitFor(blockedByOriginal, "No simultaneous exact PostgreSQL lock waiter was observed.");
  winner.child.stdin.end("commit;\n");
  const [firstResult, secondResult] = await Promise.all([winner.settled, waiter.settled]);
  assert.equal(firstResult.status, 0, `First manager transaction failed: ${firstResult.stderr}`);
  assert.notEqual(secondResult.status, 0, "Stale second manager transaction unexpectedly succeeded");
  secondSqlstate = /ERROR:\s+([0-9A-Z]{5}):\s+Event changed since this preview/i.exec(secondResult.stderr)?.[1];
  assert.equal(secondSqlstate, "40901");
} finally {
  if (!winner.child.stdin.writableEnded) winner.child.stdin.end("rollback;\n");
  await Promise.allSettled([winner.settled, waiter?.settled]);
}
const delayed = await startSession(call(managers[1], randomUUID()), waiterName).settled;
assert.notEqual(delayed.status, 0);
assert.match(delayed.stderr, /ERROR:\s+40901:\s+Event changed since this preview/i);
assert.equal(blockedByOriginal(), false, "The same stale SQLSTATE after serial execution cannot qualify as contention.");
assert.equal(sql(`select count(*) from public.events_app_transition_receipts where event_id=${q(event.id)}::uuid;`), "1");
assert.equal(sql(`select status||'|'||revision from public.events_app_events where id=${q(event.id)}::uuid;`), "CANCELLED|2");
console.log(JSON.stringify({ ok:true, event_id:event.id, first_manager:managers[0],
  second_manager:managers[1], winner_operation:firstOperation, exact_lock_wait_observed:true, serial_stale_result_without_wait:true, second_sqlstate:secondSqlstate }));
