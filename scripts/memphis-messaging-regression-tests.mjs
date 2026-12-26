import assert from "node:assert/strict";
import express from "express";
import { createMemphisResponder } from "../src/memphis-ai.js";
import { createMessagingRouter } from "../src/messaging-api.js";
import { findLocationCode, hasLocationKeyword } from "../src/ai/memphis-ai-intent.js";
import {makeDeviceCredentialMiddleware,deviceCredentialInternals} from '../src/auth/device-credential-auth.js';
import './messaging-read-owner-tests.mjs';

async function withServer(app, fn) {
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', error => error ? reject(error) : resolve(listener));
  });
  try {
    const { port } = server.address();
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

// Existing route facility, selected owning cases only. The NORMAL enrolled
// middleware uses an in-memory fixture store. Read callbacks never create a
// genuine accepted START; SQL/native receipt qualification remains MAIN's.
export async function runAcceptedStartReminderProducerTests({routerFactory=createMessagingRouter,baselineOnly=false}={}) {
  const day='2026-10-12',deviceId='KIOSK_06',devicePk='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const employee='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',credentialId='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const projection='dddddddd-dddd-4ddd-8ddd-dddddddddddd',publication='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const version='ffffffff-ffff-4fff-8fff-ffffffffffff',location='11111111-1111-4111-8111-111111111111';
  const env={NODE_ENV:'test',DEVICE_CREDENTIAL_SECRET:'device-credential-foundation-test-secret'};
  const secret='existing-fixture-token-not-a-real-credential-123456';
  const now=new Date(),checks=[];
  async function scenario(options={}) {
    let changed=false,authorityReads=0,acceptedReads=0,credentialReads=0,requests=[];
    const queries=[];
    let device={canonical_device_pk:devicePk,canonical_device_id:deviceId,device_id:deviceId,
      device_active:true,employee_active:true,role:'employee',assigned_employee_id:employee,assignment_epoch:'7',
      assigned_employee_name:'Synthetic route employee',employee_code:'EMP9406',assignment_valid:true};
    let credential={credential_id:credentialId,device_id:devicePk,confirmed_at:now.toISOString(),revoked_at:null,
      expires_at:new Date(now.getTime()+86400000).toISOString(),last_used_at:now.toISOString(),
      token_hash:deviceCredentialInternals.tokenHash(secret,env),metadata_json:deviceCredentialInternals.deviceCredentialSecretMetadata(env)};
    const store={async getPolicy(){return {mode:'enforced'};},async findCredential(){credentialReads++;
      if(options.unavailable&&changed)throw new Error('synthetic store unavailable');return credential;},
      async touchCredential(){},async audit(){}};
    const change=stage=>{
      if(changed||options.at!==stage)return;
      changed=true;
      if(options.revoke)credential={...credential,revoked_at:new Date().toISOString()};
      if(options.expire)credential={...credential,expires_at:new Date(Date.now()-1).toISOString()};
      if(options.replaceCredential)credential={...credential,credential_id:'cccccccc-cccc-4ccc-8ccc-cccccccccccd'};
      if(options.reassign)device={...device,assigned_employee_id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc',assignment_epoch:'8'};
      if(options.deactivate)device={...device,device_active:false};
    };
    const authority=()=>({service_date:day,governed:true,projection_status:'current',version_id:version,
      publication_id:publication,projection_id:projection,schedule_authority_revision:'24'});
    const read=async sql=>{
      queries.push(sql);
      if(/public\.device_aliases/.test(sql)&&/order by match_rank/.test(sql))return [structuredClone(device)];
      if(/msg_get_user_by_device/.test(sql))return [{msg_user_id:employee,role:'employee',canonical_device_id:deviceId}];
      if(/notification_state/.test(sql)){change('notification');return [{employee_id:employee,service_date:day,
        is_employee_device:true,notifications_silent:false,silent_reason:'notifications_allowed'}];}
      if(/custodial_open_work\(\)/.test(sql)){
        acceptedReads++;change('accepted');
        if(options.badRow)return [{service_date:day,device_id:deviceId,employee_id:employee,assignment_epoch:'7',
          location_id:location,projection_id:projection,credential_id:credentialId,schedule_authority_revision:'24',
          open_session_uuid:'unqualified-callback-row',open_session_status:'active',
          open_session_started_at:'2026-10-12T12:00:00.000001Z',open_session_device_identifier:deviceId,...options.badRow}];
        return []; // No fabricated accepted native/canonical positive proof.
      }
      if(/static_weekly_v6_schedule_authority_state/.test(sql)){
        authorityReads++;change(authorityReads===1?'authority':'authorityAfter');
        if(options.noAuthority)return [];
        const a=authority();if(authorityReads>1&&options.revisionDrift)a.schedule_authority_revision='25';
        if(authorityReads>1&&options.projectionDrift)a.projection_id='dddddddd-dddd-4ddd-8ddd-ddddddddddde';
        return [a];
      }
      if(/custodial_operational_location_assignments/.test(sql)){change('reminders');return [];}
      throw new Error('unexpected source fixture read');
    };
    const normal=makeDeviceCredentialMiddleware({env,store,runReadOnlySql:read,requireEnrolledCredential:true});
    const app=express();app.use(express.json());
    app.use('/messaging-api',routerFactory({runReadOnlySql:read,runRpc:async()=>{throw Error('no writer allowed');},
      requireDeviceAccess:normal,buildHealthPayload:()=>({ok:true}),appVersion:'source-test',releaseId:'source-test',contractVersion:'source-test'}));
    let response;
    await withServer(app,async origin=>{
      const raw=await fetch(origin+'/messaging-api/device-location-status-reminders?device_id='+deviceId+'&service_date='+day+'&accepted_sessions=1',
        {headers:{'x-device-credential':credentialId+'.'+secret}});
      response={status:raw.status,body:await raw.json(),cache:raw.headers.get('cache-control')};
    });
    return {response,queries,acceptedReads,credentialReads,authorityReads};
  }
  if(baselineOnly){
    const revoked=await scenario({at:'accepted',revoke:true});
    assert.equal(revoked.response.status,200);assert.equal(revoked.credentialReads,1);
    const sql=revoked.queries.find(q=>q.includes('custodial_open_work()'));
    assert.doesNotMatch(sql,/schedule_authority_revision|credential_id/);
    return {classification:'BASELINE_ROUTE_SOURCE_REPRODUCTION_NO_ACCEPTED_START_CREATED',
      defects:['withdrawn credential after accepted-session read still returns HTTP200 without normal auth revalidation',
        'accepted-session SQL omits original read-owner credential and current projection revision'],
      acceptedSTARTProofs:0};
  }
  const empty=await scenario();assert.equal(empty.response.status,200);assert.deepEqual(empty.response.body.meta.accepted_location_sessions,[]);
  assert.equal(empty.response.cache,'private, no-store');assert.ok(empty.credentialReads>1);
  const source=empty.queries.find(q=>q.includes('custodial_open_work()'));
  assert.match(source,/custodial_open_work\(\)/);assert.match(source,/source_kind in \('session','native_offline_context'\)/);
  assert.match(source,/credential_id/);assert.match(source,/authority\.projection_authority_revision::text schedule_authority_revision/);
  assert.match(source,/authority\.version_id=a\.version_id/);assert.match(source,/authority\.publication_id=a\.publication_id/);
  assert.match(source,/authority\.projection_id=a\.projection_id/);assert.match(source,/isfinite\(w\.started_at\)/);
  assert.match(source,/to_char\(w\.started_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS\.US"Z"'\)/);
  checks.push('bounded current read returns empty acceptance only, private no-store, normal reauth and exact fixed source/receipt-revision/UTC-microsecond SQL shape');
  for(const at of ['notification','authority','reminders','accepted','authorityAfter']){
    const f=await scenario({at,revoke:true});assert.notEqual(f.response.status,200);assert.equal(f.response.body.ok,false);
    checks.push('credential revoked at '+at+' await refuses original response');
  }
  for(const [name,options] of [
    ['unavailable current credential',{at:'accepted',unavailable:true}],
    ['expired current credential',{at:'accepted',expire:true}],
    ['changed credential',{at:'accepted',replaceCredential:true}],
    ['reassigned original employee/epoch',{at:'accepted',reassign:true}],
    ['withdrawn device',{at:'accepted',deactivate:true}],
    ['changed same-projection revision',{revisionDrift:true}],
    ['changed projection identity',{projectionDrift:true}],
    ['missing current projection authority',{noAuthority:true}],
    ['foreign read-owner row',{badRow:{credential_id:'cccccccc-cccc-4ccc-8ccc-cccccccccccd'}}],
    ['stale revision row',{badRow:{schedule_authority_revision:'23'}}],
    ['malformed original time',{badRow:{open_session_started_at:'2026-02-31T12:00:00.000001Z'}}],
  ]){
    const f=await scenario(options);assert.notEqual(f.response.status,200,name);assert.equal(f.response.body.ok,false);
    checks.push(name+' refuses without affirmative retirement DTO');
  }
  return {classification:'NORMAL_MIDDLEWARE_IN_MEMORY_ROUTE_SOURCE_ONLY',checks,acceptedSTARTProofs:0,
    actualSQL:false,provider:false,native:false,humanManager:false};
}

if (!new URL(import.meta.url).searchParams.has('acceptedStartReminderMember')) {
await import('./memphis-authoritative-date-tests.mjs');
await import('./memphis-event-read-tests.mjs');
await import('./memphis-current-authority-route-tests.mjs');

process.env.GEMINI_API_KEY = "";
process.env.MEMPHIS_GEMINI_API_KEY = "";
process.env.GOOGLE_API_KEY = "";
process.env.GOOGLE_GENAI_API_KEY = "";
process.env.EVENTS_GEMINI_API_KEY = "";

const THREAD_ID = "00000000-0000-0000-0000-000000000001";
const SERVICE_DATE = "2026-04-25";

function createTestMessagingRouter(options) {
  const originalRead = options.runReadOnlySql;
  return createMessagingRouter({
    ...options,
    runReadOnlySql: async (sql) => {
      const rows = await originalRead(sql);
      if (Array.isArray(rows) && rows.length) return rows;
      const query = String(sql || "");
      if (/public\.device_aliases/i.test(query) && /order by match_rank/i.test(query)) {
        const requestedMatch = query.match(/select\s+'([^']+)'::text as requested_device_id/i)
          || query.match(/upper\(btrim\('([^']+)'\)\)/i);
        const deviceId = requestedMatch?.[1] || "KIOSK_TEST";
        const mappings = {
          "KIOSK_02": ["30000000-0000-0000-0000-000000000001", "Alijah Collins", "EMP001"],
          "KIOSK_03": ["30000000-0000-0000-0000-000000000033", "Jennifer Sheffield", "EMP033"],
          "KIOSK_99": ["30000000-0000-0000-0000-000000000099", "Off Shift Employee", "EMP099"],
          "KIOSK_MISMATCH": ["30000000-0000-0000-0000-000000000010", "Payload Employee", "EMP010"],
          "KIOSK_ON": ["30000000-0000-0000-0000-000000000098", "On Shift Employee", "EMP098"],
          "device-123": ["30000000-0000-0000-0000-000000000088", "Event Owner", "EMP088"],
        };
        const mapped = mappings[deviceId] || [deviceId === "KIOSK_UNMAPPED" || deviceId === "KIOSK_01" ? null : "30000000-0000-0000-0000-000000000088", deviceId === "KIOSK_01" ? "Ops Manager" : "Registered Test Device", "EMPTEST"];
        return [{
          requested_device_id: deviceId,
          matched_by: "canonical",
          canonical_device_id: deviceId,
          device_id: deviceId,
          device_name: `${mapped[1] || deviceId} phone`,
          device_active: true,
          assigned_employee_id: mapped[0],
          assigned_employee_name: mapped[1],
          employee_code: mapped[2],
          role: deviceId === "KIOSK_01" ? "manager" : "employee",
          employee_active: Boolean(mapped[0]),
        }];
      }
      const match = query.match(/msg_get_user_by_device\('([^']+)'\)/i);
      if (!match) return rows;
      const deviceId = match[1];
      return [{
        msg_user_id: "00000000-0000-4000-8000-000000000088",
        display_name: deviceId === "KIOSK_01" ? "Ops Manager" : "Registered Test Device",
        role: deviceId === "KIOSK_01" ? "manager" : "employee",
        canonical_device_id: deviceId,
      }];
    },
  });
}

const responder = createMemphisResponder({
  runReadOnlySql: async (sql) => {
    const query = String(sql || "");
    if (query.includes("msg_get_memphis_thread_context")) return [];
    if (query.includes("from public.msg_messages")) return [];
    if (query.includes("sch_service_date")) return [{ service_date: SERVICE_DATE }];
    return [];
  },
  runRpc: async (name) => {
    if (name === "tool_list_active_employees") {
      return [
        { display_name: "Tammy Example" },
        { display_name: "Brandon Example" },
        { display_name: "Haley Lejman" },
        { display_name: "Jennifer Sheffield" },
      ];
    }
    return null;
  },
});

async function diagnose(prompt) {
  return responder.diagnoseMessage({ userMessage: prompt, threadId: THREAD_ID });
}

const routeCases = [
  // Area ownership / location routing.
  { prompt: "Who has Aquarium today?", intent: "area_schedule" },
  { prompt: "Who covers Aquarium today?", intent: "area_schedule" },
  { prompt: "Aquarium today?", intent: "area_schedule" },
  { prompt: "Who has TETM right now?", intent: "area_schedule" },
  { prompt: "Current owner for Aquarium", intent: "area_schedule" },
  { prompt: "who got aquarium today", intent: "area_schedule" },

  // Employee/self/ops schedule routing.
  { prompt: "What is my schedule today?", intent: "my_schedule" },
  { prompt: "What do I have today?", intent: "my_schedule" },
  { prompt: "Where is Tammy assigned today?", intent: "employee_work_status" },
  { prompt: "What does Tammy have tomorrow?", intent: "employee_work_status" },
  { prompt: "Who does Brandon cover today?", intent: "employee_work_status" },
  { prompt: "Which ops managers work today?", intent: "ops_manager_schedule" },
  { prompt: "What days does Jennifer work?", intent: "ops_manager_schedule" },
  { prompt: "Is Haley working today?", intent: "ops_manager_schedule" },
  { prompt: "Which manager is on today?", intent: "ops_manager_schedule" },

  // Contact lookup: explicit contact/role lookup routes to contacts, schedule questions do not.
  { prompt: "What is Haley's number?", intent: "contacts" },
  { prompt: "Give me Jennifer Sheffield's phone number", intent: "contacts" },
  { prompt: "How do I reach Eric McKenney?", intent: "contacts" },
  { prompt: "Contact for facilities manager", intent: "contacts" },
  { prompt: "Who is the water quality manager?", intent: "contacts" },

  // Coverage, tickets, events, conversation.
  { prompt: "What is open today?", intent: "open_segments" },
  { prompt: "Any open segments at Aquarium?", intent: "open_segments" },
  { prompt: "Who can cover Teton?", intent: "coverage_candidates" },
  { prompt: "Best backup for Aquarium", intent: "coverage_candidates" },
  { prompt: "Why is Aquarium open?", intent: "open_segments" },
  { prompt: "Any open tickets at Teton?", intent: "tickets" },
  { prompt: "Open tickets for Aquarium", intent: "tickets" },
  { prompt: "What events are coming up?", intent: "events" },
  { prompt: "Anything at Event Center today?", intent: "events" },
  { prompt: "Anything open today?", intent: "open_segments" },
  { prompt: "Anything open at Aquarium?", intent: "open_segments" },
  { prompt: "Anything else?", intent: "generic" },
  { prompt: "Hey", intent: "generic" },
  { prompt: "You connected?", intent: "generic" },
];

for (const testCase of routeCases) {
  const diagnostic = await diagnose(testCase.prompt);
  assert.equal(
    diagnostic.route.intent,
    testCase.intent,
    `${testCase.prompt} should route to ${testCase.intent}, got ${diagnostic.route.intent}`
  );
}

const replyCases = [
  { prompt: "Anything at Event Center today?", intent: "events", mode: "local_events" },
  { prompt: "Anything open today?", intent: "open_segments", mode: "local_open_segments" },
  { prompt: "Anything open at Aquarium?", intent: "open_segments", mode: "local_open_segments" },
  { prompt: "Anything else?", intent: "generic", mode: "local_generic" },
];

for (const testCase of replyCases) {
  const reply = await responder.generateReply({ userMessage: testCase.prompt, threadId: THREAD_ID });
  assert.equal(
    reply.meta?.intent,
    testCase.intent,
    `${testCase.prompt} reply should annotate intent ${testCase.intent}, got ${reply.meta?.intent}`
  );
  assert.equal(
    reply.meta?.mode,
    testCase.mode,
    `${testCase.prompt} reply should use ${testCase.mode}, got ${reply.meta?.mode}`
  );
}

const eventCenterThreadId = "00000000-0000-0000-0000-000000000002";
const eventCenterPublicationId = "33333333-3333-4333-8333-333333333333";
const eventCenterProjectionId = "44444444-4444-4444-8444-444444444444";
const eventCenterEmployees = [
  { employee_id: "55555555-5555-4555-8555-555555555555", employee_name: "Aquarium Keeper", working: true, shift_start: "07:00", shift_end: "15:00" },
  { employee_id: "66666666-6666-4666-8666-666666666666", employee_name: "Karen Robinson", working: true, shift_start: "07:00", shift_end: "15:00" },
  { employee_id: "77777777-7777-4777-8777-777777777777", employee_name: "Michael McWright", working: true, shift_start: "15:00", shift_end: "21:00" },
];
const eventCenterReads = [];
const eventCenterResponder = createMemphisResponder({
  runReadOnlySql: async (sql) => {
    const query = String(sql || "");
    if (query.includes("msg_get_memphis_thread_context")) return [];
    if (query.includes("from public.msg_messages")) return [];
    // Interval SQL also checks the service clock when verifying a past date.
    if (query === "select public.sch_service_date(now()) as service_date") return [{ service_date: SERVICE_DATE }];
    if (query.includes("from public.location_groups")) {
      return [
        { location_group_id: "11111111-1111-1111-1111-111111111111", group_name: "Aquarium", group_code: "AQU", aliases: ["aquarium"] },
        { location_group_id: "22222222-2222-2222-2222-222222222222", group_name: "Event Center", group_code: "EC", aliases: ["event center", "ec"] },
      ];
    }
    if (query.includes("custodial_memphis_schedule_day")) {
      return [{ data: { schema: "memphis.schedule-day.v1", status: "current", projection_status: "current",
        publication_id: eventCenterPublicationId, projection_id: eventCenterProjectionId, rows: eventCenterEmployees } }];
    }
    if (query.includes("static_weekly_v6_schedule_authority_state")) {
      const dateMatch = query.match(/static_weekly_v6_schedule_authority_state\('([^']+)'::date/);
      assert.ok(dateMatch, "The assignment query must identify its service date");
      const serviceDate = dateMatch[1];
      assert.ok(query.includes(`static_weekly_v6_read_schedule_segments('${serviceDate}'::date)`));
      eventCenterReads.push(serviceDate);
      const rows = [
        { service_date: serviceDate, location_group_id: "11111111-1111-1111-1111-111111111111", employee_name: "Aquarium Keeper", group_name: "Aquarium", group_code: "AQU", coverage_start: "07:00:00", coverage_end: "15:00:00", segment_number: 1 },
        { service_date: serviceDate, location_group_id: "22222222-2222-2222-2222-222222222222", employee_name: "Karen Robinson", group_name: "Event Center", group_code: "EC", coverage_start: "07:00:00", coverage_end: "15:00:00", segment_number: 1 },
        { service_date: serviceDate, location_group_id: "22222222-2222-2222-2222-222222222222", employee_name: "Karen Robinson", group_name: "Event Center", group_code: "EC", coverage_start: "07:00:00", coverage_end: "15:00:00", segment_number: 2 },
        { service_date: serviceDate, location_group_id: "22222222-2222-2222-2222-222222222222", employee_name: "Karen Robinson", group_name: "Event Center", group_code: "EC", coverage_start: "10:00:00", coverage_end: "12:00:00", segment_number: 3 },
        { service_date: serviceDate, location_group_id: "22222222-2222-2222-2222-222222222222", employee_name: "Michael McWright", group_name: "Event Center", group_code: "EC", coverage_start: "15:00:00", coverage_end: "21:00:00", segment_number: 4 },
      ];
      return [{ authority: { governed: true, projection_status: "current", publication_id: eventCenterPublicationId,
        projection_id: eventCenterProjectionId }, assignments: rows.map((row,index) => ({ ...row, segment_id:String(index+1),
          assigned_employee_id: eventCenterEmployees.find(employee => employee.employee_name === row.employee_name).employee_id,
          assigned_employee_name: row.employee_name, owner_type: "EMPLOYEE", status: "ASSIGNED" })) }];
    }
    if (query.includes("from public.events_app_events")) return [];
    return [];
  },
  runRpc: async () => null,
});

const eventCenterWeekly = await eventCenterResponder.generateReply({
  userMessage: "What custodians are assigned to event center each week?",
  threadId: eventCenterThreadId,
});
assert.equal(eventCenterWeekly.meta?.mode, "local_weekly_area_schedule", "Event Center weekly assignment questions should use area-filtered weekly schedule mode");
assert.deepEqual(eventCenterReads, [
  "2026-04-25", "2026-04-26", "2026-04-27", "2026-04-28", "2026-04-29", "2026-04-30", "2026-05-01",
], "Each requested day must read the corresponding assignments, including across month end");
assert.ok(eventCenterWeekly.text.includes("Event Center"), "Event Center weekly answer should name Event Center");
assert.ok(eventCenterWeekly.text.includes("Karen Robinson"), "Event Center weekly answer should include assigned custodians");
assert.ok(!eventCenterWeekly.text.includes("Aquarium Keeper"), "Event Center weekly answer should not include unrelated areas");
assert.equal((eventCenterWeekly.text.match(/Karen Robinson 07:00-15:00/g) || []).length, 7, "Event Center weekly answer should collapse exact duplicate person/time segments per day");
assert.equal((eventCenterWeekly.text.match(/Karen Robinson 10:00-12:00/g) || []).length, 7, "Event Center weekly answer should preserve distinct time blocks for the same person");
assert.ok(eventCenterWeekly.text.length <= 1900, `Event Center weekly answer should fit message body limits, got ${eventCenterWeekly.text.length}`);
assert.match(eventCenterWeekly.text, /Current published Event Center assignments for these dates/i, "Event Center weekly answer must identify the actual dated publication rather than a presumed baseline");
assert.doesNotMatch(eventCenterWeekly.text, /normal weekly|unless absence|PTO/i, "Event Center weekly answer must not invent exceptions to the current published assignments");

const eventCenterToday = await eventCenterResponder.generateReply({
  userMessage: "What custodians are assigned to event center today?",
  threadId: eventCenterThreadId,
});
assert.equal(eventCenterToday.meta?.mode, "local_area_schedule", "Event Center assignment questions should not be routed to upcoming events");
assert.ok(eventCenterToday.text.includes("Karen Robinson") || eventCenterToday.text.includes("Michael McWright"), "Event Center daily answer should include assignments");

const falseLocationCodeCases = [
  "What is Haley's number?",
  "Who is the water quality manager?",
  "Contact for facilities manager",
  "Which ops managers work today?",
];

for (const prompt of falseLocationCodeCases) {
  assert.equal(findLocationCode(prompt), "", `${prompt} should not produce a false location code`);
  assert.equal(hasLocationKeyword(prompt), false, `${prompt} should not match a location keyword`);
}

const threadMetadataReadCalls = [];
const threadMetadataApp = express();
threadMetadataApp.use(express.json());
threadMetadataApp.use('/messaging-api', createTestMessagingRouter({
  runReadOnlySql: async (sql) => {
    const query = String(sql || '');
    threadMetadataReadCalls.push(query);
    if (/msg_get_user_by_device/i.test(query)) {
      return [{
        msg_user_id: '00000000-0000-0000-0000-000000000088',
        display_name: 'Event Owner',
        role: 'employee'
      }];
    }
    if (/thread_rows/i.test(query)) {
      assert.match(query, /last_message_metadata_json/, 'Thread list SQL must select last-message metadata for notification presentation fallback');
      return [{
        thread_id: THREAD_ID,
        thread_type: 'direct',
        thread_title: 'Ops Manager',
        unread_count: 1,
        last_message_id: '00000000-0000-0000-0000-000000000099',
        last_sender_name: 'Ops Manager',
        last_message_body: "Jennifer, demo assigned location alert: East Admin Women's Restroom is overdue on your route.",
        last_message_type: 'bot_response',
        last_message_metadata_json: {
          source: 'events_app',
          notification_kind: 'morning_of',
          presentation_demo: true,
          demo_alert_kind: 'location_status',
        },
        participant_names: 'Event Owner, Ops Manager',
        viewer_can_send: true,
      }];
    }
    return [];
  },
  runRpc: async () => null,
  buildHealthPayload: (area, extra) => ({ ok: true, area, ...extra }),
  appVersion: 'test',
  releaseId: 'test',
  contractVersion: 'messaging.v1',
}));

await withServer(threadMetadataApp, async (baseUrl) => {
  const response = await fetch(`${baseUrl}/messaging-api/threads?device_id=device-123`);
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.ok, true);
  assert.equal(payload.data.length, 1);
  assert.equal(payload.data[0].last_message_metadata_json.presentation_demo, true, 'Thread summary must expose presentation metadata so the phone can avoid generic Ops Manager TTS');
});
assert.ok(threadMetadataReadCalls.some((sql) => /last_message_metadata_json/i.test(sql)), 'Thread metadata fallback should be covered by thread SQL');

const retiredEventReminderReadCalls = [];
const retiredEventReminderApp = express();
retiredEventReminderApp.use(express.json());
retiredEventReminderApp.use('/messaging-api', createTestMessagingRouter({
  runReadOnlySql: async (sql) => {
    retiredEventReminderReadCalls.push(String(sql || ''));
    return [];
  },
  runRpc: async () => null,
  buildHealthPayload: (area, extra) => ({ ok: true, area, ...extra }),
  appVersion: 'test',
  releaseId: 'test',
  contractVersion: 'messaging.v1',
}));

await withServer(retiredEventReminderApp, async (baseUrl) => {
  const response = await fetch(`${baseUrl}/messaging-api/device-event-reminders?device_id=device-123&limit=2`);
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.ok, true);
  assert.deepEqual(payload.data, []);
  assert.equal(payload.meta.retired, true);
  assert.equal(payload.meta.delivery, 'native_employee_push_only');
  assert.equal(payload.meta.messenger_coupling, false);
});
assert.equal(
  retiredEventReminderReadCalls.some((sql) => /from public\.msg_messages|events_app_events|events_app_notification_log/i.test(sql)),
  false,
  'Retired browser event reminders must not query Messenger messages or event payloads'
);

const locationStatusReadCalls = [];
const locationStatusApp = express();
locationStatusApp.use(express.json());
locationStatusApp.use('/messaging-api', createTestMessagingRouter({
  runReadOnlySql: async (sql) => {
    const query = String(sql || '');
    locationStatusReadCalls.push(query);
    if (/select public\.sch_service_date\(now\(\)\) as service_date/i.test(query)) {
      return [{ service_date: SERVICE_DATE }];
    }
    if (/notification_state/i.test(query)) {
      return [{
        requested_device_id: 'KIOSK_02',
        device_id: 'KIOSK_02',
        role: 'employee',
        employee_id: '30000000-0000-0000-0000-000000000001',
        is_employee_device: true,
        notifications_silent: false,
        silent_reason: 'on_shift',
      }];
    }
    if (/from public\.devices d/i.test(query) && /where d\.device_id = 'KIOSK_02'/i.test(query)) {
      return [{
        device_id: 'KIOSK_02',
        device_name: 'Alijah Collins phone',
        assigned_employee_id: '30000000-0000-0000-0000-000000000001',
        assigned_employee_name: 'Alijah Collins',
        employee_code: 'EMP001',
        role: 'employee',
        device_active: true,
        employee_active: true,
      }];
    }
    if (/custodial_operational_location_assignments/i.test(query) && /v_location_dashboard_status/i.test(query)) {
      return [{
        service_date: SERVICE_DATE,
        device_id: 'KIOSK_02',
        device_name: 'Alijah Collins phone',
        employee_id: '30000000-0000-0000-0000-000000000001',
        employee_name: 'Alijah Collins',
        employee_code: 'EMP001',
        location_group_id: '40000000-0000-0000-0000-000000000001',
        group_code: 'AQUARIUM',
        group_name: 'Aquarium',
        coverage_purpose: 'area_owner',
        location_id: '50000000-0000-0000-0000-000000000001',
        location_code: 'AQUA1',
        location_name: 'Aquarium Restroom',
        form_type: 'restroom',
        status_code: 'overdue',
        status_color: 'red',
        latest_completed_at: '2026-04-25T12:00:00Z',
        latest_completed_at_display: '04/25/2026 07:00 AM Central',
        open_session_status: null,
        open_session_started_at: null,
        open_session_started_at_display: null,
        last_scan_at: '2026-04-25T12:00:00Z',
        last_scan_at_display: '04/25/2026 07:00 AM Central',
      }];
    }
    return [];
  },
  runRpc: async () => null,
  buildHealthPayload: (area, extra) => ({ ok: true, area, ...extra }),
  appVersion: 'test',
  releaseId: 'test',
  contractVersion: 'messaging.v1',
}));

await withServer(locationStatusApp, async (baseUrl) => {
  const response = await fetch(`${baseUrl}/messaging-api/device-location-status-reminders?device_id=KIOSK_02&limit=2`);
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.ok, true);
  assert.equal(payload.data.length, 1);
  assert.equal(payload.data[0].status_code, 'overdue');
  assert.equal(payload.data[0].location_code, 'AQUA1');
  assert.equal(payload.meta.notification_state.notifications_silent, false);
  assert.equal(Object.prototype.hasOwnProperty.call(payload.meta.notification_state, 'employee_name'), false, 'Location reminder metadata must not expose employee identity');
  assert.equal(Object.prototype.hasOwnProperty.call(payload.meta.notification_state, 'shift_start'), false, 'Location reminder metadata must not expose shift times');
});
const locationStatusSql = locationStatusReadCalls.find((sql) => /custodial_operational_location_assignments/i.test(sql));
assert.ok(locationStatusSql, 'device location status reminder route should query canonical operational location authority');
assert.match(locationStatusSql.trimStart(), /^select\s+\*/i, 'device location status reminder SQL must begin with SELECT because the live read-only RPC rejects top-level WITH queries');
assert.match(locationStatusSql, /custodial_operational_location_assignments\('2026-04-25'::date\)/, 'location status reminder route should resolve the active service date through canonical authority');
assert.match(locationStatusSql, /assignment_status = 'ASSIGNED'/, 'location status reminder route should notify only the current employee owner');
assert.doesNotMatch(locationStatusSql, /sch_get_daily_schedule_with_purpose|location_group_memberships/, 'governed location reminders must not reconstruct authority from legacy schedule groups');
assert.match(locationStatusSql, /status_code in \('overdue', 'due_soon'\)/, 'device location status reminder route should only return due soon or overdue locations');
const locationNotificationStateSql = locationStatusReadCalls.find((sql) => /notification_state/i.test(sql));
assert.ok(locationNotificationStateSql, 'location status reminder route should query notification state before payload rows');
assert.match(locationNotificationStateSql, /'30000000-0000-0000-0000-000000000001'::uuid as employee_id/, 'location notification guard must be scoped to the same device-assigned employee used for payload rows');

const locationGuardReadCalls = [];
let guardFixture = null;
let locationGuardQueriedStatuses = false;
const locationGuardApp = express();
locationGuardApp.use(express.json());
locationGuardApp.use('/messaging-api', createTestMessagingRouter({
  runReadOnlySql: async (sql) => {
    const query = String(sql || '');
    locationGuardReadCalls.push(query);
    if (/from public\.devices d/i.test(query) && /where d\.device_id = 'KIOSK_99'/i.test(query) && !/notification_state/i.test(query)) {
      return [{
        device_id: 'KIOSK_99',
        device_name: 'Off Shift Employee phone',
        assigned_employee_id: '30000000-0000-0000-0000-000000000099',
        assigned_employee_name: 'Off Shift Employee',
        employee_code: 'EMP099',
        role: 'employee',
        device_active: true,
        employee_active: true,
      }];
    }
    if (/notification_state/i.test(query)) {
      if (guardFixture !== null) return guardFixture;
      return [{
        requested_device_id: 'KIOSK_99',
        device_id: 'KIOSK_99',
        role: 'employee',
        employee_id: '30000000-0000-0000-0000-000000000099',
        is_employee_device: true,
        notifications_silent: true,
        silent_reason: 'scheduled_shift_ended',
      }];
    }
    if (/v_location_dashboard_status/i.test(query)) locationGuardQueriedStatuses = true;
    return [];
  },
  runRpc: async () => null,
  buildHealthPayload: (area, extra) => ({ ok: true, area, ...extra }),
  appVersion: 'test',
  releaseId: 'test',
  contractVersion: 'messaging.v1',
}));

await withServer(locationGuardApp, async (baseUrl) => {
  const response = await fetch(`${baseUrl}/messaging-api/device-location-status-reminders?device_id=KIOSK_99&service_date=${SERVICE_DATE}&limit=2`);
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.data, [], 'Off-shift employee devices should receive no location reminder payloads');
  assert.equal(payload.meta.notification_state.notifications_silent, true);
  assert.equal(payload.meta.notification_state.silent_reason, 'scheduled_shift_ended');
  const incomplete = { employee_id: '30000000-0000-0000-0000-000000000099', is_employee_device: true };
  const allowed = { ...incomplete, notifications_silent: false, silent_reason: 'on_shift' };
  for (guardFixture of [[], [incomplete], [allowed, allowed], [{ ...allowed, employee_id: null }],
    [{ ...allowed, is_employee_device: undefined }], [{ ...allowed, silent_reason: '' }]]) {
    const unavailable = await fetch(`${baseUrl}/messaging-api/device-location-status-reminders?device_id=KIOSK_99&service_date=${SERVICE_DATE}&limit=2`);
    assert.equal(unavailable.status, 200);
    const state = await unavailable.json();
    assert.deepEqual(state.data, []);
    assert.deepEqual(state.meta.notification_state, { notifications_silent: true, silent_reason: 'state_unavailable' });
  }

});
assert.equal(locationGuardQueriedStatuses, false, 'Off-shift location reminder guard must stop before querying location statuses');
assert.ok(locationGuardReadCalls.find((sql) => /notification_state/i.test(sql)), 'Location reminder guard should query notification state');

const locationMismatchReadCalls = [];
let locationMismatchQueriedStatuses = false;
const locationMismatchApp = express();
locationMismatchApp.use(express.json());
locationMismatchApp.use('/messaging-api', createTestMessagingRouter({
  runReadOnlySql: async (sql) => {
    const query = String(sql || '');
    locationMismatchReadCalls.push(query);
    if (/from public\.devices d/i.test(query) && /where d\.device_id = 'KIOSK_MISMATCH'/i.test(query) && !/notification_state/i.test(query)) {
      return [{
        device_id: 'KIOSK_MISMATCH',
        device_name: 'Mismatched Employee phone',
        assigned_employee_id: '30000000-0000-0000-0000-000000000010',
        assigned_employee_name: 'Payload Employee',
        employee_code: 'EMP010',
        role: 'employee',
        device_active: true,
        employee_active: true,
      }];
    }
    if (/notification_state/i.test(query)) {
      return [{
        requested_device_id: 'KIOSK_MISMATCH',
        device_id: 'KIOSK_MISMATCH',
        role: 'employee',
        employee_id: '30000000-0000-0000-0000-000000000099',
        is_employee_device: true,
        notifications_silent: false,
        silent_reason: 'on_shift',
      }];
    }
    if (/v_location_dashboard_status/i.test(query)) locationMismatchQueriedStatuses = true;
    return [];
  },
  runRpc: async () => null,
  buildHealthPayload: (area, extra) => ({ ok: true, area, ...extra }),
  appVersion: 'test',
  releaseId: 'test',
  contractVersion: 'messaging.v1',
}));

await withServer(locationMismatchApp, async (baseUrl) => {
  const response = await fetch(`${baseUrl}/messaging-api/device-location-status-reminders?device_id=KIOSK_MISMATCH&service_date=${SERVICE_DATE}&limit=2`);
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.data, [], 'Location reminders should fail closed if notification-state employee differs from payload employee');
  assert.equal(payload.meta.notification_state.notifications_silent, true);
  assert.equal(payload.meta.notification_state.silent_reason, 'device_assignment_mismatch');
});
assert.equal(locationMismatchQueriedStatuses, false, 'Mismatched location reminder guard must stop before querying location statuses');
assert.ok(locationMismatchReadCalls.find((sql) => /'30000000-0000-0000-0000-000000000010'::uuid as employee_id/i.test(sql)), 'Mismatch guard should ask notification state for the payload employee id');

const offShiftThreadReadCalls = [];
const offShiftThreadsApp = express();
offShiftThreadsApp.use(express.json());
offShiftThreadsApp.use('/messaging-api', createTestMessagingRouter({
  runReadOnlySql: async (sql) => {
    const query = String(sql || '');
    offShiftThreadReadCalls.push(query);
    if (query.includes("public.device_aliases") && query.includes("TEST_ALIAS")) {
      return [{ canonical_device_id: 'KIOSK_ON', device_id: 'KIOSK_ON', device_active: true }];
    }
    if (/msg_get_user_by_device\('KIOSK_99'\)/i.test(query)) {
      return [{ msg_user_id: '10000000-0000-0000-0000-000000009999', display_name: 'Off Shift Employee', role: 'employee' }];
    }
    if (/msg_get_user_by_device\('KIOSK_ON'\)/i.test(query)) {
      return [{ msg_user_id: '10000000-0000-0000-0000-000000009998', display_name: 'On Shift Employee', role: 'employee' }];
    }
    if (/msg_get_user_by_device\('KIOSK_01'\)/i.test(query)) {
      return [{ msg_user_id: '10000000-0000-0000-0000-000000000002', display_name: 'Ops Manager', role: 'manager' }];
    }
    if (/notification_state/i.test(query)) {
      if (/KIOSK_ON/i.test(query)) {
        return [{
          requested_device_id: 'KIOSK_ON',
          device_id: 'KIOSK_ON',
          role: 'employee',
          employee_id: '30000000-0000-0000-0000-000000000098',
          is_employee_device: true,
          notifications_silent: false,
          silent_reason: 'on_shift',
        }];
      }
      if (/KIOSK_01/i.test(query)) {
        return [{
          requested_device_id: 'KIOSK_01',
          device_id: 'KIOSK_01',
          role: 'manager',
          employee_id: null,
          is_employee_device: false,
          notifications_silent: false,
          silent_reason: 'not_employee_device',
        }];
      }
      return [{
        requested_device_id: 'KIOSK_99',
        device_id: 'KIOSK_99',
        role: 'employee',
        employee_id: '30000000-0000-0000-0000-000000000099',
        is_employee_device: true,
        notifications_silent: true,
        silent_reason: 'scheduled_shift_ended',
      }];
    }
    if (/from public\.msg_threads t/i.test(query)) {
      return [{
        thread_id: '20000000-0000-0000-0000-000000009999',
        updated_at: '2026-06-11T04:00:00Z',
        thread_type: 'group',
        thread_title: 'Custodial Team',
        unread_count: 2,
        last_message_at: '2026-06-11T04:00:00Z',
        last_message_id: '30000000-0000-0000-0000-000000009999',
        last_sender_name: 'Ops Manager',
        last_message_body: 'Test',
        last_message_type: 'text',
        participant_names: 'Custodial Team',
        viewer_can_send: true,
      }];
    }
    return [];
  },
  runRpc: async () => null,
  buildHealthPayload: (area, extra) => ({ ok: true, area, ...extra }),
  appVersion: 'test',
  releaseId: 'test',
  contractVersion: 'messaging.v1',
}));

await withServer(offShiftThreadsApp, async (baseUrl) => {
  const onShiftResponse = await fetch(`${baseUrl}/messaging-api/threads?user_id=10000000-0000-0000-0000-000000009998&device_id=KIOSK_ON`);
  assert.equal(onShiftResponse.status, 200);
  const onShiftPayload = await onShiftResponse.json();
  assert.equal(onShiftPayload.ok, true);
  assert.equal(onShiftPayload.data[0].unread_count, 2, 'On-shift employee devices should preserve unread counts so live phone alerts can work');
  assert.equal(onShiftPayload.meta.notification_state.notifications_silent, false);
  const alias = await fetch(`${baseUrl}/messaging-api/threads?device_id=TEST_ALIAS`);
  assert.equal(alias.status, 200);
  assert.equal((await alias.json()).data[0].unread_count, 2);
  assert.ok(!offShiftThreadReadCalls.some(sql => sql.includes('notification_state') && sql.includes('TEST_ALIAS')));

  const response = await fetch(`${baseUrl}/messaging-api/threads?user_id=10000000-0000-0000-0000-000000009999&device_id=KIOSK_99`);
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.ok, true);
  assert.equal(payload.data.length, 1, 'Off-shift devices should still be able to load their thread list');
  assert.equal(payload.data[0].thread_title, 'Custodial Team');
  assert.equal(payload.data[0].unread_count, 0, 'Off-shift phone notification polling must not expose unread counts that trigger TTS alerts');
  assert.equal(payload.meta.notification_state.notifications_silent, true);
  assert.equal(payload.meta.notification_state.silent_reason, 'scheduled_shift_ended');

  const managerResponse = await fetch(`${baseUrl}/messaging-api/threads?user_id=10000000-0000-0000-0000-000000000002&device_id=KIOSK_01`);
  assert.equal(managerResponse.status, 200);
  const managerPayload = await managerResponse.json();
  assert.equal(managerPayload.ok, true);
  assert.equal(managerPayload.data[0].unread_count, 0, 'Manager/ops overview devices should not expose phone-alert unread counts through the polling thread route');
  assert.equal(managerPayload.meta.notification_state.notifications_silent, true);
  assert.equal(managerPayload.meta.notification_state.silent_reason, 'not_employee_device');
});
assert.ok(offShiftThreadReadCalls.find((sql) => /notification_state/i.test(sql)), 'Thread list should query notification state before returning unread counts to device pollers');
for (const query of [locationNotificationStateSql, offShiftThreadReadCalls.find(sql => /notification_state/i.test(sql))]) {
  assert.doesNotMatch(query, /daily_work_roster|employee_shift_templates/i);
  assert.match(query, /public\.static_weekly_v6_schedule_authority_state\(p\.service_date\)/);
  assert.match(query, /public\.static_weekly_v6_read_roster\(p\.service_date\)/);
  assert.match(query, /r\.employee_id = i\.employee_id/);
  assert.match(query, /r\.projection_id = a\.projection_id/);
  assert.match(query, /r\.publication_id = a\.publication_id/);
  assert.match(query, /r\.version_id = a\.version_id/);
  assert.match(query, /r\.projection_status = 'current'/);
  assert.match(query, /p\.local_now >= \(p\.service_date \+ r\.shift_end\)/);
  assert.match(query, /admin_overtime_override_enabled/);
}


const EMPLOYEE_USER_ID = '10000000-0000-0000-0000-000000000001';
const MANAGER_USER_ID = '10000000-0000-0000-0000-000000000002';
const DIRECT_THREAD_ID = '20000000-0000-4000-8000-000000000001';
const GROUP_THREAD_ID = '20000000-0000-4000-8000-000000000002';
const FOREIGN_DIRECT_THREAD_ID = '20000000-0000-4000-8000-000000000003';
const visibilityReadCalls = [];
let groupMessagePatch = {};
let employeeGroupRpcCall = null;
const visibilityApp = express();
visibilityApp.use(express.json());
visibilityApp.use('/messaging-api', createTestMessagingRouter({
  runReadOnlySql: async (sql) => {
    const query = String(sql || '');
    visibilityReadCalls.push(query);
    if (query.includes("msg_get_user_by_device('KIOSK_04')")) {
      return [{ msg_user_id: EMPLOYEE_USER_ID, display_name: 'Tammy Miller', role: 'employee' }];
    }
    if (query.includes("msg_get_user_by_device('KIOSK_01')")) {
      return [{ msg_user_id: MANAGER_USER_ID, display_name: 'Ops Manager', role: 'manager' }];
    }
    if (query.includes('from public.msg_threads t') && query.includes('and tp.viewer_is_participant = true')) {
      return [{
        thread_id: DIRECT_THREAD_ID,
        updated_at: '2026-06-06T18:00:00Z',
        thread_type: 'direct',
        thread_title: 'Sherita Wilbon',
        unread_count: 1,
        last_message_at: '2026-06-06T18:00:00Z',
        last_message_id: '30000000-0000-0000-0000-000000000001',
        last_sender_name: 'Sherita Wilbon',
        last_message_body: 'Need cover at Aquarium?',
        last_message_type: 'text',
        participant_names: 'Sherita Wilbon, Tammy Miller',
        viewer_can_send: true,
      }, {
        thread_id: GROUP_THREAD_ID,
        updated_at: '2026-06-06T18:01:00Z',
        thread_type: 'group',
        thread_title: 'Custodial Team',
        unread_count: 1,
        last_message_at: '2026-06-06T18:01:00Z',
        last_message_id: '30000000-0000-0000-0000-000000000002',
        last_sender_name: 'Ops Manager',
        last_message_body: 'Broadcast test',
        last_message_type: 'text',
        participant_names: 'Kinnaye Peete, Sherita Wilbon, Tammy Miller',
        viewer_can_send: true,
      }];
    }
    if (query.includes('from public.msg_threads t')) {
      return [{
        thread_id: GROUP_THREAD_ID,
        updated_at: '2026-06-06T18:01:00Z',
        thread_type: 'group',
        thread_title: 'Everyone',
        unread_count: 0,
        last_message_at: '2026-06-06T18:01:00Z',
        last_message_id: '30000000-0000-0000-0000-000000000002',
        last_sender_name: 'Ops Manager',
        last_message_body: 'Broadcast test',
        last_message_type: 'text',
        participant_names: 'Kinnaye Peete, Sherita Wilbon, Tammy Miller',
        viewer_can_send: true,
      }, {
        thread_id: FOREIGN_DIRECT_THREAD_ID,
        updated_at: '2026-06-06T18:02:00Z',
        thread_type: 'direct',
        thread_title: 'Sherita Wilbon, Kinnaye Peete',
        unread_count: 0,
        last_message_at: '2026-06-06T18:02:00Z',
        last_message_id: '30000000-0000-0000-0000-000000000003',
        last_sender_name: 'Sherita Wilbon',
        last_message_body: 'Between Sherita and Kinnaye only',
        last_message_type: 'text',
        participant_names: 'Kinnaye Peete, Sherita Wilbon',
        viewer_can_send: false,
      }];
    }
    if (query.includes('from public.msg_messages m') && query.includes(GROUP_THREAD_ID)) {
      return [{
        is_deleted: false,
        id: '40000000-0000-4000-8000-000000000002',
        thread_id: GROUP_THREAD_ID,
        ...groupMessagePatch,
        sender_user_id: MANAGER_USER_ID,
        sender_display_name: 'Ops Manager',
        message_type: 'text',
        body: 'Broadcast test',
        metadata_json: {},
        sent_at: '2026-06-06T18:01:00Z',
        created_at: '2026-06-06T18:01:00Z',
      }];
    }
    if (query.includes('from public.msg_messages m') && query.includes(FOREIGN_DIRECT_THREAD_ID)) {
      return [{
        is_deleted: false,
        id: '40000000-0000-4000-8000-000000000001',
        thread_id: FOREIGN_DIRECT_THREAD_ID,
        sender_user_id: '50000000-0000-0000-0000-000000000001',
        sender_display_name: 'Sherita Wilbon',
        message_type: 'text',
        body: 'Manager can audit this thread.',
        metadata_json: {},
        sent_at: '2026-06-06T18:02:00Z',
        created_at: '2026-06-06T18:02:00Z',
      }];
    }
    return [];
  },
  runRpc: async (name, args) => {
    if (name === 'msg_create_group_thread_v2') {
      employeeGroupRpcCall = { name, args };
      return { id: GROUP_THREAD_ID, thread_type: 'group', title: args.p_title, client_thread_id: args.p_client_thread_id };
    }
    return null;
  },
  buildHealthPayload: (area, extra) => ({ ok: true, area, ...extra }),
  appVersion: 'test',
  releaseId: 'test',
  contractVersion: 'messaging.v1',
}));

await withServer(visibilityApp, async (baseUrl) => {
  const employeeThreads = await fetch(`${baseUrl}/messaging-api/threads?user_id=${EMPLOYEE_USER_ID}&device_id=KIOSK_04`).then((r) => r.json());
  assert.equal(employeeThreads.ok, true);
  assert.equal(employeeThreads.data.length, 2, 'Employee devices should receive every thread they actually participate in, including group chats');
  assert.equal(employeeThreads.data[0].thread_type, 'direct');
  assert.equal(employeeThreads.data[0].thread_title, 'Sherita Wilbon');
  assert.equal(employeeThreads.data[1].thread_type, 'group');
  assert.equal(employeeThreads.data[1].thread_title, 'Custodial Team');

  const employeeGroupMessages = await fetch(`${baseUrl}/messaging-api/thread/${GROUP_THREAD_ID}/messages?user_id=${EMPLOYEE_USER_ID}&device_id=KIOSK_04&limit=50`).then((r) => r.json());
  assert.equal(employeeGroupMessages.ok, true);
  assert.equal(employeeGroupMessages.data.length, 1, 'Employee participants should be able to open their group thread messages');

  assert.equal(employeeGroupMessages.data[0].is_deleted, false);
  for (const patch of [{is_deleted: undefined}, {is_deleted: true}, {id: 'not-a-message-id'}]) {
    groupMessagePatch = patch;
    const rejected = await fetch(`${baseUrl}/messaging-api/thread/${GROUP_THREAD_ID}/messages?user_id=${EMPLOYEE_USER_ID}&device_id=KIOSK_04&limit=50`);
    assert.equal(rejected.status, 503, "An unverified message must fail the whole page");
    assert.doesNotMatch(await rejected.text(), /Broadcast test/);
  }
  groupMessagePatch = {};

  const managerThreads = await fetch(`${baseUrl}/messaging-api/threads?user_id=${MANAGER_USER_ID}&device_id=KIOSK_01`).then((r) => r.json());
  assert.equal(managerThreads.ok, true);
  assert.equal(managerThreads.data.length, 2, 'Manager overview devices should receive all visible threads');
  assert.equal(managerThreads.data[1].viewer_can_send, false, 'Foreign manager-audit threads must be read-only');

  const foreignMessages = await fetch(`${baseUrl}/messaging-api/thread/${FOREIGN_DIRECT_THREAD_ID}/messages?user_id=${MANAGER_USER_ID}&device_id=KIOSK_01&limit=50`).then((r) => r.json());
  assert.equal(foreignMessages.ok, true);
  assert.equal(foreignMessages.data.length, 1, 'Manager overview devices should be able to inspect foreign threads');

  const employeeGroup = await fetch(`${baseUrl}/messaging-api/thread/group`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      created_by_user_id: EMPLOYEE_USER_ID,
      device_id: 'KIOSK_04',
      title: 'Everyone',
      member_user_ids: ['50000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000002'],
      client_thread_id: 'thread:employee-group-regression',
    }),
  });
  assert.equal(employeeGroup.status, 200, 'Employee devices may create authorized multi-person group threads');
});

assert.equal(employeeGroupRpcCall?.args?.p_created_by_user_id, EMPLOYEE_USER_ID, 'Employee group creator is derived from the authenticated device');
assert.deepEqual(employeeGroupRpcCall?.args?.p_member_user_ids, ['50000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000002']);
assert.equal(employeeGroupRpcCall?.args?.p_client_thread_id, 'thread:employee-group-regression');
const employeeThreadSql = visibilityReadCalls.find((sql) => sql.includes('from public.msg_threads t') && sql.includes('and tp.viewer_is_participant = true'));
assert.ok(employeeThreadSql, 'Employee thread list should stay participant-scoped at the API layer');
assert.doesNotMatch(employeeThreadSql, /t\.thread_type in \('direct', 'bot'\)/, 'Employee thread list must not hide participant group threads anymore');
const managerThreadSql = visibilityReadCalls.find((sql) => sql.includes('from public.msg_threads t') && !sql.includes('and tp.viewer_is_participant = true'));
assert.ok(managerThreadSql, 'Manager overview thread list should be allowed to inspect all threads');
const employeeGroupMessageSql = visibilityReadCalls.find((sql) => sql.includes(GROUP_THREAD_ID) && sql.includes('from public.msg_messages m'));
assert.ok(employeeGroupMessageSql, 'Employee participant group-message fetch should use the shared participant visibility query');
assert.doesNotMatch(employeeGroupMessageSql, /t\.thread_type in \('direct', 'bot'\)/, 'Employee participant message fetch must not hide group threads anymore');
const managerMessageSql = visibilityReadCalls.find((sql) => sql.includes(FOREIGN_DIRECT_THREAD_ID) && sql.includes('from public.msg_messages m'));
assert.ok(managerMessageSql, 'Manager overview message fetch should use the raw thread message visibility query');

let deleteThreadRpcCall = null;
const deleteThreadApp = express();
deleteThreadApp.use(express.json());
deleteThreadApp.use('/messaging-api', createTestMessagingRouter({
  runReadOnlySql: async (sql) => {
    const query = String(sql || '');
    if (/msg_get_user_by_device\('KIOSK_04'\)/i.test(query)) {
      return [{ msg_user_id: EMPLOYEE_USER_ID, display_name: 'Tammy Miller', role: 'employee' }];
    }
    if (/from public\.msg_thread_participants/i.test(query)) {
      return [{ '?column?': 1 }];
    }
    if (/from public\.msg_threads t/i.test(query) && query.includes(DIRECT_THREAD_ID)) {
      return [{ id: DIRECT_THREAD_ID, thread_type: 'direct', title: null, system_key: null, is_active: true, has_memphis_bot: false }];
    }
    return [];
  },
  runRpc: async (name, params) => {
    if (name === 'msg_delete_thread') {
      deleteThreadRpcCall = { name, params };
      return {
        ok: true,
        deleted: true,
        deletion_scope: 'user',
        thread_id: DIRECT_THREAD_ID,
        operation_id: '00000000-0000-4000-8000-000000000099',
        deleted_at: '2026-07-18T18:00:00.000Z',
        deleted_through: '2026-07-18T18:00:00.000Z',
        memphis_generation_ended: false,
      };
    }
    return null;
  },
  buildHealthPayload: (area, extra) => ({ ok: true, area, ...extra }),
  appVersion: 'test',
  releaseId: 'test',
  contractVersion: 'messaging.v1',
}));

await withServer(deleteThreadApp, async (baseUrl) => {
  const response = await fetch(`${baseUrl}/messaging-api/thread/${DIRECT_THREAD_ID}/delete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      device_id: 'KIOSK_04',
      user_id: EMPLOYEE_USER_ID,
      operation_id: '00000000-0000-4000-8000-000000000099',
    }),
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.ok, true);
  assert.equal(payload.data.deleted, true);
  assert.equal(payload.data.deletion_scope, 'user');
  assert.equal(payload.meta.deletion, 'current_user_only');
  assert.equal(payload.meta.authoritative, true);
  assert.equal(payload.meta.old_history_restores, false);
});

const acceptedDeleteRpc = deleteThreadRpcCall;
await withServer(deleteThreadApp, async (baseUrl) => {
  const response = await fetch(`${baseUrl}/messaging-api/thread/${DIRECT_THREAD_ID}/delete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      device_id: 'KIOSK_04',
      user_id: '10000000-0000-4000-8000-000000000777',
      operation_id: '00000000-0000-4000-8000-000000000100',
    }),
  });
  assert.equal(response.status, 403, 'A claimed deletion user must match the resolved device viewer');
  assert.deepEqual(await response.json(), {
    ok: false,
    error: 'Deletion user ID must match the authenticated viewer.',
  });
});
assert.equal(deleteThreadRpcCall, acceptedDeleteRpc, 'A mismatched deletion claim must not reach the delete RPC');

assert.deepEqual(deleteThreadRpcCall, {
  name: 'msg_delete_thread',
  params: {
    p_thread_id: DIRECT_THREAD_ID,
    p_request_user_id: EMPLOYEE_USER_ID,
    p_operation_id: '00000000-0000-4000-8000-000000000099',
  },
}, 'Conversation removal must be user-scoped, authoritative, and use a stable operation id');

const adminAuditReadCalls = [];
const adminAuditRpcCalls = [];
const adminAuditApp = express();
adminAuditApp.use(express.json());
adminAuditApp.use('/messaging-api', createTestMessagingRouter({
  runReadOnlySql: async (sql) => {
    const query = String(sql || '');
    adminAuditReadCalls.push(query);
    if (/v_admin_health_snapshot/i.test(query)) return [{ snapshot_at: '2026-07-01T15:00:00Z', open_ticket_count: 2, overdue_locations: 1, due_soon_locations: 3, in_progress_locations: 4 }];
    if (/current_attendance_state/i.test(query)) return [{ attendance: 1234, source: 'test', updated_at: '2026-07-01T15:00:00Z', age_minutes: 12 }];
    if (/active_device_count/i.test(query)) return [{ active_device_count: 10, missing_messenger_assignment_count: 0, inactive_or_missing_user_count: 0, employee_mismatch_count: 1, stale_seen_count: 2 }];
    if (/as issue/i.test(query) && /public\.devices/i.test(query)) return [{ device_id: 'KIOSK_05', device_employee_name: 'Daniel', msg_display_name: 'Someone Else', issue: 'employee_mismatch' }];
    if (/total_message_count/i.test(query)) return [{ total_message_count: 2200, older_than_90d_count: 1300, deleted_message_count: 0, oldest_message_at: '2026-01-01T00:00:00Z', newest_message_at: '2026-07-01T15:00:00Z' }];
    if (/run_count_14d/i.test(query)) return [{ run_count_14d: 8, error_run_count: 0, hard_violation_run_count: 0, open_required_run_count: 1 }];
    if (/from public\.schedule_generation_runs/i.test(query)) return [{ service_date: '2026-07-01', status: 'published', hard_violation_count: 0, open_required_count: 1, updated_at: '2026-07-01T14:00:00Z' }];
    if (/v_location_dashboard_status/i.test(query)) return [{ location_code: 'AQU', location_name: 'Aquarium', status_code: 'overdue', status_color: 'red', open_ticket_count: 2, open_session_status: 'none' }];
    if (/v_memphis_open_segments/i.test(query)) return [{ service_date: '2026-07-01', group_code: 'TETON', group_name: 'Teton', coverage_start: '12:00', coverage_end: '15:00', reason_open: 'absence' }];
    return [];
  },
  runRpc: async (name, params) => {
    adminAuditRpcCalls.push({ name, params });
    return null;
  },
  buildHealthPayload: (area, extra) => ({ ok: true, area, ...extra }),
  appVersion: 'test',
  releaseId: 'test',
  contractVersion: 'messaging.v1',
}));

await withServer(adminAuditApp, async (baseUrl) => {
  for (const path of ['runtime', 'diagnose', 'audit', 'run']) {
    const response = await fetch(`${baseUrl}/messaging-api/memphis/admin/${path}`, {
      method: path === 'runtime' ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer retired-gemini-token' },
      body: path === 'runtime' ? undefined : JSON.stringify({ body: 'retired route probe', device_id: 'OPS_DEVICE' }),
    });
    assert.equal(response.status, 410, `Legacy Gemini admin ${path} route must be retired`);
    const payload = await response.json();
    assert.match(payload.error, /retired/i);
  }
});

assert.equal(adminAuditRpcCalls.length, 0, 'Retired Gemini routes must not call write-capable RPC helpers');
assert.equal(adminAuditReadCalls.length, 0, 'Retired Gemini routes must not query operational data');

console.log(JSON.stringify({ ok: true, route_cases: routeCases.length, reply_cases: replyCases.length, false_location_code_cases: falseLocationCodeCases.length, device_event_reminder_contract: true, off_shift_notification_guard_contract: true, off_shift_location_notification_guard_contract: true, location_identity_mismatch_guard_contract: true, device_location_status_reminder_contract: true, thread_visibility_contract: true, retired_gemini_admin_routes: true }, null, 2));
}
