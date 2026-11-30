// Exercise the observer used by the scheduled workflow with an in-memory fetch.
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {readReleaseObservations,assertSchedulerObservation} from './release-monitor-observations.mjs';
import {assertRenderActivation} from './verify-render-activation.mjs';
import {stableJson} from './disaster-recovery-crypto.mjs';

const backend='https://application.invalid',scheduler='https://scheduler.invalid',pages='https://pages.invalid/site/';
const token='synthetic-observer',commit='f'.repeat(40);
const base={backendUrl:backend+'/release-manifest',frontendReleaseUrl:pages+'frontend-release-manifest.json',
  frontendDeploymentUrl:pages+'frontend-deployment-manifest.json',schedulerReadyUrl:scheduler+'/ready',
  schemaToken:token,frontendCommit:commit,env:{}};
const protectedPaths=['/admin-api/release-schema-identity','/admin-api/release-monitor/dependencies',
  '/admin-api/release-monitor/authority','/admin-api/release-monitor/dashboard-canary'];
const services={backend:{public_url:backend,service_id:'srv-d7fsvg57vvec73bhe2r0',deployment_id:'dep-app1',deployment_commit:'a'.repeat(40)},
  static_weekly_control_plane:{public_url:scheduler,service_id:'srv-da56jjou01pc73e67dn0',deployment_id:'dep-sch1',deployment_commit:'b'.repeat(40)}};
const split={services};
const frontendFiles=['start_page1.html','ops-hub.js','phone-assignments.html','phone-assignments.js','staffing-management.html',
  'manager-staffing-runtime.mjs','manager-staffing-page.mjs','manager-staffing-actions.mjs','operations-dashboard.html',
  'operations-dashboard.js','operations-dashboard-data.js','operations-dashboard.css','ops-viewer.html','ops-viewer.js',
  'dashboard-map.html', 'dashboard-map-page.js', 'dashboard-map-renderer.js',
  'dashboard-map.css', 'manager-inspections.html', 'manager-inspections.mjs',
  'manager-inspections.css', 'inspection-history-fields.js', 'memphis-auth.js',
  'manager-ux.css', 'manager-page-scroll.css', 'trail-terracotta.css'];
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const assets=Object.fromEntries([...frontendFiles,...Array.from({length:50},(_,n)=>'fixture-'+n+'.js')].map(name=>[name,hash(name)]));
const frontend={frontend_commit_sha_source:'exact-release-pair-input-and-github-pages-deployment-commit',audited_start_commit:commit,asset_hashes_sha256:assets};
const deployment={frontend_commit_sha:commit},pagesDigest=hash(JSON.stringify(frontend));
const stamp={release_id:'synthetic',frontend_commit_sha:commit,backend_commit_sha:services.backend.deployment_commit,backend_tree_sha:'c'.repeat(40),
  schema_fingerprint:'1'.repeat(64),signature:{key_id:'test-key'}};
const schedulerStamp={...stamp,backend_commit_sha:services.static_weekly_control_plane.deployment_commit,backend_tree_sha:'d'.repeat(40)};
const pair=generateKeyPairSync('ed25519');
const pub=pair.publicKey.export({type:'spki',format:'pem'});
const proof={schema:'custodial.render-activation-readback.v1',workspace_id:'tea-d7fskul8nd3s73ffje80',frontend_commit_sha:commit,release_id:stamp.release_id,
  observed_at:new Date().toISOString(),services:Object.fromEntries(Object.entries(services).map(([name,v])=>[name,{...v,status:'live',auto_deploy_off:true}]))};
const signed={proof,algorithm:'ed25519',key_id:'test-key',signature:sign(null,Buffer.from(stableJson(proof)+'\n'),pair.privateKey).toString('base64')};
assert.equal(assertRenderActivation({envelope:signed,configuration:split,appAttestation:stamp,schedulerAttestation:schedulerStamp,
  publicKeyPem:pub,trustRoots:[{keyId:'test-key',publicKeySpkiSha256:hash(pair.publicKey.export({type:'spki',format:'der'}))}]}),proof.services);

for(const config of [null,split]){
  const calls=[];
  const schedulerIdentity=config?schedulerStamp:stamp;
  const fetchImpl=async(input,options)=>{
    const u=new URL(input);calls.push(u);
    const auth=options.headers?.authorization;
    assert.equal(options.redirect,'error');assert.ok(options.signal);
    assert.equal(auth,u.origin===backend&&protectedPaths.includes(u.pathname)?'Bearer '+token:undefined);
    if(u.origin===new URL(pages).origin){
      const name=u.pathname.split('/').at(-1);
      if(config){assert.equal(options.credentials,'omit');assert.equal(u.searchParams.get('release'),commit);}
      if(name==='frontend-release-manifest.json')return Response.json(frontend);
      if(name==='frontend-deployment-manifest.json')return Response.json(deployment);
      assert.ok(frontendFiles.includes(name));return new Response(name);
    }
    if(u.origin===scheduler){assert.equal(u.pathname,'/ready');return Response.json({ok:true,data:{ready:true,solver:{available:true}},release_identity:schedulerIdentity});}
    assert.equal(u.origin,backend);
    assert.ok([...protectedPaths,'/release-manifest',...(config?['/scheduler-runtime-config']:[])].includes(u.pathname));
    return Response.json({observed_path:u.pathname});
  };
  const result=await readReleaseObservations({...base,split:config,pagesDigest:config?pagesDigest:null,fetchImpl});
  assert.deepEqual(result.pages.frontend,frontend);assert.deepEqual(result.pages.deployment,deployment);
  assertSchedulerObservation(result.schedulerReady,schedulerIdentity,stamp);
  assert.equal(result.healthProbe.json.observed_path,protectedPaths[1]);assert.ok(result.healthProbe.elapsed_ms>=0);
  assert.equal(result.observed.observed_path,protectedPaths[0]);assert.equal(result.authorityHealth.observed_path,protectedPaths[2]);
  assert.equal(result.dashboardCanary.observed_path,protectedPaths[3]);
  assert.equal(result.schedulerRoute?.observed_path??null,config?'/scheduler-runtime-config':null);
  assert.equal(result.pages.criticalAssetsVerified??0,config?frontendFiles.length:0);
  for(const path of protectedPaths)assert.equal(calls.filter(u=>u.origin===backend&&u.pathname===path).length,1);
}
const never=()=>assert.fail('invalid observer configuration contacted a service');
for(const [key,path] of [['BACKEND_HEALTH_URL',protectedPaths[1]],['BACKEND_AUTHORITY_HEALTH_URL',protectedPaths[2]],['BACKEND_SCHEMA_IDENTITY_URL',protectedPaths[0]]]){
  for(const unsafe of ['https://other.invalid'+path,backend+'/health',backend+path+'?extra=1',backend+path+'#fragment','https://name:pass@application.invalid'+path]){
    await assert.rejects(readReleaseObservations({...base,env:{[key]:unsafe},fetchImpl:never}),/Monitor/);
  }
}
for(const options of [{schedulerReadyUrl:scheduler+'/other'},{schedulerReadyUrl:'http://scheduler.invalid/ready'},{schedulerReadyUrl:backend+'/ready'},{backendUrl:'https://other.invalid/release-manifest'}]){
  await assert.rejects(readReleaseObservations({...base,...options,split,fetchImpl:never}),error=>error.code==='ERR_ASSERTION'&&!error.message.includes('contacted'));
}
console.log(JSON.stringify({suite:'release-monitor-contract',status:'PASS',signedSplit:true,unsplit:true,protectedEndpoints:4,
  criticalPagesAssets:frontendFiles.length,rejectedConfigurations:19,network:false,production_mutations:0}));
