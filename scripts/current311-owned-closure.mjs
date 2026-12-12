// A complete owned 311 reconstruction uses the unmodified 310 prefix and
// the audited Events migration. Never write to a URL or refresh a reference.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { consumeCurrentQualifiedSqlFixture } from './current-qualified-sql-ci-fixture.mjs';
const sha = data => createHash('sha256').update(data).digest('hex');
const read = path => fs.readFileSync(new URL('../'+path,import.meta.url));
const migration = read('scripts/fixtures/311/20261103004520_authoritative_events_cancellation.sql');
assert.equal(sha(migration),'21aae942d552b162e024061d34c0fe164adafaa58c6ceb735761f0a2c95a537b');
assert.equal(sha(read('supabase/canonical/schema-fingerprint-input.json')),'988a56fca0d09f2b0cc08c25895d53e8b21ed83d79186b13d7f8707334c093c0');
assert.equal(sha(read('supabase/canonical/schema-fingerprint.txt')),'92864be338d5fb46c9a25ae43f0311ef945d522c13fb54a3fa99b3b907088b92');
const expected=read('supabase/canonical/schema-fingerprint.txt').toString().trim();
const db=await consumeCurrentQualifiedSqlFixture({name:'mz_schema_rebuild_311_closure_'+process.pid});
const env={...process.env,SCHEMA_FINGERPRINT_MCP_URL:'',SCHEMA_FINGERPRINT_DATABASE:'postgres',SCHEMA_FINGERPRINT_DOCKER_CONTAINER:db.name};
async function verify() {
  await db.assertOwned();
  const checked=JSON.parse(execFileSync(process.execPath,['scripts/refresh-schema-fingerprint.mjs','--check'],{env,encoding:'utf8',timeout:50000}));
  assert.equal(checked.checked,true);assert.equal(checked.schema_fingerprint,expected);
  await db.assertOwned();
}
async function run(script,prefix){
  await db.assertOwned();
  try{
    execFileSync(process.execPath,['scripts/'+script],{env:{...env,[prefix+'_DOCKER_CONTAINER']:db.name,[prefix+'_DATABASE']:'postgres'},stdio:'inherit',timeout:prefix==='RELEASE_CANARY_TEST'?300000:160000});
  } finally {await db.assertOwned();}
}
try {
  await db.assertOwned();
  execFileSync('docker',['exec','-i',db.container,'psql','-X','-q','-At','-U','supabase_admin','-d','postgres','-v','ON_ERROR_STOP=1'],{input:migration,timeout:45000});
  await verify();
  // The historical smoke suite supplied the location. Seed it on the clean
  // 311 database too, so GPS still requires an active, assigned session.
  execFileSync('docker',['exec','-i',db.container,'psql','-X','-q','-At','-U','supabase_admin','-d','postgres','-v','ON_ERROR_STOP=1'],{
    input:"insert into public.locations(id,location_code,location_name,location_type,form_type,active) values(gen_random_uuid(),'GPS311_FIXTURE','Closure GPS fixture','restroom','restroom',true);",timeout:10000
  });
  await run('current311-canary.mjs','RELEASE_CANARY_TEST');
  await verify();
  await run('final-uncertainty-closure-database-tests.mjs','FINAL_UNCERTAINTY_TEST');
  await verify();
  console.log(JSON.stringify({ok:true,profile:311,catalog:expected,canary:true,final_uncertainty:true,production:false,release_admission:false}));
} finally {await db.cleanup();}
