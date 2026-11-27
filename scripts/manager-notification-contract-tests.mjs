import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFile } from "node:fs/promises";
import express from "express";
import {createOpsManagerSession} from "../src/auth/shared-access-auth.js";
import { createPushRuntime, installManagerNotificationRoutes, managerDeliveryAttention } from "../src/manager-notifications.js";

const root = new URL("../", import.meta.url);
const [moduleSource, migration, closureMigration, boundaryMigration, u4Migration, indexSource] = await Promise.all([
  readFile(new URL("src/manager-notifications.js", root), "utf8"),
  readFile(new URL("supabase/migrations/20260721203000_manager_mobile_notifications.sql", root), "utf8"),
  readFile(new URL("supabase/migrations/20260813050000_offline_snapshot_operational_truth_closure.sql", root), "utf8"),
  readFile(new URL("supabase/migrations/20260813141806_custodial_operational_boundary_closure.sql", root), "utf8"),
  readFile(new URL("supabase/migrations/20260813210000_custodial_u4_ops_closure.sql", root), "utf8"),
  readFile(new URL("src/index.js", root), "utf8"),
]);

for (const route of [
  "/manager-notifications-api/preferences",
  "/manager-notifications-api/register",
  "/manager-notifications-api/test",
  "/manager-notifications-api/client-config/:platform",
]) assert.ok(moduleSource.includes(route), `missing manager notification route ${route}`);

assert.match(moduleSource, /FIREBASE_SERVICE_ACCOUNT_JSON/);
assert.match(moduleSource, /fcm\.googleapis\.com\/v1\/projects/);
assert.match(moduleSource, /firebase\.googleapis\.com\/v1beta1/);
assert.match(moduleSource, /firebase\.readonly/);
assert.match(moduleSource, /configFileContents/);
assert.match(moduleSource, /google-services\.json/);
assert.match(moduleSource, /GoogleService-Info\.plist/);
assert.match(moduleSource, /notificationActionPerformed|data_json/);
assert.match(moduleSource, /makeOpsAccessMiddleware/);
assert.doesNotMatch(moduleSource, /employee-hub|KIOSK_\d|device credential/i, "manager notification runtime must not target employee kiosk devices");
assert.match(indexSource, /installManagerNotificationRoutes\(app/);

assert.match(migration, /messages_enabled boolean not null default true/);
assert.match(migration, /event_reminders_enabled boolean not null default false/);
assert.match(migration, /due_soon_enabled boolean not null default false/);
assert.match(migration, /overdue_enabled boolean not null default false/);
assert.match(migration, /event_reminder_weekdays smallint\[\]/);
assert.match(migration, /event_reminder_time time without time zone/);
assert.match(migration, /ops_manager_enqueue_message_push/);
assert.match(migration, /ops_manager_enqueue_scheduled_notifications/);
assert.match(migration, /ops_manager_claim_notification_jobs/);
assert.match(migration, /employee kiosk devices are not eligible/);
assert.match(closureMigration, /ops_manager_notification_job_is_current/);
assert.match(closureMigration, /custodial_ops_manager_notification_binding_is_current/);
assert.match(closureMigration, /p_push_device_id uuid,p_credential_id uuid,p_manager_id uuid,p_fcm_token_sha256 text/);
assert.match(closureMigration, /encode\(extensions\.digest\(convert_to\(pd\.fcm_token,'UTF8'\),'sha256'\),'hex'\)=p_fcm_token_sha256/);
assert.match(boundaryMigration, /ops_manager_enqueue_scheduled_notifications\(timestamp with time zone\)/);
assert.match(boundaryMigration, /v_local_date date:=public\.sch_service_date\(p_now\)/);
assert.match(boundaryMigration, /extract\(dow from v_local_date\)/);
assert.match(moduleSource, /beforeSend:\s*async[\s\S]*ops_manager_prepare_notification_dispatch/);
assert.match(u4Migration, /dispatch_lease_token uuid/);
assert.match(u4Migration, /ops_manager_prepare_notification_dispatch/);
assert.match(u4Migration, /provider delivery outcome unknown after manager notification worker interruption/);
assert.match(u4Migration, /q\.dispatch_started_at is null and q\.attempts<q\.max_attempts/);
assert.match(moduleSource, /p_push_device_id:\s*pushDeviceId/);
assert.match(moduleSource, /p_fcm_token_sha256:\s*fcmTokenSha256/);
assert.match(moduleSource, /ops_manager_push_devices"\)\.update\(\{ last_seen_at:[\s\S]*\.eq\("push_device_id", pushDeviceId\)\.eq\("fcm_token", fcmToken\)/);
assert.match(moduleSource, /ops_manager_notification_queue"\)[\s\S]*\.eq\("manager_id", identity\.managerId\)\.eq\("credential_id", identity\.credentialId\)\.eq\("status", "failed"\)/,
  "manager delivery failures must be read through the authenticated manager and current installation identity");
assert.doesNotMatch(moduleSource, /delivery_attention:[\s\S]{0,300}last_error/,
  "manager delivery attention must not expose raw provider errors as human guidance");

assert.deepEqual(managerDeliveryAttention([], 0), {
  attention_required: false,
  failed_count: 0,
  latest_failed_at: null,
  notification_types: [],
  message: null,
  action: null,
});
const deliveryAttention = managerDeliveryAttention([
  { notification_type: "message", created_at: "2026-08-02T23:55:25Z", updated_at: "2026-08-03T00:11:18Z" },
  { notification_type: "event_digest", created_at: "2026-07-22T13:00:03Z", updated_at: "2026-07-22T13:15:49Z" },
], 6);
assert.equal(deliveryAttention.attention_required, true);
assert.equal(deliveryAttention.failed_count, 6);
assert.equal(deliveryAttention.latest_failed_at, "2026-08-03T00:11:18Z");
assert.deepEqual(deliveryAttention.notification_types, ["event_digest", "message"]);
assert.match(deliveryAttention.message, /6 manager notifications could not be delivered/i);
assert.match(deliveryAttention.message, /related information is still available/i);
assert.match(deliveryAttention.action, /Refresh this phone's notification connection.*send a test/i);
const resolvedDeliveryAttention = managerDeliveryAttention([
  { notification_type: "message", updated_at: "2026-08-03T00:11:18Z" },
], 1, {
  enabled: true,
  revoked_at: null,
  last_registered_at: "2026-08-04T00:00:00Z",
});
assert.equal(resolvedDeliveryAttention.attention_required, false,
  "a newer active registration resolves the banner without erasing terminal delivery evidence");
assert.equal(resolvedDeliveryAttention.failed_count, 1);
assert.equal(resolvedDeliveryAttention.message, null);
assert.equal(resolvedDeliveryAttention.action, null);

const diagnosticEnv={NODE_ENV:'test',OPS_MANAGER_AUTH_REQUIRED:'true',OPS_MANAGER_SESSION_SECRET:'synthetic-notification-diagnostics-at-least32'};
const diagnosticManager={manager_id:'10000000-0000-4000-8000-000000000099',display_name:'Synthetic diagnostics manager',roles:['OPS_MANAGER'],system_key:'synthetic_diagnostics',is_system_principal:false,active:true,revoked_at:null};
const diagnosticRow={credential_id:'20000000-0000-4000-8000-000000000099',device_id:'synthetic-diagnostics-browser',manager_id:diagnosticManager.manager_id,manager:diagnosticManager,created_at:new Date().toISOString(),expires_at:new Date(Date.now()+3600000).toISOString(),max_access_level:'full_access',revoked_at:null};
const diagnosticStore={find:async id=>id===diagnosticRow.credential_id?diagnosticRow:null};
const diagnosticToken=createOpsManagerSession({credentialId:diagnosticRow.credential_id,deviceId:diagnosticRow.device_id,manager:diagnosticManager,accessLevel:'full_access',env:diagnosticEnv}).token;
const diagnosticHeaders={authorization:'Bearer '+diagnosticToken};
const app = express();
installManagerNotificationRoutes(app, { env: diagnosticEnv, trustedDeviceStore:diagnosticStore });
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
try {
  const anonymous = await fetch(`http://127.0.0.1:${server.address().port}/manager-notifications-api/health`);
  assert.equal(anonymous.status,401);assert.equal((await anonymous.json()).project_id,undefined);
  const response = await fetch(`http://127.0.0.1:${server.address().port}/manager-notifications-api/health`,{headers:diagnosticHeaders});
  const payload = await response.json();
  assert.equal(response.status, 503);
  assert.equal(payload.manager_only, true);
  assert.equal(payload.employee_kiosk_notifications, false);
  assert.equal(payload.defaults.messages_enabled, true);
  assert.equal(payload.defaults.event_reminders_enabled, false);
  assert.equal(payload.defaults.due_soon_enabled, false);
  assert.equal(payload.defaults.overdue_enabled, false);
  assert.equal(payload.client_config_artifacts, null);
} finally {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const androidConfig = {
  project_info: { project_number: "123456789", project_id: "memphis-zoo-custodial-program" },
  client: [{ client_info: { mobilesdk_app_id: "1:123456789:android:test", android_client_info: { package_name: "org.memphiszoo.ops" } }, api_key: [{ current_key: "test-firebase-client-key" }] }],
  configuration_version: "1",
};
const custodialAndroidConfig = {
  project_info: { project_number: "123456789", project_id: "memphis-zoo-custodial-program" },
  client: [{ client_info: { mobilesdk_app_id: "1:123456789:android:custodial", android_client_info: { package_name: "org.memphiszoo.custodial" } }, api_key: [{ current_key: "test-firebase-client-key" }] }],
  configuration_version: "1",
};
const iosConfig = `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>GOOGLE_APP_ID</key><string>1:123456789:ios:test</string><key>BUNDLE_ID</key><string>org.memphiszoo.ops</string><key>PROJECT_ID</key><string>memphis-zoo-custodial-program</string></dict></plist>`;
const originalFetch = globalThis.fetch;
const calls = [];
let oauthDelayMs = 0;
let oauthCompleted = false;
let fcmResponseMode = "accepted";
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  if (/^https?:\/\/127\.0\.0\.1/.test(url)) return originalFetch(input, init);
  calls.push({ url, method: String(init.method || "GET"), authorization: String(init.headers?.Authorization || init.headers?.authorization || ""), body: String(init.body || "") });
  if (url === "https://oauth2.googleapis.com/token") {
    if (oauthDelayMs) await new Promise((resolve) => setTimeout(resolve, oauthDelayMs));
    oauthCompleted = true;
    return new Response(JSON.stringify({ access_token: "test-firebase-oauth-token", expires_in: 3600 }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (url.endsWith("/projects/memphis-zoo-custodial-program/androidApps?pageSize=100")) {
    return new Response(JSON.stringify({ apps: [
      { name: "projects/memphis-zoo-custodial-program/androidApps/1:123456789:android:test", appId: "1:123456789:android:test", packageName: "org.memphiszoo.ops", state: "ACTIVE" },
      { name: "projects/memphis-zoo-custodial-program/androidApps/1:123456789:android:custodial", appId: "1:123456789:android:custodial", packageName: "org.memphiszoo.custodial", state: "ACTIVE" },
    ] }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (url.endsWith("/projects/memphis-zoo-custodial-program/androidApps/1:123456789:android:test/config")) {
    return new Response(JSON.stringify({ configFilename: "google-services.json", configFileContents: Buffer.from(JSON.stringify(androidConfig)).toString("base64") }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (url.endsWith("/projects/memphis-zoo-custodial-program/androidApps/1:123456789:android:custodial/config")) {
    return new Response(JSON.stringify({ configFilename: "google-services.json", configFileContents: Buffer.from(JSON.stringify(custodialAndroidConfig)).toString("base64") }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (url.endsWith("/projects/memphis-zoo-custodial-program/iosApps?pageSize=100")) {
    return new Response(JSON.stringify({ apps: [{ name: "projects/memphis-zoo-custodial-program/iosApps/1:123456789:ios:test", appId: "1:123456789:ios:test", bundleId: "org.memphiszoo.ops", state: "ACTIVE" }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (url.endsWith("/projects/memphis-zoo-custodial-program/iosApps/1:123456789:ios:test/config")) {
    return new Response(JSON.stringify({ configFilename: "GoogleService-Info.plist", configFileContents: Buffer.from(iosConfig).toString("base64") }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (url.endsWith("/v1/projects/memphis-zoo-custodial-program/messages:send")) {
    if (fcmResponseMode === "transport-error") {
      throw new Error("Simulated transport loss after dispatch began");
    }
    if (fcmResponseMode === "ambiguous-200") {
      return new Response("{truncated", { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (fcmResponseMode === "rejected-400") {
      return new Response(JSON.stringify({ error: { status: "INVALID_ARGUMENT", message: "Rejected test token" } }), { status: 400, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({ name: "projects/memphis-zoo-custodial-program/messages/test-provider-id" }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  return new Response(JSON.stringify({ error: { message: `Unexpected test URL: ${url}` } }), { status: 500, headers: { "Content-Type": "application/json" } });
};

const configuredApp = express();
installManagerNotificationRoutes(configuredApp, {
  trustedDeviceStore: diagnosticStore,
  env: {
    ...diagnosticEnv,
    FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
      type: "service_account",
      project_id: "memphis-zoo-custodial-program",
      client_email: "firebase-adminsdk-test@memphis-zoo-custodial-program.iam.gserviceaccount.com",
      private_key: privateKey,
    }),
  },
});
const configuredServer = configuredApp.listen(0, "127.0.0.1");
await new Promise((resolve) => configuredServer.once("listening", resolve));
try {
  const base = `http://127.0.0.1:${configuredServer.address().port}`;
  const healthResponse = await originalFetch(`${base}/manager-notifications-api/health`,{headers:diagnosticHeaders});
  const health = await healthResponse.json();
  assert.equal(health.provider_configured, true);
  assert.equal(health.project_id, "memphis-zoo-custodial-program");
  assert.equal(health.client_config_artifacts.android, "/manager-notifications-api/client-config/android");
  assert.equal(health.client_config_artifacts.ios, "/manager-notifications-api/client-config/ios");

  const androidResponse = await originalFetch(`${base}/manager-notifications-api/client-config/android`);
  assert.equal(androidResponse.status, 200);
  assert.match(androidResponse.headers.get("content-disposition") || "", /google-services\.json/);
  assert.deepEqual(await androidResponse.json(), androidConfig);

  const custodialAndroidResponse = await originalFetch(`${base}/manager-notifications-api/client-config/android?app_identifier=org.memphiszoo.custodial`);
  assert.equal(custodialAndroidResponse.status, 200);
  assert.deepEqual(await custodialAndroidResponse.json(), custodialAndroidConfig);

  const rejectedAndroidResponse = await originalFetch(`${base}/manager-notifications-api/client-config/android?app_identifier=org.example.unapproved`);
  assert.equal(rejectedAndroidResponse.status, 400);

  const androidMetadataResponse = await originalFetch(`${base}/manager-notifications-api/client-config/android?format=json`);
  const androidMetadata = await androidMetadataResponse.json();
  assert.equal(androidMetadata.ok, true);
  assert.equal(androidMetadata.data.package_or_bundle, "org.memphiszoo.ops");
  assert.equal(androidMetadata.data.app_id, "1:123456789:android:test");
  assert.ok(Buffer.from(androidMetadata.data.contents_base64, "base64").toString("utf8").includes("org.memphiszoo.ops"));
  assert.equal(JSON.stringify(androidMetadata).includes("private_key"), false);
  assert.equal(JSON.stringify(androidMetadata).includes("client_email"), false);

  const iosResponse = await originalFetch(`${base}/manager-notifications-api/client-config/ios`);
  assert.equal(iosResponse.status, 200);
  assert.match(iosResponse.headers.get("content-disposition") || "", /GoogleService-Info\.plist/);
  assert.equal(await iosResponse.text(), iosConfig);
  assert.ok(calls.some((call) => call.url.includes("firebase.googleapis.com/v1beta1/projects/memphis-zoo-custodial-program/androidApps")));
  assert.ok(calls.some((call) => call.authorization === "Bearer test-firebase-oauth-token"));

  const pushRuntime = createPushRuntime({
    db: {},
    env: {
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        type: "service_account",
        project_id: "memphis-zoo-custodial-program",
        client_email: "firebase-adminsdk-test@memphis-zoo-custodial-program.iam.gserviceaccount.com",
        private_key: privateKey,
      }),
    },
  });
  await pushRuntime.send({ title: "Event", body: "Event body", data_json: { notification_type: "event" } }, { fcm_token: "test-fcm-token" }, { channelId: "employee-events" });
  await pushRuntime.send({ title: "Message", body: "Message body", data_json: { notification_type: "message" } }, { fcm_token: "test-fcm-token" }, { channelId: "employee-messages" });
  fcmResponseMode = "ambiguous-200";
  await assert.rejects(
    () => pushRuntime.send({ title: "Ambiguous", body: "Do not retry", data_json: {} }, { fcm_token: "test-fcm-token" }),
    (error) => error?.deliveryNotAccepted === false && error?.permanent !== true,
    "an unreadable HTTP 200 is an ambiguous provider outcome, not a proven rejection",
  );
  fcmResponseMode = "transport-error";
  await assert.rejects(
    () => pushRuntime.send({ title: "Transport loss", body: "Do not retry", data_json: {} }, { fcm_token: "test-fcm-token" }),
    (error) => error?.deliveryNotAccepted === false && error?.permanent !== true,
    "transport loss after dispatch begins is an ambiguous provider outcome, not a proven rejection",
  );
  fcmResponseMode = "rejected-400";
  await assert.rejects(
    () => pushRuntime.send({ title: "Rejected", body: "May retry", data_json: {} }, { fcm_token: "test-fcm-token" }),
    (error) => error?.deliveryNotAccepted === true && error?.permanent === true,
    "an explicit FCM rejection may release the prepared dispatch marker",
  );
  const ambiguousQueue = {
    status: "pending",
    providerCallsBefore: calls.filter((call) => call.url.endsWith("/messages:send")).length,
    prepareArgs: [],
    finishArgs: [],
  };
  const ambiguousJob = {
    queue_id: "00000000-0000-4000-8000-000000000101",
    lease_token: "00000000-0000-4000-8000-000000000102",
    credential_id: "00000000-0000-4000-8000-000000000103",
    manager_id: "00000000-0000-4000-8000-000000000104",
    notification_type: "test",
    title: "Ambiguous manager push",
    body: "Must not be sent twice",
    data_json: {},
  };
  const ambiguousPushDevice = {
    push_device_id: "00000000-0000-4000-8000-000000000105",
    credential_id: ambiguousJob.credential_id,
    manager_id: ambiguousJob.manager_id,
    fcm_token: "ambiguous-manager-fcm-token",
    platform: "android",
    enabled: true,
    revoked_at: null,
  };
  const resolvedQuery = () => {
    const query = {
      eq: () => query,
      is: () => query,
      then: (resolve, reject) => Promise.resolve({ data: null, error: null }).then(resolve, reject),
    };
    return query;
  };
  const ambiguousDb = {
    async rpc(name, args) {
      if (name === "ops_manager_enqueue_scheduled_notifications") return { data: null, error: null };
      if (name === "ops_manager_claim_notification_jobs") {
        if (ambiguousQueue.status !== "pending") return { data: [], error: null };
        ambiguousQueue.status = "leased";
        return { data: [ambiguousJob], error: null };
      }
      if (name === "ops_manager_prepare_notification_dispatch") {
        ambiguousQueue.prepareArgs.push(args);
        return { data: true, error: null };
      }
      if (name === "ops_manager_finish_notification_job") {
        ambiguousQueue.finishArgs.push(args);
        assert.equal(args.p_delivery_outcome_unknown, true);
        assert.equal(args.p_succeeded, false);
        ambiguousQueue.status = "failed";
        return { data: { status: "failed" }, error: null };
      }
      throw new Error(`Unexpected manager sweep RPC: ${name}`);
    },
    from(table) {
      assert.equal(table, "ops_manager_push_devices");
      return {
        select() {
          const query = {
            eq: () => query,
            is: () => query,
            maybeSingle: async () => ({ data: ambiguousPushDevice, error: null }),
          };
          return query;
        },
        update: resolvedQuery,
      };
    },
  };
  const ambiguousSweepRuntime = createPushRuntime({
    db: ambiguousDb,
    env: {
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        type: "service_account",
        project_id: "memphis-zoo-custodial-program",
        client_email: "firebase-adminsdk-ambiguous@memphis-zoo-custodial-program.iam.gserviceaccount.com",
        private_key: privateKey,
      }),
    },
  });
  fcmResponseMode = "ambiguous-200";
  const firstAmbiguousSweep = await ambiguousSweepRuntime.sweep();
  const secondAmbiguousSweep = await ambiguousSweepRuntime.sweep();
  assert.equal(firstAmbiguousSweep.claimed, 1);
  assert.equal(firstAmbiguousSweep.results[0].delivery_outcome_unknown, true);
  assert.equal(secondAmbiguousSweep.claimed, 0);
  assert.equal(ambiguousQueue.status, "failed");
  assert.equal(ambiguousQueue.prepareArgs.length, 1);
  assert.equal(ambiguousQueue.finishArgs.length, 1);
  assert.equal(calls.filter((call) => call.url.endsWith("/messages:send")).length, ambiguousQueue.providerCallsBefore + 1,
    "an ambiguous manager provider outcome must produce one provider call across repeated sweeps");
  fcmResponseMode = "accepted";
  await assert.rejects(() => pushRuntime.send({
    notification_type: "event_digest", title: "Expired event", body: "Must not send",
    data_json: { next_event_starts_at: new Date(Date.now() - 1000).toISOString() },
  }, { fcm_token: "test-fcm-token" }), /no longer upcoming/i);
  const beforeCrossingSend = calls.filter((call) => call.url.endsWith("/messages:send")).length;
  oauthDelayMs = 80;
  const crossingRuntime = createPushRuntime({
    db: {},
    env: {
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        type: "service_account",
        project_id: "memphis-zoo-custodial-program",
        client_email: "firebase-adminsdk-crossing@memphis-zoo-custodial-program.iam.gserviceaccount.com",
        private_key: privateKey,
      }),
    },
  });
  await assert.rejects(() => crossingRuntime.send({
    notification_type: "event_digest", title: "Crossing event", body: "Must not send",
    data_json: { next_event_starts_at: new Date(Date.now() + 30).toISOString() },
  }, { fcm_token: "test-fcm-token" }), /no longer upcoming/i);
  oauthDelayMs = 0;
  assert.equal(calls.filter((call) => call.url.endsWith("/messages:send")).length, beforeCrossingSend);
  oauthDelayMs = 40;
  oauthCompleted = false;
  let canonicalChecks = 0;
  const canonicalRuntime = createPushRuntime({
    db: {},
    env: {
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        type: "service_account",
        project_id: "memphis-zoo-custodial-program",
        client_email: "firebase-adminsdk-canonical@memphis-zoo-custodial-program.iam.gserviceaccount.com",
        private_key: privateKey,
      }),
    },
  });
  await assert.rejects(() => canonicalRuntime.send({
    notification_type: "event_digest", title: "Cancelled event", body: "Must not send",
    data_json: { next_event_starts_at: new Date(Date.now() + 60_000).toISOString() },
  }, { fcm_token: "test-fcm-token" }, {
    beforeSend: async () => {
      canonicalChecks += 1;
      assert.equal(oauthCompleted, true, "canonical validation must run after provider authentication");
      return false;
    },
  }), /no longer current/i);
  oauthDelayMs = 0;
  assert.equal(canonicalChecks, 1);
  assert.equal(calls.filter((call) => call.url.endsWith("/messages:send")).length, beforeCrossingSend);
  const sentPushes = calls.filter((call) => call.url.endsWith("/messages:send")).map((call) => JSON.parse(call.body));
  const collapseKeys = new Set(sentPushes.map((push) => push.message.android.collapse_key));
  assert.equal(collapseKeys.has("memphis-employee-events"), true);
  assert.equal(collapseKeys.has("memphis-employee-messages"), true);
} finally {
  globalThis.fetch = originalFetch;
  await new Promise((resolve, reject) => configuredServer.close((error) => error ? reject(error) : resolve()));
}

console.log("MANAGER_NOTIFICATION_CONTRACT_PASS");

// Actual notification settings HTTP privilege and GET purity regression.
{
const env={NODE_ENV:'test',OPS_MANAGER_AUTH_REQUIRED:'true',OPS_MANAGER_SESSION_SECRET:'synthetic-notification-privilege-boundary-at-least32'};
const prior=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);
const manager={manager_id:'10000000-0000-4000-8000-000000000001',display_name:'Synthetic manager',roles:['OPS_MANAGER'],system_key:'eric_custodial_manager',is_system_principal:false,active:true,revoked_at:null};
const row={credential_id:'20000000-0000-4000-8000-000000000001',device_id:'synthetic-notification-browser',manager_id:manager.manager_id,manager,created_at:new Date().toISOString(),expires_at:new Date(Date.now()+3600000).toISOString(),max_access_level:'full_access',revoked_at:null};
let preferences=null,push=null,queues=0,originalQueue=null,readStatus=null,providerId=null;const writes=[],queries=[],rpcCalls=[];
const db={from(table){const q={op:'select',value:null,filters:[],select(){return this;},eq(k,v){this.filters.push([k,v]);return this;},neq(){return this;},is(){return this;},order(){return this;},limit(){return this;},insert(v){this.op='insert';this.value=v;return this;},update(v){this.op='update';this.value=v;return this;},upsert(v){this.op='upsert';this.value=v;return this;},async done(){queries.push({table,op:this.op});if(this.op!=='select')writes.push({table,op:this.op});let data=null;
 if(table==='ops_manager_trusted_devices')data=row;
 else if(table==='ops_manager_managers')data=manager;
 else if(table==='ops_manager_notification_preferences'){if(this.op==='insert')preferences={...this.value};if(this.op==='update')preferences={...preferences,...this.value};data=preferences;}
 else if(table==='ops_manager_push_devices'){if(this.op==='upsert')push={push_device_id:'30000000-0000-4000-8000-000000000001',...this.value};if(this.op==='update'&&push)push={...push,...this.value};data=push;}
 else if(table==='ops_manager_notification_queue'){
   if(this.op==='insert'){
     queues++;
     originalQueue={...this.value,status:'pending'};
     data={queue_id:originalQueue.queue_id,status:'pending'};
   } else if(this.filters.some(([k])=>k==='queue_id')){
     assert.deepEqual(Object.fromEntries(this.filters),{queue_id:originalQueue.queue_id,manager_id:row.manager_id,credential_id:row.credential_id,notification_type:'test'});
     if(readStatus==='throw')throw Error('synthetic query interruption');
     data={queue_id:readStatus==='foreign'?'foreign-job':originalQueue.queue_id,status:readStatus,provider_message_id:providerId};
   } else data=[];
 }
 else throw Error('unexpected table '+table);return {data,error:null,count:0};},maybeSingle(){return this.done();},single(){return this.done();},then(a,b){return this.done().then(a,b);}};return q;},async rpc(name,args){
   if(name==='ops_manager_register_push'){
     assert.equal(args.p_manager_id,manager.manager_id);
     assert.equal(args.p_credential_id,row.credential_id);
     assert.equal(args.p_device_id,row.device_id);
     push={push_device_id:'30000000-0000-4000-8000-000000000001',credential_id:args.p_credential_id,enabled:true};
     writes.push({table:'ops_manager_push_devices',op:'registration'});return {data:push,error:null};
   }
   rpcCalls.push(name);throw Error('Unexpected RPC/provider worker in bounded HTTP test');
 }};
const token=level=>createOpsManagerSession({credentialId:row.credential_id,deviceId:row.device_id,manager,accessLevel:level,maximumAccessLevel:'full_access',authMode:'trusted_device',env}).token;
const full=token('full_access'),readOnly=token('read_only'),app=express();app.use(express.json({limit:'32kb'}));const runtime=installManagerNotificationRoutes(app,{env,supabase:db});
const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port;
const checks=[];async function request(method,path,auth,body){const r=await fetch(base+'/manager-notifications-api/'+path,{method,headers:{...(auth?{authorization:'Bearer '+auth}:{}),...(body!==undefined?{'content-type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
try{
 let r=await request('GET','preferences',readOnly);assert.equal(r.status,200);assert.equal(r.body.data.preferences.messages_enabled,true);assert.equal(r.body.data.preferences.event_reminders_enabled,false);assert.equal(writes.length,0,'ReadOnly GET missing preferences must not INSERT defaults');assert.equal(preferences,null);checks.push('ReadOnly GET missing preferences pure safe defaults');
 for(const [method,path,body] of [['PUT','preferences',{messages_enabled:false}],['POST','register',{token:'SYNTHETIC_FCM_TOKEN_ONLY_1234567890',platform:'android'}],['DELETE','register',undefined],['POST','test',{}]]){const n=writes.length;r=await request(method,path,readOnly,body);assert.equal(r.status,403);assert.equal(writes.length,n);checks.push('ReadOnly '+method+' '+path+' denied before mutation');}
 r=await request('GET','preferences');assert.equal(r.status,401);assert.equal(writes.length,0);checks.push('anonymous denied');
 row.revoked_at=new Date().toISOString();r=await request('PUT','preferences',full,{});assert.equal(r.status,401);assert.equal(writes.length,0);row.revoked_at=null;checks.push('revoked manager denied');
 r=await request('PUT','preferences','SYNTHETIC_NONMANAGER_DEVICE_CREDENTIAL',{});assert.equal(r.status,401);assert.equal(writes.length,0);checks.push('nonmanager credential denied');
 r=await request('GET','preferences',full);assert.equal(r.status,200);assert.equal(writes.length,0);checks.push('writable manager GET also pure');
 r=await request('PUT','preferences',full,{messages_enabled:false});assert.equal(r.status,200);assert.equal(preferences.messages_enabled,false);assert.equal(writes.filter(x=>x.table==='ops_manager_notification_preferences'&&x.op==='insert').length,1);checks.push('writable PUT explicitly creates and updates preferences');
 r=await request('POST','register',full,{token:'SYNTHETIC_FCM_TOKEN_ONLY_1234567890',platform:'android'});assert.equal(r.status,200);assert.equal(push.credential_id,row.credential_id);assert.equal(push.enabled,true);checks.push('writable registration stays bound to credential');
 r=await request('POST','test',full,{});assert.equal(r.status,503);assert.equal(queues,1);assert.equal(rpcCalls.length,0);checks.push('writable test queues once but honestly reports absent provider');
 runtime.configured=true;
 runtime.sweep=async()=>({sent:5,results:[{queue_id:'unrelated-manager-private-job',error:'unrelated-private-error'}]});
 for(const [status,id,expected,count] of [
   ['pending',null,'pending',0],['leased',null,'leased',0],['sent',null,'unknown',0],
   ['sent','   ','unknown',0],['sent','synthetic-original-provider-id','sent',1],
   ['failed',null,'failed',0],['cancelled',null,'cancelled',0],['foreign','other-provider-id','unknown',0],['throw',null,'unknown',0],
 ]){
   readStatus=status;providerId=id;
   const queuedBefore=queues;
   r=await request('POST','test',full,{});
   assert.equal(r.status,202);
   assert.equal(queues,queuedBefore+1);
   assert.equal(originalQueue.data_json.queue_id,originalQueue.queue_id);
   assert.deepEqual(r.body.data,{queue:{queue_id:originalQueue.queue_id,status:'pending'},delivery:{queue_id:originalQueue.queue_id,status:expected,sent:count}});
   checks.push('test receipt scoped to original queue for '+status+' '+count);
 }
 runtime.sweep=async()=>{throw Error('synthetic sweep interruption');};
 readStatus='sent';providerId='synthetic-original-provider-id';
 r=await request('POST','test',full,{});
 assert.equal(r.body.data.delivery.sent,1);
 checks.push('durable original receipt survives an unrelated sweep interruption');
 r=await request('DELETE','register',full);assert.equal(r.status,200);assert.equal(push.enabled,false);checks.push('writable unregister works');
 const n=writes.length;r=await request('GET','preferences',readOnly);assert.equal(r.status,200);assert.equal(r.body.data.preferences.messages_enabled,false);assert.equal(writes.length,n);checks.push('ReadOnly existing preferences read pure');
 assert.equal(rpcCalls.length,0);console.log(JSON.stringify({status:'PASS',checks:checks.length,real_database:false,real_provider:false}));
}finally{server.closeAllConnections();await new Promise(r=>server.close(r));for(const [k,v]of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}

}
