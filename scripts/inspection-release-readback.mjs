import assert from 'node:assert/strict';
import {readInspectionReleasePlan} from './current429-forward-qualification-source.mjs';

// Check the concrete overloads and caller roles used by the mounted routes.
const routines=[
  ['public.custodial_manager_inspection_v1(uuid,uuid,text,text,text,text,jsonb)','service_role'],
  ['public.custodial_leadership_inspection_v1(uuid,uuid,text,text,jsonb)','static_weekly_control_plane'],
  ['public.custodial_inspection_feedback_job_v1(uuid,uuid,text)','service_role'],
  ['public.custodial_named_insights_archive_v1(uuid,text,text,jsonb)','service_role'],
  ['public.custodial_leadership_insights_archive_v1(uuid,uuid,text,text,jsonb)','static_weekly_control_plane'],
];
const views=['public.v_insights_cleaning_session_facts','public.v_insights_cleaning_performance_comparison'];

// After the independently pinned inspection catalog, two migrations add only
// these objects and replace the private dispatcher and its inspection receipt.
export function checkInsightsCatalogDelta(before,after){
  const privateRelations=new Set(['insights_archive_previews','insights_archived_sessions']);
  const privateRoutines=new Set(['insights_archive','inspection_page_v1','inspection_corrections_page_v1','manager_inspection_receipt_v1','manager_inspection_original_operation_v1','manager_inspection_operation_v1']);
  const affected=row=>row.schema_name==='custodial_leadership_private'
    ? privateRelations.has(row.table_name)||privateRoutines.has(row.function_name)
    : row.schema_name==='public' && (views.includes('public.'+(row.view_name||row.table_name))
      || ['custodial_named_insights_archive_v1','custodial_leadership_insights_archive_v1'].includes(row.function_name));
  assert.deepEqual(Object.keys(after).sort(),Object.keys(before).sort());
  for(const name of Object.keys(before)){
    assert.ok(before[name].filter(affected).every(row=>['manager_inspection_operation_v1','manager_inspection_receipt_v1'].includes(row.function_name)),
      'Unexpected existing Insights object in '+name);
    const contextDefinition=row=>name==='functions' && row.schema_name==='custodial_leadership_private' &&
      row.function_name==='manager_inspection_context_v1';
    if(name==='functions'){
      assert.equal(before[name].filter(contextDefinition).length,1);
      assert.equal(after[name].filter(contextDefinition).length,1);
    }
    const unchanged=row=>!affected(row) && !contextDefinition(row);
    assert.deepEqual(after[name].filter(unchanged),before[name].filter(unchanged),
      'Unrelated catalog change in '+name);
  }
}

export async function checkInspectionReleaseObjects(query) {
  for(const [signature,role] of routines){
    const {rows:[row]}=await query(`select has_function_privilege($2,$1::regprocedure,'execute') allowed,
      exists(select from unnest(array['anon','authenticated','custodial_application_reader','static_weekly_release_operator','service_role','static_weekly_control_plane']) other
        where other<>$2 and has_function_privilege(other,$1::regprocedure,'execute')) extra`,[signature,role]);
    assert.deepEqual(row,{allowed:true,extra:false},signature);
  }
  for(const view of views){
    const {rows:[row]}=await query(`select has_table_privilege('service_role',$1::regclass,'select') allowed,
      exists(select from unnest(array['anon','authenticated','custodial_application_reader','static_weekly_release_operator','static_weekly_control_plane']) other
        where has_table_privilege(other,$1::regclass,'select')) extra`,[view]);
    assert.deepEqual(row,{allowed:true,extra:false},view);
    await query('select * from '+view+' limit 1');
  }
  // Return the type only. The verifier never emits operational content.
  const {rows:[row]}=await query("select jsonb_typeof(custodial_leadership_private.inspection_page_v1(jsonb_build_object('limit',1))->'history') as kind");
  assert.equal(row.kind,'array');
}

export function verifyInspectionReleaseTarget(target){
  const plan=readInspectionReleasePlan();
  assert.equal(target.ledger_count,plan.expected_target_ledger_count);
  assert.equal(target.ledger_head,plan.expected_target_ledger_head);
  assert.match(target.ledger_sha256,/^[a-f0-9]{64}$/);
  assert.match(target.catalog.fingerprint,/^[a-f0-9]{64}$/);
  assert.equal(target.inspection_release_objects_verified,true);
  assert.equal(target.inspection_inventory_verified,true);
  assert.equal(target.original_rows_preserved,true);
  assert.equal(target.current_chicago_week_coverage?.working_coverage,true);
}
