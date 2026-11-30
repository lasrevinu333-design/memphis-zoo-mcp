import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {assertFrontendReleaseDeclaration} from '../src/release-contract.js';

const hash = value => createHash('sha256').update(value).digest('hex');
const criticalAssets = [
  'start_page1.html', 'ops-hub.js', 'phone-assignments.html', 'phone-assignments.js',
  'staffing-management.html', 'manager-staffing-runtime.mjs', 'manager-staffing-page.mjs',
  'manager-staffing-actions.mjs', 'operations-dashboard.html', 'operations-dashboard.js',
  'operations-dashboard-data.js', 'operations-dashboard.css', 'ops-viewer.html', 'ops-viewer.js',
  'dashboard-map.html', 'dashboard-map-page.js', 'dashboard-map-renderer.js',
  'dashboard-map.css', 'manager-inspections.html', 'manager-inspections.mjs',
  'manager-inspections.css', 'inspection-history-fields.js', 'memphis-auth.js',
  'manager-ux.css', 'manager-page-scroll.css', 'trail-terracotta.css',
];

export async function verifyExactPagesAssets({releaseUrl, deploymentUrl, commit, expectedDigest, fetchImpl = fetch}) {
  assert.match(commit, /^[0-9a-f]{40}$/);
  assert.match(expectedDigest, /^[0-9a-f]{64}$/);
  const base = new URL('./', releaseUrl);
  assert.deepEqual([new URL('frontend-release-manifest.json', base).href,
    new URL('frontend-deployment-manifest.json', base).href], [releaseUrl, deploymentUrl]);
  async function bytes(url) {
    const fresh = new URL(url);
    fresh.searchParams.set('release', commit);
    const response = await fetchImpl(fresh, {cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(15000)});
    assert.equal(response.ok, true, 'Published Pages asset unavailable: '+fresh.pathname);
    return Buffer.from(await response.arrayBuffer());
  }
  const [raw, deploymentRaw] = await Promise.all([bytes(releaseUrl), bytes(deploymentUrl)]);
  assert.equal(hash(raw), expectedDigest, 'Served Pages manifest differs from the attested source bytes');
  const frontend = JSON.parse(raw);
  assertFrontendReleaseDeclaration(frontend);
  const deployment = JSON.parse(deploymentRaw);
  assert.equal(deployment.frontend_commit_sha, commit, 'Pages deployment has not converged to the attested commit');
  await Promise.all(criticalAssets.map(async path => {
    const expected = frontend.asset_hashes_sha256[path];
    assert.match(expected, /^[0-9a-f]{64}$/, 'Missing critical Pages asset: '+path);
    assert.equal(hash(await bytes(new URL(path, base))), expected, 'Served Pages asset differs: '+path);
  }));
  const [releaseAfter, deploymentAfter] = await Promise.all([bytes(releaseUrl), bytes(deploymentUrl)]);
  assert.equal(hash(releaseAfter), expectedDigest, 'Pages release manifest changed during observation');
  assert.deepEqual(deploymentAfter, deploymentRaw, 'Pages deployment identity changed during observation');
  return {frontend, deployment, manifestSha256: expectedDigest, criticalAssetsVerified: criticalAssets.length};
}
