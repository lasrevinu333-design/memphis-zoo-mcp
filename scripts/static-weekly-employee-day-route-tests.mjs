#!/usr/bin/env node
import assert from "node:assert/strict";
import express from "express";
import { createScheduleRouter } from "../src/schedule-api.js";

const employeeId = "30000000-0000-4000-8000-000000000099";
const serviceDate = "2027-02-15";

function employeeDay(projectionStatus = "current") {
  const item = {
    id: "90000000-0000-4000-8000-000000000001",
    occurrence_id: "90000000-0000-4000-8000-000000000001",
    service_date: serviceDate,
    group_code: "TETON_RESTROOM",
    group_name: "Teton Restroom",
    location_name: "Teton Restroom",
    included_locations: ["Teton Restroom"],
    coverage_start: "08:00",
    coverage_end: "10:00",
    coverage_purpose: "area_owner",
    status: "ASSIGNED",
  };
  const laterItem = {
    ...item,
    id: "90000000-0000-4000-8000-000000000002",
    occurrence_id: "90000000-0000-4000-8000-000000000002",
    coverage_start: "14:00",
    coverage_end: "15:00",
  };
  return {
    ok: true,
    governed: true,
    source: "static_weekly_projection",
    projection_status: projectionStatus,
    projection_authority_revision: 19,
    publication_id: "70000000-0000-4000-8000-000000000009",
    projection_id: "71000000-0000-4000-8000-000000000009",
    service_date: serviceDate,
    employee_id: employeeId,
    employee_name: "Taylor New",
    employee: { id: employeeId, display_name: "Taylor New", employee_code: "EMP901" },
    shift: { start: "07:00 AM", end: "04:00 PM", active: true },
    phase: "assigned_areas",
    notice: "Your assigned areas are shown below. Choose the practical cleaning order.",
    current_items: [item],
    all_items: [item, laterItem],
    items: [item],
  };
}

function homeTimes() {
  return {contract_version:'employee-home-projected-record.v1',service_date:serviceDate,employee_id:employeeId,projection_status:'current',projection_id:'71000000-0000-4000-8000-000000000009',publication_id:'70000000-0000-4000-8000-000000000009',employee_active:true,roster:{employee_id:employeeId,
    projection_id:'71000000-0000-4000-8000-000000000009',publication_id:'70000000-0000-4000-8000-000000000009',
    version_id:'60000000-0000-4000-8000-000000000009',slot_id:'50000000-0000-4000-8000-000000000009',
    active:true,staffing_state:'working',projection_status:'current',shift_start:'07:00:00',shift_end:'16:00:00',lunch_start:'12:00:00',lunch_end:'13:00:00'},
    availability:[{slotId:'50000000-0000-4000-8000-000000000009',incumbentPersonId:employeeId,
      serviceDate,dayOfWeek:1,status:'working',shift:{start:'07:00',end:'16:00'},
      lunch:{start:'13:00',end:'14:00'},blockedWindows:[]}]};
}

function buildApp(read, requireDeviceAccess, runRpc = async () => ({})) {
  const app = express();
  app.use("/schedule-api", createScheduleRouter({
    runReadOnlySql: read,
    runRpc,
    runCommand: async () => ({}),
    buildHealthPayload: () => ({ ok: true }),
    requireAdminApiAuth: (_req, _res, next) => next(),
    requireOpsManagerAuth: (_req, _res, next) => next(),
    requireDeviceAccess,
    appVersion: "route-test",
    releaseId: "route-test",
    contractVersion: "schedule.route-test",
  }));
  return app;
}

async function withServer(app, test) {
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  try { await test(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

function currentPublication() {
  const day = employeeDay();
  return [{ service_date: serviceDate, governed: true, projection_status: "current",
    publication_id: day.publication_id, projection_id: day.projection_id, projection_authority_revision: "19", current_service_date:serviceDate,
    segment_count:23,owned_ids:day.all_items.map(item=>item.occurrence_id) }];
}

const currentCalls = [];
await withServer(buildApp(async (sql) => {
  currentCalls.push(sql);
  if (sql.includes("static_weekly_v5_read_employee_day")&&!sql.includes("static_weekly_v27_read_home_time_facts")) return [{ data: employeeDay() }];
  if (sql.includes("static_weekly_v27_read_home_time_facts")) return [{...homeTimes().roster,service_date:homeTimes().service_date,facts:homeTimes()}];
  if (sql.includes("static_weekly_v6_schedule_authority_state")) return currentPublication();
  throw new Error(`legacy schedule read was reached: ${sql}`);
}), async (origin) => {
  const summary = await fetch(`${origin}/schedule-api/my-day-summary?employee_id=${employeeId}&service_date=${serviceDate}`);
  assert.equal(summary.status, 200);
  const summaryPayload = await summary.json();
  assert.equal(summaryPayload.data.source, "static_weekly_projection");
  assert.equal(summaryPayload.data.employee_name, "Taylor New");
  assert.equal(summaryPayload.data.home_facts.shift.shift_start,"07:00");
  assert.deepEqual(summaryPayload.data.home_facts.lunch,{start:"13:00",end:"14:00"},"Home uses the accepted dated lunch rather than the unchanged base lunch");
  assert.equal(summaryPayload.data.items.length, 2, "canonical occurrences at the same location and purpose must remain separate");
  assert.equal(summaryPayload.data.items[0].name, "Teton Restroom");
  assert.deepEqual(summaryPayload.data.items.map((item) => item.occurrence_id), [
    "90000000-0000-4000-8000-000000000001",
    "90000000-0000-4000-8000-000000000002",
  ]);

  const html = await fetch(`${origin}/schedule-api/my-schedule?employee_id=${employeeId}&service_date=${serviceDate}`);
  assert.equal(html.status, 200);
  const page = await html.text();
  assert.match(page, /Taylor New[\s\S]*<h2>Assigned Areas<\/h2>/);
  assert.match(page, /Teton Restroom<small>08:00 AM – 10:00 AM<\/small>/);
  assert.match(page, /Teton Restroom<small>02:00 PM – 03:00 PM<\/small>/);
  assert.doesNotMatch(page, /08:00 AM – 03:00 PM/);
});
assert.equal(currentCalls.every((sql) => sql.includes("static_weekly_v5_read_employee_day") || sql.includes("static_weekly_v27_read_home_time_facts")
  || sql.includes("static_weekly_v6_schedule_authority_state")), true, "governed dates read only canonical published authority, not the legacy scheduler");
assert.equal(currentCalls.some(sql=>/static_weekly_(?:digest|compiler_exception_set|accepted_exception_set)/.test(sql)),false,
  "Home route must not invoke owner-only digest or exception functions through the dedicated reader");

const conflictingEmployeeId = "30000000-0000-4000-8000-000000000088";
const authenticatedCredentialId = "40000000-0000-4000-8000-000000000099";
const authenticatedDevicePk = "80000000-0000-4000-8000-000000000008";
const authenticatedEpoch = 1;
const authenticatedDeliveryCalls = [];
let authenticatedDeviceMiddlewareCalls = 0;
const authenticatedCalls = [];
await withServer(buildApp(async (sql) => {
  authenticatedCalls.push(sql);
  if (sql.includes("from public.device_aliases")) {
    return [{
      requested_device_id: "KIOSK_08",
      matched_by: "canonical",
      canonical_device_pk: "80000000-0000-4000-8000-000000000008",
      canonical_device_id: "KIOSK_08",
      device_id: "KIOSK_08",
      device_name: "Employee Phone 8",
      device_active: true,
      assignment_epoch: authenticatedEpoch,
      assigned_employee_id: employeeId,
      assigned_employee_name: "Taylor New",
      employee_code: "EMP901",
      role: "CUSTODIAL_EMPLOYEE",
      employee_active: true,
    }];
  }
  if (sql.includes("static_weekly_v5_read_employee_day")&&!sql.includes("static_weekly_v27_read_home_time_facts")) {
    assert.match(sql, new RegExp(employeeId));
    assert.doesNotMatch(sql, new RegExp(conflictingEmployeeId));
    return [{ data: employeeDay() }];
  }
  if (sql.includes("static_weekly_v27_read_home_time_facts")) {
    assert.match(sql,new RegExp(employeeId));assert.doesNotMatch(sql,new RegExp(conflictingEmployeeId));
    return [{...homeTimes().roster,service_date:homeTimes().service_date,facts:homeTimes()}];
  }
  if (sql.includes("static_weekly_v6_schedule_authority_state")) return currentPublication();
  throw new Error(`unexpected authenticated employee-day query: ${sql}`);
}, (req, _res, next) => {
  authenticatedDeviceMiddlewareCalls += 1;
  req.memphisDevice = { canonical_device_id: "KIOSK_08", device_id: "KIOSK_08", assigned_employee_id: employeeId, assignment_epoch: authenticatedEpoch };
  req.memphisDeviceCredential = { credential_id: authenticatedCredentialId };
  next();
}, async (name, params) => {
  authenticatedDeliveryCalls.push({ name, params });
  assert.equal(name, "static_weekly_v24_read_device_schedule_delivery");
  assert.deepEqual(params, { p_date: serviceDate, p_device: authenticatedDevicePk,
    p_credential: authenticatedCredentialId, p_employee: employeeId, p_epoch: authenticatedEpoch });
  return { schema: "static-weekly.device-schedule-delivery.v1", mode: "LEGACY_REGISTERED", datedApplication: null };
}), async (origin) => {
  const response = await fetch(
    `${origin}/schedule-api/my-day-summary?employee_id=${conflictingEmployeeId}&service_date=${serviceDate}`,
    { headers: { "x-device-id": "KIOSK_08" } },
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.data.employee_id, employeeId);
  assert.equal(payload.data.employee_name, "Taylor New");
  assert.equal(payload.data.canonical_device_id, "KIOSK_08");
  assert.equal(payload.data.credential_id, authenticatedCredentialId);
  assert.equal(payload.data.assignment_epoch, authenticatedEpoch);
  assert.equal(payload.data.schedule_delivery_mode, "LEGACY_REGISTERED");
  assert.equal(payload.data.home_facts.employee_id,employeeId);
  assert.equal(payload.data.home_facts.lunch.start,"13:00");
});
assert.equal(authenticatedDeviceMiddlewareCalls, 1, "device-addressed employee reads must authenticate the phone");
assert.equal(authenticatedDeliveryCalls.length, 1, "device reads must resolve the authenticated delivery before using the legacy registered view");
assert.ok(authenticatedCalls.some((sql) => sql.includes("from public.device_aliases")));

// The earlier positive stub omitted the credential and assignment epoch.
// Preserve the production rejection rather than relaxing it to make tests pass.
for (const [label, credential, epoch] of [
  ["missing credential", undefined, authenticatedEpoch],
  ["malformed credential", "not-a-uuid", authenticatedEpoch],
  ["missing epoch", authenticatedCredentialId, undefined],
  ["zero epoch", authenticatedCredentialId, 0],
  ["fractional epoch", authenticatedCredentialId, 1.5],
]) {
  let deliveryCalls = 0;
  let scheduleReads = 0;
  await withServer(buildApp(async (sql) => {
    if (sql.includes("from public.device_aliases")) return [{
      canonical_device_pk: authenticatedDevicePk, canonical_device_id: "KIOSK_08", device_id: "KIOSK_08",
      device_active: true, assigned_employee_id: employeeId, assigned_employee_name: "Taylor New",
      employee_active: true, assignment_epoch: epoch,
    }];
    scheduleReads += 1;
    throw new Error("Invalid delivery principal must not reach schedule reads");
  }, (req, _res, next) => {
    req.memphisDevice = { canonical_device_id: "KIOSK_08", device_id: "KIOSK_08", assigned_employee_id: employeeId, assignment_epoch: epoch };
    if (credential !== undefined) req.memphisDeviceCredential = { credential_id: credential };
    next();
  }, async () => { deliveryCalls += 1; throw new Error("Invalid principal must not reach delivery RPC"); }), async (origin) => {
    const response = await fetch(`${origin}/schedule-api/my-day-summary?service_date=${serviceDate}`,
      { headers: { "x-device-id": "KIOSK_08" } });
    // A missing epoch fails the earlier fresh-assignment identity check;
    // invalid delivery credentials/epochs still fail before any schedule read.
    assert.equal(response.status, epoch === undefined ? 403 : 401, label);
    assert.match((await response.json()).error, epoch === undefined
      ? /Device assignment changed/ : /authenticated schedule delivery principal/);
  });
  assert.equal(deliveryCalls, 0, `${label}: no delivery RPC`);
  assert.equal(scheduleReads, 0, `${label}: no schedule read`);
}
console.log("AUTHENTICATED_EMPLOYEE_DAY_PRINCIPAL_DENIALS_PASS 5");

const staleCalls = [];
await withServer(buildApp(async (sql) => {
  staleCalls.push(sql);
  if (sql.includes("static_weekly_v5_read_employee_day")) return [{ data: employeeDay("stale_staffing_change") }];
  throw new Error("legacy fallback must not run for stale weekly authority");
}), async (origin) => {
  const response = await fetch(`${origin}/schedule-api/my-day-summary?employee_id=${employeeId}&service_date=${serviceDate}`);
  assert.equal(response.status, 503);
  const payload = await response.json();
  assert.equal(payload.code, "weekly_schedule_rebuild_required");
  assert.equal(payload.readiness.projection_status, "stale_staffing_change");
});
assert.equal(staleCalls.length, 1);

const invalidCalls = [];
await withServer(buildApp(async (sql) => {
  invalidCalls.push(sql);
  if (sql.includes("static_weekly_v5_read_employee_day")) return [{ data: null }];
  throw new Error("legacy fallback must not run for an invalid weekly-authority response");
}), async (origin) => {
  const response = await fetch(`${origin}/schedule-api/my-day-summary?employee_id=${employeeId}&service_date=${serviceDate}`);
  assert.equal(response.status, 503);
  const payload = await response.json();
  assert.equal(payload.code, "weekly_schedule_read_invalid");
});
assert.equal(invalidCalls.length, 1);

// The publication can change between the employee and authority reads.
// Neither an inconsistent result nor missing evidence may reach daily rows.
for(const scenario of ['changed','missingReader','badBoolean','wrongSource','wrongDay','missingCounts','duplicateCounts','negativeCount','unissued',
 'wrongEmployeeDate','wrongEmployeeSource','wrongEmployeeStamp','duplicateEmployee','missingDate',
 'missingPublication','missingProjection','missingCountDate','wrongWeeklySource','wrongWeeklyId']){
 const calls=[];
 const app=buildApp(async sql=>{
  calls.push(sql);
  if(sql.includes('static_weekly_v5_read_employee_day')){
   if(scenario==='missingReader')throw Error('function public.static_weekly_v5_read_employee_day(date, uuid, timestamp with time zone) does not exist');
   const data={governed:false,source:'legacy_daily_schedule',service_date:serviceDate};
   if(scenario==='wrongEmployeeDate')return [{data:{...data,service_date:'2025-01-01'}}];
   if(scenario==='wrongEmployeeSource')return [{data:{...data,source:'static_weekly_projection'}}];
   if(scenario==='wrongEmployeeStamp')return [{data:{...data,publication_id:'pending'}}];
   if(scenario==='duplicateEmployee')return [{data},{data}];
   if(scenario==='wrongWeeklySource')return [{data:{...employeeDay('current'),source:'legacy_daily_schedule'}}];
   if(scenario==='wrongWeeklyId')return [{data:{...employeeDay('current'),projection_id:' '}}];
   return [{data}];
  }
  if(sql.includes('static_weekly_v6_schedule_authority_state')){
   const current={governed:true,authority_source:'static_weekly_projection',projection_status:'current',
    service_date:serviceDate,publication_id:'publication',projection_id:'projection'};
   const historic={service_date:serviceDate,current_service_date:'2027-02-17',governed:false,authority_source:'legacy_daily_schedule',projection_status:'legacy_ungoverned'};
   if(scenario==='missingDate')return [{...historic,service_date:undefined}];
   if(scenario==='missingPublication')return [{...current,publication_id:null}];
   if(scenario==='missingProjection')return [{...current,projection_id:'  '}];
   if(scenario==='unissued')return [{...current,projection_id:null,projection_status:'missing_projection'}];
   if(scenario==='changed')return [current];
   if(scenario==='wrongSource')return [{...historic,authority_source:current.authority_source}];
   if(scenario==='wrongDay')return [{...historic,service_date:'2025-01-01'}];
   if(scenario==='badBoolean')return [{...historic,governed:null}];
   return [historic];
  }
  if(sql.includes('as roster_count')){
   const counts={current_service_date:'2027-02-17',roster_count:1,assignment_count:2};
   if(scenario==='missingCountDate')return [{...counts,current_service_date:null}];
   if(scenario==='missingCounts')return [{current_service_date:'2027-02-17'}];
   if(scenario==='duplicateCounts')return [counts,counts];
   if(scenario==='negativeCount')return [{...counts,assignment_count:-1}];
   return [counts];
  }
  throw Error('Unexpected daily schedule query');
 });
 await withServer(app,async origin=>{
  for(const route of ['my-day-summary','work-status','my-schedule']){
   const response=await fetch(origin+'/schedule-api/'+route+'?employee_id='+employeeId+'&service_date='+serviceDate);
   assert.equal(response.status,503,scenario+' '+route);
   if(route==='my-schedule'){
    const html=await response.text();
    assert.match(html,/schedule/i);
    assert.doesNotMatch(html,/No assignments are currently listed|Not scheduled to work/i);
    continue;
   }
   const payload=await response.json();
   const code=scenario==='missingReader'?'schedule_authority_unavailable':
    scenario==='unissued'?'weekly_schedule_rebuild_required':
    ['duplicateEmployee','wrongWeeklySource','wrongWeeklyId'].includes(scenario)?'weekly_schedule_read_invalid':'schedule_authority_invalid';
   assert.equal(payload.code,code,scenario);
  }
 });
 assert.ok(!calls.some(q=>/sch_get_employee_work_status|sch_employee_my_schedule_page|sch_get_daily_schedule_with_purpose/.test(q)),scenario);
 if(!['duplicateCounts','missingCounts','negativeCount','missingCountDate'].includes(scenario)){
  assert.ok(!calls.some(q=>q.includes('as roster_count')),scenario);
 }
}
console.log('PASS 19 incomplete or conflicting results across three views without reading older work');

const fallbackCalls = [];
await withServer(buildApp(async (sql) => {
  fallbackCalls.push(sql);
  if (sql.includes("static_weekly_v5_read_employee_day")) return [{ data: { service_date: serviceDate, governed: false, source: "legacy_daily_schedule" } }];
  if (sql.includes("static_weekly_v6_schedule_authority_state")) return [{ service_date: serviceDate, current_service_date: '2027-02-17', governed: false, authority_source: "legacy_daily_schedule", projection_status: "legacy_ungoverned" }];
  if (sql.includes("as roster_count") && sql.includes("as assignment_count")) return [{ current_service_date: '2027-02-17', roster_count: 1, assignment_count: 1 }];
  if (sql.includes("sch_employee_my_schedule_page")) return [{ data: { ok: true, employee_name: "Legacy Employee", employee: { display_name: "Legacy Employee" }, shift: { start: "07:00 AM", end: "04:00 PM", active: true }, current_items: [] } }];
  if (sql.includes("sch_get_daily_schedule_with_purpose")) return [{ group_code: "LEGACY", group_name: "Legacy Area", included_locations: ["Legacy Area"], coverage_start: "08:00 AM", coverage_end: "09:00 AM", status: "ASSIGNED" }];
  throw new Error(`unexpected fallback query: ${sql}`);
}), async (origin) => {
  const response = await fetch(`${origin}/schedule-api/my-day-summary?employee_id=${employeeId}&service_date=${serviceDate}`);
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.data.employee_name, "Legacy Employee");
  assert.equal(payload.data.items[0].name, "Legacy Area");
});
assert.ok(fallbackCalls.some((sql) => sql.includes("sch_employee_my_schedule_page")), "confirmed historical dates retain bounded compatibility");

const missingFunctionCalls = [];
await withServer(buildApp(async (sql) => {
  missingFunctionCalls.push(sql);
  if (sql.includes("static_weekly_v5_read_employee_day")) throw new Error("function public.static_weekly_v5_read_employee_day(date, uuid, timestamp with time zone) does not exist");
  if (sql.includes("static_weekly_v6_schedule_authority_state")) throw new Error("function public.static_weekly_v6_schedule_authority_state(date) does not exist");
  throw new Error(`unexpected rollout query: ${sql}`);
}), async (origin) => {
  const response = await fetch(`${origin}/schedule-api/my-day-summary?employee_id=${employeeId}&service_date=${serviceDate}`);
  assert.equal(response.status, 503);
  const payload = await response.json();
  assert.equal(payload.code, "schedule_authority_unavailable");
});
assert.ok(!missingFunctionCalls.some((sql) => sql.includes("sch_employee_my_schedule_page")), "missing canonical authority fails closed instead of reaching a legacy writer or reader");

// The real compatibility route must preserve independent lunch boundaries.
const loanRows = [
  { segment_id: 'loan-a', group_code: 'LOAN', group_name: 'Loan Restrooms', coverage_purpose: 'lunch_coverage', coverage_start: '11:00 AM', coverage_end: '12:00 PM', included_locations: ['Men', 'Women'], status: 'ASSIGNED' },
  { segment_id: 'loan-b', group_code: 'LOAN', group_name: 'Loan Restrooms', coverage_purpose: 'lunch_coverage', coverage_start: '11:30 AM', coverage_end: '12:30 PM', included_locations: ['Men', 'Women'], status: 'ASSIGNED' },
];
await withServer(buildApp(async (sql) => {
  if (sql.includes('static_weekly_v5_read_employee_day')) return [{ data: { service_date: serviceDate, governed: false, source: 'legacy_daily_schedule' } }];
  if (sql.includes('static_weekly_v6_schedule_authority_state')) return [{ service_date: serviceDate, current_service_date: '2027-02-17', governed: false, authority_source: 'legacy_daily_schedule', projection_status: 'legacy_ungoverned' }];
  if (sql.includes('as roster_count') && sql.includes('as assignment_count')) return [{ current_service_date: '2027-02-17', roster_count: 1, assignment_count: 2 }];
  if (sql.includes('sch_employee_my_schedule_page')) return [{ data: { ok: true, employee_name: 'Fixture Custodian', shift: { start: '07:00 AM', end: '04:00 PM', active: true }, current_items: [loanRows[1]] } }];
  if (sql.includes('sch_get_daily_schedule_with_purpose')) return structuredClone(loanRows);
  throw new Error('Unexpected lunch compatibility query');
}), async (origin) => {
  const response = await fetch(`${origin}/schedule-api/my-day-summary?employee_id=${employeeId}&service_date=${serviceDate}`);
  assert.equal(response.status, 200);
  const { data } = await response.json();
  const loans = data.display_items.filter(item => item.coverage_purpose === 'lunch_coverage');
  assert.equal(loans.length, 2, 'Independent lunches must not be merged by the HTTP response');
  assert.deepEqual(loans.map(item => item.coverage_end), ['12:00 PM', '12:30 PM']);
  assert.deepEqual(loans.map(item => item.is_current), [false, true]);
  assert.equal(data.raw_items.length, 2);
  assert.equal(data.current_items.length, 1);

  const html = await fetch(`${origin}/schedule-api/my-schedule?employee_id=${employeeId}&service_date=${serviceDate}`);
  assert.equal(html.status, 200);
  const page = await html.text();
  assert.match(page, /<h2>Lunch Coverage<\/h2>/);
  assert.match(page, /Loan Restrooms<small>11:00 AM – 12:00 PM<\/small>/);
  assert.match(page, /Loan Restrooms<small>11:30 AM – 12:30 PM<\/small>/);
});
console.log('LUNCH_DISPLAY_HTTP_BOUNDARY_PASS');

console.log("STATIC_WEEKLY_EMPLOYEE_DAY_ROUTE_PASS");

// The employee groups view must never report a day off just because a
// publication became stale between checking its state and reading the rows.
{
  const weekly = { service_date: serviceDate, governed: true, authority_source: 'static_weekly_projection',
    projection_status: 'current', version_id: homeTimes().roster.version_id,
    publication_id: employeeDay().publication_id, projection_id: employeeDay().projection_id };
  const daily = { ...weekly, current_service_date:'2027-02-17', governed: false, authority_source: 'legacy_daily_schedule',
    projection_status: 'legacy_ungoverned', version_id: null, publication_id: null, projection_id: null };
  const segment = { ...employeeDay().all_items[0], ...weekly, assigned_employee_id: employeeId, segment_number: 1 };
  const device = { canonical_device_id: 'TEST_DEVICE', device_active: true,
    canonical_device_pk:'80000000-0000-4000-8000-000000000008', assignment_epoch:1,
    assigned_employee_id: employeeId, employee_active: true };
  const testDevice = (req, _res, next) => { req.memphisDevice = device; next(); };
  const stale = { ...weekly, projection_status: 'stale_staffing_change' };
  for (const [scenario, state, rows, status] of [
    ['publication changed', stale, null, 503],
    ['ordinary', weekly, [segment], 200],
    ['off', weekly, [], 200],
    ['historic', daily, [{ ...segment, ...daily }], 200],
    ['history crossed', daily, [segment], 503],
    ['missing rows', weekly, null, 503],
    ['wrong day', weekly, [{ ...segment, service_date: '2027-02-16' }], 503],
    ['other employee', weekly, [{ ...segment, assigned_employee_id: 'other' }], 503],
    ['old publication', weekly, [{ ...segment, publication_id: 'other' }], 503],
    ['old version', weekly, [{ ...segment, version_id: 'other' }], 503],
    ['old projection', weekly, [{ ...segment, projection_id: 'other' }], 503],
    ['stale row', weekly, [{ ...segment, projection_status: 'stale_staffing_change' }], 503],
    ['wrong origin', weekly, [{ ...segment, governed: false }], 503],
  ]) {
    const reads = [];
    await withServer(buildApp(async sql => {
      if (sql.includes('public.device_aliases')) return [device];
      if (sql.includes('as roster_count')) return [{current_service_date:'2027-02-17', roster_count:1, assignment_count:1}];
      reads.push(sql);
      if (sql.includes('static_weekly_v6_schedule_authority_state')) {
        // Separate state would still be current here. The later query
        // observes the new status and the segment reader returns no rows.
        if (!sql.includes('static_weekly_v6_read_schedule_segments')) return [weekly];
        return [{ ...state, day_segments: rows }];
      }
      if (sql.includes('static_weekly_v6_read_schedule_segments')) return rows ?? [];
      throw Error('Unexpected employee schedule read');
    }, testDevice), async origin => {
      const response = await fetch(origin + '/schedule-api/my-day?service_date=' + serviceDate);
      const payload = await response.json();
      assert.equal(response.status, status, scenario);
      assert.equal(reads.length, 1, scenario);
      assert.match(reads[0], /static_weekly_v6_schedule_authority_state/);
      assert.match(reads[0], /static_weekly_v6_read_schedule_segments/);
      assert.ok(reads[0].includes("assigned_employee_id = '" + employeeId + "'::uuid"));
      if (status === 200) {
        assert.equal(payload.data.employee_id, employeeId);
        assert.equal(payload.data.groups.length, rows.length);
        if (rows.length) assert.equal(payload.data.groups[0].segments[0].assigned_employee_id, employeeId);
      } else {
        assert.equal(payload.code, state === stale ? 'weekly_schedule_rebuild_required' : 'schedule_authority_invalid');
        assert.ok(!payload.data);
      }
    });
  }
  console.log('PASS personal schedule in one published snapshot, stale transition and mismatched groups');

  const owner = {service_date:serviceDate, location_code:'CATX', assigned_employee_id:employeeId, owner_type:'EMPLOYEE'};
  for (const [scenario, state, value, status] of [
    ['mixed history', {...daily, version_id:weekly.version_id}, owner, 503],
    ['wrong weekly source', {...weekly, authority_source:daily.authority_source}, owner, 503],
    ['wrong date', weekly, {...owner, service_date:'2027-02-16'}, 503],
    ['wrong location', weekly, {...owner, location_code:'ELSEWHERE'}, 503],
    ['missing service date', {...weekly, service_date:null}, null, 503],
    ['unavailable', stale, null, 503],
    ['current', weekly, owner, 200],
    ['no scheduled owner', weekly, null, 200],
    ['history', daily, owner, 200],
  ]) {
    await withServer(buildApp(async sql => {
      assert.match(sql, /custodial_operational_location_assignments/);
      return [{...state, owner:value}];
    }), async origin => {
      const response = await fetch(origin + '/schedule-api/current-owner?location_code=catx' + (scenario==='history'?'&at=2027-02-15T09:00:00-06:00':''));
      const payload = await response.json();
      assert.equal(response.status, status, scenario);
      if (status === 200) assert.deepEqual(payload.data, value);
      else {
        assert.ok(!payload.data);
        assert.equal(payload.code, state === stale ? 'weekly_schedule_rebuild_required' : 'schedule_authority_invalid');
      }
    });
  }
  console.log('PASS owner bound to the same service date, schedule and requested location');
}

// An employee day and its time/coverage facts are separate requests. None
// of the three responses may offer a superseded publication as current.
for (const route of ["my-day-summary", "my-schedule", "work-status"]) {
  const date = "2027-01-01";
  const old = { ...employeeDay(), service_date: date, projection_authority_revision: 19 };
  const replacement = { ...old, publication_id: "70000000-0000-4000-8000-000000000010",
    projection_id: "71000000-0000-4000-8000-000000000010", projection_authority_revision: 20 };
  const orders = [];
  let current = old, change = replacement, override;
  await withServer(buildApp(async sql => {
    if (sql.includes("static_weekly_v6_read_roster")) {
      orders.push("coverage");
      return [];
    }
    if (sql.includes("static_weekly_v27_read_home_time_facts")) {
      orders.push("time");
      if (change) current = change;
      return [];
    }
    if (sql.includes("static_weekly_v5_read_employee_day")) {
      orders.push("day");
      const items = current.all_items.map(row => ({...row, service_date: date,
        group_name: current === old ? "Earlier Restroom" : "Replacement Restroom"}));
      return [{data: {...current, all_items: items, current_items: [], items: []}}];
    }
    if (sql.includes("static_weekly_v6_schedule_authority_state")) {
      orders.push("verify");
      assert.ok(sql.includes("'" + date + "'::date"));
      const row = { service_date: date, governed: true, projection_status: "current",
        publication_id: current.publication_id, projection_id: current.projection_id,
        projection_authority_revision: String(current.projection_authority_revision),current_service_date:date,
        segment_count:23,owned_ids:current.all_items.map(item=>item.occurrence_id) };
      return override ? override(row) : [row];
    }
    throw new Error("Unexpected daily schedule read");
  }), async origin => {
    async function request(status) {
      orders.length = 0;
      const result = await fetch(`${origin}/schedule-api/${route}?employee_id=${employeeId}&service_date=${date}`);
      const body = await result.text();
      assert.equal(result.status, status, route + " must return " + status + " for the observed publication");
      assert.equal(result.headers.get("cache-control"), "private, no-store");
      if (status === 503) {
        assert.doesNotMatch(body, /Earlier Restroom|Replacement Restroom|Taylor New|internal error/);
        if (route !== "my-schedule") assert.equal(JSON.parse(body).code, "weekly_schedule_read_invalid");
      }
      return body;
    }
    await request(503);
    assert.equal(orders.at(-1), "verify");
    assert.equal(orders.filter(name => name === "verify").length, 1);
    change = null;
    const corrected = await request(200);
    if (route !== "my-schedule") assert.equal(JSON.parse(corrected).data.publication_id, replacement.publication_id);
    else assert.match(corrected, /Replacement Restroom/);
    for (override of [() => [], row => [row, row], row => [{...row, governed: false}],
      row => [{...row, service_date: "2026-12-31"}], row => [{...row, projection_status: "stale_staffing_change"}],
      row => [{...row, publication_id: old.publication_id}], row => [{...row, projection_id: old.projection_id}],
      row => [{...row, projection_authority_revision: "21"}], () => { throw new Error("internal error"); }]) {
      await request(503);
    }
    override = undefined;
    // The dated v3 reader omits the older ok flag, including on an off day.
    current = {...replacement, contract_version: "static-weekly-employee-day.v3",
      authority_scope: "dated_transition", authority_revision: 20,
      shift: null, phase: "off_day", schedule_status: "off", all_items: []};
    delete current.projection_authority_revision;
    delete current.ok;
    override = row => [{...row, projection_authority_revision: "20"}];
    await request(200);
    current = {...current, shift: replacement.shift, phase: "assigned_areas",
      schedule_status: "scheduled", all_items: replacement.all_items};
    await request(200);
    if (route === "my-schedule") {
      current.ok = false;
      await request(404);
      delete current.ok;
    }
    override = row => [{...row, projection_authority_revision: "21"}];
    await request(503);
  });
}
console.log("EMPLOYEE_DAY_PUBLICATION_CHANGE_AND_RECOVERY_PASS 3");
