#!/usr/bin/env node
// The historical 304 constructor has its own sealed schema. The release
// recovery suites are bound to the checked-in canonical 311 fingerprint.
// Both databases and their cleanup are mandatory.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readdirSync,readFileSync,writeFileSync,lstatSync,realpathSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {withSealedCanonical304SourceFixture} from './fixtures/sealed-canonical304-source-fixture.mjs';

assert.equal(process.argv.length,2);
const root=fileURLToPath(new URL('..',import.meta.url));
assert.equal(process.cwd(),resolve(root));
assert(!process.env.CUSTODIAL_CURRENT308_OWNED_CI_DESCRIPTOR && !process.env.CUSTODIAL_CURRENT310_OWNED_CI_DESCRIPTOR);
const pin=(file,digest)=>{
  const raw=readFileSync(file);
  assert.equal(createHash('sha256').update(raw).digest('hex'),digest,file);
  return raw;
};
const input=pin('supabase/canonical/migration-replay-order.json','84ac9ee339abf929a2d50c411b0c69b4cb05699f71fa13ee9ddb17606cd5dabe');
const rows=JSON.parse(input).phases.flatMap(x=>x.files);
// Preparation keeps 311 canonical entries and 11 later SQL files.
// Bind the full checkout, but reconstruct only the attested historical profiles.
assert.equal(rows.length,311);
const files=readdirSync('supabase/migrations').filter(name=>name.endsWith('.sql')).sort();
assert.equal(files.length,322);
const inventory=files.map(name=>{
  const file=join('supabase/migrations',name);
  assert(lstatSync(file).isFile());
  return [name,createHash('sha256').update(readFileSync(file)).digest('hex')];
});
assert.equal(createHash('sha256').update(JSON.stringify(inventory)).digest('hex'),
  '485f99bd3fcb5b9aeb63bad47d5df28333fb9ae6f4a0bf55c8ee7a8f3a72f36e','Unexpected preparation SQL inventory');
for(const row of rows)pin('supabase/migrations/'+row.name,row.sha256);
const phase=process.env.GITHUB_RUN_ID;
let parent=process.env.TMPDIR;
if(phase || process.env.GITHUB_ACTIONS){
  for(const id of [phase,process.env.GITHUB_RUN_ATTEMPT]) assert.match(id||'',/^[1-9][0-9]*$/);
  parent='/mnt/custodial-sql-'+phase+'-'+process.env.GITHUB_RUN_ATTEMPT+'-remaining';
}
assert(parent && realpathSync(parent)===parent);
const owner=lstatSync(parent);
assert(owner.isDirectory() && owner.uid===process.getuid() && (owner.mode&0o777)===0o700);
assert.notEqual(owner.dev,lstatSync('/').dev,'Existing private secondary disk required');
const folder=mkdtempSync(join(parent,'release-closure-'));
const env={HOME:join(folder,'home'),TMPDIR:folder,PATH:process.env.PATH,LANG:'C.UTF-8'};
mkdirSync(env.HOME,{mode:0o700});
console.log(JSON.stringify({evidence:folder,release_admission:false}));
await withSealedCanonical304SourceFixture(root,async(fixture,proof)=>{
  assert.equal(proof.historical_migrations,304);
  assert.equal(proof.current319_or_production_admission,false);
  const historical=resolve(fixture,'scripts/empty-database-rebuild-check.mjs');
  pin(historical,'68d36f0dfadf6ce807a92af1c162dc03b4f991b04c32ad4b47bbdbac7c45644a');
  const replay='scripts/ci-fresh-only-replay.mjs';
  assert.deepEqual(readFileSync(resolve(fixture,replay)),readFileSync(resolve(root,'scripts/fixtures/sealed-repair/canonical304-predecessor',replay)));
  const patch=pin('scripts/fixtures/closure-304/gps-session.patch','f389310f774954dcce8df5568c22c3245a266e817932146cbb89e1e988d86ba8');
  const probe=execFileSync('/usr/bin/patch',['--posix','--batch','--silent','--fuzz=0','-o','-',historical],{input:patch,env});
  assert.equal(createHash('sha256').update(probe).digest('hex'),'9f645f430b22d9ab79ee545f27a831c0abd0035d1bd7a90e4fea5453b99b3e63');
  writeFileSync(resolve(fixture,'scripts/gps-test-rebuild.mjs'),probe,{flag:'wx',mode:0o600});
  const smoke=pin('scripts/fixtures/closure-304/owned-smoke.fixture','adbe1011c1e05b7cc027b45172411a3def2c28bffea3f61de252f5e432e138ce');
  writeFileSync(resolve(fixture,'scripts/gps-test-closure.mjs'),smoke,{flag:'wx',mode:0o600});
  const out=execFileSync(process.execPath,['scripts/gps-test-closure.mjs'],{cwd:fixture,encoding:'utf8',maxBuffer:64*1024*1024,env});
  assert(out.includes('ISOLATED_GPS_TESTS_PASS missing_session measurement active_session future_rejection duplicates'));
  assert(out.includes('OWNED_304_SMOKE_CLEANUP_PASS'));
  writeFileSync(join(folder,'smoke.log'),out,{flag:'wx',mode:0o600});
  console.log(JSON.stringify({...proof,smoke:true,cleanup:true}));
});
execFileSync('python3',['-IB','scripts/run-owned-closure-311.py','--runtime',join(folder,'runtime'),'--evidence',join(folder,'evidence')],{env,stdio:'inherit'});
const result=JSON.parse(readFileSync(join(folder,'evidence/result.json')));
assert(result.passed && result.cleanup && result.consumer.exit_code===0);
assert.equal(result.migrations.length,310);
assert.deepEqual(result.fence_tests,{marker:'HISTORICAL_180_RECOVERY_FENCE_PASS',checks:11});
const log=readFileSync(join(folder,'evidence/CONSUMER.log'),'utf8');
for(const marker of ['BUILD52_RELEASE_RECOVERY_BINDING_DATABASE_PASS','RECOVERY_INVENTORY_CLOSURE_DATABASE_PASS','"durable_canary_pause": true','"final_uncertainty":true']) assert(log.includes(marker),marker);
const messages=log.trimEnd().split('\n');
assert.equal(messages.pop(),'CURRENT310_LOCAL_SQL_CONSUMER_RELEASED_PARENT_FINAL_CLEANUP_STILL_REQUIRED');
assert.equal(result.consumer.log_sha256,createHash('sha256').update(log).digest('hex'));
assert.equal(result.consumer.no_API_table_sequence_defaults_after,true);
const final=JSON.parse(messages.pop());
assert.deepEqual(final,{ok:true,profile:311,catalog:final.catalog,canary:true,final_uncertainty:true,production:false,release_admission:false});
assert.equal(final.ok,true);
assert.equal(final.catalog,readFileSync('supabase/canonical/schema-fingerprint.txt','utf8').trim());
assert.equal(final.profile,311);
console.log(JSON.stringify({ok:true,clean_rebuild:true,release_canary_recovery:true,final_uncertainty_closure:true,profiles:[304,311],production:false}));
