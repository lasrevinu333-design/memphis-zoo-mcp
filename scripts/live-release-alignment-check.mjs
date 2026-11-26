#!/usr/bin/env node
import {resolveActiveReleaseSchemaTarget} from './current429-release-binding.mjs';
import {verifyExactPagesAssets} from './verify-exact-pages-assets.mjs';
import {assertSchedulerObservation} from './release-monitor-observations.mjs';
import {assertRenderActivation} from './verify-render-activation.mjs';
import {migrationManifestSha256} from '../src/production-release-deployment-recorder.js';
import assert from "node:assert/strict";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { assertBackendFrontendIdentity, assertFrontendReleaseDeclaration, assertFrontendReleaseIdentity, assertManifestContract, assertExactReleaseAttestation, assertObservedSchemaIdentity } from "../src/release-contract.js";
import { assertSchemaAlignment } from "../src/schema-transition.js";
import { assertDashboardReleaseCompatibility } from "../src/dashboard-release-compatibility.js";

const root = realpathSync(resolve(fileURLToPath(new URL("..", import.meta.url))));
const canonicalInput = JSON.parse(readFileSync(resolve(root, "release/schema-alignment-input.json"), "utf8"));
const schemaTarget = resolveActiveReleaseSchemaTarget(root);
assert.ok(!schemaTarget.forwardPending, 'Verify the 433 target before attempting live alignment');
const profileSha256 = schemaTarget.profileSha256;

function outsideRoot(path) {
  const value = relative(root, path);
  return value === ".." || value.startsWith(`..${sep}`) || isAbsolute(value);
}

function requiredEnv(name) {
  const value = String(process.env[name] || "").trim();
  assert.ok(value, `${name} is required; no final frontend or schema observation is guessed from source`);
  return value;
}

function readReadonlyExternalAttestation(path) {
  assert.ok(isAbsolute(path), "LIVE_RELEASE_ATTESTATION_INPUT must be an absolute external path");
  const entry = lstatSync(path);
  assert.equal(entry.isSymbolicLink(), false, "LIVE_RELEASE_ATTESTATION_INPUT must not be a symlink");
  assert.equal(entry.isFile(), true, "LIVE_RELEASE_ATTESTATION_INPUT must be a regular file");
  assert.equal(entry.mode & 0o777, 0o444, "LIVE_RELEASE_ATTESTATION_INPUT must be mode 0444");
  const real = realpathSync(path);
  assert.ok(outsideRoot(real), "LIVE_RELEASE_ATTESTATION_INPUT must be outside this worktree");
  const publicKeyPem = requiredEnv("MEMPHIS_RELEASE_ATTESTATION_PUBLIC_KEY").replaceAll("\\n", "\n");
  return assertExactReleaseAttestation(JSON.parse(readFileSync(real, "utf8")), { publicKeyPem });
}

async function fetchJson(url, label, headers = {}) {
  const response = await fetch(url, { redirect: "error", headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${label} returned HTTP ${response.status}`);
  return response.json();
}

async function fetchTimedJson(url, label, headers = {}) {
  const startedAt = performance.now();
  const json = await fetchJson(url, label, headers);
  return { json, elapsed_ms: performance.now() - startedAt };
}

const attestation = readReadonlyExternalAttestation(requiredEnv("LIVE_RELEASE_ATTESTATION_INPUT"));
const backendUrl = requiredEnv("BACKEND_RELEASE_MANIFEST_URL");
const frontendReleaseUrl = requiredEnv("FRONTEND_RELEASE_MANIFEST_URL");
const frontendDeploymentUrl = requiredEnv("FRONTEND_DEPLOYMENT_MANIFEST_URL");
const schemaToken = requiredEnv("LIVE_RELEASE_SCHEMA_IDENTITY_TOKEN");
const identityUrl = String(process.env.BACKEND_SCHEMA_IDENTITY_URL || new URL("/admin-api/release-schema-identity", backendUrl).toString());
const healthUrl = String(process.env.BACKEND_HEALTH_URL || new URL("/admin-api/release-monitor/dependencies", backendUrl).toString());
const authorityHealthUrl = String(process.env.BACKEND_AUTHORITY_HEALTH_URL || new URL("/admin-api/release-monitor/authority", backendUrl).toString());
const dashboardCanaryUrl = new URL("/admin-api/release-monitor/dashboard-canary", backendUrl).toString();
// Existing machine observer token is confined to fixed same-origin GET diagnostics.
for(const [url,path] of [[identityUrl,'/admin-api/release-schema-identity'],[healthUrl,'/admin-api/release-monitor/dependencies'],[authorityHealthUrl,'/admin-api/release-monitor/authority'],[dashboardCanaryUrl,'/admin-api/release-monitor/dashboard-canary']]) {
  const target=new URL(url),base=new URL(backendUrl);
  assert.equal(target.origin,base.origin,'Monitor credentials cannot leave the canonical backend origin');
  assert.equal(target.pathname,path,'Monitor requires the protected release-observer diagnostic route');
  assert.equal(target.username+target.password+target.search+target.hash,'','Monitor URL must not contain credentials, query or fragment');
}
const monitorHeaders={authorization:`Bearer ${schemaToken}`};
const schedulerReadyUrl = requiredEnv("STATIC_WEEKLY_CONTROL_PLANE_READY_URL");

const split = schemaTarget.forward ? JSON.parse(requiredEnv('BACKUP_RUNTIME_CONFIGURATION_JSON')) : null;
const schedulerAttestation = split
  ? readReadonlyExternalAttestation(requiredEnv('LIVE_SCHEDULER_ATTESTATION_INPUT')) : attestation;
const platform = split ? assertRenderActivation({
  envelope:JSON.parse(requiredEnv('RENDER_ACTIVATION_ATTESTATION_JSON')),configuration:split,
  appAttestation:attestation,schedulerAttestation,
  publicKeyPem:requiredEnv('MEMPHIS_RELEASE_ATTESTATION_PUBLIC_KEY').replaceAll('\\n','\n'),
}) : null;
const schedulerSubject = new URL(schedulerReadyUrl);
assert.ok(['/ready','/health'].includes(schedulerSubject.pathname), 'Expected the dedicated scheduler readiness route');
assert.equal(schedulerSubject.protocol, 'https:');
assert.equal(schedulerSubject.username + schedulerSubject.password + schedulerSubject.search + schedulerSubject.hash, '');
if (split) {
  const appOrigin = new URL(split.services.backend.public_url).origin;
  const schedulerOrigin = new URL(split.services.static_weekly_control_plane.public_url).origin;
  assert.equal(new URL(backendUrl).origin, appOrigin);
  assert.equal(schedulerSubject.origin, schedulerOrigin);
  assert.notEqual(appOrigin, schedulerOrigin);
}
const pagesPromise = canonicalInput.frontend_release_manifest_sha256
  ? verifyExactPagesAssets({releaseUrl:frontendReleaseUrl,deploymentUrl:frontendDeploymentUrl,
    commit:attestation.frontend_commit_sha,expectedDigest:canonicalInput.frontend_release_manifest_sha256})
  : Promise.all([fetchJson(frontendReleaseUrl, "frontend release manifest"),
    fetchJson(frontendDeploymentUrl, "frontend deployment manifest")]).then(([frontend,deployment])=>({frontend,deployment}));
const [pages,backend,observed,healthProbe,authorityHealth,schedulerReady,dashboardCanary,schedulerRoute] = await Promise.all([
  pagesPromise,
  fetchJson(backendUrl, "backend release manifest"),
  fetchJson(identityUrl, "authenticated production schema identity", monitorHeaders),
  fetchTimedJson(healthUrl, "backend dependency health", monitorHeaders),
  fetchJson(authorityHealthUrl, "canonical custodial authority health", monitorHeaders),
  fetchJson(schedulerReadyUrl, "static weekly scheduler readiness"),
  fetchJson(dashboardCanaryUrl, "actual application-reader Dashboard execution", monitorHeaders),
  split ? fetchJson(new URL('/scheduler-runtime-config',backendUrl), 'browser scheduler discovery') : null,
]);
const {frontend,deployment}=pages;
const health = healthProbe.json;
assertDashboardReleaseCompatibility({ canary: dashboardCanary, health, releaseId: attestation.release_id, appVersion: backend.backend?.app_version, backendCommitSha: attestation.backend_commit_sha });

assert.equal(backend.release_id, attestation.release_id, "backend release is not the signed exact attestation");
assert.equal(frontend.release_id, attestation.release_id, "frontend release is not the signed exact attestation");
assert.equal(deployment.release_id, attestation.release_id, "frontend deployment is not the signed exact attestation");
assert.equal(backend.backend?.commit_sha, attestation.backend_commit_sha, "backend commit is not the signed exact attestation");
assert.equal(backend.backend?.tree_sha, attestation.backend_tree_sha, "backend tree is not the signed exact attestation");
assert.equal(backend.backend?.evidence?.git_blob_sha, attestation.backend_evidence_blob_sha, "backend evidence blob is not the signed exact attestation");
assert.equal(backend.backend?.evidence?.sha256, attestation.backend_evidence_sha256, "backend evidence digest is not the signed exact attestation");
assert.equal(backend.schema?.fingerprint, attestation.schema_fingerprint, "backend schema source is not the signed exact attestation");
assert.equal(deployment.frontend_commit_sha, attestation.frontend_commit_sha, "frontend deployment commit is not the signed exact attestation");
assertManifestContract(backend, canonicalInput);
assertManifestContract(frontend, canonicalInput);
assertBackendFrontendIdentity(backend, canonicalInput);
assertFrontendReleaseDeclaration(frontend);
assertFrontendReleaseIdentity(deployment, canonicalInput);
assert.equal(backend.schema?.fingerprint, schemaTarget.canonicalFingerprint, "backend application schema is not the source canonical identity");
assert.equal(backend.schema?.deployment_fingerprint, schemaTarget.deploymentFingerprint, "backend raw target is not the closed declared production profile");
assert.equal(backend.schema?.deployment_profile_sha256, profileSha256, "backend production profile source bytes differ");
assertObservedSchemaIdentity(observed, schemaTarget.deploymentFingerprint);
const schemaAlignment = assertSchemaAlignment({ backendManifest: backend, frontendManifest: frontend, deploymentManifest: deployment });
assert.equal(health.ok, true, "backend dependency health is not green");
assert.equal(health.database_reachable, true, "backend cannot reach its database");
assert.equal(health.required_schema_present, true, "backend required schema is incomplete");
assert.equal(health.worker?.dead_letters, 0, "backend has dead operational jobs");
assert.equal(health.worker?.expired_leases, 0, "backend has expired operational-job leases");
assert.ok(healthProbe.elapsed_ms <= 4_000, `backend dependency health exceeded four seconds (${healthProbe.elapsed_ms.toFixed(0)} ms)`);
assert.equal(authorityHealth.ok, true, "canonical custodial authority health endpoint failed");
assert.equal(authorityHealth.data?.ok, true, "canonical custodial authority inventory is not green");
assert.equal(authorityHealth.data?.authority, "offline-authority.v5", "canonical custodial authority contract is unexpected");
assert.ok(Number.isSafeInteger(authorityHealth.data?.canonical_objects_expected)
  && authorityHealth.data.canonical_objects_expected > 40, "canonical custodial authority inventory is incomplete");
assert.deepEqual(authorityHealth.data?.missing_objects, [], "canonical custodial authority inventory has missing objects");
assert.deepEqual(authorityHealth.data?.mismatched_objects, [], "canonical custodial authority inventory has mismatched objects");
assert.ok(authorityHealth.data?.checks && typeof authorityHealth.data.checks === "object"
  && Object.values(authorityHealth.data.checks).length > 0
  && Object.values(authorityHealth.data.checks).every((value) => value === true),
"canonical custodial authority checks are incomplete");
assert.equal(health.release_canary?.configured, true, "one-phone release canary is not configured");
assert.equal(health.release_canary?.control_initialized, true, "one-phone release canary control is not initialized");
assert.equal(health.release_canary?.paused, false, "one-phone release canary remains operator-paused");
assert.equal(authorityHealth.data?.release_canary?.configured, true, "authority health does not expose the configured canary");
assert.equal(authorityHealth.data?.release_canary?.control_initialized, true, "authority health does not prove initialized canary control");
assert.equal(authorityHealth.data?.release_canary?.paused, false, "authority health reports an operator-paused canary");
assertSchedulerObservation(schedulerReady,schedulerAttestation,attestation);
let splitIdentity;
if (split) {
  assert.equal(health.current429_callers_ready, true);
  assert.equal(schedulerReady.data?.initial_fill_ready, true);
  assert.equal(schedulerReady.release_identity?.deployment_fingerprint, schemaTarget.deploymentFingerprint);
  assert.equal(schedulerReady.release_identity?.backend_evidence_sha256, schedulerAttestation.backend_evidence_sha256);
  const services=split.services;
  assert.equal(backend.backend?.render_service_id, services.backend.service_id);
  assert.equal(schedulerReady.release_identity?.render_service_id, services.static_weekly_control_plane.service_id);
  assert.equal(services.backend.deployment_commit,attestation.backend_commit_sha);
  assert.equal(services.static_weekly_control_plane.deployment_commit,schedulerAttestation.backend_commit_sha);
  assert.equal(schedulerRoute?.ok,true);
  assert.equal(new URL(schedulerRoute.data.public_url).origin,schedulerSubject.origin);
  splitIdentity={scheduler_commit_sha:schedulerAttestation.backend_commit_sha,
    scheduler_tree_sha:schedulerAttestation.backend_tree_sha,
    scheduler_evidence_sha256:schedulerAttestation.backend_evidence_sha256,
    backend_service_id:platform.backend.service_id,backend_deployment_id:platform.backend.deployment_id,
    scheduler_service_id:platform.static_weekly_control_plane.service_id,
    scheduler_deployment_id:platform.static_weekly_control_plane.deployment_id,
    scheduler_origin:schedulerSubject.origin,frontend_release_manifest_sha256:pages.manifestSha256,
    production_ledger_sha256:schemaTarget.forward.target_ledger_sha256,
    application_migration_source_sha256:migrationManifestSha256(backend.schema.migrations)};
}

console.log(JSON.stringify({ ok: true, release_id: attestation.release_id, backend_commit_sha: attestation.backend_commit_sha,
  backend_tree_sha: attestation.backend_tree_sha, backend_evidence_sha256: attestation.backend_evidence_sha256,
  frontend_commit_sha: attestation.frontend_commit_sha, observed_production_schema_fingerprint: observed.fingerprint,
  schema_alignment_mode: schemaAlignment.mode, schema_transition_id: schemaAlignment.transition?.transition_id || null,
  canonical_application_schema_fingerprint: schemaTarget.canonicalFingerprint,
  expected_deployment_schema_fingerprint: schemaTarget.deploymentFingerprint, production_catalog_profile_sha256: profileSha256,
  ...(splitIdentity ? {split_identity:splitIdentity} : {}),
  backend_health_latency_ms: Math.round(healthProbe.elapsed_ms), operational_backlog: health.worker?.backlog || 0 }, null, 2));
