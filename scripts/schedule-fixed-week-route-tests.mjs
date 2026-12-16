import assert from "node:assert/strict";
import express from "express";
import { createScheduleRouter } from "../src/schedule-api.js";

const SERVICE_DATE = "2026-07-20";
const EMPLOYEE_A = "00000000-0000-4000-8000-00000000a001";
async function withServer(app, fn) {
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  try {
    await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

const staleWriteCalls = [];
const staleRpcCalls = [];
const staleApp = express();
staleApp.use(express.json());
staleApp.use("/schedule-api", createScheduleRouter({
  runReadOnlySql: async (sql) => {
    if (String(sql).includes("static_weekly_v6_schedule_authority_state")) {
      return [{
        governed: true,
        authority_source: "static_weekly_projection",
        projection_status: "stale_staffing_change",
        version_id: "20000000-0000-4000-8000-000000000001",
        publication_id: "20000000-0000-4000-8000-000000000002",
        projection_id: "20000000-0000-4000-8000-000000000003",
      }];
    }
    throw new Error(`stale authority reached a downstream read: ${sql}`);
  },
  runRpc: async (functionName, args) => { staleRpcCalls.push({ functionName, args }); return {}; },
  runCommand: async (namePrefix, payload) => { staleWriteCalls.push({ namePrefix, payload }); return {}; },
  buildHealthPayload: () => ({ ok: true }),
  requireAdminApiAuth: (_req, _res, next) => next(),
  appVersion: "stale-route-test",
  releaseId: "stale-route-test",
  contractVersion: "schedule.stale-route-test",
}));
await withServer(staleApp, async (baseUrl) => {
  const retired=['restroom','rebalance'].join('-');
  for(const [method,action] of [['GET','status'],['POST','run']]){
    const r=await fetch(baseUrl+'/schedule-api/'+retired+'/'+action,{method});
    assert.equal(r.status,404);
  }
  for (const path of ["manual-absences/publish", "absence-publish"]) {
    const response = await fetch(`${baseUrl}/schedule-api/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ service_date: SERVICE_DATE, absent_employee_ids: [EMPLOYEE_A] }),
    });
    assert.equal(response.status, 503, `${path} must fail closed on a stale weekly projection`);
    const payload = await response.json();
    assert.equal(payload.code, "weekly_schedule_rebuild_required");
    assert.equal(payload.readiness.projection_status, "stale_staffing_change");
  }
});
assert.equal(staleWriteCalls.length, 0, "stale weekly authority must reach no operational command");
assert.equal(staleRpcCalls.length, 0, "stale weekly authority must reach no scheduler RPC");

console.log("PASS retired endpoints absent and stale changes refused without writes");
