import assert from 'node:assert/strict';
import {verifyExactPagesAssets} from './verify-exact-pages-assets.mjs';

export function assertSchedulerObservation(scheduler, schedulerAttestation, applicationAttestation) {
  for (const key of ['release_id','frontend_commit_sha','schema_fingerprint']) {
    assert.equal(schedulerAttestation[key], applicationAttestation[key], `scheduler ${key} differs from the signed application identity`);
  }
  assert.equal(scheduler.ok, true, 'static weekly scheduler readiness is not green');
  assert.equal(scheduler.data?.ready, true, 'static weekly scheduler authority is not ready');
  assert.equal(scheduler.data?.solver?.available, true, 'static weekly HiGHS solver is unavailable');
  for (const field of ['release_id','backend_commit_sha','backend_tree_sha','frontend_commit_sha','schema_fingerprint']) {
    assert.equal(scheduler.release_identity?.[field], schedulerAttestation[field], `static weekly scheduler ${field} is not the signed exact scheduler identity`);
  }
}

export async function readReleaseObservations({backendUrl,frontendReleaseUrl,frontendDeploymentUrl,schemaToken,
  schedulerReadyUrl,split,frontendCommit,pagesDigest,env=process.env,fetchImpl=fetch}) {
  const identityUrl = String(env.BACKEND_SCHEMA_IDENTITY_URL || new URL("/admin-api/release-schema-identity", backendUrl).toString());
  const healthUrl = String(env.BACKEND_HEALTH_URL || new URL("/admin-api/release-monitor/dependencies", backendUrl).toString());
  const authorityHealthUrl = String(env.BACKEND_AUTHORITY_HEALTH_URL || new URL("/admin-api/release-monitor/authority", backendUrl).toString());
  const dashboardCanaryUrl = new URL("/admin-api/release-monitor/dashboard-canary", backendUrl).toString();
  // Existing machine observer token is confined to fixed same-origin GET diagnostics.
  for(const [url,path] of [[identityUrl,'/admin-api/release-schema-identity'],[healthUrl,'/admin-api/release-monitor/dependencies'],[authorityHealthUrl,'/admin-api/release-monitor/authority'],[dashboardCanaryUrl,'/admin-api/release-monitor/dashboard-canary']]) {
    const target=new URL(url),base=new URL(backendUrl);
    assert.equal(target.origin,base.origin,'Monitor credentials cannot leave the canonical backend origin');
    assert.equal(target.pathname,path,'Monitor requires the protected release-observer diagnostic route');
    assert.equal(target.username+target.password+target.search+target.hash,'','Monitor URL must not contain credentials, query or fragment');
  }
  const monitorHeaders={authorization:`Bearer ${schemaToken}`};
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
  const pagesPromise = pagesDigest
    ? verifyExactPagesAssets({releaseUrl:frontendReleaseUrl,deploymentUrl:frontendDeploymentUrl,
      commit:frontendCommit,expectedDigest:pagesDigest,fetchImpl})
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
  return {pages,backend,observed,healthProbe,authorityHealth,schedulerReady,dashboardCanary,schedulerRoute,schedulerSubject};

  async function fetchJson(url, label, headers = {}) {
    const response = await fetchImpl(url, { redirect: "error", headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`${label} returned HTTP ${response.status}`);
    return response.json();
  }

  async function fetchTimedJson(url, label, headers = {}) {
    const startedAt = performance.now();
    const json = await fetchJson(url, label, headers);
    return { json, elapsed_ms: performance.now() - startedAt };
  }
}
