import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {projectScheduleCatalog} from '../schedule-stage-catalog.mjs';
import {readFileSync} from 'node:fs';
import {APPLICATION_PRIVATE_SCHEMAS,SCHEMA_CATALOG_NAMES,fingerprintSchemaCatalog} from '../schema-fingerprint-catalog.mjs';

const read=f=>readFileSync(new URL('../../'+f,import.meta.url),'utf8');
const schedulerFunctions=JSON.parse(read('scripts/scheduler-post438-functions.json'));
const managerFunctions=JSON.parse(read('scripts/schedule-manager-functions.json'));
const tableRules=JSON.parse(read('scripts/schedule-stage-tables.json'));
const routines=JSON.parse(read('scripts/schedule-stage-routines.json'));
const viewer=read('proposals/viewer-cleaning-counts.review.sql').split('$ddl$')[1];
const oldViewer=read('proposals/viewer-cleaning-counts-inverse.review.sql').split('$ddl$')[1];
const manager='static_weekly_control_plane';
const owner='migration_owner';
const coverall='custodial_coverall';
const guards={
  dated_staffing_baselines:'immutable',dated_staffing_lunch_proofs:'immutable',absence_alert_observations:'immutable',
  regular_hires:'regular_hire_immutable',regular_hire_placements:'regular_placement_immutable',
  regular_week_confirmations:'regular_week_immutable',regular_week_continuations:'regular_week_continuation_immutable',
  regular_week_native_admissions:'regular_week_native_immutable',regular_week_native_frames:'regular_week_native_immutable'
};
export function fixtureCatalog(count,records){
  const c=Object.fromEntries(SCHEMA_CATALOG_NAMES.map(n=>[n,[]]));
  c.private_schema_owners=APPLICATION_PRIVATE_SCHEMAS.map(schema_name=>({schema_name,owner_name:owner}));
  c.recovery_schema_owners=[{schema_name:'custodial_recovery',owner_name:owner}];
  for(const {name,fields} of records){
    const [schema_name,table_name]=name.split('.'),t={schema_name,table_name};
    c.tables.push({...t,owner_name:owner,rls_enabled:true,rls_forced:false,relation_kind:'r'});
    for(const [column_name,data_type] of fields)c.columns.push({...t,column_name,data_type,not_null:false,default_expression:null});
    if(table_name==='manual_application_bindings'){
      c.constraints.push({...t,constraint_name:'manual_application_bindings_origin_check',constraint_type:'c',
        validated:true,definition:count>=482?
          "CHECK (origin = 'MANUAL_INITIAL'::text AND regular_week_publication_id IS NULL OR origin = 'REGULAR_WEEK'::text"+
          " AND regular_week_publication_id IS NOT NULL AND regular_week_publication_id = publication_id"+
          " AND predecessor_publication_id IS NOT NULL AND initial_projection_id = original_projection_id"+
          " AND activation_operation_id IS NULL AND activation_receipt_json IS NULL AND activation_receipt_digest IS NULL)":
          "CHECK (origin = 'MANUAL_INITIAL'::text)"});
      if(count>=482)c.constraints.push({...t,constraint_name:'manual_application_bindings_regular_week_publication_id_fkey',
        constraint_type:'f',validated:true,definition:'FOREIGN KEY (regular_week_publication_id) REFERENCES custodial_coverall.regular_week_native_admissions(publication_id)'});
    }
    if(!guards[table_name])continue;
    // PostgreSQL reports one index for each primary or unique constraint.
    const keys={
      dated_staffing_baselines:['operation_id'],dated_staffing_lunch_proofs:['projection_id'],
      absence_alert_observations:['service_date, authority_revision'],
      regular_hires:['hire_id','employee_id','actor_id, idempotency_key'],
      regular_hire_placements:['hire_id','incumbency_id'],
      regular_week_confirmations:['publication_id','manager_id, idempotency_key'],
      regular_week_native_admissions:['publication_id','source_id','version_id'],
      regular_week_native_frames:['publication_id, frame_start'],
      regular_week_continuations:['operation_id','projection_id','publication_id, frame_start',
        'manager_id, idempotency_key','publication_id, frame_start, manager_id, idempotency_key']
    }[table_name];
    for(const [i,cols] of keys.entries()){
      const key=table_name+(i?'_unique_'+i:'_pkey');
      c.constraints.push({...t,constraint_name:key,constraint_type:i?'u':'p',validated:true,
        definition:(i?'UNIQUE':'PRIMARY KEY')+' ('+cols+')'});
      c.indexes.push({...t,index_name:key,is_primary:!i,is_unique:true,backs_constraint:true,
        definition:'CREATE UNIQUE INDEX '+key+' ON '+name+' USING btree ('+cols+')'});
      for(const column of cols.split(', '))c.columns.find(r=>r.table_name===table_name&&r.column_name===column).not_null=true;
    }
    if(table_name==='regular_week_native_admissions'){
      const later=' DEFERRABLE INITIALLY DEFERRED';
      c.columns.find(r=>r.table_name===table_name&&r.column_name==='manager_id').not_null=true;
      for(const [id,ref] of [
        ['publication_id','custodial_coverall.regular_week_confirmations(publication_id)'+later],
        ['version_id','weekly_schedule_versions(version_id)'+later],
        ['source_id','static_weekly_authority_source_documents(source_id)'],
        ['manager_id','ops_manager_managers(manager_id)']
      ])c.constraints.push({...t,constraint_name:'admission_'+id,constraint_type:'f',validated:true,
        definition:'FOREIGN KEY ('+id+') REFERENCES '+ref});
    }
    if(table_name==='regular_week_continuations')
      c.constraints.push({...t,constraint_name:'fixture_frame',constraint_type:'f',validated:true,
        definition:'FOREIGN KEY (publication_id, frame_start) REFERENCES custodial_coverall.regular_week_native_frames(publication_id, frame_start)'});
    if(table_name==='regular_week_native_frames'){
      c.constraints.push({...t,constraint_name:'fixture_continuation',constraint_type:'f',validated:true,
        definition:'FOREIGN KEY (publication_id, frame_start, continuation_manager_id, continuation_key) REFERENCES '+
          'custodial_coverall.regular_week_continuations(publication_id, frame_start, manager_id, idempotency_key) DEFERRABLE INITIALLY DEFERRED'},
        {...t,constraint_name:'fixture_tuple',constraint_type:'c',validated:true,
         definition:'CHECK (num_nonnulls(continuation_manager_id, continuation_key, continuation_xid) = ANY (ARRAY[0, 3]))'});
    }
    const rules=tableRules[table_name];
    for(const col of c.columns.filter(r=>r.schema_name===schema_name&&r.table_name===table_name)){
      col.not_null=!rules.nullable.includes(col.column_name);
      col.default_expression=rules.defaults[col.column_name]??null;
      Object.assign(col,{generated_kind:'',identity_kind:'',collation_name:null});
    }
    // Keep the named fixtures for the publication and continuation tests above.
    for(const [type,definitions] of [['f',rules.references],['c',rules.checks]]){
      for(const [i,definition] of definitions.entries()){
        if(c.constraints.some(r=>r.table_name===table_name&&r.definition===definition))continue;
        c.constraints.push({...t,constraint_name:table_name+'_'+type+i,constraint_type:type,validated:true,definition});
      }
    }
    for(const privilege_type of ['SELECT','INSERT']){
      c.table_grants.push({...t,grantee:'postgres',grantor:owner,privilege_type,is_grantable:false});
    }
    const guard=guards[table_name];
    const fence=table_name==='dated_staffing_lunch_proofs'?'restore_fence':'custodial_disaster_restore_mutation_fence';
    for(const [trigger_name,events,action] of [[guard,'DELETE OR UPDATE','ROW EXECUTE FUNCTION static_weekly_reject_update_delete()'],
      [fence,'INSERT OR DELETE OR UPDATE OR TRUNCATE','STATEMENT EXECUTE FUNCTION custodial_dr.guard_application_mutation()']])
      c.triggers.push({...t,trigger_name,enabled:'A',definition:'CREATE TRIGGER '+trigger_name+' BEFORE '+events+' ON '+name+' FOR EACH '+action});
  }
  if(count>=462)for(const [table_name,which] of [['weekly_schedule_exception_commands','exception'],['weekly_schedule_compiled_projections','projection']])
    c.constraints.push({schema_name:'public',table_name,constraint_name:'weekly_schedule_'+which+'_no_retired_rebalance',
      constraint_type:'c',definition:which==='exception'?
        "CHECK (exception_type <> 'nine_forty_five_rebalance'::text) NOT VALID":
        "CHECK (NOT (projection_envelope -> 'applied_exceptions'::text) @> jsonb_build_array(jsonb_build_object('type', 'nine_forty_five_rebalance'))) NOT VALID",validated:false});
  c.functions.push({schema_name:'public',function_name:'public_viewer_dashboard_snapshot',identity_arguments:'',
    definition:count===483?viewer:oldViewer,owner_name:owner});
  c.routine_grants.push({schema_name:'public',function_name:'public_viewer_dashboard_snapshot',identity_arguments:'',
    privilege_type:'EXECUTE',grantee:'fixture_viewer',grantor:owner,is_grantable:false});
  for(const end of [462,482])if(count>=end)for(const [name,identity_arguments] of Object.entries(routines[end])){
    const [schema_name,function_name]=name.split('.'),id={schema_name,function_name,identity_arguments};
    c.functions.push({...id,owner_name:owner,definition:'fixture '+name,comment:null});
    c.routine_grants.push({...id,privilege_type:'EXECUTE',grantee:schema_name==='public'?manager:owner,grantor:owner,is_grantable:false});
  }
  // Some Scheduler routines are replaced a second time in Manager.
  const existing={...schedulerFunctions.replaced,...managerFunctions.replaced};
  for(const [name,entry] of Object.entries(existing)){
    const [schema_name,function_name]=name.split('.');
    if(Object.hasOwn(routines[462],name))continue;
    c.functions.push({schema_name,function_name,identity_arguments:entry.args,definition:'earlier '+name,owner_name:owner,comment:null});
  }
  // Exercise actual Foundation bodies at entry, including the unchanged
  // policy, which is deliberately absent from the replacement inventory.
  const definitions=JSON.parse(read('scripts/fixtures/teton438-pg17-functions.json'));
  const foundation=JSON.parse(read('scripts/teton438-pg17-catalog.json')).after;
  for(const {definition_sha256,...metadata} of foundation.functions){
    const definition=definitions[metadata.function_name+':after'];
    assert.equal(createHash('sha256').update(definition).digest('hex'),definition_sha256);
    const existing=c.functions.find(r=>r.schema_name===coverall&&r.function_name===metadata.function_name);
    if(existing)existing.definition=definition;
    else c.functions.push({...metadata,definition});
  }
  c.routine_grants.push(...foundation.routine_grants);
  c.functions.push({schema_name:'custodial_leadership_private',function_name:'execute',
    identity_arguments:'p_action text, p_data jsonb',definition:definitions['execute:after'],owner_name:owner,comment:null});
  // The Manager SQL calls this helper and must leave it unchanged.
  c.functions.push({schema_name:'public',function_name:'static_weekly_digest_jsonb',
    identity_arguments:'p_value jsonb',definition:'unchanged helper',owner_name:owner,comment:null});
  return c;
}

// Synthetic owners report the same metadata shape as the PostgreSQL reader.
// The fixture carries independent expected hashes, never copies of SQL bodies.
export function fixtureObservation(count,records){
  const c=fixtureCatalog(count,records);
  const observed=projectScheduleCatalog(c);
  for(const row of observed.catalog.functions){
    const name=row.schema_name+'.'+row.function_name;
    const scheduler=schedulerFunctions.replaced[name];
    const manager=managerFunctions.replaced[name];
    if(manager&&count>=482)row.definition_sha256=manager.after;
    else if(scheduler)row.definition_sha256=count<462?scheduler.before:scheduler.after;
    else if(manager)row.definition_sha256=manager.before;
    else row.definition_sha256=schedulerFunctions.added[name]??managerFunctions.added[name]??row.definition_sha256;
  }
  return observed;
}

export function checkCatalogCases(label,bound,fixture){
  const cases=[
    ['source','incomplete catalog',c=>{delete c.schema_grants;}],
    ['target','changed grant',c=>{c.routine_grants[0].grantee='PUBLIC';}],
    ['target','unexpected policy',c=>c.policies.push({policy_name:'extra'})],
    ['rollback','changed role',c=>c.role_memberships.push({role_name:'other'})],
    ['interrupted','changed definition',c=>{c.functions[0].definition_sha256='1'.repeat(64);}]
  ];
  if(label==='Viewer')cases.push(['target','different Viewer computation',c=>{c.functions[0].definition_sha256='1'.repeat(64);}]);
  else{
    const name=label==='Scheduler'?'dated_staffing_lunch_proofs':'regular_week_native_frames';
    const fn=label==='Scheduler'?'assert_dated_staffing_lunch':'static_weekly_publish_regular_week';
    cases.push(['target','absent routine',c=>{c.functions=c.functions.filter(r=>r.function_name!==fn);}],
      ['target','missing permission',c=>{c.routine_grants=c.routine_grants.filter(r=>r.function_name!==fn);}],
      ['target','wrong signature',c=>{for(const rows of [c.functions,c.routine_grants])rows.find(r=>r.function_name===fn).identity_arguments='';}],
      ['target','disabled guard',c=>{c.triggers.find(r=>r.table_name===name).enabled='O';}],
      ['target','unrestricted table',c=>{c.tables.find(r=>r.table_name===name).rls_enabled=false;}],
      ['target','direct access',c=>{c.table_grants.find(r=>r.table_name===name).grantee=manager;}]);
  }
  // The catalog normalizes both installation roles as migration_owner.
  // A permission granted to the other role cannot establish owner access.
  const permissionCases=(phase,name)=>{
    for(const privilege of ['SELECT','INSERT']){
      cases.push([phase,name+' missing '+privilege,c=>{
        c.table_grants=c.table_grants.filter(r=>r.table_name!==name||r.privilege_type!==privilege);
      }]);
    }
    cases.push([phase,name+' insert granted only to the other installer',c=>{
      c.table_grants.find(r=>r.table_name===name&&r.privilege_type==='INSERT').grantee='supabase_admin';
    }],[phase,name+' forced row policy',c=>{c.tables.find(r=>r.table_name===name).rls_forced=true;}]);
  };
  permissionCases(label==='Scheduler'?'target':'source','absence_alert_observations');
  if(label!=='Scheduler'){
    const phase=label==='Manager'?'target':'source';
    permissionCases(phase,'regular_hires');
    permissionCases(phase,'regular_week_continuations');
  }
  function changeRule(name,part,replacement){
    return c=>{
      const row=c.constraints.find(x=>x.constraint_name===name);
      assert.ok(row.definition.includes(part));
      row.definition=row.definition.replace(part,replacement);
    };
  }
  const origin='manual_application_bindings_origin_check';
  const when=label==='Scheduler'?'target':'source';
  cases.push([when,'retirement of the wrong command',changeRule('weekly_schedule_exception_no_retired_rebalance',
      'nine_forty_five_rebalance','manager_correction')],
    [when,'wrong projection field',changeRule('weekly_schedule_projection_no_retired_rebalance',
      'applied_exceptions','apply')],
    ['source','missing manual origin',changeRule(origin,'MANUAL_INITIAL','UNRELATED')]);
  if(label!=='Scheduler'){
    const phase=label==='Manager'?'target':'source';
    cases.push([phase,'unlinked regular week',changeRule(origin,'regular_week_publication_id IS NOT NULL','regular_week_publication_id IS NULL')],
      [phase,'link to a different publication',changeRule(origin,' = publication_id',' <> publication_id')],
      [phase,'missing projection match',changeRule(origin,' AND initial_projection_id = original_projection_id','')],
      [phase,'wrong activation proof',changeRule(origin,'activation_receipt_digest IS NULL','activation_receipt_digest IS NOT NULL')],
      [phase,'missing publication foreign key',c=>{c.constraints=c.constraints.filter(r=>r.constraint_type!=='f');}]);
  }
  function removeKey(table,cols){
    return c=>{
      const key=c.constraints.find(r=>r.table_name===table&&r.definition==='UNIQUE ('+cols+')');
      assert.ok(key);
      c.constraints=c.constraints.filter(r=>r!==key);
      c.indexes=c.indexes.filter(r=>r.index_name!==key.constraint_name);
    };
  }
  function shrinkPrimary(table,first){
    return c=>{
      const key=c.constraints.find(r=>r.table_name===table&&r.constraint_type==='p');
      key.definition='PRIMARY KEY ('+first+')';
      const index=c.indexes.find(r=>r.index_name===key.constraint_name);
      index.definition=index.definition.replace(/btree .+$/,'btree ('+first+')');
    };
  }
  cases.push([when,'one absence revision per day',shrinkPrimary('absence_alert_observations','service_date')],
    [when,'wrong lunch index columns',c=>{
      const row=c.indexes.find(r=>r.table_name==='dated_staffing_lunch_proofs');
      row.definition=row.definition.replace('projection_id','document_identity');
    }],
    [when,'unbound staffing index',c=>{c.indexes.find(r=>r.table_name==='dated_staffing_baselines').index_name='other';}]);
  if(label!=='Scheduler'){
    const phase=label==='Manager'?'target':'source';
    const deferred=' DEFERRABLE INITIALLY DEFERRED';
    for(const field of ['version_id','publication_id']){
      const name='admission_'+field;
      cases.push([phase,'immediate '+field,changeRule(name,deferred,'')],
        [phase,'initially immediate '+field,changeRule(name,deferred,' DEFERRABLE')],
        [phase,'unvalidated '+field,c=>{c.constraints.find(r=>r.constraint_name===name).validated=false;}],
        [phase,'missing '+field,c=>{c.constraints=c.constraints.filter(r=>r.constraint_name!==name);}],
        [phase,'additional immediate '+field,c=>{
          const row=c.constraints.find(r=>r.constraint_name===name);
          c.constraints.push({...row,constraint_name:'earlier_'+name,definition:row.definition.replace(deferred,'')});
        }]);
    }
    cases.push([phase,'wrong source document',changeRule('admission_source_id','source_documents(source_id)','source_documents(other_id)')],
      [phase,'missing manager link',c=>{c.constraints=c.constraints.filter(r=>r.constraint_name!=='admission_manager_id');}],
      [phase,'nullable approving manager',c=>{
        c.columns.find(r=>r.table_name==='regular_week_native_admissions'&&r.column_name==='manager_id').not_null=false;
      }]);
    cases.push([phase,'one week per publication',shrinkPrimary('regular_week_native_frames','publication_id')],
      [phase,'multiple hires for one employee',removeKey('regular_hires','employee_id')],
      [phase,'duplicate hire saves',removeKey('regular_hires','actor_id, idempotency_key')],
      [phase,'duplicate placements',removeKey('regular_hire_placements','incumbency_id')],
      [phase,'duplicate confirmations',removeKey('regular_week_confirmations','manager_id, idempotency_key')],
      [phase,'duplicate versions',removeKey('regular_week_native_admissions','version_id')],
      [phase,'duplicate sources',removeKey('regular_week_native_admissions','source_id')],
      [phase,'duplicate weekly continuations',removeKey('regular_week_continuations','publication_id, frame_start')],
      [phase,'duplicate continuation saves',removeKey('regular_week_continuations','manager_id, idempotency_key')],
      [phase,'duplicate projections',removeKey('regular_week_continuations','projection_id')],
      [phase,'missing continuation identity',removeKey('regular_week_continuations','publication_id, frame_start, manager_id, idempotency_key')],
      [phase,'nullable hire identity',c=>{c.columns.find(r=>r.table_name==='regular_hires'&&r.column_name==='employee_id').not_null=false;}],
      [phase,'extra unique publication index',c=>{
        const row=c.indexes.find(r=>r.table_name==='regular_week_native_frames');
        c.indexes.push({...row,is_primary:false,backs_constraint:false,index_name:'extra',
          definition:'CREATE UNIQUE INDEX extra ON custodial_coverall.regular_week_native_frames USING btree (publication_id)'});
      }],
      [phase,'immediate continuation reference',changeRule('fixture_continuation',' DEFERRABLE INITIALLY DEFERRED','')],
      [phase,'mismatched continuation week',changeRule('fixture_frame','frame_start','recorded_at')],
      [phase,'partially filled continuation',changeRule('fixture_tuple','0, 3','0, 1, 3')]);
  }
  // Confirm that even an empty table must accept the intended writes.
  const column=(name,key,patch)=>c=>{
    const col=c.columns.find(r=>r.table_name===name&&r.column_name===key);
    assert.ok(col);
    for(const [field,value] of Object.entries(patch))assert.notEqual(col[field],value);
    Object.assign(col,patch);
  };
  const missing=(table,part)=>c=>{
    const index=c.constraints.findIndex(r=>r.table_name===table&&r.definition.includes(part));
    assert.ok(index>=0);
    c.constraints.splice(index,1);
  };
  cases.push(
    [when,'detached staffing baseline',missing('dated_staffing_baselines','REFERENCES custodial_coverall.recurring_materialization_operations')],
    [when,'detached staffing lunch proof',missing('dated_staffing_lunch_proofs','REFERENCES weekly_schedule_compiled_projections')],
    [when,'nullable lunch document',column('dated_staffing_lunch_proofs','document_json',{not_null:false})],
    [when,'generated staffing record',column('dated_staffing_baselines','envelope',{generated_kind:'s'})],
    [when,'extra absence restriction',c=>c.constraints.push({schema_name:coverall,table_name:'absence_alert_observations',
      constraint_type:'c',constraint_name:'nothing',validated:true,definition:'CHECK (false)'})]);
  if(label!=='Scheduler'){
    const phase=label==='Manager'?'target':'source';
    cases.push(
      [phase,'hire without roster slot',missing('regular_hires','REFERENCES weekly_roster_slots')],
      [phase,'hire without actor',missing('regular_hires','FOREIGN KEY (actor_id)')],
      [phase,'partially recorded hire identity',missing('regular_hires','num_nonnulls')],
      [phase,'placement without hire',missing('regular_hire_placements','FOREIGN KEY (hire_id)')],
      [phase,'placement without roster assignment',missing('regular_hire_placements','FOREIGN KEY (incumbency_id)')],
      [phase,'confirmation without publication',missing('regular_week_confirmations','REFERENCES weekly_schedule_publications')],
      [phase,'frame without admission',missing('regular_week_native_frames','FOREIGN KEY (publication_id)')],
      [phase,'continuation without approval',missing('regular_week_continuations','FOREIGN KEY (approving_manager_id)')],
      [phase,'unbounded calendar week',missing('regular_week_continuations','frameEnd')],
      [phase,'altered placement time default',column('regular_hire_placements','placed_at',{default_expression:'now()'})],
      [phase,'missing empty delivery default',column('regular_week_confirmations','empty_delivery_dates',{default_expression:null})],
      [phase,'required optional hire account',column('regular_hires','claimed_account_id',{not_null:true})],
      [phase,'changed hire name collation',column('regular_hires','display_name',{collation_name:'C'})],
      [phase,'automatic continuation requiring a device',column('regular_week_continuations','device_id',{not_null:true})],
      [phase,'unchecked confirmation receipts',c=>{
        c.constraints.find(r=>r.table_name==='regular_week_confirmations'&&r.definition.includes('receipt_digest')).validated=false;
      }]);
  }
  if(label==='Manager')test('Manager catalog hashes original PostgreSQL text and preserves the complete fingerprint',()=>{
    const c=fixtureCatalog(482,[]),first=c.functions[0];
    const expected=fingerprintSchemaCatalog(c).fingerprint;
    const {catalog,fingerprint}=projectScheduleCatalog(c);
    assert.equal(fingerprint,expected);
    assert.ok(!Object.hasOwn(catalog.functions[0],'definition'));
    assert.equal(catalog.functions[0].definition_sha256,createHash('sha256').update(first.definition).digest('hex'));
    first.definition_sha256='a'.repeat(64);
    assert.throws(()=>projectScheduleCatalog(c),/database definition/);
    delete first.definition_sha256;
    first.definition='';
    assert.throws(()=>projectScheduleCatalog(c),/database definition/);
  });
  function alterFunction(name,definition){
    return c=>{
      const row=c.functions.find(r=>r.schema_name+'.'+r.function_name===name);
      assert.ok(row&&row.definition_sha256!==definition);
      row.definition_sha256=definition;
    };
  }
  const roster='public.static_weekly_v6_read_roster_dated_base';
  const changed='a'.repeat(64);
  if(label!=='Scheduler'){
    const phase=label==='Manager'?'target':'source';
    cases.push([phase,'earlier roster reader',alterFunction(roster,managerFunctions.replaced[roster].before)],
      [phase,'earlier derived staffing helper',alterFunction('custodial_coverall.dated_staffing_permission',
        managerFunctions.replaced['custodial_coverall.dated_staffing_permission'].before)],
      [phase,'altered calendar writer',alterFunction('public.static_weekly_issue_calendar',changed)],
      [phase,'altered approved dates',alterFunction('public.static_weekly_approved_calendar',changed)],
      [phase,'altered hire eligibility',alterFunction('custodial_coverall.require_regular_opening',changed)],
      [phase,'altered employee day',alterFunction('public.static_weekly_v5_read_employee_day_single_location_base',changed)]);
  }
  if(label==='Manager'){
    cases.push(['source','already changed roster reader',alterFunction(roster,managerFunctions.replaced[roster].after)],
      ['source','unrecognized roster reader',alterFunction(roster,changed)],
      ['target','change to called helper',alterFunction('public.static_weekly_digest_jsonb','b'.repeat(64))],
      ['source','missing predecessor reader',c=>{c.functions=c.functions.filter(r=>r.function_name!=='static_weekly_v6_read_roster_dated_base');}]);
  }
  if(label==='Scheduler')cases.push(
    ['target','change to called digest helper',alterFunction('public.static_weekly_digest_jsonb',changed)],
    ['target','wrong absence baseline',alterFunction('custodial_coverall.absence_alert_before',changed)],
    ['target','different lunch validator',alterFunction('custodial_coverall.assert_dated_staffing_lunch',changed)],
    ['target','wrong accepted week',alterFunction('custodial_coverall.assert_accepted_seven_update_data',changed)],
    ['target','altered prior routes',alterFunction('custodial_coverall.prior_accepted_route_candidates',changed)]);
  const accept='public.static_weekly_v11_accept_staffing_command';
  const priorToAlerts='75d87fb8b2215665e81355effd0876b9cedf2ac5595028ccc48ea09d76f12391';
  if(label==='Scheduler')cases.push(
    ['source','already edited confirmation',alterFunction(accept,schedulerFunctions.replaced[accept].after)],
    ['source','unknown first lunch validator',alterFunction('public.static_weekly_v8_assert_lunch_document',changed)],
    ['target','confirmation without alerts',alterFunction(accept,priorToAlerts)],
    ['target','altered third absence',alterFunction('public.static_weekly_coverall_accept_companion',changed)],
    ['target','missing service date',alterFunction('public.static_weekly_manual_projection_view_basis',changed)],
    ['target','outdated Hospital reminder',alterFunction('custodial_coverall.with_hospital_monday_reminder',changed)],
    ['target','missing Scheduler change',alterFunction('public.static_weekly_v8_assert_lunch_document',
      schedulerFunctions.replaced['public.static_weekly_v8_assert_lunch_document'].before)]);
  if(label==='Manager')cases.push(
    ['source','earlier confirmation without alerts',alterFunction(accept,priorToAlerts)],
    ['target','old manual-only CoverAll choice',alterFunction('public.static_weekly_prepare_coverall_choice',
      schedulerFunctions.replaced['public.static_weekly_prepare_coverall_choice'].after)],
    ['target','earlier confirmation with no alert capture',alterFunction(accept,
      '6d55d72341856105a90f88ce31e6d392b1d9a353e4ac6ce1c27af19a34f3a4fd')]);
  if(label!=='Scheduler')cases.push(
    ['source','altered dated lunch',alterFunction('custodial_coverall.assert_dated_staffing_lunch',changed)],
    ['source','altered Teton reader',alterFunction('custodial_coverall.teton_weekly_view_items',changed)],
    ['source','altered standing comparison',alterFunction('custodial_coverall.absence_alert_standing_day',changed)]);
  if(label==='Scheduler')cases.push(['target','incorrect input for Manager',alterFunction(roster,changed)]);
  for(const [phase,desc,mutate] of cases)test(label+' catalog refuses '+desc+' at '+phase,async()=>{
    const {owner}=fixture(),read=owner.scheduleRecords,rollback=owner.rollback,body=owner.body;
    let seen=0,rolled=false,unlocks=0,discard=0,started=false;
    owner.scheduleRecords=async()=>{
      const state=await read();
      if(rolled?['rollback','interrupted'].includes(phase):phase===(seen++?'target':'source'))mutate(state.catalog);
      return state;
    };
    owner.body=async(...args)=>{started=true;if(phase==='interrupted')throw Error('partial body');return body(...args);};
    owner.rollback=async()=>{await rollback();rolled=true;};
    owner.releaseSessionLock=async()=>{unlocks++;return true;};
    owner.discard=async()=>{discard++;};
    await assert.rejects(bound.checkIsolated(owner),/schedule catalog/i);
    assert.equal(started,phase!=='source');assert.equal(rolled,true);
    const unsafe=['rollback','interrupted'].includes(phase);
    assert.equal(unlocks,unsafe?0:4);assert.equal(discard,unsafe?1:0);
  });
}

// Check the inventory independently of the generated catalog fixtures. Two
// functions are stored in a reviewed JSON block and five inherit signatures
// from pre-existing writers. None of the SQL is executed here.
export function checkRoutineInventory(plans){
  const original=JSON.parse(read('supabase/canonical/schema-fingerprint-input.json')).functions;
  for(const {plan} of plans.slice(0,2)){
    const end=plan.expected_target_ledger_count;
    let sql=plan.pending.map(u=>u.body).join('\n');
    if(end===462){
      const embedded=JSON.parse(sql.split('$target_defs$')[1]).filter(r=>r.new);
      assert.equal(embedded.length,2);
      for(const r of embedded)sql+='\n'+r.definition;
    }
    const seen={};
    for(const [,name,args] of sql.matchAll(/^\s*create function\s+([\w.]+)\s*\(([^)]*)\)/gmi)){
      assert.ok(!Object.hasOwn(seen,name));
      seen[name]=args.trim().replace(/\s+/g,' ').replace(/,\s*/g,', ').replaceAll('timestamptz','timestamp with time zone');
    }
    const copies=end===462?[
      ['assert_dated_staffing_baseline','static_weekly_manual_assert_recurring_projection'],
      ['assert_dated_staffing_lunch','static_weekly_manual_assert_native_lunch']
    ]:['create_draft','publish_draft','materialize_projection'].map(key=>['regular_week_'+key,'static_weekly_approved_initial_'+key]);
    for(const [helper,parent] of copies){
      const rows=original.filter(r=>r.schema_name==='public'&&r.function_name===parent);
      assert.equal(rows.length,1);
      seen['custodial_coverall.'+helper]=rows[0].identity_arguments;
    }
    assert.deepEqual(seen,routines[end]);
    const publicNames=Object.keys(seen).filter(n=>n.startsWith('public.')).sort();
    const granted=[...sql.matchAll(/^\s*grant execute on function\s+([^;]+?)\s+to static_weekly_control_plane;/gmi)]
      .flatMap(([,list])=>[...list.matchAll(/(public\.\w+)\(/g)].map(m=>m[1])).sort();
    assert.equal(publicNames.length,end===462?0:18);
    assert.deepEqual(granted,publicNames);
  }
}
