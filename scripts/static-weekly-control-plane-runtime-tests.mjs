#!/usr/bin/env node

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import { createOpsManagerSession } from "../src/auth/shared-access-auth.js";
import { staticWeeklyDatabaseConnectionOptions } from "../src/static-weekly-control-plane.js";
import { createStaticWeeklyControlPlaneRuntime, startStaticWeeklyControlPlaneRuntime } from "../src/static-weekly-control-plane-runtime.js";

const env = {
  NODE_ENV: "test",
  SUPABASE_URL: "https://scheduler-runtime-test.invalid",
  SUPABASE_SERVICE_ROLE_KEY: "scheduler-runtime-test-service-role-key",
  OPS_MANAGER_SESSION_SECRET: "scheduler-runtime-test-session-secret-0123456789",
};
const manager = { manager_id: "10000000-0000-4000-8000-000000000091", display_name: "Runtime Named Manager", system_key: "eric_custodial_manager", is_system_principal: false, roles: ["OPS_MANAGER"], active: true };
const credentialId = "runtime-credential";
const deviceId = "runtime-device";
const session = createOpsManagerSession({ credentialId, deviceId, manager, authMode: "trusted_device", accessLevel: "full_access", maximumAccessLevel: "full_access", env });
const future = () => new Date(Date.now() + 60_000).toISOString();
const recentPast = () => new Date(Date.now() - 60_000).toISOString();
const currentTrustedDevice = (overrides = {}) => ({
  credential_id: credentialId,
  device_id: deviceId,
  max_access_level: "full_access",
  created_at: recentPast(),
  expires_at: future(),
  manager_id: manager.manager_id,
  manager: { ...manager },
  ...overrides,
});

if(process.argv.includes('--approved-confirmation-status-http-only')){
 const calls=[],operations=[];let current=currentTrustedDevice(),failRead=false,leaseBegins=0;
 const cp={async runManagerOperation(context,run){operations.push(context);return run();},
  async getApprovedInitialConfirmationStatus(input){calls.push({kind:'initial',input});if(failRead)throw Object.assign(Error('UNIT unresolved read'),{code:'55P03'});
   return{schema:'custodial.approved-static-confirmation-status.v1',kind:'initial',state:'NOT_FOUND',confirmationKey:input.confirmationKey,request:null,receipt:null};},
  async getApprovedStaticConfirmationStatus(input){calls.push({kind:'recurring',input});if(failRead)throw Object.assign(Error('UNIT unresolved read'),{code:'55P03'});
   return{schema:'custodial.approved-static-confirmation-status.v1',kind:'recurring',state:'NOT_FOUND',confirmationKey:input.confirmationKey,request:null,receipt:null};},
  async getRecurringConfirmationStatus(){throw Error('Old compiler ledger must never answer for an approved-pattern confirmation');}};
 const runtime=createStaticWeeklyControlPlaneRuntime({env,database:{},controlPlane:cp,datedTransitionController:null,
  trustedDeviceStore:{async find(){return current;}},supabase:{async rpc(name){
   if(name==='custodial_begin_application_mutation_lease')leaseBegins++;
   return{data:true,error:null};}}});
 const server=createServer(runtime.app);let checks=0;
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const origin=`http://127.0.0.1:${server.address().port}`,key='99000000-0000-4000-8000-000000000009';
 const headers={Authorization:`Bearer ${session.token}`};
 try{
  for(const [path,kind]of [['approved-initial','initial'],['recurring-adaptation','recurring']]){
   const url=origin+'/static-weekly/'+path+'/confirmations/'+key,before=calls.length;
   assert.equal((await fetch(url)).status,401);assert.equal(calls.length,before);checks++;
   const response=await fetch(url,{headers});assert.equal(response.status,200,await response.clone().text());
   const body=await response.json();assert.equal(body.data.kind,kind);assert.equal(body.data.confirmationKey,key);
   assert.equal(body.data.state,'NOT_FOUND');assert.equal(calls.at(-1).kind,kind);
   assert.equal(calls.at(-1).input.manager.manager_id,manager.manager_id);assert.equal(calls.at(-1).input.confirmationKey,key);
   assert.equal(Number.isFinite(operations.at(-1).deadlineAt),true);assert.equal(operations.at(-1).permission,'write');checks++;
   const count=calls.length;
   for(const query of ['?manager_id=forged','?receipt=accepted','?confirmationKey=other']){
    assert.equal((await fetch(url+query,{headers})).status,422);assert.equal(calls.length,count);checks++;
   }
   failRead=true;const unresolved=await fetch(url,{headers});assert.equal(unresolved.ok,false);
   assert.equal((await unresolved.json()).ok,false);failRead=false;checks++;
  }
  const readonly=createOpsManagerSession({credentialId,deviceId,manager,authMode:'trusted_device',
   accessLevel:'read_only',maximumAccessLevel:'read_only',env});
  current=currentTrustedDevice({max_access_level:'read_only'});const before=calls.length;
  const denied=await fetch(origin+'/static-weekly/approved-initial/confirmations/'+key,{headers:{Authorization:`Bearer ${readonly.token}`}});
  assert.equal(denied.status,403);assert.equal(calls.length,before);checks++;
  current={...currentTrustedDevice(),revoked_at:new Date().toISOString()};
  assert.equal((await fetch(origin+'/static-weekly/recurring-adaptation/confirmations/'+key,{headers})).status,401);
  assert.equal(calls.length,before);checks++;
  assert.equal(leaseBegins,0,'GET recovery cannot acquire a mutation lease or start a publication');
  console.log(JSON.stringify({checks,actual_HTTP:true,normal_signed_auth:true,actual_SQL:false,real_manager:false,
   scope:'NEW exact approved original status routes and current named-session checks only',mutation_leases:leaseBegins,old_groups:0,resources0:true}));
 }finally{await new Promise(resolve=>server.close(resolve));}
 process.exit(0);
}

if(process.argv.includes('--audit-delegated-absence-http-only')){
 const delegate={...manager,display_name:'SYNTHETIC delegated absence manager',system_key:null};
 const signed=createOpsManagerSession({credentialId,deviceId,manager:delegate,authMode:'trusted_device',accessLevel:'read_only',maximumAccessLevel:'read_only',env});
 let current=currentTrustedDevice({max_access_level:'read_only',manager:delegate}),calls=0;const permissions=[];
 const cp={async runManagerOperation(context,fn){assert.equal(context.permission,'manage_absences');assert.equal(context.manager.read_only,true);assert.equal(context.manager.permissions.owner,false);permissions.push(context.permission);return fn();}};
 for(const name of ['beginStaffingCommand','prepareStaffingCommand','getStaffingCommand','listPendingStaffingCommands','getStaffingDeliveryStatus','acceptStaffingCommand','cancelStaffingPreparation'])
  cp[name]=async input=>{assert.equal(input.manager.manager_id,delegate.manager_id);calls++;return{state:'SYNTHETIC_ROUTE_RESULT_ONLY'};};
 const runtime=createStaticWeeklyControlPlaneRuntime({env,database:{},controlPlane:cp,datedTransitionController:null,
  trustedDeviceStore:{async find(){return current;}},supabase:{async rpc(name){return{data:name==='custodial_begin_application_mutation_lease'?{mutations_paused:false,state:'READY',authority_generation:0,restore_id:null}:true,error:null};}}});
 const server=createServer(runtime.app);await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});
 const origin=`http://127.0.0.1:${server.address().port}`,operation='99000000-0000-4000-8000-000000000003';let checks=0;
 try{
  for(const [method,path]of [['POST',''],['POST','/'+operation+'/prepare'],['GET','/pending'],['GET','/'+operation],['GET','/'+operation+'/delivery'],['POST','/'+operation+'/confirm'],['POST','/'+operation+'/cancel']]){
   const response=await fetch(origin+'/static-weekly/staffing-commands'+path,{method,headers:{'Content-Type':'application/json',Authorization:`Bearer ${signed.token}`},...(method==='POST'?{body:'{}'}:{})});
   assert.equal(response.status,200,await response.text());checks++;
  }
  assert.equal(calls,7);assert.equal(permissions.length,7);checks+=2;
  const ownerOnly=await fetch(origin+'/static-weekly/employees/departed',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${signed.token}`},body:'{}'});
  assert.equal(ownerOnly.status,403);assert.equal(calls,7);checks+=2;
  current={...current,revoked_at:new Date().toISOString()};
  const denied=await fetch(origin+'/static-weekly/staffing-commands/'+operation+'/confirm',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${signed.token}`},body:'{}'});
  assert.equal(denied.status,401);assert.equal(calls,7);checks+=2;
  console.log(JSON.stringify({checks,actual_HTTP:true,normal_signed_auth:true,actual_SQL:false,real_named_manager_browser:false,scope:'NEW delegated command route and bounded permission dispatch only; synthetic private registry/CP/lease callbacks'}));
 }finally{await new Promise(ok=>server.close(ok));}
 process.exit(0);
}

const tlsOptions = staticWeeklyDatabaseConnectionOptions({
  connectionString: "postgresql://runtime:secret@db.example.invalid:5432/postgres?sslmode=require&sslrootcert=%2Ftmp%2Funtrusted.crt&uselibpqcompat=true",
  caPem: "-----BEGIN CERTIFICATE-----\\ntest-ca-body\\n-----END CERTIFICATE-----",
});
const tlsUrl = new URL(tlsOptions.connectionString);
assert.equal(tlsUrl.searchParams.has("sslmode"), false, "URL TLS settings must not replace the reviewed runtime CA policy");
assert.equal(tlsUrl.searchParams.has("sslrootcert"), false);
assert.equal(tlsUrl.searchParams.has("uselibpqcompat"), false);
assert.equal(tlsOptions.ssl.rejectUnauthorized, true, "the scheduler database must verify the CA and hostname");
assert.match(tlsOptions.ssl.ca, /BEGIN CERTIFICATE[\s\S]+END CERTIFICATE/);
assert.throws(() => staticWeeklyDatabaseConnectionOptions({
  connectionString: "postgresql://runtime:secret@db.example.invalid:5432/postgres?sslmode=require",
  caPem: "",
}), /certificate authority is required/i, "the production database path must fail closed without its CA");
assert.throws(() => staticWeeklyDatabaseConnectionOptions({
  connectionString: "https://db.example.invalid/postgres",
  caPem: "-----BEGIN CERTIFICATE-----\\ntest-ca-body\\n-----END CERTIFICATE-----",
}), /database_url_invalid/, "non-PostgreSQL URLs must be rejected before pool creation");
const loopbackRehearsal = staticWeeklyDatabaseConnectionOptions({
  connectionString: "postgresql://runtime:fixture@127.0.0.1:5432/mz_schema_rebuild_fixture",
  caPem: "",
  allowInsecureLoopbackRehearsal: true,
});
assert.equal(loopbackRehearsal.ssl, false, "an explicit test-only loopback rehearsal may use the disposable runner database without TLS");
assert.throws(() => staticWeeklyDatabaseConnectionOptions({
  connectionString: "postgresql://runtime:fixture@127.0.0.1:5432/postgres",
  caPem: "",
  allowInsecureLoopbackRehearsal: true,
}), /certificate authority is required/i, "the rehearsal switch is restricted to an isolated mz_schema_rebuild database");
assert.throws(() => staticWeeklyDatabaseConnectionOptions({
  connectionString: "postgresql://runtime:fixture@db.example.invalid:5432/postgres",
  caPem: "",
  allowInsecureLoopbackRehearsal: true,
}), /certificate authority is required/i, "the rehearsal switch can never weaken a non-loopback database connection");

assert.throws(() => createStaticWeeklyControlPlaneRuntime({
  env: { ...env, SUPABASE_URL: "" }, trustedDeviceStore: { async find() { return null; } }, database: {}, controlPlane: {},
}), /SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY/i, "the scheduler runtime must not start without its required trusted-device Supabase configuration");
assert.throws(() => createStaticWeeklyControlPlaneRuntime({
  env: { ...env, NODE_ENV: "production", OPS_MANAGER_SESSION_SECRET: "" }, trustedDeviceStore: { async find() { return null; } }, database: {}, controlPlane: {},
}), /OPS_MANAGER_SESSION_SECRET must contain at least 32 characters/i, "the production scheduler runtime must fail closed before serving when its dedicated manager-session secret is absent");
assert.throws(() => createStaticWeeklyControlPlaneRuntime({
  env, trustedDeviceStore: {}, database: {}, controlPlane: {},
}), /trusted-device revocation and association store/i, "the scheduler runtime must not start with a store that cannot look up revocation state");

let lookup = async () => currentTrustedDevice();
const store = { async find(id) { return lookup(id); } };
let mutations = 0;
let snapshots = 0;
let rebuilds = 0;
let exceptionRequest = null;
let rebuildRequest = null;
let dayChangesRequest = null;
let mutationFailure = null;
let vacancyRequest = null;
let vacancyPreviewRequest = null;
let separationRead = null;
let fillRequest = null;
let recurringPreviewRequest = null;
let recurringConfirmationRequest = null;
let recurringStatusRequest = null;
let recurringDeliveryRequest = null;
const controlPlane = {
  async getCurrentRecurringDelivery(request) { recurringDeliveryRequest=request;return {mode:'RECURRING_SCHEDULE',affectedPhonesUpdated:false,targets:[]}; },
  async confirmApprovedStaticPattern(request) { recurringConfirmationRequest=request;return {state:'ACCEPTED',receipt:{accepted:true,affectedPhonesUpdated:false}}; },
  async getRecurringConfirmationStatus(request) { recurringStatusRequest=request;return {state:'NOT_FOUND'}; },
  async getApprovedStaticConfirmationStatus(request) { recurringStatusRequest=request;return {
    schema:'custodial.approved-static-confirmation-status.v1',kind:'recurring',state:'NOT_FOUND',confirmationKey:request.confirmationKey,request:null,receipt:null}; },
  async getApprovedInitialConfirmationStatus(request) { return {
    schema:'custodial.approved-static-confirmation-status.v1',kind:'initial',state:'NOT_FOUND',confirmationKey:request.confirmationKey,request:null,receipt:null}; },
  async previewApprovedStaticPattern(request) { recurringPreviewRequest = request; return { status: "CANDIDATE_ONLY",
    previewDigest: "a".repeat(64), admitted: false, published: false, affectedPhonesUpdated: false }; },
  async fillVacantRosterSlot(request) { fillRequest = request; return { revision: request.expectedRevision + 2, data: { phone_assignment: null } }; },
  async previewVacancyRosterSlot(request) { vacancyPreviewRequest = request; return { previewDigest: "c".repeat(64), admitted: false }; },
  async vacateRosterSlot(request) { vacancyRequest = request; return { revision: request.expectedRevision + 1, data: { replacement_employee_id: null } }; },
  async readSeparation(request) { separationRead = request; return { slot_id: request.slotId, state: "PENDING_RECONCILIATION", native_inventory_state: "UNKNOWN" }; },
  async health() { return { ready: true }; },
  async getManagerSnapshot({ weekStart }) { snapshots += 1; return { schema: "memphis-zoo.static-weekly-manager-snapshot.v1", week_start: weekStart, authority_revision: 0 }; },
  async applyContractorCapacity() { mutations += 1; return { revision: mutations, data: { exception_id: `contractor-${mutations}` } }; },
  async applyException(request) { if (mutationFailure) throw mutationFailure; exceptionRequest = request; mutations += 1; return { revision: mutations, data: { exception_id: `runtime-${mutations}` } }; },
  async applyDayChanges(request) { dayChangesRequest = request; mutations += 1; return { operation: "apply_day_changes", revision: mutations, data: { mutation_count: request.operations.length } }; },
  async rebuildCurrentProjection(request) { rebuildRequest = request; rebuilds += 1; return { revision: request.expectedRevision + 1, data: { projection_id: `rebuild-${request.weekStart}-${request.idempotencyKey}` } }; },
};
const runtime = createStaticWeeklyControlPlaneRuntime({
  env,
  supabase: { async rpc(name) {
    if (name === "custodial_begin_application_mutation_lease") {
      return { data: { mutations_paused: false, state: "READY", authority_generation: 0, restore_id: null }, error: null };
    }
    if (name === "custodial_heartbeat_application_mutation_lease" || name === "custodial_release_application_mutation_lease") {
      return { data: true, error: null };
    }
    throw new Error(`Unexpected runtime fixture RPC: ${name}`);
  } },
  trustedDeviceStore: store,
  database: {},
  controlPlane,
  recurringOperationAdmission: ({action}) => action(),

});
const server = createServer(runtime.app);
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

async function mutation() {
  const response = await fetch(`${origin}/static-weekly/exceptions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ exception_type: "pto", service_date: "2026-10-06", base_version_id: "60000000-0000-4000-8000-000000000091", publication_id: "70000000-0000-4000-8000-000000000091", reason: "runtime test", payload: { slotId: "20000000-0000-4000-8000-000000000091" }, expected_revision: 0, idempotency_key: "runtime-test", week_start: "2026-10-05" }),
  });
  return { status: response.status, body: await response.json() };
}

async function managerSnapshot() {
  const response = await fetch(`${origin}/static-weekly/manager-snapshot?week_start=2026-10-05`, {
    headers: { Authorization: `Bearer ${session.token}` },
  });
  return { status: response.status, body: await response.json() };
}

async function rebuildCurrentProjection() {
  const response = await fetch(`${origin}/static-weekly/rebuild-current-projection`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ week_start: "2026-10-05", expected_revision: 0, idempotency_key: "runtime-rebuild" }),
  });
  return { status: response.status, body: await response.json() };
}

async function dayChanges() {
  const response = await fetch(`${origin}/static-weekly/day-changes/batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({
      service_date: "2026-10-06", week_start: "2026-10-05", publication_id: "70000000-0000-4000-8000-000000000091", base_version_id: "60000000-0000-4000-8000-000000000091", version_id: "60000000-0000-4000-8000-000000000091", expected_revision: 1, idempotency_key: "runtime-day-changes",
      operations: [
        { operation: "exception", exception_type: "pto", reason: "runtime call-out", payload: { slotId: "20000000-0000-4000-8000-000000000091" } },
        { operation: "cover_all", slot_id: "20000000-0000-4000-8000-000000000092", reason: "runtime CoverAll" },
      ],
    }),
  });
  return { status: response.status, body: await response.json() };
}

try {
  let liveness = await fetch(`${origin}/healthz`);
  assert.equal(liveness.status, 200, "liveness must prove the configured scheduler process can answer");
  assert.equal(liveness.headers.get("cache-control"), "no-store");
  const livenessBody = await liveness.json();
  assert.equal(livenessBody.data.process_ready, true);
  assert.equal(livenessBody.data.probe_scope, "process_liveness");
  assert.equal(livenessBody.data.database_reachable, null, "liveness must not claim database readiness it did not check");
  assert.equal(livenessBody.data.authority_ready, null, "liveness must not claim publication authority readiness it did not check");

  let health = await fetch(`${origin}/health`);
  assert.equal(health.status, 200, "health must pass only when the database authority reports ready");
  assert.equal(health.headers.get("cache-control"), "no-store");
  assert.equal((await health.json()).data.ready, true);

  health = await fetch(`${origin}/ready`);
  assert.equal(health.status, 200, "the deployment readiness path must share the authority health gate");

  const preflight = await fetch(`${origin}/static-weekly/manager-snapshot`, {
    method: "OPTIONS",
    headers: { Origin: "https://lasrevinu333-design.github.io", "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization,x-device-id" },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "https://lasrevinu333-design.github.io");
  assert.match(preflight.headers.get("access-control-allow-headers") || "", /Authorization/);

  let snapshot = await managerSnapshot();
  assert.equal(snapshot.status, 200, "a currently associated named manager may read the coherent weekly snapshot");
  assert.equal(snapshot.body.data.schema, "memphis-zoo.static-weekly-manager-snapshot.v1");
  assert.equal(snapshots, 1);

  const previewUrl = `${origin}/static-weekly/recurring-adaptation/preview`;
  const previewBody = { effective_start: "2026-10-05", expected_revision: 42,
    template_id: "owner-corrected-six-initial" };
  let previewResponse = await fetch(previewUrl, { method: "POST",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(previewBody) });
  assert.equal(previewResponse.status, 401, "unauthenticated callers cannot request a roster preview");
  assert.equal(recurringPreviewRequest, null);
  previewResponse = await fetch(previewUrl, { method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
    body: JSON.stringify(previewBody) });
  assert.equal(previewResponse.status, 200);
  assert.equal((await previewResponse.json()).data.status, "CANDIDATE_ONLY");
  assert.equal(recurringPreviewRequest.manager.manager_id, manager.manager_id);
  assert.equal(recurringPreviewRequest.serviceDate, previewBody.effective_start);
  assert.equal(recurringPreviewRequest.expectedRevision, previewBody.expected_revision);
  assert.equal(recurringPreviewRequest.templateId, previewBody.template_id);
  assert.equal(recurringPreviewRequest.signal instanceof AbortSignal,true,'preview receives the restore mutation signal');
  assert.equal(recurringPreviewRequest.signal.aborted,true,'preview cannot continue after response settlement');
  assert.equal(recurringPreviewRequest.deadlineAt<=performance.now()+60_000,true,'preview has one absolute minute');

  const fixedPreviewRequest=recurringPreviewRequest;
  for(const field of ['full_nine_source_id','source_id','client_schedule']){
    const disallowed=await fetch(previewUrl,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${session.token}`},
      body:JSON.stringify({...previewBody,[field]:'22222222-2222-4222-8222-222222222222'})});
    assert.equal(disallowed.status,422,'only the current preview inputs can reach the controller');
    assert.equal((await disallowed.json()).code,'static_weekly_recurring_confirmation_request_invalid');
    assert.equal(recurringPreviewRequest,fixedPreviewRequest,'no approved-template call or solver fallback occurs');
  }

  const confirmationKey='30000000-0000-4000-8000-000000000091';
  const confirmationUrl=`${origin}/static-weekly/recurring-adaptation/confirm`;
  const confirmationBody={confirmation_key:confirmationKey,effective_start:'2026-10-05',expected_revision:42,preview_digest:'b'.repeat(64)};
  let confirmationResponse=await fetch(confirmationUrl,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(confirmationBody)});
  assert.equal(confirmationResponse.status,401);assert.equal(recurringConfirmationRequest,null);
  confirmationResponse=await fetch(confirmationUrl,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${session.token}`},body:JSON.stringify(confirmationBody)});
  assert.equal(confirmationResponse.status,200);
  assert.equal((await confirmationResponse.json()).data.receipt.affectedPhonesUpdated,false);
  const {signal: confirmationSignal,deadlineAt: confirmationDeadlineAt,...confirmedFields}=recurringConfirmationRequest;
  assert.deepEqual(confirmedFields,{manager:recurringPreviewRequest.manager,idempotencyKey:confirmationKey,serviceDate:'2026-10-05',expectedRevision:42,previewDigest:'b'.repeat(64),templateId:null});
  assert.equal(confirmationSignal instanceof AbortSignal,true,'the exact restore mutation lease abort signal reaches confirmation');
  assert.equal(confirmationSignal.aborted,true,'a settled response revokes trailing mutation authority');
  assert.equal(Number.isFinite(confirmationDeadlineAt),true,'the route supplies one monotonic absolute operation deadline');
  assert.equal(confirmationDeadlineAt<=performance.now()+60_000,true,'the route never grants over one minute');
  const validConfirmationRequest=recurringConfirmationRequest;
  for(const extra of [{manager_id:'forged'},{canonical_source:{forged:true}},{decision:{forged:true}}]){
   const denied=await fetch(confirmationUrl,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${session.token}`},body:JSON.stringify({...confirmationBody,...extra})});
   assert.equal(denied.status,422);assert.equal(recurringConfirmationRequest,validConfirmationRequest);
  }
  const statusUrl=`${origin}/static-weekly/recurring-adaptation/confirmations/${confirmationKey}`;
  assert.equal((await fetch(statusUrl)).status,401);assert.equal(recurringStatusRequest,null);
  const statusResponse=await fetch(statusUrl,{headers:{Authorization:`Bearer ${session.token}`}});
  assert.equal(statusResponse.status,200);assert.equal((await statusResponse.json()).data.state,'NOT_FOUND');
  assert.deepEqual(recurringStatusRequest,{manager:recurringPreviewRequest.manager,confirmationKey});
  const deliveryUrl=`${origin}/static-weekly/recurring-adaptation/delivery?service_date=2026-10-05`;
  assert.equal((await fetch(deliveryUrl)).status,401);assert.equal(recurringDeliveryRequest,null);
  const deliveryResponse=await fetch(deliveryUrl,{headers:{Authorization:`Bearer ${session.token}`}});
  assert.equal(deliveryResponse.status,200);assert.equal((await deliveryResponse.json()).data.affectedPhonesUpdated,false);
  assert.deepEqual(recurringDeliveryRequest,{manager:recurringPreviewRequest.manager,serviceDate:'2026-10-05'});
  const validDeliveryRequest=recurringDeliveryRequest;
  for(const extra of ['&manager_id=forged','&service_date=2026-10-06','&projection_id=forged']){
   assert.equal((await fetch(deliveryUrl+extra,{headers:{Authorization:`Bearer ${session.token}`}})).status,422);
   assert.equal(recurringDeliveryRequest,validDeliveryRequest);
  }

  const rejectedOrigin = await fetch(`${origin}/static-weekly/manager-snapshot`, {
    method: "OPTIONS",
    headers: { Origin: "https://untrusted.example", "Access-Control-Request-Method": "GET" },
  });
  assert.equal(rejectedOrigin.status, 204);
  assert.equal(rejectedOrigin.headers.get("access-control-allow-origin"), null, "unknown browser origins must not receive scheduler CORS access");

  let response = await mutation();
  assert.equal(response.status, 200, "a valid trusted named-manager credential may reach the scheduler mutation boundary");
  assert.equal(mutations, 1);
  assert.equal(exceptionRequest.projectionWeekStart, "2026-10-05", "the runtime binds each atomic mutation to the requested Monday projection week");

  response = await dayChanges();
  assert.equal(response.status, 200, "a valid trusted named-manager credential may submit one bounded daily batch");
  assert.equal(response.body.data.operation, "apply_day_changes");
  assert.equal(mutations, 2);
  assert.equal(dayChangesRequest.manager.manager_id, manager.manager_id, "the daily batch receives only the authenticated manager identity");
  assert.equal(dayChangesRequest.projectionWeekStart, "2026-10-05");
  assert.equal(dayChangesRequest.versionId, "60000000-0000-4000-8000-000000000091");
  assert.equal(dayChangesRequest.operations.length, 2, "the runtime forwards the complete daily operation set as one authority request");

  response = await rebuildCurrentProjection();
  assert.equal(response.status, 200, "a valid trusted named-manager credential may invoke rebuild-only projection recovery");
  assert.equal(response.body.data.revision, 1);
  assert.equal(rebuilds, 1);
  const {signal:rebuildSignal,deadlineAt:rebuildDeadline,...rebuildFields}=rebuildRequest;
  assert.deepEqual(rebuildFields,{manager:exceptionRequest.manager,weekStart:"2026-10-05",expectedRevision:0,idempotencyKey:"runtime-rebuild"},"only the current actor and original command identities are accepted");
  assert.ok(rebuildSignal instanceof AbortSignal&&rebuildSignal.aborted,"settled regeneration authority is revoked");
  assert.ok(Number.isFinite(rebuildDeadline)&&rebuildDeadline<=performance.now()+60000,"regeneration uses its original bounded ingress deadline");

  const retiredIncumbency = await fetch(`${origin}/static-weekly/incumbencies`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ slot_id: "20000000-0000-4000-8000-000000000091", person_id: "30000000-0000-4000-8000-000000000091", effective_start: "2099-01-01" }),
  });
  assert.equal(retiredIncumbency.status, 404, "the arbitrary person/date incumbency endpoint is retired");
  assert.equal(mutations, 2, "the retired endpoint cannot reach any scheduler mutation");

  lookup = async () => currentTrustedDevice({ revoked_at: new Date().toISOString() });
  assert.equal((await fetch(statusUrl,{headers:{Authorization:`Bearer ${session.token}`}})).status,401);
  assert.equal((await fetch(confirmationUrl,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${session.token}`},body:JSON.stringify(confirmationBody)})).status,401);
  response = await mutation();
  assert.equal(response.status, 401, "a revoked trusted-device credential must be rejected before scheduler mutation");
  assert.equal(mutations, 2);

  lookup = async () => currentTrustedDevice({ manager: { ...manager, active: false, revoked_at: new Date().toISOString() } });
  response = await mutation();
  assert.equal(response.status, 403, "a revoked manager/device association must be rejected before scheduler mutation");
  assert.equal(mutations, 2);

  lookup = async () => currentTrustedDevice({ manager_id: null, manager: null });
  snapshot = await managerSnapshot();
  assert.equal(snapshot.status, 403, "a removed manager/device association must be rejected before scheduler reads");
  assert.equal(snapshots, 1);
  response = await mutation();
  assert.equal(response.status, 403, "a removed manager/device association must be rejected before scheduler mutation");
  assert.equal(mutations, 2);

  const otherManager = { ...manager, manager_id: "10000000-0000-4000-8000-000000000092", display_name: "Other Runtime Manager" };
  lookup = async () => currentTrustedDevice({ manager_id: otherManager.manager_id, manager: otherManager });
  response = await mutation();
  assert.equal(response.status, 403, "a changed manager/device association must be rejected before scheduler mutation");
  assert.equal(mutations, 2);

  lookup = async () => currentTrustedDevice();
  response = await mutation();
  assert.equal(response.status, 200, "the current matching manager/device association may reach the scheduler mutation boundary");
  assert.equal(mutations, 3);

  mutationFailure = Object.assign(new Error("The scheduler database connection was interrupted. The outcome is unknown; check the exact operation status before retrying."), { code: "static_weekly_control_plane_database_unavailable" });
  response = await mutation();
  assert.equal(response.status, 503, "an interrupted authority connection is an outcome-unknown unavailable response, not a revision conflict");
  assert.equal(response.body.code, "static_weekly_control_plane_database_unavailable");
  assert.equal(mutations, 3, "an interrupted authority connection cannot report or count a mutation");
  mutationFailure = null;

  lookup = async () => { throw new Error("trusted store unavailable"); };
  response = await mutation();
  assert.equal(response.status, 500, "a trusted-device lookup failure must fail closed before scheduler mutation");
  assert.equal(mutations, 3);

  const savedFind = store.find;
  delete store.find;
  response = await mutation();
  assert.equal(response.status, 503, "an unavailable trusted-device lookup method must fail closed before scheduler mutation");
  assert.equal(mutations, 3);
  store.find = savedFind;
  lookup = async () => currentTrustedDevice();
  const vacancyBody = { source_id: "50000000-0000-4000-8000-000000000091", employee_id: "30000000-0000-4000-8000-000000000091", effective_start: "2026-10-05", reason: "Position vacant", expected_revision: 0, idempotency_key: "runtime-vacate" };
  const vacancyUrl = origin + "/static-weekly/roster/20000000-0000-4000-8000-000000000091/vacate";
  const unauthenticatedVacancy = await fetch(vacancyUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(vacancyBody) });
  assert.equal(unauthenticatedVacancy.status, 401);
  assert.equal(vacancyRequest, null, "unauthenticated request cannot reach vacancy authority");
  const vacancyHeaders = { "Content-Type": "application/json", Authorization: "Bearer " + session.token };
  const unreviewedVacancy = await fetch(vacancyUrl, { method: "POST", headers: vacancyHeaders, body: JSON.stringify(vacancyBody) });
  assert.equal(unreviewedVacancy.status, 409, "confirmation without its reviewed preview cannot enter vacancy authority");
  assert.equal(vacancyRequest, null);
  const vacancyPreview = await fetch(vacancyUrl + "/preview", { method: "POST", headers: vacancyHeaders, body: JSON.stringify(vacancyBody) });
  assert.equal(vacancyPreview.status, 200);
  assert.equal(vacancyPreviewRequest.sourceId, vacancyBody.source_id);
  assert.equal(vacancyPreviewRequest.previewDigest, null);
  const previewDigest = (await vacancyPreview.json()).data.previewDigest;
  const acceptedVacancy = await fetch(vacancyUrl, { method: "POST", headers: vacancyHeaders, body: JSON.stringify({ ...vacancyBody, preview_digest: previewDigest }) });
  assert.equal(acceptedVacancy.status, 200);
  assert.equal(vacancyRequest.previewDigest, previewDigest, "the exact reviewed digest reaches confirmation");
  assert.equal(vacancyRequest.employeeId, vacancyBody.employee_id);
  assert.equal(vacancyRequest.slotId, "20000000-0000-4000-8000-000000000091");
  assert.equal(vacancyRequest.sourceId, vacancyBody.source_id);
  assert.equal(vacancyRequest.manager.manager_id, manager.manager_id);
  const separationUrl = origin + "/static-weekly/roster/20000000-0000-4000-8000-000000000091/separation";
  const deniedRead = await fetch(separationUrl);
  assert.equal(deniedRead.status, 401);
  assert.equal(separationRead, null, "unauthenticated caller cannot inspect separation state");
  const allowedRead = await fetch(separationUrl, { headers: { Authorization: "Bearer " + session.token } });
  assert.equal(allowedRead.status, 200);
  assert.equal((await allowedRead.json()).data.native_inventory_state, "UNKNOWN");
  assert.equal(separationRead.manager.manager_id, manager.manager_id);
  const fillUrl = origin + "/static-weekly/roster/vacant-slots/20000000-0000-4000-8000-000000000091/fill";
  const fillBody = { source_id: vacancyBody.source_id, new_employee_name: "Synthetic Authorized Hire", effective_start: vacancyBody.effective_start,
    reason: "Synthetic fill", expected_revision: 0, idempotency_key: "runtime-source-bound-fill" };
  const missingAuthFill = await fetch(fillUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(fillBody) });
  assert.equal(missingAuthFill.status, 401); assert.equal(fillRequest, null);
  const acceptedFill = await fetch(fillUrl, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.token }, body: JSON.stringify(fillBody) });
  assert.equal(acceptedFill.status, 200);
  assert.equal(fillRequest.sourceId, fillBody.source_id, "runtime preserves exact selected source for the atomic fill");
  assert.equal(fillRequest.slotId, "20000000-0000-4000-8000-000000000091");
  assert.equal(fillRequest.newEmployeeName, fillBody.new_employee_name); assert.equal(fillRequest.idempotencyKey, fillBody.idempotency_key);
  assert.equal(fillRequest.manager.manager_id, manager.manager_id); fillRequest = null;
  vacancyRequest = null;
  lookup = async () => currentTrustedDevice({ revoked_at: new Date().toISOString() });
  const revokedVacancy = await fetch(vacancyUrl, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.token }, body: JSON.stringify(vacancyBody) });
  assert.equal(revokedVacancy.status, 401);
  assert.equal(vacancyRequest, null, "revoked request cannot reach vacancy authority");
  const revokedFill = await fetch(fillUrl, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.token }, body: JSON.stringify(fillBody) });
  assert.equal(revokedFill.status, 401); assert.equal(fillRequest, null, "revoked manager cannot reach source-bound fill");
} finally {
  await new Promise((resolve) => server.close(resolve));
}

async function fetchHealth(controlPlaneHealth, path = "/ready") {
  const healthRuntime = createStaticWeeklyControlPlaneRuntime({
    env,
    trustedDeviceStore: store,
    database: {},
    controlPlane: { async health() { return controlPlaneHealth(); } },
  });
  const healthServer = createServer(healthRuntime.app);
  await new Promise((resolve) => healthServer.listen(0, "127.0.0.1", resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${healthServer.address().port}${path}`);
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve) => healthServer.close(resolve));
  }
}

let unavailableHealth = await fetchHealth(() => ({ ready: false, active_key_count: 0 }));
assert.equal(unavailableHealth.status, 503, "a not-ready authority must prevent deployment readiness");
assert.equal(unavailableHealth.body.ok, false);
assert.equal(unavailableHealth.body.data.active_key_count, 0);

unavailableHealth = await fetchHealth(() => { throw new Error("database unavailable"); });
assert.equal(unavailableHealth.status, 503, "an authority health failure must fail closed without exposing database errors");
assert.equal(unavailableHealth.body.code, "static_weekly_control_plane_unavailable");
assert.doesNotMatch(JSON.stringify(unavailableHealth.body), /database unavailable/);

let livenessHealthCalls = 0;
let livenessHealth = await fetchHealth(() => { livenessHealthCalls += 1; return { ready: false, active_key_count: 0 }; }, "/healthz");
assert.equal(livenessHealth.status, 200, "Render liveness must not depend on the schedule publication gate");
assert.equal(livenessHealth.body.ok, true);
assert.equal(livenessHealth.body.data.process_ready, true);
assert.equal(livenessHealth.body.data.probe_scope, "process_liveness");
assert.equal(livenessHealth.body.data.database_reachable, null);
assert.equal(livenessHealth.body.data.authority_ready, null);
assert.equal(livenessHealthCalls, 0, "liveness must not enter the database/solver readiness path");

let releaseBlockedReadiness;
const blockedReadiness = new Promise((resolve) => { releaseBlockedReadiness = resolve; });
livenessHealth = await Promise.race([
  fetchHealth(async () => { await blockedReadiness; return { ready: true }; }, "/healthz"),
  new Promise((_, reject) => setTimeout(() => reject(new Error("process liveness waited for blocked readiness")), 250)),
]);
releaseBlockedReadiness();
assert.equal(livenessHealth.status, 200, "process liveness must answer while strict readiness is indefinitely blocked");
assert.equal(livenessHealth.body.data.process_ready, true);

const processTarget = new EventEmitter();
let closeCount = 0;
const started = startStaticWeeklyControlPlaneRuntime({
  env: { ...env, PORT: "0" },
  processTarget,
  logger: { log() {}, error() {} },
  trustedDeviceStore: store,
  database: {},
  controlPlane: {
    async health() { return { ready: true }; },
    async close() { closeCount += 1; },
  },
});
await new Promise((resolve, reject) => {
  if (started.server.listening) resolve();
  else {
    started.server.once("listening", resolve);
    started.server.once("error", reject);
  }
});
assert.equal(processTarget.listenerCount("SIGTERM"), 1, "the process, not the HTTP server, must own SIGTERM");
processTarget.emit("SIGTERM");
await started.shutdown();
assert.equal(started.server.listening, false, "SIGTERM must drain the HTTP listener");
assert.equal(closeCount, 1, "SIGTERM and repeated shutdown calls must close the authority pool exactly once");
assert.equal(processTarget.listenerCount("SIGTERM"), 0, "shutdown must remove process signal handlers");

assert.throws(() => startStaticWeeklyControlPlaneRuntime({
  env: { ...env, PORT: "not-a-port" }, trustedDeviceStore: store, database: {}, controlPlane,
}), /port must be an integer/i, "invalid deployment ports must fail before listening");

console.log("static weekly control-plane runtime trusted-device fail-closed tests: PASS");
