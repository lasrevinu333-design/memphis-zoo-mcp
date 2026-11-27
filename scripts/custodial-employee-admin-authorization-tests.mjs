#!/usr/bin/env node
import assert from "node:assert/strict";
import express from "express";
import { readFile } from "node:fs/promises";
import { createOpsManagerSession } from "../src/auth/shared-access-auth.js";
import { custodialEmployeeAdminInternals, installCustodialEmployeeAdminRoutes } from "../src/custodial-employee-admin.js";

const root = new URL("../", import.meta.url);
const env = {
  NODE_ENV: "production",
  OPS_MANAGER_AUTH_REQUIRED: "true",
  OPS_MANAGER_SESSION_SECRET: "custodial-admin-authorization-contract-session-secret",
  DEVICE_CREDENTIAL_SECRET: "custodial-admin-authorization-contract-device-secret",
};
const managerId = "51000000-0000-4000-8000-000000000001";
const reassignedManagerId = "51000000-0000-4000-8000-000000000007";
const managerCredentialId = "51000000-0000-4000-8000-000000000008";
const managerDeviceId = "AUTHORIZATION_MANAGER_PHONE";
const employeeId = "51000000-0000-4000-8000-000000000002";
const priorEmployeeId = "51000000-0000-4000-8000-000000000006";
const devicePk = "51000000-0000-4000-8000-000000000003";
const employee = {
  id: employeeId,
  employee_code: "EMP002",
  display_name: "Authorization Contract Employee",
  active: true,
  role: "staff",
  notes: null,
  updated_at: new Date().toISOString(),
};
const priorEmployee = {
  id: priorEmployeeId,
  employee_code: "EMP001",
  display_name: "Departed Authorization Employee",
  active: false,
  role: "staff",
  notes: null,
  updated_at: new Date().toISOString(),
};
const device = {
  id: devicePk,
  device_id: "KIOSK_02",
  device_name: "Authorization Contract Phone",
  active: true,
  assigned_employee_id: employeeId,
  assignment_epoch: 4,
  last_seen_at: null,
  updated_at: new Date().toISOString(),
  employees: employee,
};
const databaseCalls = [];
const trustedManager = {
  manager_id: managerId,
  display_name: "Authorization Contract Manager",
  system_key: "eric_custodial_manager",
  is_system_principal: false,
  roles: ["CUSTODIAL_MANAGER"],
  active: true,
  revoked_at: null,
};
const trustedDevice = {
  credential_id: managerCredentialId,
  device_id: managerDeviceId,
  device_label: "Authorization Contract Manager Phone",
  token_hash: "test-only-hash",
  max_access_level: "full_access",
  manager_id: managerId,
  manager: trustedManager,
  created_at: new Date().toISOString(),
  last_used_at: null,
  expires_at: new Date(Date.now() + 90 * 86_400_000).toISOString(),
  revoked_at: null,
  revoked_reason: null,
};

class Query {
  constructor(table) {
    this.table = table;
    this.filters = [];
  }

  select() { return this; }
  in(column, value) { this.filters.push(["in", column, value]); return this; }
  eq(column, value) { this.filters.push(["eq", column, value]); return this; }
  like(column, value) { this.filters.push(["like", column, value]); return this; }
  is(column, value) { this.filters.push(["is", column, value]); return this; }
  gt(column, value) { this.filters.push(["gt", column, value]); return this; }
  order() { return this; }
  limit() { return this; }

  result() {
    if (this.table === "devices") return { data: [structuredClone(device)], error: null };
    if (this.table === "employees") return { data: [structuredClone(employee), structuredClone(priorEmployee)], error: null };
    if (this.table === "device_auth_credentials") {
      return { data: [{
        credential_id: "51000000-0000-4000-8000-000000000004",
        device_id: devicePk,
        device_label: "Authorization Contract",
        confirmed_at: new Date().toISOString(),
        last_used_at: null,
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        revoked_at: null,
      }], error: null };
    }
    if (this.table === "custodial_employee_device_assignment_history") return { data: [], error: null };
    if (this.table === "device_sync_status") return { data: [{
      device_id: devicePk, queue_count: 2, oldest_item_at: "2026-08-13T12:00:00.000Z",
      retry_count: 1, last_error: "offline", updated_at: new Date().toISOString(),
      queue_authority_groups: [{
        employee_id: priorEmployeeId, assignment_epoch: 3, snapshot_id: "a".repeat(64),
        queue_count: 1, oldest_item_at: "2026-08-13T12:00:00.000Z",
      }],
    }], error: null };
    if (this.table === "custodial_offline_scan_authority_snapshots") return { data: [{
      device_id: devicePk, employee_id: employeeId, assignment_epoch: 4,
      generated_at: "2026-08-13T12:00:00.000Z", expires_at: "2026-08-14T12:00:00.000Z",
    }], error: null };
    throw new Error(`Unexpected table in authorization contract: ${this.table}`);
  }

  async maybeSingle() {
    if (this.table === "ops_manager_trusted_devices") return { data: structuredClone(trustedDevice), error: null };
    if (this.table === "ops_manager_managers") return { data: structuredClone(trustedManager), error: null };
    databaseCalls.push({ kind: "query", table: this.table, terminal: "maybeSingle", filters: structuredClone(this.filters) });
    if (this.table === "devices") return { data: structuredClone(device), error: null };
    if (this.table === "employees") return { data: structuredClone(employee), error: null };
    if (this.table === "custodial_offline_scan_authority_snapshots") return { data: {
      device_id: devicePk, employee_id: employeeId, assignment_epoch: 4,
      generated_at: "2026-08-13T12:00:00.000Z", expires_at: "2026-08-14T12:00:00.000Z",
    }, error: null };
    throw new Error(`Unexpected maybeSingle table in authorization contract: ${this.table}`);
  }

  then(resolve, reject) {
    databaseCalls.push({ kind: "query", table: this.table, terminal: "result", filters: structuredClone(this.filters) });
    return Promise.resolve(this.result()).then(resolve, reject);
  }
}

const db = {
  from(table) { return new Query(table); },
  async rpc(name, args = {}) {
    databaseCalls.push({ kind: "rpc", name, args: structuredClone(args) });
    if (name === "custodial_create_employee") return { data: { employee: structuredClone(employee) }, error: null };
    if (name === "custodial_set_employee_active") return { data: { employee: { ...structuredClone(employee), active: args.p_active } }, error: null };
    if (name === "custodial_assign_employee_device_at_epoch") {
      if (args.p_expected_assignment_epoch !== device.assignment_epoch
          || (device.assigned_employee_id || null) !== args.p_expected_current_employee_id) {
        return { data: null, error: { code: "40001", message: "This phone assignment changed. Refresh and try again." } };
      }
      return { data: { device: structuredClone(device) }, error: null };
    }
    if (name === "device_auth_issue_enrollment_code") {
      return { data: {
        enrollment_id: "51000000-0000-4000-8000-000000000005",
        expires_at: new Date(Date.now() + 1_800_000).toISOString(),
      }, error: null };
    }
    if (name === "custodial_activation_request") return {data:{operation_id:args.p_operation,device_id:args.p_device,
      employee_id:args.p_employee,assignment_epoch:args.p_epoch,state:'requested',state_version:1},error:null};
    throw new Error(`Unexpected RPC in authorization contract: ${name}`);
  },
};

function managerToken(accessLevel, roles = ["CUSTODIAL_MANAGER"], owner = true) {
  trustedManager.system_key = owner ? "eric_custodial_manager" : "authorization_delegate";
  trustedManager.roles = [...roles];
  return createOpsManagerSession({
    credentialId: managerCredentialId,
    deviceId: managerDeviceId,
    manager: { ...trustedManager, roles },
    authMode: "trusted_device",
    accessLevel,
    maximumAccessLevel: "full_access",
    env,
  }).token;
}

const app = express();
app.use(express.json());
installCustodialEmployeeAdminRoutes(app, { env, supabase: db });
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve, reject) => {
  server.once("listening", resolve);
  server.once("error", reject);
});
const address = server.address();
const baseUrl = `http://127.0.0.1:${address.port}`;

async function request(pathname, { method = "GET", token, body } = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(body?.operation_id ? {"idempotency-key":body.operation_id} : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

const managerReads = [
  { method: "GET", path: "/custodial-admin-api/employee-phones" },
  { method: "GET", path: "/leadership-api/phone-assignments" },
];
const managerMutations = [
  {
    family: "device assignment",
    method: "PUT",
    path: "/custodial-admin-api/devices/KIOSK_02/assignment",
    body: { employee_id: employeeId, expected_current_employee_id: employeeId, expected_assignment_epoch: device.assignment_epoch, reason: "Authorization contract" },
    rpc: "custodial_assign_employee_device_at_epoch",
  },
  {
    family: "assigned-phone activation preparation",
    method: "POST",
    path: "/custodial-admin-api/devices/KIOSK_08/activation-operations",
    body: {operation_id:'51000000-0000-4000-8000-000000000090',expected_employee_id:employeeId,expected_assignment_epoch:4,action:'activate_or_recover'},
    rpc: "custodial_activation_request",
  },
  {
    family: "legacy device assignment",
    method: "POST",
    path: "/leadership-api/phone-assignments/KIOSK_02",
    body: { employee_id: employeeId, expected_current_employee_id: employeeId, expected_assignment_epoch: device.assignment_epoch },
    rpc: "custodial_assign_employee_device_at_epoch",
  },
  {
    family: "legacy-manager assigned-phone activation preparation",
    method: "POST",
    path: "/leadership-api/phone-assignments/KIOSK_08/activation-operations",
    body: {operation_id:'51000000-0000-4000-8000-000000000091',expected_employee_id:employeeId,expected_assignment_epoch:4,action:'activate_or_recover'},
    rpc: "custodial_activation_request",
  },
];
const retiredEmployeeCodeRoutes = [
  { method: "POST", path: "/custodial-admin-api/devices/KIOSK_02/enrollment-code" },
  { method: "POST", path: "/leadership-api/phone-assignments/KIOSK_02/enrollment-code" },
];
const retiredActivationRoutes = [
  {method:'POST',path:'/custodial-admin-api/devices/KIOSK_02/activation'},
  {method:'POST',path:'/leadership-api/phone-assignments/KIOSK_02/activation'},
];
const rosterOnlyMutations = [
  { family: "employee creation", method: "POST", path: "/custodial-admin-api/employees", body: { display_name: "Replacement Employee" } },
  { family: "employee status", method: "PATCH", path: `/custodial-admin-api/employees/${employeeId}/status`, body: { active: false, reason: "Authorization contract" } },
  { family: "legacy employee creation", method: "POST", path: "/leadership-api/phone-assignments/unassigned", body: { new_employee_name: "Legacy Replacement Employee" } },
  { family: "embedded employee creation", method: "POST", path: "/leadership-api/phone-assignments/KIOSK_02", body: { new_employee_name: "Legacy Replacement Employee" } },
  { family: "departure during phone assignment", method: "PUT", path: "/custodial-admin-api/devices/KIOSK_02/assignment", body: { employee_id: null, deactivate_previous: true } },
];

try {
  const untrustedManagerToken = createOpsManagerSession({
    deviceId: "untrusted-operations-first-session",
    manager: { manager_id: managerId, display_name: "Untrusted Manager", roles: ["CUSTODIAL_MANAGER"] },
    authMode: "operations_first",
    accessLevel: "full_access",
    maximumAccessLevel: "full_access",
    env,
  }).token;
  const untrusted = await request(managerReads[0].path, { token: untrustedManagerToken });
  assert.equal(untrusted.status, 403, "a non-device session must not enter a human manager route");
  assert.match(untrusted.body.error, /named manager device session is required/i);

  const readOnlyToken = managerToken("read_only");
  for (const route of managerReads) {
    const result = await request(route.path, { method: route.method, token: readOnlyToken });
    assert.equal(result.status, 200, `read-only Custodial Manager should retain ${route.method} ${route.path}`);
    assert.equal(result.body.ok, true);
    if (route.path === "/leadership-api/phone-assignments") {
      assert.equal(result.body.data.devices[0].assignment_epoch, 4);
      assert.equal(result.body.data.devices[0].pending_work_count, 2);
      assert.equal(result.body.data.devices[0].pending_work_status, "current");
      assert.equal(result.body.data.devices[0].pending_work_unbound_count, 1);
      assert.deepEqual(result.body.data.devices[0].pending_work_groups, [{
        employee_id: priorEmployeeId,
        employee_name: priorEmployee.display_name,
        assignment_epoch: 3,
        snapshot_id: "a".repeat(64),
        queue_count: 1,
        oldest_item_at: "2026-08-13T12:00:00.000Z",
      }]);
      assert.equal(result.body.data.devices[0].offline_authority_assignment_epoch, 4);
      assert.equal(result.body.data.devices[0].offline_authority_employee_id, employeeId);
      assert.equal(result.body.data.devices[0].offline_authority_employee_name, employee.display_name);
    }
  }

  for (const route of [...managerMutations, ...[...retiredEmployeeCodeRoutes,...retiredActivationRoutes].map((route) => ({ ...route, family: "retired employee code route", body: {} })), ...rosterOnlyMutations]) {
    const callsBefore = databaseCalls.length;
    const result = await request(route.path, {
      method: route.method,
      token: readOnlyToken,
      body: route.body,
    });
    assert.equal(result.status, 403, `read-only Custodial Manager reached ${route.family}`);
    assert.match(result.body.error, /read-only ops manager session cannot make changes/i);
    assert.equal(databaseCalls.length, callsBefore, `${route.family} touched the database before write authorization`);
  }

  const fullAccessToken = managerToken("full_access");

  trustedDevice.manager_id = reassignedManagerId;
  trustedDevice.manager = { ...trustedManager, manager_id: reassignedManagerId };
  const reassigned = await request(managerReads[0].path, { token: fullAccessToken });
  assert.equal(reassigned.status, 403, "a manager-device reassignment must invalidate an already issued session");
  assert.match(reassigned.body.error, /assignment changed/i);
  trustedDevice.manager_id = managerId;
  trustedDevice.manager = trustedManager;

  for (const route of managerMutations) {
    const callsBefore = databaseCalls.length;
    const result = await request(route.path, {
      method: route.method,
      token: fullAccessToken,
      body: route.body,
    });
    assert.ok(result.status >= 200 && result.status < 300, `full-access Custodial Manager was denied ${route.family}: ${result.status}`);
    assert.equal(result.body.ok, true);
    assert.ok(
      databaseCalls.slice(callsBefore).some((call) => call.kind === "rpc" && call.name === route.rpc),
      `${route.family} did not reach its expected authorized RPC`,
    );
  }

  for (let n=2;n<=10;n++) {
    for (const sep of ['','_','-',' ']) {
      for (const digits of [String(n),String(n).padStart(2,'0')]) {
        const alias='kIoSk'+sep+digits;
        assert.equal(custodialEmployeeAdminInternals.normalizeDeviceId(alias),'KIOSK_'+String(n).padStart(2,'0'));
        assert.equal(custodialEmployeeAdminInternals.validKioskId(alias),true);
      }
    }
  }
  for(const id of ['KIOSK_1','KIOSK_11','KIOSK_002','KIOSK_A','KIOSK_'])assert.equal(custodialEmployeeAdminInternals.validKioskId(id),false);
  const assignment=managerMutations.find(route=>route.rpc==='custodial_assign_employee_device_at_epoch');
  const beforeAlias=databaseCalls.length;
  const aliasResult=await request(assignment.path.replace('KIOSK_02','kiosk-2'),{method:assignment.method,token:fullAccessToken,body:assignment.body});
  assert.equal(aliasResult.status,200);
  assert.equal(databaseCalls.slice(beforeAlias).find(call=>call.name===assignment.rpc).args.p_device_identifier,'KIOSK_02');
  for(const route of retiredActivationRoutes){
    const before=databaseCalls.length;
    const retired=await request(route.path,{method:'POST',token:fullAccessToken,body:{}});
    assert.equal(retired.status,410);assert.equal(retired.body.code,'activation_operation_required');
    assert.equal(databaseCalls.length,before,'retired plaintext activation route must not mint any token');
  }
  const activationRpc=databaseCalls.find(call=>call.kind==='rpc'&&call.name==='custodial_activation_request');
  assert.equal(activationRpc.args.p_employee,employeeId);
  assert.equal(activationRpc.args.p_epoch,4);
  assert.equal(activationRpc.args.p_manager,managerId);
  assert.equal(activationRpc.args.p_requester,managerCredentialId);
  assert.match(activationRpc.args.p_serial_sha256,/^[a-f0-9]{64}$/);
  assert.equal(databaseCalls.some(call=>call.name==='device_auth_issue_enrollment_code'),false,
    'manager browser request must never directly issue an enrollment secret');

  for (const route of retiredEmployeeCodeRoutes) {
    const callsBefore = databaseCalls.length;
    const retired = await request(route.path, { method: route.method, token: fullAccessToken, body: {} });
    assert.equal(retired.status, 410);
    assert.equal(retired.body.code, "employee_enrollment_code_retired");
    assert.equal(databaseCalls.length, callsBefore, "retired employee-code route must not touch the database");
  }

  const assignmentCalls = databaseCalls.filter((call) => call.kind === "rpc" && call.name === "custodial_assign_employee_device_at_epoch");
  assert.equal(assignmentCalls[0].args.p_expected_assignment_epoch,device.assignment_epoch);
  assert.equal(assignmentCalls[1].args.p_expected_current_employee_id,employeeId);
  for (const route of managerMutations.filter(route=>route.rpc==="custodial_assign_employee_device_at_epoch")) {
    const writes = databaseCalls.filter(call=>call.kind==="rpc").length;
    for (const missing of ["expected_assignment_epoch","expected_current_employee_id"]) {
      const body = {...route.body};delete body[missing];
      const reply=await request(route.path,{method:route.method,token:fullAccessToken,body});
      assert.equal(reply.status,409,missing);
    }
    assert.equal(databaseCalls.filter(call=>call.kind==="rpc").length,writes);
    const stale=await request(route.path,{method:route.method,token:fullAccessToken,
      body:{...route.body,expected_assignment_epoch:device.assignment_epoch-1}});
    assert.equal(stale.status,409,"same owner with a newer assignment epoch rejects stale preferences");
  }

  const staleUnassigned = await request("/custodial-admin-api/devices/KIOSK_02/assignment", {
    method: "PUT",
    token: fullAccessToken,
    body: { employee_id: employeeId, expected_current_employee_id: null, expected_assignment_epoch: device.assignment_epoch, reason: "Expected unassigned" },
  });
  assert.equal(staleUnassigned.status, 409,
    "explicit expected null must conflict when the serialized current owner is non-null");
  assert.match(staleUnassigned.body.error, /assignment changed/i);
  const staleNullCall = databaseCalls.filter((call) => call.kind === "rpc" && call.name === "custodial_assign_employee_device_at_epoch").at(-1);
  assert.equal(staleNullCall.args.p_expected_assignment_epoch, device.assignment_epoch);
  assert.equal(staleNullCall.args.p_expected_current_employee_id, null);

  device.assigned_employee_id = null;
  const initiallyUnassigned = await request("/custodial-admin-api/devices/KIOSK_02/assignment", {
    method: "PUT",
    token: fullAccessToken,
    body: { employee_id: employeeId, expected_current_employee_id: null, expected_assignment_epoch: device.assignment_epoch, reason: "Claim initially unassigned phone" },
  });
  assert.equal(initiallyUnassigned.status, 200,
    "explicit expected null must succeed when the serialized current owner is null");
  device.assigned_employee_id = employeeId;

  for (const route of rosterOnlyMutations) {
    const callsBefore = databaseCalls.length;
    const result = await request(route.path, { method: route.method, token: fullAccessToken, body: route.body });
    assert.equal(result.status, 409, `full-access Custodial Manager bypassed the roster authority through ${route.family}`);
    assert.match(result.body.error, /weekly schedule/i);
    assert.equal(databaseCalls.length, callsBefore, `${route.family} touched the database outside the roster transaction`);
  }

  const ordinaryManagerToken = managerToken("full_access", ["OPS_MANAGER"], false);
  for (const route of managerReads) {
    const result = await request(route.path, { token: ordinaryManagerToken });
    assert.equal(result.status, 200, "authorized delegates retain read-only assignment visibility");
    assert.doesNotMatch(JSON.stringify(result.body), /token_hash|enrollment_code|device_credential/,
      "read-only assignment snapshots cannot expose enrollment secrets");
  }
  for (const route of [...managerMutations, ...rosterOnlyMutations]) {
    const callsBefore = databaseCalls.length;
    const result = await request(route.path, { method: route.method, token: ordinaryManagerToken, body: route.body });
    assert.equal(result.status, 403, `delegate must not mutate ${route.family}`);
    assert.match(result.body.error, /read-only ops manager session cannot make changes/i);
    assert.equal(databaseCalls.length, callsBefore, "delegated writes must stop before business data access");
  }

} finally {
  await new Promise((resolve) => server.close(resolve));
}

const routeSource = await readFile(new URL("src/custodial-employee-admin.js", root), "utf8");
const discoveredRoutes = Array.from(routeSource.matchAll(/app\.(get|post|put|patch|delete)\(\s*"([^"]+)"/g), (match) => ({
  method: match[1].toUpperCase(),
  path: match[2],
}));
assert.deepEqual(discoveredRoutes, [
  { method: "GET", path: "/custodial-admin-api/employee-phones" },
  { method: "POST", path: "/custodial-admin-api/employees" },
  { method: "PATCH", path: "/custodial-admin-api/employees/:employeeId/status" },
  { method: "PUT", path: "/custodial-admin-api/devices/:deviceId/assignment" },
  { method: "POST", path: "/custodial-admin-api/devices/:deviceId/activation" },
  { method: "POST", path: "/custodial-admin-api/devices/:deviceId/enrollment-code" },
  { method: "GET", path: "/leadership-api/phone-assignments" },
  { method: "POST", path: "/leadership-api/phone-assignments/:deviceId" },
  { method: "POST", path: "/leadership-api/phone-assignments/:deviceId/activation" },
  { method: "POST", path: "/leadership-api/phone-assignments/:deviceId/enrollment-code" },
  { method: "POST", path: "/custodial-device-auth/enroll" },
  { method: "POST", path: "/custodial-device-auth/recover" },
  { method: "POST", path: "/custodial-device-auth/enrollment-operations/:operationId/confirm" },
  { method: "POST", path: "/custodial-device-auth/enrollment-operations/:operationId/cancel" },
  { method: "POST", path: "/custodial-device-auth/remove" },
], "every route in the module must be deliberately classified when the surface changes");

for (const route of managerReads) {
  assert.match(
    routeSource,
    new RegExp(`app\\.${route.method.toLowerCase()}\\(\\"${route.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\", configured, requireCustodialRead`),
    `${route.method} ${route.path} must retain read authorization`,
  );
}
for (const route of [
  { method: "POST", path: "/custodial-admin-api/employees" },
  { method: "PATCH", path: "/custodial-admin-api/employees/:employeeId/status" },
  { method: "PUT", path: "/custodial-admin-api/devices/:deviceId/assignment" },
  { method: "POST", path: "/custodial-admin-api/devices/:deviceId/activation" },
  { method: "POST", path: "/custodial-admin-api/devices/:deviceId/enrollment-code" },
  { method: "POST", path: "/leadership-api/phone-assignments/:deviceId" },
  { method: "POST", path: "/leadership-api/phone-assignments/:deviceId/activation" },
  { method: "POST", path: "/leadership-api/phone-assignments/:deviceId/enrollment-code" },
]) {
  assert.match(
    routeSource,
    new RegExp(`app\\.${route.method.toLowerCase()}\\(\\"${route.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\", configured, requireCustodialWrite`),
    `${route.method} ${route.path} must require write authorization`,
  );
}
assert.match(routeSource, /makeOpsAccessMiddleware\(\{ env, supabase: db, requireWrite: true \}\)/);
assert.match(routeSource, /missingRelation\(result\.error, "custodial_offline_scan_authority_snapshots"\)/,
  "the transition-compatible manager read may omit only an absent snapshot ledger, not arbitrary query errors");
assert.match(routeSource, /\.eq\("device_id", deviceRow\.id\)[\s\S]*?\.limit\(1\)[\s\S]*?\.maybeSingle\(\)/,
  "manager reads must fetch the newest valid offline authority independently for each phone");
assert.match(routeSource, /Object\.hasOwn\(values, "expected_current_employee_id"\)/,
  "the exact comparison must distinguish omitted owner from explicit null");
assert.match(routeSource, /p_expected_assignment_epoch: values.expected_assignment_epoch/,
  "assignment generation must reach the serialized database RPC");
assert.doesNotMatch(routeSource, /if \(expected && String\(current\?\.assigned_employee_id/,
  "assignment CAS must not use the old truthy JavaScript pre-read check");
assert.match(routeSource, /function serviceSecret\(env\) \{\s*const value = envText\(env, "DEVICE_CREDENTIAL_SECRET"\);/,
  "employee enrollment signing must use the dedicated device credential secret");
assert.doesNotMatch(routeSource, /function serviceSecret\(env\)[\s\S]{0,400}OPS_MANAGER_SESSION_SECRET/,
  "employee enrollment signing must not fall back to the manager session secret");
assert.doesNotMatch(routeSource, /function serviceSecret\(env\)[\s\S]{0,400}SUPABASE_SERVICE_ROLE_KEY/,
  "employee enrollment signing must not fall back to the Supabase service role key");

// Native lifecycle routes act as the employee phone, not as an Ops Manager.
// Their enrollment-code or device-credential proofs remain purpose-specific;
// the route inventory above prevents them from being mistaken for admin APIs.
assert.match(routeSource, /app\.post\("\/custodial-device-auth\/enroll", configured, nativeEnrollment\("enrollment"\)\)/);
assert.match(routeSource, /app\.post\("\/custodial-device-auth\/recover", configured, nativeEnrollment\("recovery"\)\)/);
assert.match(routeSource, /nativeCredentialParts\(req\)/);

console.log("CUSTODIAL_EMPLOYEE_ADMIN_AUTHORIZATION_PASS");
