import assert from "node:assert/strict";
import express from "express";
import { createScheduleRouter } from "../src/schedule-api.js";

const RUN_ID = "01af3c79-167b-4352-abc1-b145aa3a042f";

function buildApp({ readCalls, writeCalls, rpcCalls }) {
  const app = express();
  app.use(express.json());
  app.use(
    "/schedule-api",
    createScheduleRouter({
      runReadOnlySql: async (sql) => {
        readCalls.push(sql);
        if (sql.includes("from public.schedule_generation_runs")) return [{ id: RUN_ID }];
        if (sql.includes("public.sch2_explain_assignment")) return [{ data: { run_id: RUN_ID } }];
        throw new Error("Unexpected read");
      },
      runRpc: async (functionName, args) => {
        rpcCalls.push({ functionName, args });
        if (functionName !== "sch2_rollback_publish") throw new Error("Unexpected RPC");
        return { ok: true };
      },
      runCommand: async (name, payload) => { writeCalls.push({ name, payload }); throw new Error("Unexpected command"); },
      requireAdminApiAuth: (req, res, next) => req.get("x-test-role") === "admin" ? next() : res.sendStatus(403),
      requireOpsManagerAuth: (req, res, next) => req.get("x-test-role") === "manager" ? next() : res.sendStatus(403),
      appVersion: "test-version",
      releaseId: "test-release",
      contractVersion: "schedule.test",
    }),
  );
  return app;
}

async function withServer(app, fn) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  try {
    const { port } = server.address();
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

const readCalls = [], writeCalls = [], rpcCalls = [];
await withServer(buildApp({ readCalls, writeCalls, rpcCalls }), async (baseUrl) => {
  const request = (path, role, body) => fetch(baseUrl + "/schedule-api/sch2/" + path, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", "x-test-role": role },
    body: JSON.stringify(body),
  });
  for (const [path, body] of [
    ["preview", { service_date: "2026-06-12", force: true }],
    ...[false, true, "pending", {}, [], 2].map(confirm => ["publish", { run_id: RUN_ID, confirm }]),
  ]) {
    assert.equal((await request(path, "manager", body)).status, 403);
    const retired = await request(path, "admin", body);
    assert.equal(retired.status, 410);
    const payload = await retired.json();
    assert.equal(payload.ok, false);
    assert.equal(payload.code, "schedule_generation_retired");
    assert.match(payload.error, /Weekly Schedule/);
  }
  assert.deepEqual([readCalls, writeCalls, rpcCalls], [[], [], []]);

  const explain = `explain?run_id=${RUN_ID}&work_item_id=${RUN_ID}`;
  for (const path of ["runs", explain]) assert.equal((await request(path, "none")).status, 403);
  assert.deepEqual(readCalls, []);
  const runs = await request("runs", "manager");
  assert.equal(runs.status, 200);
  assert.deepEqual((await runs.json()).data.runs, [{ id: RUN_ID }]);
  const explanation = await request(explain, "manager");
  assert.equal(explanation.status, 200);
  assert.equal((await explanation.json()).data.run_id, RUN_ID);
  assert.equal(readCalls.length, 2);
  assert.deepEqual([writeCalls, rpcCalls], [[], []]);

  const rollback = { publish_audit_id: RUN_ID };
  assert.equal((await request("rollback", "manager", rollback)).status, 403);
  assert.equal((await request("rollback", "admin", { publish_audit_id: "bad-id" })).status, 400);
  assert.deepEqual(rpcCalls, []);
  const result = await request("rollback", "admin", rollback);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).data.publish_audit_id, RUN_ID);
  assert.deepEqual(rpcCalls, [{ functionName: "sch2_rollback_publish", args: { p_publish_audit_id: RUN_ID } }]);
  assert.deepEqual(writeCalls, []);
  assert.equal(readCalls.length, 2);
});

console.log("SCH2 retirement, authenticated history and audited rollback route tests passed");
