// An isolated catalog comparison. Never return SQL, role lists or application data.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual as equal} from 'node:util';
import {foundationManagerDigest} from './teton438-target.mjs';
import {regularWeekDataTables} from './regular-week-preservation.mjs';
import {SCHEMA_CATALOG_NAMES,fingerprintSchemaCatalog} from './schema-fingerprint-catalog.mjs';

const sections=[...SCHEMA_CATALOG_NAMES,'private_schema_owners','recovery_schema_owners'].sort();
const schedulerFunctions=JSON.parse(readFileSync(new URL('./scheduler-post438-functions.json',import.meta.url)));
const managerFunctions=JSON.parse(readFileSync(new URL('./schedule-manager-functions.json',import.meta.url)));
const tableRules=JSON.parse(readFileSync(new URL('./schedule-stage-tables.json',import.meta.url)));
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
}

// Empty tables can agree byte for byte and still reject every hire or week.
// Compare the PostgreSQL 17 definitions, including validation and deferred
// timing, without relying on the generated names of the constraints.
function checkWriteRules(c,name,match){
  const rules=tableRules[name];
  const rest=c.constraints.filter(r=>match(r)&&!['p','u'].includes(r.constraint_type));
  const definitions=kind=>rest.filter(r=>r.constraint_type===kind).map(r=>r.definition).sort();
  check(rest.every(r=>r.validated===true&&['f','c'].includes(r.constraint_type))&&
    equal(definitions('f'),rules.references)&&equal(definitions('c'),rules.checks),
    'wrong reference or check on '+name);
  for(const col of c.columns.filter(match)){
    const field=col.column_name;
    const expected=Object.hasOwn(rules.defaults,field)?rules.defaults[field]:null;
    check(col.not_null===!rules.nullable.includes(field)&&col.default_expression===expected&&
      col.generated_kind===''&&col.identity_kind===''&&col.collation_name===null,
      'changed write rules on '+name);
  }
}

function checkTable(c,name,immutable,records){
  const table='custodial_coverall.'+name;
  const match=r=>tableOf(r)===table;
  const tables=c.tables.filter(match),[row]=tables;
  check(tables.length===1&&row.owner_name===owner&&row.relation_kind==='r'&&row.rls_enabled===true&&row.rls_forced===false,
    'private table protection changed');
  const columns=c.columns.filter(match).map(r=>[r.column_name,r.data_type]);
  const record=records.find(r=>r.name===table);
  check(equal(columns,record?.fields),'column layout differs from record scan');
  const grants=c.table_grants.filter(match);
  check(grants.length>0&&grants.every(r=>['postgres','supabase_admin'].includes(r.grantee)&&r.grantor===owner),
    'unexpected direct table access');
  // Both readback and insertion must remain available to the same owner.
  // A grant to the other installation role cannot supply a missing right.
  check(['SELECT','INSERT'].every(privilege=>grants.some(r=>
    r.grantee===record.tableOwner&&r.privilege_type===privilege)),
    'missing owner read or insert on '+name);
  checkKeys(c,name,match);
  checkWriteRules(c,name,match);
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
  check(fn.length===1&&fn[0].owner_name===owner&&fn[0].identity_arguments===args&&validHash(fn[0].definition_sha256),
    'routine missing or changed');
  check(grants.length===1&&grants[0].grantee===grantee&&grants[0].grantor===owner&&
    grants[0].identity_arguments===args&&grants[0].privilege_type==='EXECUTE'&&grants[0].is_grantable===false,
    'routine permission missing or changed');
}

const validHash=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);

// Take the complete canonical fingerprint before projecting individual
// definitions. Never accept a digest in place of PostgreSQL's original text.
export function projectScheduleCatalog(input){
  const {normalized:catalog,fingerprint}=fingerprintSchemaCatalog(input);
  catalog.functions=catalog.functions.map(({definition,...row})=>{
    check(typeof definition==='string'&&definition.length>0&&!Object.hasOwn(row,'definition_sha256'),
      'incomplete database definition');
    return {...row,definition_sha256:createHash('sha256').update(definition).digest('hex')};
  });
  return {catalog,fingerprint};
}

// The packet reads the immutable Teton date and source rule. Comparing only
// changed routines misses a missing rule in BOTH catalog snapshots. Follow
// the three reviewed Scheduler replacements and later Manager generator.
const foundation=JSON.parse(readFileSync(new URL('./teton438-pg17-catalog.json',import.meta.url))).after;
function checkFoundation(c,count){
  check([438,462,482,483].includes(count),'unknown Foundation successor');
  for(const row of foundation.functions){
    const name=nameOf(row);
    let digest=row.definition_sha256;
    for(const [end,inventory] of [[462,schedulerFunctions],[482,managerFunctions]]){
      const change=inventory.replaced[name];
      if(change&&count>=end){
        check(change.before===digest&&change.args===row.identity_arguments,'disconnected Foundation successor');
        digest=change.after;
      }
    }
    const matches=r=>nameOf(r)===name;
    const fn=c.functions.filter(matches),grants=c.routine_grants.filter(matches);
    const generator=row.function_name==='reconcile_manual_application_date';
    check(fn.length===1&&fn[0].owner_name===owner&&fn[0].identity_arguments===row.identity_arguments&&
      fn[0].definition_sha256===digest&&(generator||fn[0].comment===null),'wrong Foundation routine '+name);
    // The original generator may have retained grants. They are compared
    // verbatim across the stage. Added helpers have only owner EXECUTE.
    const [required]=foundation.routine_grants.filter(matches);
    check(grants.some(g=>equal(g,required))&&(generator||grants.length===1),'wrong Foundation permissions '+name);
  }
  const actor=c.functions.filter(r=>nameOf(r)==='custodial_leadership_private.execute');
  check(actor.length===1&&actor[0].definition_sha256===foundationManagerDigest&&actor[0].owner_name===owner&&
    actor[0].identity_arguments==='p_action text, p_data jsonb','wrong Foundation manager routine');
}

// Verify the handoff even when the next stage runs in another session.
// Nine existing writers/readers and two new helpers change again in Manager.
function checkScheduleDefinitions(c,count){
  const expected=new Map();
  function stage(label,end,inventory,additions,replacements){
    const {added,replaced}=inventory;
    check(Object.keys(added).length===additions&&Object.keys(replaced).length===replacements&&
      equal(Object.keys(added).sort(),Object.keys(routines[end]).sort()),'incomplete '+label+' inventory');
    for(const [name,{args,before,after}] of Object.entries(replaced)){
      const previous=expected.get(name);
      check(before!==after&&(!previous||(previous.args===args&&previous.digest===before)),
        'inconsistent '+label+' predecessor for '+name);
      expected.set(name,{label,args,digest:count<end?before:after});
    }
    if(count>=end)for(const [name,digest] of Object.entries(added)){
      check(!expected.has(name),'duplicate '+label+' addition');
      expected.set(name,{label,args:routines[end][name],digest});
    }
  }
  stage('Scheduler',462,schedulerFunctions,31,53);
  if(count>=462)stage('Manager',482,managerFunctions,48,22);
  const seen=new Set();
  for(const row of c.functions){
    const name=nameOf(row),entry=expected.get(name);
    if(!entry)continue;
    check(!seen.has(name)&&row.owner_name===owner&&row.identity_arguments===entry.args&&
      row.definition_sha256===entry.digest,'wrong '+entry.label+' definition for '+name);
    seen.add(name);
  }
  check(seen.size===expected.size,'missing schedule definition');
}

export function scheduleCatalog(input,count,records,fingerprint){
  check(validHash(fingerprint)&&input&&equal(Object.keys(input).sort(),sections)&&sections.every(k=>Array.isArray(input[k])),
    'incomplete observation');
  const {normalized:c}=fingerprintSchemaCatalog(input);
  check(c.functions.every(r=>validHash(r.definition_sha256)&&!Object.hasOwn(r,'definition')),
    'incomplete function inventory');
  check(c.private_schema_owners.length===3&&c.recovery_schema_owners.length===1&&
    c.recovery_schema_owners[0].schema_name==='custodial_recovery'&&
    [...c.private_schema_owners,...c.recovery_schema_owners].every(r=>r.owner_name===owner),'schema ownership changed');
  checkScheduleRules(c,count);
  const tables=new Set(c.tables.map(tableOf));
  check(tables.size===c.tables.length&&tables.size===records.length&&records.every(r=>tables.has(r.name)),
    'application table coverage differs from record scan');
  check(c.columns.length>0&&c.routine_grants.length>0,'incomplete schedule metadata');
  // Compare the actual row projection with the independent, ordinally
  // ordered catalog. Identical omissions in every scan must still fail.
  const layouts=new Map();
  for(const col of c.columns){
    const key=tableOf(col);
    if(!layouts.has(key))layouts.set(key,[]);
    layouts.get(key).push([col.column_name,col.data_type]);
  }
  for(const row of records){
    assert.ok(equal(layouts.get(row.name),row.fields),
      'Schedule records changed or missing catalog columns for '+row.name);
  }
  for(const end of [462,482]){
    const added=r=>Object.hasOwn(routines[end],nameOf(r));
    if(count<end){
      check(!c.functions.some(added)&&!c.routine_grants.some(added),'unexpected predecessor routine');
      continue;
    }
    for(const [name,args] of Object.entries(routines[end]))checkRoutine(c,name,args);
    for(const [name,guard] of Object.entries(guards[end]))checkTable(c,name,guard,records);
  }
  checkFoundation(c,count);
  checkScheduleDefinitions(c,count);
  const found=c.functions.filter(r=>nameOf(r)===viewer);
  const hash=count===483?'c0a39a993492c98c2d59477ee7d2eaaeab899ec7bb8b0ab59a1fe37427d9f046':
    '524f3c8e7272fa8eff809e907f37800fc4012f3df756c6481214abec6560d19d';
  check(found.length===1&&found[0].identity_arguments===''&&
    found[0].definition_sha256===hash,'unexpected Viewer definition');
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
        if(!prior||prior.definition_sha256===r.definition_sha256)return r;
        // A call to a helper does not authorize rewriting that helper.
        if(end===483){
          check(nameOf(r)===viewer,'unrelated routine changed');
        }else{
          const inventory=end===462?schedulerFunctions:managerFunctions;
          const change=inventory.replaced[nameOf(r)];
          check(change&&prior.definition_sha256===change.before&&r.definition_sha256===change.after,
            'unreviewed '+(end===462?'Scheduler':'Manager')+' change');
        }
        return {...r,definition_sha256:prior.definition_sha256};
      });
    }
    check(equal(left,right),'unexpected change in '+section);
  }
}
