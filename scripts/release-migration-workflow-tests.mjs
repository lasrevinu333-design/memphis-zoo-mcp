import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { assertReleaseWorkflowSource } from "./release-migration-workflow-preflight.mjs";
import { readMigrationReplayPlan,inspectionReplayManifestSha256,inspectionReleaseManifestSha256 } from "./migration-replay-order.mjs";
import { bindExistingPostgresForwardSources } from "./production-forward-source.mjs";
import { SCHEMA_CATALOG_NAMES, fingerprintSchemaCatalog } from "./schema-fingerprint-catalog.mjs";

const checkout = resolve(new URL("..", import.meta.url).pathname);
const cases = [];
// Select BEFORE workflow/jq setup or any old check() body. These tests invoke
// the real preflight against temporary regular-file source copies only.
if(process.argv.includes('--private-schema-owner-preflight-only')){
 privateSchemaOwnerPreflightCases(checkout);
 console.log(JSON.stringify({ok:true,cases,database_contacted:false,fixture_only:true,
  production_mutation_authorized:false,release_or_restore_admission:false}));process.exit(0);
}
function check(name,action){action();cases.push(name);}
const captureState=JSON.parse(readFileSync(join(checkout,'release/production-migration-state.json')));
if([inspectionReleaseManifestSha256,inspectionReplayManifestSha256].includes(readMigrationReplayPlan(checkout).manifestSha256) &&
   captureState.source_binding.source_replay_manifest_sha256==='84ac9ee339abf929a2d50c411b0c69b4cb05699f71fa13ee9ddb17606cd5dabe'){
 check('candidate with additional SQL rejects the previous signed release target',()=>{
  assert.throws(()=>assertReleaseWorkflowSource(checkout),/capture covers 311 migrations; the candidate contains (?:330|332)/);
 });
 const {withCaptured311ReleaseFixture}=await import('./fixtures/captured311-release.mjs');
 await withCaptured311ReleaseFixture(checkout,runCapturedWorkflowTests);
}else runCapturedWorkflowTests(checkout);

function runCapturedWorkflowTests(root){
const workflow = readFileSync(join(checkout, ".github/workflows/build52-production-migration-apply.yml"), "utf8");
const statePath = join(root, "release/production-migration-state.json");
const state = JSON.parse(readFileSync(statePath, "utf8"));
const candidate = "a".repeat(40);
const tree = "b".repeat(40);
const sourcePlan = readMigrationReplayPlan(root);

function predicate(section) {
  const start = section.indexOf("'($release_state[0]) as $state") + 1;
  assert.ok(start > 0, "Workflow predicate must derive its target from immutable release state");
  const end = section.indexOf("' \\\n", start);
  assert.ok(end > start);
  return section.slice(start, end);
}
const mutator = workflow.indexOf("npm run --silent release:migrations:apply");
const independent = workflow.indexOf("- name: Independently verify the actual production target");
assert.ok(mutator > 0 && independent > mutator);
const applySection = workflow.slice(mutator, independent);
const observedSection = workflow.slice(independent);
const applyPredicate = predicate(applySection);
const observedPredicate = predicate(observedSection);
function jqAccepts(expression, value) {
  const result = spawnSync("jq", ["-e", "--arg", "commit", candidate, "--arg", "tree", tree,
    "--slurpfile", "release_state", statePath, expression], { input: JSON.stringify(value), encoding: "utf8", timeout: 5000 });
  assert.ifError(result.error);
  assert.ok(result.status === 0 || result.status === 1, `jq failed instead of evaluating the predicate: ${result.stderr}`);
  return result.status === 0;
}
const applied = state.pending_migrations.map(({order, source_migration_version, file, sha256}) => ({order, version:source_migration_version, file, sha256}));
const goodApply = { ok:true, candidate_commit:candidate, candidate_tree:tree, project_ref:state.project_ref,
  before_ledger_count:state.observed_production.production_ledger_count, before_ledger_head:state.observed_production.ledger_head,
  source_catalog_fingerprint:state.observed_production.catalog_privilege_fingerprint,
  after_ledger_count:state.target.production_ledger_count, after_ledger_head:state.target.source_migration_version,
  target_catalog_fingerprint:state.target.canonical_source_schema_fingerprint, applied };
const goodObserved = {format:"memphis-zoo-build52-production-post-apply.v1", ok:true, source:"direct-production-query",
  ledger_count:state.target.production_ledger_count, ledger_head:state.target.source_migration_version,
  counts:{functions:state.target.expected_catalog_counts.functions,routine_grants:state.target.expected_catalog_counts.routine_grants},
  schema_fingerprint:state.target.canonical_source_schema_fingerprint};
check("source preflight accepts the exact checked-out phase-bound target", () => {
  const result=assertReleaseWorkflowSource(root);
  assert.equal(result.pendingCount,sourcePlan.forwardCount);
  assert.equal(state.observed_production.source_authority_migration_count,sourcePlan.baseCount);
  assert.equal(state.pending_migrations[0].file,sourcePlan.files[sourcePlan.baseCount]);
});
check("uninstalled older-date migrations remain pending rather than silently skipped", () => {
  const older=state.pending_migrations.filter(row=>row.source_migration_version<state.observed_production.ledger_head);
  assert.ok(older.length>0,"This merged-source regression must exercise nonchronological deployment order");
  assert.equal(assertReleaseWorkflowSource(root).pendingCount,state.pending_migrations.length);
});
check("preflight runs before authorization and mutation", () => {
  const first = workflow.indexOf("node scripts/release-migration-workflow-preflight.mjs");
  assert.ok(first > 0 && first < workflow.indexOf("- uses: actions/download-artifact"));
  const last = workflow.lastIndexOf("node scripts/release-migration-workflow-preflight.mjs");
  assert.ok(last > first && last < workflow.indexOf("RELEASE_MIGRATION_APPLY=true"));
  assert.ok(workflow.indexOf("node scripts/release-migration-workflow-tests.mjs") < mutator);
});
check("both workflow jq invocations load the checked-out release state", () => {
  for (const section of [applySection, observedSection]) assert.match(section, /--slurpfile release_state release\/production-migration-state\.json/);
});
check("complete phase-bound apply receipt passes actual workflow jq", () => assert.equal(jqAccepts(applyPredicate,goodApply),true));
check("correct target-query receipt passes actual workflow jq", () => assert.equal(jqAccepts(observedPredicate,goodObserved),true));
check("obsolete 23-migration apply receipt is rejected", () => {
  const old={...goodApply,after_ledger_count:253,after_ledger_head:"20260925190000",applied:applied.slice(0,23),target_catalog_fingerprint:"34f13666aac64ba95409d4f074581a791541e6a1a09f1d560598583c05882a45"};
  assert.equal(jqAccepts(applyPredicate,old),false);
});
check("obsolete production-query receipt is rejected", () => assert.equal(jqAccepts(observedPredicate,{...goodObserved,
  ledger_count:253,ledger_head:"20260925190000",counts:{functions:567,routine_grants:383},
  schema_fingerprint:"34f13666aac64ba95409d4f074581a791541e6a1a09f1d560598583c05882a45"}),false));
check("previous 45-migration receipt cannot omit recovery closure", () => {
  const previous={...goodApply,after_ledger_count:275,after_ledger_head:"20260927075352",
    applied:applied.slice(0,45),target_catalog_fingerprint:"5e72aa024a2ff409a3c1d25df4623e2da649cbe255f943a40d059d178ca08164"};
  assert.equal(jqAccepts(applyPredicate,previous),false);
});
check("previous 175-source catalog observation cannot pass new target", () => assert.equal(jqAccepts(observedPredicate,{...goodObserved,
  ledger_count:275,ledger_head:"20260927075352",counts:{functions:606,routine_grants:397},
  schema_fingerprint:"5e72aa024a2ff409a3c1d25df4623e2da649cbe255f943a40d059d178ca08164"}),false));

const applyMutations = [
 ["false success",v=>{v.ok=false;}], ["wrong commit",v=>{v.candidate_commit="c".repeat(40);}],
 ["wrong tree",v=>{v.candidate_tree="c".repeat(40);}], ["wrong project",v=>{v.project_ref="wrong-project";}],
 ["wrong source count",v=>{v.before_ledger_count+=1;}], ["wrong source head",v=>{v.before_ledger_head="0".repeat(14);}],
 ["wrong source catalog",v=>{v.source_catalog_fingerprint="0".repeat(64);}],
 ["wrong target count",v=>{v.after_ledger_count-=1;}], ["wrong target head",v=>{v.after_ledger_head="0".repeat(14);}],
 ["wrong target catalog",v=>{v.target_catalog_fingerprint="0".repeat(64);}],
 ["missing migration",v=>{v.applied.pop();}], ["reordered migrations",v=>{v.applied.reverse();}],
 ["altered migration digest",v=>{v.applied[0].sha256="0".repeat(64);}],
 ["altered migration version",v=>{v.applied[0].version="0".repeat(14);}],
 ["altered migration order",v=>{v.applied[0].order=2;}],
];
for(const [name,mutate] of applyMutations) check(`apply receipt rejects ${name}`,()=>{
 const bad=structuredClone(goodApply);mutate(bad);assert.equal(jqAccepts(applyPredicate,bad),false);
});
const observedMutations=[
 ["wrong format",v=>{v.format="unexpected";}], ["false success",v=>{v.ok=false;}],
 ["unobserved source",v=>{v.source="source-file";}], ["wrong count",v=>{v.ledger_count+=1;}],
 ["wrong head",v=>{v.ledger_head="0".repeat(14);}], ["wrong functions",v=>{v.counts.functions+=1;}],
 ["wrong grants",v=>{v.counts.routine_grants+=1;}], ["wrong fingerprint",v=>{v.schema_fingerprint="0".repeat(64);}],
];
for(const [name,mutate] of observedMutations) check(`production-query receipt rejects ${name}`,()=>{
 const bad=structuredClone(goodObserved);mutate(bad);assert.equal(jqAccepts(observedPredicate,bad),false);
});
const fixture=mkdtempSync(join(tmpdir(),"custodial-workflow-preflight-"));
try {
 for(const path of ["release/production-migration-state.json","release/frontend-release-manifest.json",
  "supabase/canonical/schema-fingerprint.txt","supabase/canonical/schema-fingerprint-input.json","supabase/canonical/migration-replay-order.json","supabase/migrations"])
  cpSync(join(root,path),join(fixture,path),{recursive:true});
 const fixtureState=join(fixture,"release/production-migration-state.json");
 for(const [name,mutate] of [
  ["omitted pending migration",v=>v.pending_migrations.pop()],
  ["stale target count",v=>{v.target.production_ledger_count=253;}],
  ["bad source count",v=>{v.observed_production.production_ledger_count="230";}],
  ["wrong migration digest",v=>{v.pending_migrations[0].sha256="0".repeat(64);}],
  ["wrong migration version",v=>{v.pending_migrations[0].source_migration_version="0".repeat(14);}],
  ["wrong phase",v=>{v.pending_migrations[0].phase="wrong_phase";}],
  ["wrong reviewed replay hash",v=>{v.source_binding.source_replay_manifest_sha256="0".repeat(64);}],
  ["wrong source-prefix commit",v=>{v.source_binding.source_prefix_commit="0".repeat(40);}],
  ["wrong source-prefix count",v=>{v.observed_production.source_authority_migration_count+=1;}],
  ["substituted replay path",v=>{v.source_binding.source_replay_manifest="other-manifest.json";}],
  ["wrong fingerprint",v=>{v.target.canonical_source_schema_fingerprint="0".repeat(64);}],
  ["incomplete target counts",v=>{delete v.target.expected_catalog_counts.functions;}],
 ]) check(`pre-mutation source check rejects ${name}`,()=>{
  const bad=structuredClone(state);mutate(bad);writeFileSync(fixtureState,JSON.stringify(bad));
  assert.throws(()=>assertReleaseWorkflowSource(fixture));
 });
 writeFileSync(fixtureState,JSON.stringify(state));
 const manifestPath=join(fixture,"supabase/canonical/migration-replay-order.json");
 const manifest=JSON.parse(readFileSync(manifestPath,"utf8"));
 for(const [name,mutate] of [
  ["missing applied prefix entry",v=>v.phases[0].files.pop()],
  ["pending entry moved into applied phase",v=>v.phases[0].files.push(v.phases[1].files.shift())],
  ["altered phase identity",v=>{v.phases[0].kind="inferred_from_timestamp";}],
  ["reordered applied phase",v=>v.phases[0].files.reverse()],
  ["reordered pending phase",v=>v.phases[1].files.reverse()],
  ["replay declaration claiming permission to deploy",v=>{v.production_execution_authorized=true;}],
 ])check(`source preflight rejects ${name}`,()=>{
  const bad=structuredClone(manifest);mutate(bad);writeFileSync(manifestPath,JSON.stringify(bad));
  assert.throws(()=>assertReleaseWorkflowSource(fixture));
 });
 writeFileSync(manifestPath,readFileSync(join(root,"supabase/canonical/migration-replay-order.json")));
 const prefixFile=join(fixture,"supabase/migrations",sourcePlan.files[0]);
 check("applied-prefix SQL byte tampering is rejected as well as pending tampering",()=>{
  writeFileSync(prefixFile,readFileSync(prefixFile,"utf8")+"\n-- tampered fixture\n");
  assert.throws(()=>assertReleaseWorkflowSource(fixture));
 });
} finally { rmSync(fixture,{recursive:true,force:true}); }
console.log(JSON.stringify({ok:true,release_workflow_regressions:cases.length,database_contacted:false,cases}));

}

function privateSchemaOwnerPreflightCases(root){
 const selected=process.argv.find(arg=>arg.startsWith('--owner-case='))?.slice('--owner-case='.length);
 const ownerCheck=(name,work)=>{if(!selected||name.includes(selected)){check('SCHEMA_OWNER_PREFLIGHT_NEW '+name,work);console.log('PASS '+name);}};
 const fixture=mkdtempSync(join(tmpdir(),'custodial-owner-preflight-'));
 try{
  for(const path of ['release/production-migration-state.json','release/frontend-release-manifest.json',
   'supabase/canonical/schema-fingerprint.txt','supabase/canonical/schema-fingerprint-input.json',
   'supabase/canonical/migration-replay-order.json','supabase/migrations','release/production-forward-source'])
   cpSync(join(root,path),join(fixture,path),{recursive:true});
  const paths={state:join(fixture,'release/production-migration-state.json'),manifest:join(fixture,'release/frontend-release-manifest.json'),
   catalog:join(fixture,'supabase/canonical/schema-fingerprint-input.json'),fingerprint:join(fixture,'supabase/canonical/schema-fingerprint.txt')};
  const initial=JSON.parse(readFileSync(paths.state,'utf8')),manifest=JSON.parse(readFileSync(paths.manifest,'utf8'));
  const retainedCatalog=JSON.parse(readFileSync(paths.catalog,'utf8')),retainedFingerprint=readFileSync(paths.fingerprint,'utf8').trim();
  assert.equal(fingerprintSchemaCatalog(retainedCatalog).fingerprint,retainedFingerprint,'actual copied catalog remains bound to its saved fingerprint');
  // The current captured source may already contain recovery owner metadata.
  // Derive a LOCAL synthetic no-owner compatibility control explicitly; this
  // is not an archived capture and does not rewrite shared canonical evidence.
  const legacy=structuredClone(retainedCatalog);delete legacy.recovery_schema_owners;
  const legacyFingerprint=fingerprintSchemaCatalog(legacy).fingerprint;
  const plan=readMigrationReplayPlan(fixture),pending=plan.files.slice(plan.baseCount),baseLast=plan.files[plan.baseCount-1];
  assert.equal(Object.hasOwn(legacy,'recovery_schema_owners'),false,'local synthetic no-owner compatibility control');
  assert.equal(fingerprintSchemaCatalog(legacy).fingerprint,legacyFingerprint);
  // The frozen release declaration can predate this source-only replay.
  // Align TEMPORARY fixture declarations to the exact copied source bytes;
  // never edit shared canonical files, choose a release, or claim SQL apply.
  const state=structuredClone(initial);
  state.source_binding.source_replay_manifest_sha256=plan.manifestSha256;
  state.source_binding.source_prefix_commit=plan.baseSourceCommit;
  state.observed_production.source_authority_migration_count=plan.baseCount;
  state.observed_production.ledger_head=baseLast.slice(0,14);
  state.observed_production.source_migration_name=baseLast.slice(15,-4);
  // This TEMPORARY fixture now declares the literal canonical base head, not
  // production's independently observed extension. Keep the real guard exact.
  delete state.source_binding.observed_source_extensions;
  state.pending_migrations=bindExistingPostgresForwardSources(fixture,pending.map((file,index)=>({order:index+1,file,phase:file.slice(15,-4),source_migration_version:file.slice(0,14),
   sha256:createHash('sha256').update(readFileSync(join(fixture,'supabase/migrations',file))).digest('hex')})));
  Object.assign(state.target,{source_authority_migration_count:plan.files.length,pending_migration_count:pending.length,
   production_ledger_count:state.observed_production.production_ledger_count+pending.length,
   source_migration_file:pending.at(-1),source_migration_version:pending.at(-1).slice(0,14),
   source_migration_name:pending.at(-1).slice(15,-4),production_ledger_version:null});
  console.log(JSON.stringify({fixture_only_replay_alignment:{shared_declared_source_count:initial.target.source_authority_migration_count,
   exact_copied_replay_count:plan.files.length,manifest_sha256:plan.manifestSha256},shared_release_files_changed:false}));
  const owner=name=>({schema_name:'custodial_recovery',owner_name:name});
  function publish(catalog){
   const fingerprint=fingerprintSchemaCatalog(catalog).fingerprint,s=structuredClone(state),m=structuredClone(manifest);
   s.target.canonical_source_schema_fingerprint=fingerprint;
   s.target.expected_catalog_counts=Object.fromEntries(Object.entries(catalog).map(([key,rows])=>[key,Array.isArray(rows)?rows.length:0]));
   s.target.public_function_count=catalog.functions.length;
   m.schema_fingerprint=fingerprint;
   // This temporary control supplies its own catalog transition, regardless of
   // whether the paired web release currently declares a production transition.
   m.schema_transition={...m.schema_transition,to_fingerprint:fingerprint,
    from_fingerprint:s.observed_production.catalog_privilege_fingerprint};
   writeFileSync(paths.catalog,JSON.stringify(catalog));writeFileSync(paths.state,JSON.stringify(s));
   writeFileSync(paths.manifest,JSON.stringify(m));writeFileSync(paths.fingerprint,fingerprint+'\n');
   return{fingerprint,state:s,manifest:m};
  }
  const withOwner=name=>({...structuredClone(legacy),recovery_schema_owners:[owner(name)]});
  ownerCheck('positive optional owner keeps complete fingerprint counts and actual preflight',()=>{
   for(const name of ['migration_owner','Unexpected schema owner 🌿']){
    const catalog=withOwner(name),saved=publish(catalog),actual=assertReleaseWorkflowSource(fixture);
    assert.equal(actual.targetFingerprint,saved.fingerprint);assert.notEqual(actual.targetFingerprint,legacyFingerprint);
    assert.equal(actual.targetCount,saved.state.target.production_ledger_count);
    assert.equal(saved.state.target.source_authority_migration_count,plan.files.length);assert.equal(actual.pendingCount,plan.forwardCount);
    assert.equal(saved.state.target.expected_catalog_counts.recovery_schema_owners,1);
   }
  });
  ownerCheck('malformed owner and unknown sections refuse even with consistent declared hashes',()=>{
   for(const section of [[],null,{},[owner('a'),owner('b')],[null],[{schema_name:'public',owner_name:'migration_owner'}],
    [{schema_name:'custodial_recovery'}],[owner('')],[owner(1)],[owner('bad\0owner')],[owner('\ud800')],[{...owner('a'),extra:true}]]){
    const catalog={...structuredClone(legacy),recovery_schema_owners:section};publish(catalog);
    assert.throws(()=>assertReleaseWorkflowSource(fixture),/recovery_schema_owners/);
   }
   const unknown=withOwner('migration_owner');unknown.other_schema_owners=[];publish(unknown);
   assert.throws(()=>assertReleaseWorkflowSource(fixture),/complete canonical catalog/);
   const missing=withOwner('migration_owner');delete missing.extensions;
   assert.throws(()=>publish(missing),/complete canonical catalog/);
   writeFileSync(paths.catalog,JSON.stringify(missing));
   assert.throws(()=>assertReleaseWorkflowSource(fixture),/complete canonical catalog/);
  });
  ownerCheck('optional section index and row getters refuse before any callback',()=>{
   publish(withOwner('migration_owner'));const text=readFileSync(paths.catalog,'utf8'),parse=JSON.parse;
   for(const inject of [
    (catalog,get)=>Object.defineProperty(catalog,'recovery_schema_owners',{enumerable:true,configurable:true,get}),
    (catalog,get)=>Object.defineProperty(catalog.recovery_schema_owners,'0',{enumerable:true,configurable:true,get}),
    (catalog,get)=>Object.defineProperty(catalog.recovery_schema_owners[0],'owner_name',{enumerable:true,configurable:true,get}),
    (catalog,get)=>Object.defineProperty(catalog.recovery_schema_owners[0],'schema_name',{enumerable:true,configurable:true,get}),
    (catalog,get)=>Object.defineProperty(catalog,'other_schema_owners',{enumerable:true,configurable:true,get}),
   ]){
    let calls=0;
    // JSON files cannot contain getters. Inject ONLY at the native parse seam
    // to verify the real preflight's closed DATA handling, not a new API.
    JSON.parse=function(value,...args){const catalog=Reflect.apply(parse,JSON,[value,...args]);if(value===text)inject(catalog,()=>{calls++;return 'must not run';});return catalog;};
    try{assert.throws(()=>assertReleaseWorkflowSource(fixture));}finally{JSON.parse=parse;}
    assert.equal(calls,0,'descriptor validation must precede hashing/getting');
   }
  });
  ownerCheck('declared owner omission count and full fingerprint manifest drift remain refusals',()=>{
   const catalog=withOwner('migration_owner');
   for(const change of [
    ()=>{const noOwner=structuredClone(catalog);delete noOwner.recovery_schema_owners;writeFileSync(paths.catalog,JSON.stringify(noOwner));},
    ()=>{const s=JSON.parse(readFileSync(paths.state));delete s.target.expected_catalog_counts.recovery_schema_owners;writeFileSync(paths.state,JSON.stringify(s));},
    ()=>{const s=JSON.parse(readFileSync(paths.state));s.target.expected_catalog_counts.recovery_schema_owners=2;writeFileSync(paths.state,JSON.stringify(s));},
    ()=>{const changed=withOwner('different_owner');writeFileSync(paths.catalog,JSON.stringify(changed));},
    ()=>{const m=JSON.parse(readFileSync(paths.manifest));m.schema_fingerprint='0'.repeat(64);writeFileSync(paths.manifest,JSON.stringify(m));},
    ()=>{const s=JSON.parse(readFileSync(paths.state));s.target.canonical_source_schema_fingerprint='0'.repeat(64);writeFileSync(paths.state,JSON.stringify(s));},
   ]){publish(catalog);change();assert.throws(()=>assertReleaseWorkflowSource(fixture));}
  });
  ownerCheck('Source302 optional private namespace owners participate in actual preflight without historical additions',()=>{
   const names=['custodial_employment','custodial_coverall','custodial_leadership_private'];
   const catalog={...structuredClone(legacy),private_schema_owners:names.map(schema_name=>({schema_name,owner_name:'migration_owner'}))};
   const saved=publish(catalog),actual=assertReleaseWorkflowSource(fixture);
   assert.equal(actual.targetFingerprint,saved.fingerprint);assert.equal(saved.state.target.expected_catalog_counts.private_schema_owners,3);
   for(const change of [
    ()=>{const s=JSON.parse(readFileSync(paths.state));delete s.target.expected_catalog_counts.private_schema_owners;writeFileSync(paths.state,JSON.stringify(s));},
    ()=>{const s=JSON.parse(readFileSync(paths.state));s.target.expected_catalog_counts.private_schema_owners=2;writeFileSync(paths.state,JSON.stringify(s));},
    ()=>{const c=structuredClone(catalog);c.private_schema_owners[0].owner_name='different_owner';writeFileSync(paths.catalog,JSON.stringify(c));},
   ]){publish(catalog);change();assert.throws(()=>assertReleaseWorkflowSource(fixture));}
   // Raw JSON can express malformed metadata even though the fingerprint helper refuses it.
   for(const rows of [[],[{schema_name:'unrelated',owner_name:'migration_owner'}],[catalog.private_schema_owners[0],catalog.private_schema_owners[0]]]){
    publish(catalog);const c=structuredClone(catalog);c.private_schema_owners=rows;writeFileSync(paths.catalog,JSON.stringify(c));
    assert.throws(()=>assertReleaseWorkflowSource(fixture),/private_schema_owners/);
   }
   publish(catalog);const text=readFileSync(paths.catalog,'utf8'),parse=JSON.parse;
   for(const inject of [
    (c,get)=>Object.defineProperty(c,'private_schema_owners',{enumerable:true,configurable:true,get}),
    (c,get)=>Object.defineProperty(c.private_schema_owners,'0',{enumerable:true,configurable:true,get}),
    (c,get)=>Object.defineProperty(c.private_schema_owners[0],'owner_name',{enumerable:true,configurable:true,get}),
   ]){let calls=0;JSON.parse=function(value,...args){const c=Reflect.apply(parse,JSON,[value,...args]);if(value===text)inject(c,()=>{calls++;throw Error('must not execute');});return c;};
    try{assert.throws(()=>assertReleaseWorkflowSource(fixture));}finally{JSON.parse=parse;}assert.equal(calls,0);
   }
  });
  ownerCheck('local no-owner compatibility control keeps its exact hash and comparator',()=>{
   const saved=publish(structuredClone(legacy)),actual=assertReleaseWorkflowSource(fixture);
   assert.equal(saved.fingerprint,legacyFingerprint);assert.equal(actual.targetFingerprint,legacyFingerprint);
   assert.deepEqual(Object.keys(saved.state.target.expected_catalog_counts).sort(),Object.keys(legacy).sort());
   assert.equal(Object.hasOwn(JSON.parse(readFileSync(paths.catalog)),'recovery_schema_owners'),false);
  });
 }finally{rmSync(fixture,{recursive:true,force:true});}
}
