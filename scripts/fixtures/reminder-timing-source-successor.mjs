import {weeklyInputPath,beforeArchiveMove} from './archived-week-comparisons.mjs';
import {archivePath428,archiveRows428} from '../current428-archive.mjs';
import {previousTestText} from './weekly-comparison-history.mjs';
import {gunzipSync} from 'node:zlib';
import {beforeArchiveReader,restoreUnifiedQualifiedSource} from './unified-backup-ci-source-successor.mjs';
import {restoreBasecampCiProofSource} from './basecamp-ci-input-successor.mjs';
import {restoreAcceptedSevenHistoricalSource} from './accepted-seven-source-successor.mjs';
// Exact test-only projection. It does not execute SQL or admit a native release.
import assert from 'node:assert/strict';
import {readFileSync,lstatSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,dirname,relative,sep} from 'node:path';
const sha=x=>createHash('sha256').update(x).digest('hex');
const bytes=readFileSync(new URL('./reminder-timing-source-successor.json',import.meta.url));
assert.equal(sha(bytes),'9ca3192daa6c4095298b3a18d67f7ebae96edb84e4e41c7c6969eee80936385a');
const document=JSON.parse(bytes);
assert.equal(document.schema,'custodial.reminder-timing-source-successor.v1');
assert.equal(document.historical_pins_rewritten,false);assert.equal(document.production_admission,false);
const rows=new Map(document.modified.map(r=>[r.path,r]));assert.equal(rows.size,document.modified.length);
// Strictly for retained source comparisons. Never load the previous text as
// program code or use it to authorize release, delivery or publication.
const changesPath='scripts/fixtures/weekly-source-comparison.json.gz';
const changesHash='2a8c05ec39c5f1010fa18221bdafa9e3d9e7c2294de5cb35d23c209ac3bacd84';
const zipped=readFileSync(new URL('./weekly-source-comparison.json.gz',import.meta.url));
assert.equal(sha(zipped),changesHash);
const history=JSON.parse(gunzipSync(zipped,{maxOutputLength:1024*1024}));
assert.equal(history.schema,'custodial.weekly-source-comparison.v1');
assert.equal(history.runtime,false);
assert.equal(history.production_admission,false);
assert.match(history.commit,/^[a-f0-9]{40}$/);
const currentFiles=new Map(history.changes.map(row=>[row.path,row]));
assert.equal(currentFiles.size,34);
assert.equal(currentFiles.size,history.changes.length);

function originalWeeklyInput(path,source){
 const row=currentFiles.get(path);
 if(!row)return source;
 source=beforeArchiveReader(path,source);
 assert.equal(sha(source),row.current,'Current scheduling input changed: '+path);
 const lines=source.toString('utf8').match(/[^\n]*\n|[^\n]+$/g)??[];
 let limit=lines.length;
 for(const [start,count,previous] of row.edits){
  assert.ok(Number.isSafeInteger(start)&&start>=0&&Number.isSafeInteger(count)&&count>=0);
  assert.ok(start+count<=limit&&typeof previous==='string');
  lines.splice(start,count,previous);
  limit=start;
 }
 const historical=lines.join('');
 assert.equal(sha(historical),row.previous,'Historical scheduling input changed: '+path);
 return historical;
}
function checkWeeklyInputs(root){
 const fileBytes=path=>{
  const file=resolve(root,path),rel=relative(root,file);
  assert.ok(rel&&rel!=='..'&&!rel.startsWith('..'+sep)&&!rel.startsWith(sep));
  for(let part=file;part!==root;part=dirname(part))assert.equal(lstatSync(part).isSymbolicLink(),false);
  assert.ok(lstatSync(file).isFile());
  return readFileSync(file);
 };
 assert.equal(sha(fileBytes(changesPath)),changesHash);
 for(const row of currentFiles.values())originalWeeklyInput(row.path,beforeArchiveMove(row.path,fileBytes(weeklyInputPath(row.path)),true));
 return currentFiles.size;
}


export function restoreReminderHistoricalSource(path,source){
 source=beforeArchiveMove(path,source);
 // Preserve the exact historical reader for the pinned native test after the plan moved.
 if(path==='scripts/fixtures/native-schedule-dated-reader-source.mjs'&&sha(source)==='f4137a90c22205022340b8f4fb70039ee4c91286e38e35e7cd0c983a9a737a4f'){
  const prior=source.replaceAll('scripts/fixtures/schedule-history/custodial-october-dated-plan-20261001.json','config/custodial-october-dated-plan-20261001.json');
  assert.equal(sha(prior),'f7fc3353db9bd5fb52a77a85abe0e45d232926464f12d3854c3fd4c19cb13422');
  return prior;
 }
 source=previousTestText(path,beforeArchiveReader(path,source));
 const revision=currentFiles.get(path);
 if(revision&&sha(source)===revision.current)source=originalWeeklyInput(path,source);
 if(path==='scripts/reviewed-regression-execution-tests.mjs')source=restoreUnifiedQualifiedSource(path,source);
 source=restoreAcceptedSevenHistoricalSource(path,source);
 source=restoreBasecampCiProofSource(path,source);
 const row=rows.get(path);if(!row||sha(source)!==row.current_sha256)return source;
 for(const h of row.hunks){assert.equal(source.split(h.current).length,2,'unique complete timing successor hunk');source=source.replace(h.current,()=>h.prior);}
 assert.equal(sha(source),row.prior_sha256,'exact whole timing predecessor: '+path);return source;
}
// Compare the original scheduling helper at its exact historical hash.
function beforeWeeklyComparison(path,source){
 if(path!=='scripts/fixtures/scheduler-runtime-source-successor.mjs')return source;
 assert.equal(sha(source),'2c633f1f67c7c1a1a07847e399670ffc2bca388564b39e8ea394d03d8e0f427e');
 const previous=source.toString('utf8').replace("import {previousWeeklyText,checkedWeeklyFiles} from './weekly-comparison-history.mjs';\n",'')
  .replaceAll(' source=previousWeeklyText(path,source);\n','').replace(' files=checkedWeeklyFiles(files);\n','');
 assert.equal(sha(previous),'3859e386a590749d41602137cb4810e3a8ebe46274250e63afb650ea3523f896');
 return previous;
}
export function verifyReminderTimingSourceInputs(root){
 root=resolve(root);
 const weeklyCompared=checkWeeklyInputs(root);
 for(const row of [...document.modified,...document.added]){
  const file=resolve(root,weeklyInputPath(row.path)),rel=relative(root,file);assert.ok(rel&&!rel.startsWith('..'+sep)&&!rel.startsWith(sep));
  for(let p=dirname(file);p!==root;p=dirname(p))assert.equal(lstatSync(p).isSymbolicLink(),false,'no reminder source symlink');
  if(row.path==='scripts/prepare-approved-manual-release-packet.mjs'){
   assert.equal(row.current_sha256,'6d13b1c51d64328032699ae210753813d98f01222ce898bec3fe4a6e62829f32');
   assert.throws(()=>lstatSync(file),{code:'ENOENT'},'The retired duplicate launcher must stay absent');
   continue;
  }
  assert.ok(lstatSync(file).isFile()&&!lstatSync(file).isSymbolicLink());assert.equal(sha(beforeWeeklyComparison(row.path,originalWeeklyInput(row.path,beforeArchiveMove(row.path,readFileSync(file),true)))),row.current_sha256,'exact current reminder input: '+row.path);
 }
 return {weeklyCompared,retired:1,modified:document.modified.length,added:document.added.length,historical_pins_rewritten:false,SQL_executed:false};
}
export function historicalMigrationNames(root,names){
 const archived=archiveRows428(root,names);
 // Preserve the 315-file/311-canonical historical proof and separately bind
 // the forward overlay; never claim the historical constructor executed it.
 // The qualified off-day repair is a forward source overlay as well. Bind
 // its exact bytes before retaining the historical315/311 fixture selection;
 // this does not execute or qualify a319-migration database construction.
 const overlay=[...document.added.filter(r=>r.path.startsWith('supabase/migrations/')),
  {path:'supabase/migrations/20261115094558_manual_off_day_phone_targets.sql',current_sha256:'148cb9730bf5c0966793c97a529d180a03d575940eb196e1fd4dc26e7610a69a'},
  {path:'supabase/migrations/20261115133604_native_alert_generation_pending.sql',current_sha256:'79dc01a924668455a4438e11fc644a290e7caad8f39bdacf211548b363c99e8b'},
  {path:archivePath428('20261115205201_accepted_seven_pattern_update_reuse_existing_capacity.sql'),current_sha256:'e7d893f6ac1e250033a518e1f8ce2ad0ebabe0863b145ebe433d4cf145bf6016'},
  {path:archivePath428('20261120002521_messenger_direct_reopen_intents_v2.sql'),current_sha256:'62b5102a0f0b5fe601d9d67509c199919808001f00f4d88d0faca5f7dac96fe6'},
  {path:archivePath428('20261120010931_messenger_direct_intent_cleanup.sql'),current_sha256:'1aed43cb28f280d7a42ac2764795c94b6cf8643954b9dfc2076f85b23283bee4'},
  {path:'supabase/migrations/20261214131300_teton_weekly_and_manager_browser.sql',current_sha256:'b2c77ff04067be2f38a15062624276b7cc47dad7118da5315c99e392c9a48343'},
  // Database-only additions from the sealed local Scheduler test order.
  {path:'supabase/migrations/20261215193500_manual_manager_reminder_read.sql',current_sha256:'4d929dd3a696fd3262aaa9e734f1e83b0dbda8d7b1a7a68206ae975721dfbb1c'},
  {path:'supabase/migrations/20261216043848_approved_manual_dated_staffing.sql',current_sha256:'eb9cb7da66050a7dd5299f3464d4967c8ebd9853f84bc63c38566b093feaaef8'},
  {path:'supabase/migrations/20261216052624_compose_pending_dated_staffing.sql',current_sha256:'cfe90d221d3304fc3d9f93a2ef247be3a018aad007b968e89d58ffec09c185a4'},
  {path:'supabase/migrations/20261216173500_manual_reminders_dated_teton_handoff.sql',current_sha256:'37c221173b26304f91489b5278fa357caf0f026f59e52dd8456208b5743f52cf'},
  {path:'supabase/migrations/20261216175500_manual_reminder_service_date.sql',current_sha256:'e2a67393246c5ed2d2f828281683e892772fbfc41c24466f80bceb03d4fda13d'}];
 for(const row of overlay){const file=resolve(root,row.path);assert.equal(lstatSync(file).isSymbolicLink(),false);let current=readFileSync(file);
  if(row.path===archivePath428('20261115205201_accepted_seven_pattern_update_reuse_existing_capacity.sql')&&sha(current)==='ebbf6b7ff9c2c11d711be7e222c3b27c176cd22993de2ae1cd295cd3991f35bd'){
   const text=current.toString('utf8'),after="OR rec.definition_sql IS DISTINCT FROM (CASE rec.object_kind WHEN 'function' THEN before_definition\n      ELSE public.custodial_release_authority_current_grant_definition(rec.object_identity) END)",before="OR rec.definition_sql IS DISTINCT FROM CASE rec.object_kind WHEN 'function' THEN before_definition\n      ELSE public.custodial_release_authority_current_grant_definition(rec.object_identity) END";
   assert.equal(text.split(after).length,2);current=Buffer.from(text.replace(after,before));
  }
  if(row.path===archivePath428('20261120002521_messenger_direct_reopen_intents_v2.sql')&&sha(current)==='61789ecdf60c55f953ab234dc6a61f42e83dc86e414e7373f2d8af9f8b3d0848'){
   const tail=readFileSync(resolve(root,'proposals/messenger-direct-open-recovery.sql'));
   assert.equal(sha(tail),'48a7c9a2e807654a514134b1e469210d12e5cb0a075d86cf021c8207035a00c1');
   assert.ok(current.subarray(current.length-tail.length-1).equals(Buffer.concat([Buffer.from('\n'),tail])));
   current=current.subarray(0,current.length-tail.length-1);
  }
  assert.equal(sha(current),row.current_sha256);}
 const extra=new Set(overlay.filter(r=>r.path.startsWith('supabase/migrations/')).map(r=>r.path.slice('supabase/migrations/'.length)));
 assert.equal(extra.size+archived.length,overlay.length);
 assert.ok([...extra].every(n=>names.includes(n)),'all exact forward overlay members required');
 return names.filter(n=>!extra.has(n));
}
