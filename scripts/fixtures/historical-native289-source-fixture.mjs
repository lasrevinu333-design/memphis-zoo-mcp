// Retained source proof only. No database constructor, runtime profile or
// production reader accepts this helper as an admission capability.
import {restoreReminderHistoricalSource} from './reminder-timing-source-successor.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,lstatSync,realpathSync,mkdtempSync,mkdirSync,writeFileSync,rmSync,readdirSync} from 'node:fs';
import {resolve,relative,dirname,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {verifyCurrentMigrationSourceInventory} from './current-migration-source-fixtures.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const bytes=readFileSync(new URL('./historical-native289-source.json',import.meta.url));
assert.equal(bytes.length,148755);assert.equal(sha(bytes),'4cbc879ccd048c1e1d6db0b7b8478ba658016aec60c475ca9b4f5fa1deb78abd');
const document=JSON.parse(bytes);assert.equal(document.schema,'custodial.historical-native289-source-fixture.v1');
assert.equal(document.historical_members,289);assert.equal(document.current_source_inventory,315);assert.equal(document.current_canonical_members,311);
assert.equal(document.catalog_context,'CURRENT311_EXISTING_PREPARE_MEMBER_ONLY_NOT289_CATALOG; full current bytes, only the historical owning function and grants are compared');
assert.equal(document.SQL_executed,false);assert.equal(document.runtime_admission,false);
assert.equal(new Set(document.entries.map(x=>x.path)).size,326);assert.equal(document.static_import_closure.length,15);
const currentPackageSha256="96c15bb157f90f9985c5b2e2a1152c5689d670cfc3a4464216822d29396001cd";
const packageReversal=[
 [
  "    \"test:static-weekly-scheduler:fast\": \"node scripts/static-weekly-schedule-model-tests.mjs && node scripts/static-weekly-midweek-vacancy-tests.mjs && node scripts/static-weekly-sha256-accelerator-tests.mjs && node scripts/static-weekly-schedule-exception-contract-tests.mjs && node scripts/static-weekly-schedule-compiler-tests.mjs && node scripts/static-weekly-schedule-solver-lifecycle-tests.mjs && node scripts/static-weekly-compiler-runtime-tests.mjs && node scripts/static-weekly-schedule-database-adapter-tests.mjs && node scripts/static-weekly-control-plane-tests.mjs && node scripts/owner-workdays-tests.mjs && node scripts/static-weekly-control-plane-runtime-tests.mjs && node scripts/static-weekly-control-plane-deployment-contract-tests.mjs && node scripts/static-weekly-employee-day-route-tests.mjs && node scripts/static-weekly-operational-truth-contract-tests.mjs && npm run --silent test:static-weekly-lunch-coverage && node scripts/static-weekly-identity-domain-tests.mjs && npm run --silent test:static-weekly-owner-correction && npm run --silent test:basecamp-birthday\",\n    \"test:basecamp-birthday\": \"node --test scripts/basecamp-birthday-work-tests.mjs\",\n",
  "    \"test:static-weekly-scheduler:fast\": \"node scripts/static-weekly-schedule-model-tests.mjs && node scripts/static-weekly-midweek-vacancy-tests.mjs && node scripts/static-weekly-sha256-accelerator-tests.mjs && node scripts/static-weekly-schedule-exception-contract-tests.mjs && node scripts/static-weekly-schedule-compiler-tests.mjs && node scripts/static-weekly-schedule-solver-lifecycle-tests.mjs && node scripts/static-weekly-compiler-runtime-tests.mjs && node scripts/static-weekly-schedule-database-adapter-tests.mjs && node scripts/static-weekly-control-plane-tests.mjs && node scripts/owner-workdays-tests.mjs && node scripts/static-weekly-control-plane-runtime-tests.mjs && node scripts/static-weekly-control-plane-deployment-contract-tests.mjs && node scripts/static-weekly-employee-day-route-tests.mjs && node scripts/static-weekly-operational-truth-contract-tests.mjs && npm run --silent test:static-weekly-lunch-coverage && node scripts/static-weekly-identity-domain-tests.mjs && npm run --silent test:static-weekly-owner-correction\",\n"
 ],
 [
  "    \"test:staffing-continuity-v10\": \"node scripts/staffing-command-request-tests.mjs && node scripts/staffing-preparation-boundaries-tests.mjs && node scripts/staffing-candidate-set-tests.mjs && node scripts/staffing-week-preview-tests.mjs && node scripts/staffing-compiler-staging-tests.mjs && node scripts/staffing-command-control-plane-tests.mjs && node scripts/staffing-schedule-application-route-tests.mjs && node scripts/manual-schedule-delivery-diagnostic-tests.mjs && node scripts/staffing-command-ledger-database-tests.mjs && node scripts/staffing-command-atomic-acceptance-database-tests.mjs\",\n",
  "    \"test:staffing-continuity-v10\": \"node scripts/staffing-command-request-tests.mjs && node scripts/staffing-preparation-boundaries-tests.mjs && node scripts/staffing-candidate-set-tests.mjs && node scripts/staffing-week-preview-tests.mjs && node scripts/staffing-compiler-staging-tests.mjs && node scripts/staffing-command-control-plane-tests.mjs && node scripts/staffing-schedule-application-route-tests.mjs && node scripts/staffing-command-ledger-database-tests.mjs && node scripts/staffing-command-atomic-acceptance-database-tests.mjs\",\n"
 ],
 [
  "    \"test:gemini-console\": \"node scripts/gemini-console-foundation-tests.mjs && node scripts/gemini-turn-cancellation-tests.mjs\",\n",
  "    \"test:gemini-console\": \"node scripts/gemini-console-foundation-tests.mjs\",\n"
 ],
 [
  "    \"test:employee-notifications\": \"node scripts/employee-notification-contract-tests.mjs && node scripts/employee-notification-shutdown-tests.mjs && node scripts/completed-cleaning-reminder-dispatch-tests.mjs\",\n",
  "    \"test:employee-notifications\": \"node scripts/employee-notification-contract-tests.mjs && node scripts/completed-cleaning-reminder-dispatch-tests.mjs\",\n"
 ],
 [
  "    \"@pdf-lib/fontkit\": \"1.1.1\",\n",
  ""
 ],
 [
  "    \"@hono/node-server\": \"2.1.6\",\n    \"fast-uri\": \"3.1.9\",\n    \"ip-address\": \"10.7.4\",\n    \"hono\": \"4.13.16\"\n",
  "    \"@hono/node-server\": \"2.0.12\",\n    \"fast-uri\": \"3.1.8\",\n    \"ip-address\": \"10.7.1\"\n"
 ]
];
function restoreOriginalPackage(value) {
 if (sha(value)!==currentPackageSha256) return value;
 for (const [current,prior] of packageReversal) {
  assert.equal(value.split(current).length,2,'A package successor hunk differs from its exact input');
  value=value.replace(current,()=>prior);
 }
 return value;
}
function read(root,path,size,digest){
 const file=resolve(root,path),rel=relative(root,file);assert.ok(rel&&!rel.startsWith('..'+sep)&&!rel.startsWith(sep));
 for(let at=file;at!==root;at=dirname(at))assert.equal(lstatSync(at).isSymbolicLink(),false);
 const st=lstatSync(file);assert.ok(st.isFile());let selected=restoreReminderHistoricalSource(path,readFileSync(file,'utf8'));
 if(path==='package.json')selected=restoreOriginalPackage(selected);
 const value=Buffer.from(selected);
 assert.equal(value.length,size,path);assert.equal(sha(value),digest,path);return value;
}
export async function withHistoricalNative289SourceFixture(root,run){
 root=resolve(root);assert.equal(realpathSync(root),root);assert.equal(typeof run,'function');
 verifyCurrentMigrationSourceInventory(root);
 const owned=mkdtempSync(resolve(tmpdir(),'custodial-retained-native289-')),identity=lstatSync(owned);
 assert.equal(identity.uid,process.getuid());assert.equal(realpathSync(owned),owned);
 try{
  for(const row of document.entries){
   if(row.selected_path===row.path)read(root,row.path,row.current_bytes,row.current_sha256);
   const selected=read(root,row.selected_path,row.selected_bytes,row.selected_sha256);
   const file=resolve(owned,row.path);mkdirSync(dirname(file),{recursive:true,mode:0o700});writeFileSync(file,selected,{flag:'wx',mode:0o600});
  }
  assert.equal(readdirSync(resolve(owned,'supabase/migrations')).filter(n=>n.endsWith('.sql')).length,289);
  const value=await run(owned);
  for(const row of document.entries){
   if(row.selected_path===row.path)read(root,row.path,row.current_bytes,row.current_sha256);
   read(root,row.selected_path,row.selected_bytes,row.selected_sha256);
  }
  verifyCurrentMigrationSourceInventory(root);return value;
 }finally{
  const st=lstatSync(owned);assert.ok(st.isDirectory()&&!st.isSymbolicLink());assert.equal(st.dev,identity.dev);assert.equal(st.ino,identity.ino);assert.equal(st.uid,identity.uid);assert.equal(realpathSync(owned),owned);rmSync(owned,{recursive:true});
 }
}
