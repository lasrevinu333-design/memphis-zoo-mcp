import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {createHash} from 'node:crypto';
import {readMigrationReplayPlan,migrationReplayNames} from './migration-replay-order.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const names=['00000000000000_baseline.sql','20261006113610_deployed_main.sql','20261002090000_forward_scheduler.sql'];
function fixture(){const root=mkdtempSync(join(tmpdir(),'custodial-order-test-'));mkdirSync(join(root,'supabase/migrations'),{recursive:true});mkdirSync(join(root,'supabase/canonical'),{recursive:true});const rows=names.map((name,i)=>{const text=`select ${i};\n`;writeFileSync(join(root,'supabase/migrations',name),text);return{name,sha256:hash(text)};});const doc={schema:'custodial.migration-replay-order.v1',base_source_commit:'a'.repeat(40),production_execution_authorized:false,phases:[{kind:'verified_main_source_prefix',files:rows.slice(0,2)},{kind:'forward_source_after_prefix',files:rows.slice(2)}]};const file=join(root,'supabase/canonical/migration-replay-order.json');const save=()=>writeFileSync(file,JSON.stringify(doc));save();return{root,doc,file,save,close:()=>rmSync(root,{recursive:true,force:true})};}
const change=(label,edit)=>test(label,()=>{const f=fixture();try{edit(f);assert.throws(()=>readMigrationReplayPlan(f.root),error=>error.code==='migration_replay_order_invalid');}finally{f.close();}});
test('main prefix remains before earlier-created forward source',()=>{const f=fixture();try{const p=readMigrationReplayPlan(f.root);assert.deepEqual(p.files,names);assert.equal(p.baseCount,2);assert.equal(p.forwardCount,1);assert.equal(p.manifestSha256,hash(readFileSync(f.file)));assert.deepEqual(migrationReplayNames(f.root),names);}finally{f.close();}});
change('missing manifest cannot silently revert to filename ordering',f=>rmSync(f.file));
change('malformed manifest fails closed',f=>writeFileSync(f.file,'{'));
change('unsupported schema rejected',f=>{f.doc.schema='other';f.save();});
change('manifest cannot claim production authorization',f=>{f.doc.production_execution_authorized=true;f.save();});
change('source commit identity required',f=>{f.doc.base_source_commit=null;f.save();});
change('duplicate across phases rejected',f=>{f.doc.phases[1].files.push(f.doc.phases[0].files[0]);f.save();});
change('omitted migration rejected',f=>{f.doc.phases[0].files.pop();f.save();});
change('extra local migration rejected',f=>writeFileSync(join(f.root,'supabase/migrations/20261007000000_unlisted.sql'),'select 7;'));
change('changed source bytes rejected',f=>writeFileSync(join(f.root,'supabase/migrations',names[0]),'select 99;'));
change('missing declared source rejected',f=>rmSync(join(f.root,'supabase/migrations',names[0])));
change('path escape rejected',f=>{f.doc.phases[1].files[0].name='../outside.sql';f.save();});
change('phase internal disorder rejected',f=>{f.doc.phases[0].files.reverse();f.save();});
change('unknown phase kind rejected',f=>{f.doc.phases[1].kind='skip_missing';f.save();});
change('empty phase rejected',f=>{f.doc.phases[1].files=[];f.save();});
change('symlink migration rejected',f=>{const file=join(f.root,'supabase/migrations',names[0]),target=join(f.root,'target.sql');writeFileSync(target,readFileSync(file));rmSync(file);symlinkSync(target,file);});
change('symlink manifest rejected',f=>{const target=join(f.root,'manifest-copy.json');writeFileSync(target,readFileSync(f.file));rmSync(f.file);symlinkSync(target,f.file);});
test('actual integrated source covers every migration without duplicates',()=>{
 const p=readMigrationReplayPlan(),doc=JSON.parse(readFileSync('supabase/canonical/migration-replay-order.json'));
 // This exact134-file prefix was already present in frozen f42b425c. Do not
 // drop its delegated-CoverAll authority to satisfy the older133 assertion.
 assert.equal(p.baseCount,134);
 assert.equal(hash(JSON.stringify(doc.phases[0].files)),'404c6b0608156f79049ea5b0d2d121e6676db66be9cc9ed2125ee8614a09b8c9');
 assert.ok(p.forwardCount>=91);assert.equal(new Set(p.files).size,p.files.length);
 assert.equal(p.files[132],'20261006162427_custodial_shared_events_recovery_binding.sql');
 assert.equal(p.files[133],'20261006203931_custodial_delegated_coverall.sql');
 assert.ok(p.files.indexOf('20261002110000_event_impact_preview_and_custodial_notes.sql')>133);
});

test('inspection candidate keeps the captured 311-file prefix and orders both inspection migrations after their prerequisites',()=>{
 const plan=readMigrationReplayPlan();
 const manifest=JSON.parse(readFileSync('supabase/canonical/migration-replay-order.json'));
 const prior=JSON.parse(readFileSync('release/production-migration-state.json'));
 const baseline=prior.observed_production.source_authority_migration_count+prior.pending_migrations.length;
 assert.equal(baseline,311);
 const tail=manifest.phases.at(-1).files.splice(-(plan.files.length-baseline));
 assert.equal(hash(JSON.stringify(manifest,null,2)+'\n'),prior.source_binding.source_replay_manifest_sha256);
 assert.deepEqual(tail.map(row=>row.name),[
  '20261104174218_expired_unconsumed_assigned_activation_closure.sql',
  '20261110061622_custodial_activation_digest_callsite_retention.sql',
  '20261110081920_custodial_home_reader_projection_scope.sql',
  '20261110235223_active_cleaning_dashboard_status_precedence.sql',
  '20261110235651_native_active_session_gps_binding.sql',
  '20261111024546_memphis_native_schedule_format.sql',
  '20261111160601_active_work_gps_reader_policy.sql',
  '20261113221252_custodial_manual_event_cohort_intake.sql',
  '20261113225512_custodial_native_departure_v2_qualified.sql',
  '20261113132242_native_provider_best_effort_timing.sql',
  '20261111172325_assigned_phone_location.sql',
  '20261113164433_approved_manual_exact_shift_count_compatibility.sql',
  '20261114005000_custodial_messenger_contact_directory_qualified.sql',
  '20261114045933_custodial_basecamp_birthday_work_qualified.sql',
  '20261115094558_manual_off_day_phone_targets.sql',
  '20261115133604_native_alert_generation_pending.sql',
  '20261122145828_custodial_messenger_direct_open_v82.sql',
  '20261129170000_manager_inspections.sql',
  '20261129170100_manager_inspection_feedback.sql',
 ]);
 assert.equal(plan.files.length,330);
});
