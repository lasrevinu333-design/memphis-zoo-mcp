#!/usr/bin/env node
import assert from "node:assert/strict";
import express from "express";
import { readFileSync } from "node:fs";
import { createOpsManagerSession } from "../src/auth/shared-access-auth.js";
import {
  INSPECTION_FRESHNESS_WINDOW_HOURS,
  chicagoServiceDateStartIso,
  installOperationalAnalyticsRoutes,
  inspectionEligibility,
  normalizeInspectionPayload,
  stableFingerprint,
} from "../src/operational-analytics-api.js";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const migration = read("supabase/migrations/20260722233500_operational_retention_and_analytics.sql");
const historyGuard = read("supabase/migrations/20260722233600_event_retention_history_guard.sql");
const securityHardening = read("supabase/migrations/20260723111020_v17_trigger_privilege_hardening.sql");
const inspectionFreshness = read("supabase/migrations/20260809125735_cleaning_inspection_24_hour_freshness.sql");
const reviewedInspectionFreshness = read("release/reviewed-migrations/20260809125735_cleaning_inspection_24_hour_freshness.sql");
const api = read("src/operational-analytics-api.js");
const indexSource = read("src/index.js");

assert.match(migration, /retention_event_days','14'::jsonb/i, "event retention must be exactly 14 days");
assert.match(migration, /events_app_delete_retention_guard/i, "legacy broad event deletes need a database retention guard");
assert.match(historyGuard, /on delete restrict/i, "event history must stay protected from accidental parent cascades");
assert.match(historyGuard, /delete from public\.events_app_event_history where event_id=old\.id/i, "expired event history must be removed only inside the approved retention guard");
assert.match(migration, /events_app_purge_expired/i, "expired events need an explicit batch purge function");
assert.match(migration, /mz-events-expired-retention-hourly/i, "expired event purge must be scheduled independently of legacy retention");
assert.match(migration, /Only messages or conversations explicitly deleted by a user/i, "message retention description must not imply active messages are age-purged");
assert.match(migration, /retention_operational_history_mode/i, "cleaning and issue history must be marked as durable");
assert.match(migration, /create table if not exists public\.cleaning_inspections/i, "quality inspections must be durable facts");
assert.match(migration, /v_cleaning_performance_comparison/i, "employee/location comparison view is required");
assert.match(migration, /v_maintenance_ticket_trends/i, "ticket recurrence view is required");
assert.doesNotMatch(migration, /delete from public\.sessions/i, "routine retention must never delete cleaning sessions");
assert.doesNotMatch(migration, /delete from public\.maintenance_tickets/i, "routine retention must never delete ticket history");

assert.match(
  securityHardening,
  /revoke all on function public\.cleaning_inspections_set_snapshot\(\)\s+from public,anon,authenticated/i,
  "inspection trigger helper must not be a public RPC",
);
assert.match(
  securityHardening,
  /revoke all on function public\.events_app_delete_retention_guard\(\)\s+from public,anon,authenticated/i,
  "event retention trigger helper must not be a public RPC",
);
assert.match(
  securityHardening,
  /alter function public\.mz_retention_setting_int\(text,integer,integer,integer\)\s+set search_path to 'pg_catalog','public'/i,
  "retention setting helper must use a fixed search path",
);

assert.match(api, /\/analytics-api\/cleaning-performance/, "cleaning comparison endpoint is required");
assert.match(api, /\/analytics-api\/ticket-trends/, "ticket trend endpoint is required");
assert.match(api, /\/analytics-api\/session-facts/, "session fact endpoint is required");
assert.match(api, /\/analytics-api\/inspections/, "historical inspection reads and explicit retirement response remain defined");
assert.match(api, /\/analytics-api\/inspection-coverage/, "inspection coverage must be visible to operations managers");
assert.match(api, /CUSTODIAL_MANAGER/, "personnel analytics must require Custodial Manager authority");
assert.match(api, /Idempotency-Key/, "inspection writes must be idempotent");
assert.match(indexSource, /installOperationalAnalyticsRoutes\(app/, "analytics routes must be installed explicitly in the canonical application");
assert.match(inspectionFreshness, /interval '24 hours'/i, "the database must enforce the inspection freshness window");
assert.equal(inspectionFreshness, reviewedInspectionFreshness,
  "the canonical and production-reviewed inspection migrations must remain byte-identical");
assert.match(inspectionFreshness, /cannot be recorded more than 24 hours after cleaning session completion/i);

assert.equal(chicagoServiceDateStartIso("2026-08-13"), "2026-08-13T09:00:00.000Z",
  "summer service dates begin at 04:00 Central");
assert.equal(chicagoServiceDateStartIso("2026-01-13"), "2026-01-13T10:00:00.000Z",
  "winter service dates begin at 04:00 Central");
assert.equal(chicagoServiceDateStartIso("2026-03-08"), "2026-03-08T09:00:00.000Z",
  "the spring DST service date still begins at local 04:00");
assert.equal(chicagoServiceDateStartIso("2026-11-01"), "2026-11-01T10:00:00.000Z",
  "the fall DST service date still begins at local 04:00");

assert.equal(INSPECTION_FRESHNESS_WINDOW_HOURS, 24);
const completedAt = "2026-08-09T01:00:00.000Z";
assert.deepEqual(inspectionEligibility({ status: "closed", ended_at: completedAt }, {
  nowMs: Date.parse("2026-08-10T01:00:00.000Z"),
}), {
  inspection_eligible: true,
  inspection_eligible_until: "2026-08-10T01:00:00.000Z",
  inspection_freshness_window_hours: 24,
});
assert.equal(inspectionEligibility({ status: "closed", ended_at: completedAt }, {
  nowMs: Date.parse("2026-08-10T01:00:00.001Z"),
}).inspection_eligible, false);
assert.equal(inspectionEligibility({ status: "active", ended_at: completedAt }, {
  nowMs: Date.parse("2026-08-09T02:00:00.000Z"),
}).inspection_eligible, false);
assert.equal(inspectionEligibility({ status: "pending_submit", completion_submitted_at: completedAt }, {
  nowMs: Date.parse("2026-08-09T02:00:00.000Z"),
}).inspection_eligible, true, "pending submissions must use the durable completion response timestamp");
assert.deepEqual(inspectionEligibility({ status: "closed", started_at: completedAt }, {
  nowMs: Date.parse("2026-08-09T02:00:00.000Z"),
}), {
  inspection_eligible: false,
  inspection_eligible_until: null,
  inspection_freshness_window_hours: 24,
}, "finished sessions without completion evidence must fail closed");

const ordered = stableFingerprint({ alpha: 1, beta: { y: 2, x: 1 } });
const reordered = stableFingerprint({ beta: { x: 1, y: 2 }, alpha: 1 });
assert.equal(ordered, reordered, "request fingerprint must be independent of object key order");
assert.match(ordered, /^[0-9a-f]{64}$/);

const operationId = "10000000-0000-4000-8000-000000000001";
const sessionId = "20000000-0000-4000-8000-000000000001";
const managerId = "30000000-0000-4000-8000-000000000001";
const input = {
  session_id: sessionId,
  overall_score: 94,
  appearance_score: 96,
  sanitation_score: 95,
  supplies_score: 90,
  detail_score: 92,
  safety_score: 98,
  findings: [{ category: "detail", note: "Baseboards clean" }],
  notes: "Strong inspection result.",
};
const auth = {
  manager_id: managerId,
  manager_display_name: "Test Custodial Manager",
};
const payload = normalizeInspectionPayload(input, auth, operationId);
const replayPayload = normalizeInspectionPayload(input, auth, operationId);
assert.equal(payload.operation_id, operationId);
assert.equal(payload.session_id, sessionId);
assert.equal(payload.inspector_manager_id, managerId);
assert.equal(payload.inspector_name_snapshot, "Test Custodial Manager");
assert.equal(payload.overall_score, 94);
assert.equal(payload.pass_threshold, 85);
assert.equal(payload.critical_failure, false);
assert.equal(payload.inspected_at, undefined, "unspecified inspection time must use the database default rather than a retry-changing client timestamp");
assert.equal(payload.request_fingerprint, replayPayload.request_fingerprint, "identical retries must have the same fingerprint");
assert.match(payload.request_fingerprint, /^[0-9a-f]{64}$/);

assert.throws(() => normalizeInspectionPayload({ session_id: sessionId, overall_score: 101 }, {}, operationId), /between 0 and 100/i);
assert.throws(() => normalizeInspectionPayload({ session_id: "bad", overall_score: 90 }, {}, operationId), /valid session_id/i);
assert.throws(() => normalizeInspectionPayload({ session_id: sessionId, overall_score: 90 }, {}, "bad"), /Idempotency-Key/i);
assert.throws(() => normalizeInspectionPayload({ session_id: sessionId, overall_score: 90, findings_json: "bad" }, {}, operationId), /array or object/i);
assert.throws(() => normalizeInspectionPayload({ session_id: sessionId, overall_score: 90, inspection_type: "whatever" }, {}, operationId), /inspection_type is invalid/i);
assert.throws(
  () => normalizeInspectionPayload({ session_id: sessionId, overall_score: 90, inspected_at: "2026-08-01T00:00:00Z" }, {}, operationId),
  /assigned by the server/i,
  "the API contract must prohibit client backdating",
);
assert.equal(normalizeInspectionPayload({ session_id: sessionId, overall_score: 70 }, {}, operationId).follow_up_required, true, "failed inspections require follow-up");
assert.equal(normalizeInspectionPayload({ session_id: sessionId, overall_score: 95, critical_failure: true }, {}, operationId).follow_up_required, true, "critical failures require follow-up");

const registeredPosts = new Map();
const app = {
  use() {},
  get() {},
  post(path, ...handlers) { registeredPosts.set(path, handlers); },
};
let databaseCalled = false;
installOperationalAnalyticsRoutes(app, {
  supabase: {
    from() {
      databaseCalled = true;
      throw new Error("database must not be called for a client-supplied inspection timestamp");
    },
  },
});
const inspectionPost = registeredPosts.get("/analytics-api/inspections");
assert.ok(Array.isArray(inspectionPost) && inspectionPost.length > 0, "the inspection POST route must be registered");
let responseStatus = 0;
let responseBody = null;
const response = {
  status(value) { responseStatus = value; return this; },
  json(value) { responseBody = value; return this; },
};
await inspectionPost.at(-1)({
  body: { session_id: sessionId, overall_score: 90, inspected_at: "2026-07-01T00:00:00Z" },
  memphisAuth: auth,
  get: () => operationId,
}, response);
assert.equal(responseStatus, 410);
assert.equal(responseBody.code, "inspection_recording_retired");
assert.equal(databaseCalled, false, "a backdated API request must fail before any database write");

const authorizationEnv = {
  NODE_ENV: "production",
  OPS_MANAGER_AUTH_REQUIRED: "true",
  OPS_MANAGER_SESSION_SECRET: "operational-analytics-write-authorization-contract-secret",
};
let unauthorizedDatabaseCall = false;
const analyticsCredentialId = "30000000-0000-4000-8000-000000000002";
const analyticsDeviceId = "ANALYTICS_MANAGER_PHONE";
const trustedDeviceRow = {
  credential_id: analyticsCredentialId,
  device_id: analyticsDeviceId,
  device_label: "Analytics Manager Phone",
  token_hash: "test-only-hash",
  max_access_level: "full_access",
  manager_id: managerId,
  created_at: new Date().toISOString(),
  last_used_at: null,
  expires_at: new Date(Date.now() + 90 * 86_400_000).toISOString(),
  revoked_at: null,
  revoked_reason: null,
};
const trustedManagerRow = {
  manager_id: managerId,
  display_name: "Read Only Custodial Manager",
  is_system_principal: false,
  roles: ["CUSTODIAL_MANAGER"],
  active: true,
  revoked_at: null,
};
function trustedLookup(row) {
  return {
    select() { return this; },
    eq() { return this; },
    async maybeSingle() { return { data: structuredClone(row), error: null }; },
  };
}
const insightsViews=new Set(['v_insights_cleaning_session_facts','v_insights_cleaning_performance_comparison']);
const insightsReads=[];
const authorizationApp = express();
authorizationApp.use(express.json());
installOperationalAnalyticsRoutes(authorizationApp, {
  env: authorizationEnv,
  supabase: {
    from(table) {
      if (table === "ops_manager_trusted_devices") return trustedLookup(trustedDeviceRow);
      if (table === "ops_manager_managers") return trustedLookup(trustedManagerRow);
      if(insightsViews.has(table)){
        insightsReads.push(table);
        return {select(){return this;},gte(){return this;},order(){return this;},async limit(){return {data:[],error:null};}};
      }
      unauthorizedDatabaseCall = true;
      throw new Error("read-only inspection request reached the database");
    },
  },
});
const authorizationServer = authorizationApp.listen(0, "127.0.0.1");
await new Promise((resolve, reject) => {
  authorizationServer.once("listening", resolve);
  authorizationServer.once("error", reject);
});
try {
  const operationsFirstToken = createOpsManagerSession({
    deviceId: "operational-analytics-untrusted-contract",
    manager: { manager_id: managerId, display_name: "Untrusted Manager", roles: ["CUSTODIAL_MANAGER"] },
    authMode: "operations_first",
    accessLevel: "full_access",
    maximumAccessLevel: "full_access",
    env: authorizationEnv,
  }).token;
  const address = authorizationServer.address();
  let denied = await fetch(`http://127.0.0.1:${address.port}/analytics-api/inspections`, {
    method: "POST",
    headers: { authorization: `Bearer ${operationsFirstToken}`, "content-type": "application/json", "idempotency-key": operationId },
    body: JSON.stringify(input),
  });
  let deniedBody = await denied.json();
  assert.equal(denied.status, 403, "operations-first sessions cannot enter human manager routes");
  assert.match(deniedBody.error, /named manager device session is required/i);

  const readOnlyToken = createOpsManagerSession({
    credentialId: analyticsCredentialId,
    deviceId: analyticsDeviceId,
    manager: { manager_id: managerId, display_name: "Read Only Custodial Manager", roles: ["CUSTODIAL_MANAGER"] },
    authMode: "trusted_device",
    accessLevel: "read_only",
    maximumAccessLevel: "full_access",
    env: authorizationEnv,
  }).token;
  denied = await fetch(`http://127.0.0.1:${address.port}/analytics-api/inspections`, {
    method: "POST",
    headers: { authorization: `Bearer ${readOnlyToken}`, "content-type": "application/json", "idempotency-key": operationId },
    body: JSON.stringify(input),
  });
  deniedBody = await denied.json();
  assert.equal(denied.status, 403, "read-only manager sessions cannot create authoritative inspection evidence");
  assert.match(deniedBody.error, /read-only/i);
  assert.equal(unauthorizedDatabaseCall, false);
  const before=await fetch(`http://127.0.0.1:${address.port}/analytics-api/session-facts`,{
    headers:{authorization:`Bearer ${readOnlyToken}`,'X-Device-Id':analyticsDeviceId}
  });
  assert.equal(before.status,403);assert.deepEqual(insightsReads,[]);
  // Model a subsequent lookup of the registered full-access owner. Browser claims alone do not grant this role.
  trustedManagerRow.system_key='eric_custodial_manager';
  const ownerToken=createOpsManagerSession({credentialId:analyticsCredentialId,deviceId:analyticsDeviceId,
    manager:trustedManagerRow,authMode:'trusted_device',accessLevel:'full_access',maximumAccessLevel:'full_access',env:authorizationEnv}).token;
  for(const [path,view] of [['session-facts','v_insights_cleaning_session_facts'],['cleaning-performance','v_insights_cleaning_performance_comparison']]){
    const res=await fetch(`http://127.0.0.1:${address.port}/analytics-api/${path}`,{headers:{authorization:`Bearer ${ownerToken}`,'X-Device-Id':analyticsDeviceId}});
    const body=await res.json();
    assert.equal(res.status,200,JSON.stringify(body));
    assert.deepEqual(body.data,[]);
    assert.equal(insightsReads.at(-1),view);
  }
  assert.equal(insightsReads.length,2);
} finally {
  await new Promise((resolve) => authorizationServer.close(resolve));
}

assert.match(api, /makeOpsAccessMiddleware\(\{ env, supabase: db, requireWrite: true \}\)/);
assert.match(api, /app\.post\("\/analytics-api\/inspections", configured, requireCustodialWrite/);

console.log("OPERATIONAL_ANALYTICS_SOURCE_CONTRACT_PASS");
