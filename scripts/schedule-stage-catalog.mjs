// An isolated catalog comparison. Never return SQL, role lists or application data.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual as equal} from 'node:util';
import {regularWeekDataTables} from './regular-week-preservation.mjs';
import {SCHEMA_CATALOG_NAMES,fingerprintSchemaCatalog} from './schema-fingerprint-catalog.mjs';

const sections=[...SCHEMA_CATALOG_NAMES,'private_schema_owners','recovery_schema_owners'].sort();
const routines=JSON.parse(readFileSync(new URL('./schedule-stage-routines.json',import.meta.url)));
const guards={
  462:{dated_staffing_baselines:'immutable',dated_staffing_lunch_proofs:'immutable',absence_alert_observations:'immutable'},
  482:{regular_hires:'regular_hire_immutable',regular_hire_placements:'regular_placement_immutable',
    regular_week_confirmations:'regular_week_immutable',regular_week_continuations:'regular_week_continuation_immutable',
    regular_week_native_admissions:'regular_week_native_immutable',regular_week_native_frames:'regular_week_native_immutable'}
};
const viewer='public.public_viewer_dashboard_snapshot';
const binding='custodial_coverall.manual_application_bindings';
const owner='migration_owner';
const nameOf=r=>r.schema_name+'.'+r.function_name;
const tableOf=r=>r.schema_name+'.'+r.table_name;
const check=(ok,reason)=>assert.ok(ok,'Schedule catalog '+reason);

// pg_get_constraintdef(oid,true) under the release reader's PostgreSQL 17
// search path. A name and validation flag do not identify the rule.
const retired=[
  ['public.weekly_schedule_exception_commands','weekly_schedule_exception_no_retired_rebalance',
    "CHECK (exception_type <> 'nine_forty_five_rebalance'::text) NOT VALID"],
  ['public.weekly_schedule_compiled_projections','weekly_schedule_projection_no_retired_rebalance',
    "CHECK (NOT (projection_envelope -> 'applied_exceptions'::text) @> jsonb_build_array(jsonb_build_object('type', 'nine_forty_five_rebalance'))) NOT VALID"]
];
const initial="CHECK (origin = 'MANUAL_INITIAL'::text)";
const regular="CHECK (origin = 'MANUAL_INITIAL'::text AND regular_week_publication_id IS NULL"+
  " OR origin = 'REGULAR_WEEK'::text AND regular_week_publication_id IS NOT NULL"+
  " AND regular_week_publication_id = publication_id AND predecessor_publication_id IS NOT NULL"+
  " AND initial_projection_id = original_projection_id AND activation_operation_id IS NULL"+
  " AND activation_receipt_json IS NULL AND activation_receipt_digest IS NULL)";
const link='FOREIGN KEY (regular_week_publication_id) REFERENCES custodial_coverall.regular_week_native_admissions(publication_id)';
const originName='manual_application_bindings_origin_check';
const linkName='manual_application_bindings_regular_week_publication_id_fkey';
const constraint=(row,table,name)=>tableOf(row)===table&&row.constraint_name===name;

// Check both sides of every transition. A later stage must also reject an
// incorrect starting rule, even if it would preserve that rule unchanged.
function checkScheduleRules(c,count){
  function requireRule(table,name,definition,type,validated,present=true){
    const rows=c.constraints.filter(r=>constraint(r,table,name));
    check(present?rows.length===1&&rows[0].constraint_type===type&&rows[0].validated===validated&&
      rows[0].definition===definition:rows.length===0,'unexpected schedule rule '+name);
  }
  for(const [table,name,definition] of retired)requireRule(table,name,definition,'c',false,count>=462);
  requireRule(binding,originName,count>=482?regular:initial,'c',true);
  requireRule(binding,linkName,link,'f',true,count>=482);
}

// The Manager backup inventory already defines the ordered primary keys.
// In particular, publication_id alone would prevent a second service week.
const primaryKeys=new Map([
  ['dated_staffing_baselines',['operation_id']],
  ['dated_staffing_lunch_proofs',['projection_id']],
  ['absence_alert_observations',['service_date','authority_revision']],
  ...regularWeekDataTables().map(t=>[t.table_name,t.primary_key])
]);
const uniqueKeys={
  regular_hires:[['employee_id'],['actor_id','idempotency_key']],
  regular_hire_placements:[['incumbency_id']],
  regular_week_confirmations:[['manager_id','idempotency_key']],
  regular_week_native_admissions:[['version_id'],['source_id']],
  regular_week_continuations:[['projection_id'],['publication_id','frame_start'],['manager_id','idempotency_key'],
    ['publication_id','frame_start','manager_id','idempotency_key']]
};

function checkKeys(c,name,match){
  const primary=primaryKeys.get(name);
  check(primary?.length,'missing primary key specification');
  const expected=[primary,...(uniqueKeys[name]??[])];
  const constraints=c.constraints.filter(match);
  const keys=constraints.filter(r=>['p','u'].includes(r.constraint_type));
  const indexes=c.indexes.filter(match);
  check(keys.length===expected.length&&indexes.length===expected.length,'unexpected schedule keys');
  const columns=c.columns.filter(match);
  for(const [i,fields] of expected.entries()){
    const cols='('+fields.join(', ')+')';
    const found=keys.filter(r=>r.constraint_type===(i?'u':'p')&&r.validated===true&&
      r.definition===(i?'UNIQUE ':'PRIMARY KEY ')+cols);
    check(found.length===1&&fields.every(f=>columns.some(r=>r.column_name===f&&r.not_null===true)),
      'wrong or nullable schedule key');
    // PostgreSQL may shorten generated names. Bind each observed constraint
    // to its own index using the returned name, then compare ordered columns.
    const key=found[0].constraint_name;
    const matches=indexes.filter(r=>r.index_name===key);
    check(matches.length===1&&matches[0].is_primary===(i===0)&&matches[0].is_unique===true&&
      matches[0].backs_constraint===true&&matches[0].definition==='CREATE UNIQUE INDEX '+key+
        ' ON custodial_coverall.'+name+' USING btree '+cols,'wrong schedule key index');
  }
  function requireLink(type,definition){
    check(constraints.filter(r=>r.constraint_type===type&&r.validated===true&&r.definition===definition).length===1,
      'wrong reference or check on '+name);
  }
  if(name==='regular_week_native_admissions'){
    // The writer records the admission before the draft version exists.
    // Confirmation follows publication. Even a second immediate reference
    // beside a correct deferred one would reject that sequence.
    const deferred=' DEFERRABLE INITIALLY DEFERRED';
    check(constraints.filter(r=>r.constraint_type==='f').length===4,'unexpected admission references');
    requireLink('f','FOREIGN KEY (publication_id) REFERENCES '+
      'custodial_coverall.regular_week_confirmations(publication_id)'+deferred);
    requireLink('f','FOREIGN KEY (version_id) REFERENCES weekly_schedule_versions(version_id)'+deferred);
    requireLink('f','FOREIGN KEY (source_id) REFERENCES static_weekly_authority_source_documents(source_id)');
    requireLink('f','FOREIGN KEY (manager_id) REFERENCES ops_manager_managers(manager_id)');
    check(columns.some(r=>r.column_name==='manager_id'&&r.not_null===true),'missing admission manager');
  }
  if(name==='regular_week_native_frames'){
    requireLink('f','FOREIGN KEY (publication_id, frame_start, continuation_manager_id, continuation_key) REFERENCES '+
      'custodial_coverall.regular_week_continuations(publication_id, frame_start, manager_id, idempotency_key) DEFERRABLE INITIALLY DEFERRED');
    requireLink('c','CHECK (num_nonnulls(continuation_manager_id, continuation_key, continuation_xid) = ANY (ARRAY[0, 3]))');
  }
  if(name==='regular_week_continuations')
    requireLink('f','FOREIGN KEY (publication_id, frame_start) REFERENCES custodial_coverall.regular_week_native_frames(publication_id, frame_start)');
}

function checkTable(c,name,immutable,records){
  const table='custodial_coverall.'+name;
  const match=r=>tableOf(r)===table;
  const tables=c.tables.filter(match),[row]=tables;
  check(tables.length===1&&row.owner_name===owner&&row.relation_kind==='r'&&row.rls_enabled===true,
    'private table protection changed');
  const columns=c.columns.filter(match).map(r=>[r.column_name,r.data_type]);
  check(equal(columns,records.find(r=>r.name===table)?.fields),'column layout differs from record scan');
  const grants=c.table_grants.filter(match);
  check(grants.length>0&&grants.every(r=>['postgres','supabase_admin'].includes(r.grantee)&&r.grantor===owner),
    'unexpected direct table access');
  checkKeys(c,name,match);
  const fence=name==='dated_staffing_lunch_proofs'?'restore_fence':'custodial_disaster_restore_mutation_fence';
  const triggers=c.triggers.filter(match);
  check(triggers.length===2,'missing protection');
  const requireTrigger=(key,events,action)=>check(triggers.some(r=>r.trigger_name===key&&r.enabled==='A'&&
    r.definition==='CREATE TRIGGER '+key+' BEFORE '+events+' ON '+table+' FOR EACH '+action),'disabled or changed protection');
  requireTrigger(immutable,'DELETE OR UPDATE','ROW EXECUTE FUNCTION static_weekly_reject_update_delete()');
  requireTrigger(fence,'INSERT OR DELETE OR UPDATE OR TRUNCATE','STATEMENT EXECUTE FUNCTION custodial_dr.guard_application_mutation()');
}

function checkRoutine(c,name,args){
  const matches=r=>nameOf(r)===name;
  const fn=c.functions.filter(matches),grants=c.routine_grants.filter(matches);
  const grantee=name.startsWith('public.')?'static_weekly_control_plane':owner;
  check(fn.length===1&&fn[0].owner_name===owner&&fn[0].identity_arguments===args&&fn[0].definition?.length>0,
    'routine missing or changed');
  check(grants.length===1&&grants[0].grantee===grantee&&grants[0].grantor===owner&&
    grants[0].identity_arguments===args&&grants[0].privilege_type==='EXECUTE'&&grants[0].is_grantable===false,
    'routine permission missing or changed');
}

export function scheduleCatalog(input,count,records){
  check(input&&equal(Object.keys(input).sort(),sections)&&sections.every(k=>Array.isArray(input[k])),
    'incomplete observation');
  const {normalized:c,fingerprint}=fingerprintSchemaCatalog(input);
  check(c.private_schema_owners.length===3&&c.recovery_schema_owners.length===1&&
    c.recovery_schema_owners[0].schema_name==='custodial_recovery'&&
    [...c.private_schema_owners,...c.recovery_schema_owners].every(r=>r.owner_name===owner),'schema ownership changed');
  checkScheduleRules(c,count);
  const tables=new Set(c.tables.map(tableOf));
  check(records.every(r=>tables.has(r.name))&&c.columns.length>0&&c.routine_grants.length>0,'incomplete schedule metadata');
  for(const end of [462,482]){
    const added=r=>Object.hasOwn(routines[end],nameOf(r));
    if(count<end){
      check(!c.functions.some(added)&&!c.routine_grants.some(added),'unexpected predecessor routine');
      continue;
    }
    for(const [name,args] of Object.entries(routines[end]))checkRoutine(c,name,args);
    for(const [name,guard] of Object.entries(guards[end]))checkTable(c,name,guard,records);
  }
  const found=c.functions.filter(r=>nameOf(r)===viewer);
  const hash=count===483?'c0a39a993492c98c2d59477ee7d2eaaeab899ec7bb8b0ab59a1fe37427d9f046':
    '524f3c8e7272fa8eff809e907f37800fc4012f3df756c6481214abec6560d19d';
  check(found.length===1&&found[0].identity_arguments===''&&
    createHash('sha256').update(found[0].definition).digest('hex')===hash,'unexpected Viewer definition');
  const counts=Object.fromEntries(sections.map(k=>[k,c[k].length]));
  return {rows:c,summary:{fingerprint,counts}};
}

// New tables have separate layout and protection checks. Retain the entire
// catalog for the final rollback comparison, including all constraint text.
export function compareScheduleCatalog(before,after,plan){
  const end=plan.expected_target_ledger_count;
  const a=before.rows,b=after.rows;
  const added=r=>r.schema_name==='custodial_coverall'&&Object.hasOwn(guards[end]??{},r.table_name);
  const helper=r=>Object.hasOwn(routines[end]??{},nameOf(r));
  const reference=r=>tableOf(r)===binding&&r.column_name==='regular_week_publication_id';
  const origin=r=>constraint(r,binding,originName);
  const skip=new Set();
  // Exclude only the exact changes already checked on each snapshot.
  if(end===462)for(const [table,name] of retired)skip.add(b.constraints.find(r=>constraint(r,table,name)));
  if(end===482){
    const cols=b.columns.filter(reference);
    check(cols.length===1&&cols[0].data_type==='uuid'&&cols[0].not_null===false&&cols[0].default_expression===null,
      'unexpected publication reference');
    skip.add(cols[0]);skip.add(b.constraints.find(origin));skip.add(b.constraints.find(r=>constraint(r,binding,linkName)));
  }
  for(const section of sections){
    let left=a[section],right=b[section];
    if(['tables','columns','indexes','constraints','triggers','table_grants'].includes(section))
      right=right.filter(r=>!added(r)&&!skip.has(r));
    if(section==='constraints'&&end===482)left=left.filter(r=>!origin(r));
    if(section==='routine_grants'||section==='functions')right=right.filter(r=>!helper(r));
    if(section==='functions'){
      // Existing definitions can be rewritten by the reviewed units. Owners,
      // argument lists, comments and permissions must remain identical.
      right=right.map((r,i)=>{
        const prior=left[i];
        if(!prior||prior.definition===r.definition)return r;
        check(end===483?nameOf(r)===viewer:plan.pending.some(u=>u.body.includes(nameOf(r))),
          'unrelated routine changed');
        return {...r,definition:prior.definition};
      });
    }
    check(equal(left,right),'unexpected change in '+section);
  }
}
