import {existsSync,lstatSync,readFileSync,readdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
const FILE=/^[0-9]{14}_[a-zA-Z0-9_]+\.sql$/,HASH=/^[a-f0-9]{64}$/,COMMIT=/^[a-f0-9]{40}$/;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function failure(message){throw Object.assign(new Error(message),{code:'migration_replay_order_invalid'});}
// Original source filenames are used by their owning suites. In this exact
// successor only, the installed ledger orders the eight independently dated files.
const installedVersions=new Map([
 ['20261110235223_active_cleaning_dashboard_status_precedence.sql','20261110235315'],
 ['20261110235651_native_active_session_gps_binding.sql','20261110235935'],
 ['20261111160601_active_work_gps_reader_policy.sql','20261111161430'],
 ['20261113132242_native_provider_best_effort_timing.sql','20261113225605'],
 ['20261111172325_assigned_phone_location.sql','20261113225713'],
 ['20261113164433_approved_manual_exact_shift_count_compatibility.sql','20261113225746'],
 ['20261115094558_manual_off_day_phone_targets.sql','20261115101824'],
 ['20261115133604_native_alert_generation_pending.sql','20261115162648'],
]);
/** Exact full reconstruction order, never a claim that migrations were applied. */
export function readMigrationReplayPlan(root=process.cwd()){
 root=resolve(root);const dir=join(root,'supabase/migrations'),manifestPath=join(root,'supabase/canonical/migration-replay-order.json');
 const present=readdirSync(dir).filter(name=>name.endsWith('.sql')).sort();
 if(!existsSync(manifestPath))failure('The exact migration replay manifest is required.');
 const stat=lstatSync(manifestPath);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>512*1024)failure('Invalid migration replay manifest file.');
 const bytes=readFileSync(manifestPath);let doc;try{doc=JSON.parse(bytes);}catch{failure('Migration replay manifest is not JSON.');}
 const paired=doc?.schema==='custodial.migration-replay-order.v2';
 if((!paired&&doc?.schema!=='custodial.migration-replay-order.v1')||!COMMIT.test(doc.base_source_commit||'')||!Array.isArray(doc.phases)||doc.phases.length!==(paired?3:2)
  ||doc.phases[0]?.kind!=='verified_main_source_prefix'||doc.phases[1]?.kind!=='forward_source_after_prefix'
  ||(paired&&(!COMMIT.test(doc.integration_base_source_commit||'')||doc.phases[2]?.kind!=='paired_native_alert_source_after_current_forward'))
  ||doc.production_execution_authorized!==false)failure('Migration replay manifest has an unsupported scope.');
 const useInstalledOrder=[inspectionReplayManifestSha256,inspectionReleaseManifestSha256].includes(sha(bytes));
 const ordered=[],seen=new Set();
 for(const phase of doc.phases){
  if(!Array.isArray(phase.files)||!phase.files.length||phase.files.length>1024)failure('Migration phase is empty or oversized.');let previous='';
  for(const item of phase.files){
   const orderKey=(useInstalledOrder && installedVersions.get(item?.name)) || item?.name;
   if(!item||Object.keys(item).sort().join(',')!=='name,sha256'||!FILE.test(item.name||'')||!HASH.test(item.sha256||'')
    ||seen.has(item.name)||orderKey<=previous)failure('Migration phase contains a duplicate, invalid or unordered filename.');
   const file=join(dir,item.name);let st;try{st=lstatSync(file);}catch{failure('A source migration is missing.');}
   if(!st.isFile()||st.isSymbolicLink()||st.size>16*1024*1024||sha(readFileSync(file))!==item.sha256)failure('A source migration differs from its declared bytes: '+item.name);
   previous=orderKey;seen.add(item.name);ordered.push(item.name);
  }
 }
 if(present.length!==ordered.length||present.some(name=>!seen.has(name)))failure('The replay manifest omits or adds a migration.');
 return Object.freeze({schema:doc.schema,baseSourceCommit:doc.base_source_commit,integrationBaseSourceCommit:paired?doc.integration_base_source_commit:null,files:Object.freeze(ordered),manifestSha256:sha(bytes),baseCount:doc.phases[0].files.length,forwardCount:doc.phases.slice(1).reduce((count,phase)=>count+phase.files.length,0),pairedAlertCount:paired?doc.phases[2].files.length:0});
}
export function migrationReplayNames(root=process.cwd()){return [...readMigrationReplayPlan(root).files];}


// The inspection migrations follow the complete installed 413–429 history. Keep
// the original 311-file capture independently verifiable, including its bytes.
export const inspectionReleaseManifestSha256='f5b2ef5b33367b5260705424ffbc8cc26bda694cdd054a96151a4de11ccc8e25';
export const inspectionReplayManifestSha256='ee444398b9b6600264d123d98a0c95d59b53257074fc2f774ef8da506022e65c';
export function inspectionReplayPredecessor(bytes){
 let releaseTail=[];
 if(sha(bytes)===inspectionReleaseManifestSha256){
  const release=JSON.parse(bytes);
  releaseTail=release.phases.at(-1).files.splice(-2);
  bytes=Buffer.from(JSON.stringify(release,null,2)+'\n');
 }
 if(sha(bytes)!==inspectionReplayManifestSha256)failure('Inspection replay manifest has changed.');
 const manifest=JSON.parse(bytes);
 const append=manifest.phases.at(-1).files.splice(-19);
 const predecessor=Buffer.from(JSON.stringify(manifest,null,2)+'\n');
 if(sha(predecessor)!=='84ac9ee339abf929a2d50c411b0c69b4cb05699f71fa13ee9ddb17606cd5dabe')failure('Inspection replay predecessor differs from the captured source.');
 return {predecessor,append:[...append,...releaseTail]};
}
