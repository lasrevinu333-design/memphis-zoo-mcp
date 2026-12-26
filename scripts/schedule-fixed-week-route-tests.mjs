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

let authorityReads=0, totalReads=0;
const staleWriteCalls = [];
const staleRpcCalls = [];
const staleApp = express();
staleApp.use(express.json());
staleApp.use("/schedule-api", createScheduleRouter({
  runReadOnlySql: async (sql) => {
    totalReads++;
    if (String(sql).includes("static_weekly_v6_schedule_authority_state")) {
      authorityReads++;
      return [{
        owner:null,service_date:SERVICE_DATE,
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
  requireOpsManagerAuth: (req, res, next) => req.get("x-test-admin")==="yes" || req.get("x-test-read")==="yes" ? next() : res.sendStatus(403),
  requireAdminApiAuth: (req, res, next) => req.get("x-test-admin")==="yes"?next():res.sendStatus(403),
  appVersion: "stale-route-test",
  releaseId: "stale-route-test",
  contractVersion: "schedule.stale-route-test",
}));
await withServer(staleApp, async (baseUrl) => {
  // Old shift templates are separate from a published week. Even an admin
  // must not be able to read or update lunch times through the old routes.
  for (const [method, path] of [["GET","shift-templates"], ["PATCH","shift-templates/metadata"]]) {
    for (const role of ["none","read","admin"]) {
      const permitted = role === "admin" || (role === "read" && method === "GET");
      const response = await fetch(`${baseUrl}/schedule-api/${path}`, {
        method,
        headers: { "content-type":"application/json", [`x-test-${role}`]:"yes" },
        body: method === "GET" ? undefined : JSON.stringify({
          employee: EMPLOYEE_A, day_of_week: 1, lunch_start:"11:00", lunch_end:"12:00",
        }),
      });
      assert.equal(response.status, permitted ? 410 : 403, `${role} ${path}`);
      if (permitted) {
        const payload = await response.json();
        assert.equal(payload.ok, false);
        assert.equal(payload.code, "schedule_generation_retired");
        assert.match(payload.error, /Weekly Schedule/);
      }
      assert.equal(totalReads + staleWriteCalls.length + staleRpcCalls.length, 0);
    }
  }
  const retired=['restroom','rebalance'].join('-');
  for(const [method,action] of [['GET','status'],['POST','run']]){
    const r=await fetch(baseUrl+'/schedule-api/'+retired+'/'+action,{method});
    assert.equal(r.status,404);
  }
  for (const path of ["generate-daily","generate-range","sch2/preview","sch2/publish",
      "manual-absences/publish","manual-absences/return","absence-preview","absence-publish","coverall/slots"]) {
    for(const admin of [false,true]){
      const response = await fetch(`${baseUrl}/schedule-api/${path}`, {
        method: "POST",
        headers: { "content-type":"application/json", "x-test-admin":admin?"yes":"no" },
        body: JSON.stringify({ service_date: SERVICE_DATE, absent_employee_ids:[EMPLOYEE_A],slots:[{slot_code:'COVERALL_01'}] }),
      });
      assert.equal(response.status,admin?410:403,path);
      if(admin){
        const payload=await response.json();
        assert.equal(payload.ok,false);
        assert.equal(payload.code,"schedule_generation_retired");
        assert.match(payload.error,/Weekly Schedule/);
      }
      assert.equal(authorityReads,0,'Retired write attempted a schedule read');
      assert.equal(staleWriteCalls.length+staleRpcCalls.length,0);
    }
  }
  const stale=await fetch(baseUrl+'/schedule-api/current-owner?location_code=CATX',{headers:{"x-test-admin":"yes"}});
  const payload=await stale.json();
  assert.equal(stale.status,503);
  assert.equal(payload.code,"weekly_schedule_rebuild_required");
  assert.equal(payload.readiness.projection_status,"stale_staffing_change");
  assert.equal(authorityReads,1);
});
assert.equal(staleWriteCalls.length, 0, "stale weekly authority must reach no operational command");
assert.equal(staleRpcCalls.length, 0, "stale weekly authority must reach no scheduler RPC");

console.log("PASS retired endpoints absent and stale changes refused without writes");
