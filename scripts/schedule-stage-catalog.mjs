// An isolated catalog comparison. Never return SQL, role lists or application data.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual as equal} from 'node:util';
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
  check(c.constraints.some(r=>match(r)&&r.constraint_type==='p'&&r.validated===true)&&
    c.indexes.some(r=>match(r)&&r.is_primary&&r.is_unique&&r.backs_constraint),'missing primary key');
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
  const origin=r=>tableOf(r)===binding&&r.constraint_name==='manual_application_bindings_origin_check';
  const foreign=r=>tableOf(r)===binding&&r.constraint_type==='f'&&r.validated===true&&
    r.definition==='FOREIGN KEY (regular_week_publication_id) REFERENCES custodial_coverall.regular_week_native_admissions(publication_id)';
  const skip=new Set();
  if(end===462){
    for(const [table,which] of [['weekly_schedule_exception_commands','exception'],['weekly_schedule_compiled_projections','projection']]){
      const matches=b.constraints.filter(r=>tableOf(r)==='public.'+table&&r.constraint_type==='c'&&
        r.constraint_name==='weekly_schedule_'+which+'_no_retired_rebalance'&&r.validated===false);
      check(matches.length===1,'missing exception restriction');
      skip.add(matches[0]);
    }
  }
  if(end===482){
    const cols=b.columns.filter(reference),origins=b.constraints.filter(origin),links=b.constraints.filter(foreign);
    check(cols.length===1&&cols[0].data_type==='uuid'&&cols[0].not_null===false&&cols[0].default_expression===null,
      'unexpected publication reference');
    check(a.constraints.filter(origin).length===1&&origins.length===1&&origins[0].validated===true&&
      origins[0].constraint_type==='c'&&origins[0].definition.includes('REGULAR_WEEK')&&
      origins[0].definition.includes('regular_week_publication_id')&&links.length===1,'unexpected binding constraints');
    skip.add(cols[0]);skip.add(origins[0]);skip.add(links[0]);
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
