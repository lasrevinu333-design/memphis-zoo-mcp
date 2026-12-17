begin;

-- Ordinary staffing uses the same dated overlay proof after admitting its own
-- exact absence/cancellation plan. Keep the original command, scope and stage.
create function custodial_coverall.assert_pending_dated_staffing(p_operation uuid,p_manager uuid,p_envelope jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,public as $fn$
declare frame date:=(p_envelope->>'week_start')::date;
 publication uuid:=(p_envelope#>>'{semantic_snapshot,originalSource,publication_id}')::uuid;
 operations jsonb;baseline jsonb;proof jsonb;
begin
 operations:=custodial_coverall.dated_staffing_operations(publication,frame);
 if jsonb_array_length(operations)=0 then
  if (p_envelope->'authority') ?| array['datedOperations','datedTransitionId','pendingDatedBaseline'] then
   raise exception using errcode='40001',message='The active dated staffing operations changed';
  end if;
  return null;
 end if;
 baseline:=p_envelope#>'{authority,pendingDatedBaseline}';
 if jsonb_typeof(baseline) is distinct from 'object'
  or (baseline->'authority') ?| array['datedOperations','datedTransitionId','pendingDatedBaseline']
  or baseline->'semantic_snapshot' is distinct from p_envelope->'semantic_snapshot'
  or baseline->'applied_exceptions' is distinct from p_envelope->'applied_exceptions'
  or p_envelope#>'{authority,datedOperations}' is distinct from operations
 then raise exception using errcode='40001',message='The staffing preview must retain the exact active dated operations';end if;
 if exists(select 1 from jsonb_array_elements(baseline#>'{authority,datedDayBases}') day where day->>'kind'='COVERALL') then
  proof:=public.static_weekly_coverall_assert_native_projection(p_operation,p_manager,baseline);
 else
  proof:=public.static_weekly_manual_assert_native_projection(p_operation,p_manager,baseline);
 end if;
 return custodial_coverall.assert_dated_staffing_overlay(p_operation,p_envelope,baseline,proof,operations,null);
end $fn$;

-- Keep the already accepted portions of linked work and associated fixed
-- lunch responsibilities when another operation supersedes the period.
create function custodial_coverall.assert_pending_dated_staffing_protected_work(
 p_publication uuid,p_frame date,p_envelope jsonb,p_lunch jsonb)
returns void language plpgsql set search_path=pg_catalog,public as $fn$
declare prior record;l jsonb;prior_work jsonb;proposed_work jsonb;prior_lunch jsonb;proposed_lunch jsonb;
 d date;local_now timestamp:=clock_timestamp() at time zone 'America/Chicago';
begin
 select p.projection_envelope envelope,doc.document_json lunch into strict prior
 from public.weekly_schedule_compiled_projections p
 join custodial_coverall.dated_staffing_lunch_proofs proof using(projection_id)
 join public.weekly_schedule_lunch_documents doc using(projection_id)
 where p.publication_id=p_publication and p.week_start=p_frame
  and p.projection_envelope#>'{authority,datedOperations}'=p_envelope#>'{authority,datedOperations}'
 order by p.compiled_at desc,p.projection_id desc limit 1;

 for l in select value from jsonb_array_elements(prior.envelope#>'{authority,datedCoverAllLinks}') loop
  d:=(l->>'serviceDate')::date;
  if d>local_now::date then continue;end if;
  select value into strict prior_work from jsonb_array_elements(prior.envelope->'assignments')
   where value->'service_date'=l->'serviceDate' and value->'work_id'=l->'workId';
  if d=local_now::date then lock table public.sessions in share mode;end if;
  if d<local_now::date
   or (d=local_now::date and ((prior_work#>>'{work_snapshot,window,start}')::time<=local_now::time
    or exists(select 1 from jsonb_array_elements(prior_work#>'{work_snapshot,includedLocations}') place
     join public.sessions s on s.location_id=(place->>'locationId')::uuid where s.status in('active','pending_submit'))))
  then
   select value into proposed_work from jsonb_array_elements(p_envelope->'assignments')
    where value->'service_date'=l->'serviceDate' and value->'work_id'=l->'workId';
   select coalesce(jsonb_agg(r order by r::text),'[]'::jsonb) into prior_lunch
    from jsonb_array_elements(prior.lunch->'responsibilities') r
    where r->'service_date'=l->'serviceDate' and exists(select 1 from jsonb_array_elements(r->'segments') s where s->'workId'=l->'workId');
   select coalesce(jsonb_agg(r order by r::text),'[]'::jsonb) into proposed_lunch
    from jsonb_array_elements(p_lunch->'responsibilities') r
    where r->'service_date'=l->'serviceDate' and exists(select 1 from jsonb_array_elements(r->'segments') s where s->'workId'=l->'workId');
   if proposed_work is distinct from prior_work or proposed_lunch is distinct from prior_lunch then
    raise exception using errcode='40001',message='Staffing change conflicts with protected dated work or lunch';
   end if;
  end if;
 end loop;
end $fn$;

-- The reviewed seven-person predecessor already carries both tracked NFC IDs.
-- Require its entire policy, including all retained CoverAll branches.
do $policy_snapshot$
declare r record; d text;
begin
 for r in select * from (values
('public.static_weekly_manual_assert_native_projection(uuid,uuid,jsonb)','2bc871b5dd4b133a42863eea171b83661ee130feaafd0b9253703f68e9b5a5ad'),
('public.static_weekly_manual_assert_recurring_projection(uuid,uuid,jsonb,jsonb)','3a68eaa2804a12bf7d0d37f7446fc21a6b48c29ecf8fe557c07a1c8608baf72b'),
('public.static_weekly_manual_assert_initial_employment_projection(uuid,uuid,jsonb,jsonb)','2842e1677947de5e238b347b8033cc2b553567bd9b761a88c193fc8556dbc4b4'),
('public.static_weekly_coverall_assert_native_projection(uuid,uuid,jsonb)','a1ea248b8ec628e6ad6aa1f4ed5ef74ae5fc4f0e5c152dfe6a3faf63417d4e1d'),
('custodial_coverall.assert_dated_staffing_baseline(uuid,uuid,jsonb,jsonb)','401bef76f8e48d8b974fdad8f5cdf62af5e24c714962287cae55565a10eea6df')
 ) expected(identity_text,expected_hash) loop
  d:=pg_get_functiondef(r.identity_text::regprocedure);
  if public.static_weekly_digest_text(d) is distinct from r.expected_hash
    or public.static_weekly_digest_text(split_part(d,'$accepted_seven_manual_policy$',2)) is distinct from '8ab3ad2f5e5de8352846188479029f4813a9c51f29bc3b2a2b288b620a7a53c1'
   then raise exception 'Dated staffing accepted seven mismatch in %',r.identity_text; end if;
 end loop;
end $policy_snapshot$;

-- Preserve the preceding functions and exact staged command identity. The
-- extra baseline is admissible only within that same immutable staged record.
do $compose$
declare item record;definition text;changed text;signature text;
begin
 for item in select * from (values
  ('public.static_weekly_coverall_preparing_basis(uuid,uuid,uuid,date,bigint)',
   $old$'retainedDays',retained,'normalSources',sources);$old$,
   $new$'retainedDays',retained,'normalSources',sources,
    'datedOperations',custodial_coverall.dated_staffing_operations(p_publication,p_frame));$new$),
  ('public.static_weekly_coverall_assert_dispatch(uuid,uuid,jsonb)',
   $old$BEGIN
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_envelope#>'{authority,datedDayBases}')$old$,
   $new$DECLARE combined jsonb;
BEGIN
 combined:=custodial_coverall.assert_pending_dated_staffing(p_operation,p_manager,p_envelope);
 IF combined IS NOT NULL THEN RETURN combined;END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_envelope#>'{authority,datedDayBases}')$new$),
  ('public.static_weekly_pending_assert_lunch(uuid,uuid,uuid,date,jsonb,jsonb)',
   $old$ IF p_envelope#>>'{semantic_snapshot,schema}'='custodial.approved-manual-pending-staffing-snapshot.v1' THEN
  PERFORM public.static_weekly_manual_assert_native_lunch(NULL,p_document,p_envelope,p_publication,p_week);$old$,
   $new$ IF (p_envelope->'authority') ? 'datedOperations' THEN
  PERFORM custodial_coverall.assert_dated_staffing_lunch(NULL,p_document,p_envelope,p_publication,p_week);
  PERFORM custodial_coverall.assert_pending_dated_staffing_protected_work(p_publication,p_week,p_envelope,p_document);
 ELSIF p_envelope#>>'{semantic_snapshot,schema}'='custodial.approved-manual-pending-staffing-snapshot.v1' THEN
  PERFORM public.static_weekly_manual_assert_native_lunch(NULL,p_document,p_envelope,p_publication,p_week);$new$),
  ('public.static_weekly_v11_accept_staffing_command(uuid,text,uuid,uuid)',
   $old$  perform public.static_weekly_v8_materialize_lunch_document(v_projection,v_lunch,p_manager_id);$old$,
   $new$  if (v_payload#>'{envelope,authority}') ? 'datedOperations' then
   perform custodial_coverall.materialize_dated_staffing_lunch(v_projection,v_lunch,p_manager_id);
  else
   perform public.static_weekly_v8_materialize_lunch_document(v_projection,v_lunch,p_manager_id);
  end if;$new$)
 ) changes(signature,old_text,new_text) loop
  definition:=pg_get_functiondef(item.signature::regprocedure);
  if length(definition)-length(replace(definition,item.old_text,''))<>length(item.old_text) then
   raise exception 'Pending dated staffing seam differs: %',item.signature;end if;
  changed:=replace(definition,item.old_text,item.new_text);
  if replace(changed,item.new_text,item.old_text) is distinct from definition then
   raise exception 'Pending dated staffing changes unrelated native code: %',item.signature;end if;
  execute changed;
 end loop;
 foreach signature in array array[
  'public.static_weekly_manual_assert_native_projection(uuid,uuid,jsonb)',
  'public.static_weekly_coverall_assert_native_projection(uuid,uuid,jsonb)'
 ] loop
  definition:=pg_get_functiondef(signature::regprocedure);
  if length(definition)-length(replace(definition,$old$s.payload_json->'envelope'=p_envelope)$old$,''))<>
     length($old$s.payload_json->'envelope'=p_envelope)$old$) then
   raise exception 'Pending dated staffing exact immutable stage seam differs: %',signature;end if;
  execute replace(definition,$old$s.payload_json->'envelope'=p_envelope)$old$,
   $new$(s.payload_json->'envelope'=p_envelope or (
     s.payload_json#>>'{envelope,authority,datedTransitionId}'=p_operation::text
     and s.payload_json#>'{envelope,authority,pendingDatedBaseline}'=p_envelope)))$new$);
 end loop;
end $compose$;
do $policy_snapshot$
declare r record; d text;
begin
 for r in select * from (values
('public.static_weekly_manual_assert_native_projection(uuid,uuid,jsonb)','07db3490ebc678212abbb532f983b619c223d9d08e329a28bcc6bb0011d9124d'),
('public.static_weekly_manual_assert_recurring_projection(uuid,uuid,jsonb,jsonb)','3a68eaa2804a12bf7d0d37f7446fc21a6b48c29ecf8fe557c07a1c8608baf72b'),
('public.static_weekly_manual_assert_initial_employment_projection(uuid,uuid,jsonb,jsonb)','2842e1677947de5e238b347b8033cc2b553567bd9b761a88c193fc8556dbc4b4'),
('public.static_weekly_coverall_assert_native_projection(uuid,uuid,jsonb)','ce555862174766f6810d2d3c8f5dad28761ca640312639462268648780139150'),
('custodial_coverall.assert_dated_staffing_baseline(uuid,uuid,jsonb,jsonb)','401bef76f8e48d8b974fdad8f5cdf62af5e24c714962287cae55565a10eea6df')
 ) expected(identity_text,expected_hash) loop
  d:=pg_get_functiondef(r.identity_text::regprocedure);
  if public.static_weekly_digest_text(d) is distinct from r.expected_hash
    or public.static_weekly_digest_text(split_part(d,'$accepted_seven_manual_policy$',2)) is distinct from '8ab3ad2f5e5de8352846188479029f4813a9c51f29bc3b2a2b288b620a7a53c1'
   then raise exception 'Dated staffing pending mismatch in %',r.identity_text; end if;
 end loop;
end $policy_snapshot$;

-- Physical occurrences for a standalone engagement must come from the exact
-- native stage. The original third-absence capacity checks still own its rows.
create function custodial_coverall.assert_dated_capacity_occurrence(
 p_envelope jsonb,p_publication uuid,p_row jsonb,p_availability jsonb)
returns boolean language plpgsql stable set search_path=pg_catalog,public as $fn$
declare engagement jsonb;command jsonb;transition uuid;frame date;kind text;
begin
 select item into engagement from jsonb_array_elements(p_envelope#>'{authority,datedOperations}') item
 where item#>>'{command,action}'='add_coverall'
  and item#>'{command,capacityId}'=p_row->'capacity_id'
  and item#>'{command,serviceDate}'=p_row->'service_date';
 if not found then return false;end if;
 command:=engagement->'command';
 transition:=(p_envelope#>>'{authority,datedTransitionId}')::uuid;
 frame:=(p_envelope->>'week_start')::date;
 kind:=p_envelope#>>'{semantic_snapshot,schema}';
 if p_availability is distinct from custodial_coverall.dated_staffing_capacity(p_envelope#>'{authority,compilerInput}',command)
  or (select count(*) from jsonb_array_elements(p_envelope#>'{authority,datedCoverAllLinks}') link
   where link->'operationId'=engagement->'operationId' and link->'serviceDate'=p_row->'service_date'
    and link->'ownerSlotId'=p_row->'owner_slot_id' and link->'workId'=p_row->'work_id'
    and link->'window'=p_row#>'{work_snapshot,window}')<>1
  or (p_row#>>'{work_snapshot,window,start}')<(command#>>'{shift,start}')
  or (p_row#>>'{work_snapshot,window,end}')>(command#>>'{shift,end}')
 then raise exception using errcode='23514',message='Exact dated capacity work, shift and linked ownership required';end if;
 if (case
  when kind='custodial.approved-manual-recurring-adjustment-snapshot.v1' then exists(
   select 1 from custodial_coverall.recurring_materialization_operations a
   join custodial_coverall.recurring_materialization_stages s using(operation_id)
   where a.operation_id=transition and a.publication_id=p_publication and a.frame_start=frame
    and a.owner_xid=pg_current_xact_id_if_assigned() and a.backend_pid=pg_backend_pid()
    and s.envelope_json=p_envelope)
  when kind='custodial.approved-manual-pending-staffing-snapshot.v1' then
   current_setting('app.static_weekly_staffing_batch_operation',true)=transition::text and exists(
    select 1 from public.static_weekly_staffing_commands a
    join public.static_weekly_staffing_staged_candidates s using(operation_id)
    where a.operation_id=transition and a.state='PREPARED'
     and s.candidate_kind='projection' and s.service_date=frame
     and s.payload_json->>'publicationId'=p_publication::text and s.payload_json->'envelope'=p_envelope)
  else false
 end) is distinct from true then
  raise exception using errcode='23514',message='Dated capacity occurrence requires its exact native acceptance stage';
 end if;
 return true;
end $fn$;

do $occurrence_owner$
declare definition text;changed text;
 before_text constant text:=$before$   select value into strict native_day from jsonb_array_elements(p_envelope#>'{authority,datedDayBases}')$before$;
 after_text constant text:=$after$   if custodial_coverall.assert_dated_capacity_occurrence(p_envelope,p_publication,p_row,availability) then
    return;
   end if;
   select value into strict native_day from jsonb_array_elements(p_envelope#>'{authority,datedDayBases}')$after$;
begin
 definition:=pg_get_functiondef('public.static_weekly_capacity_assert_projection_owner(jsonb,uuid,jsonb)'::regprocedure);
 if public.static_weekly_digest_text(definition) is distinct from 'c4fb8a3810ab9a779d79d011ce2ad486a8ccc4031c3d019dfd277f2583225932'
  or length(definition)-length(replace(definition,before_text,''))<>length(before_text)
 then raise exception 'Exact native capacity occurrence owner predecessor differs';end if;
 changed:=replace(definition,before_text,after_text);
 if replace(changed,after_text,before_text) is distinct from definition
 then raise exception 'Dated capacity occurrence changes unrelated owner checks';end if;
 execute changed;
end $occurrence_owner$;

revoke all on function custodial_coverall.assert_dated_capacity_occurrence(jsonb,uuid,jsonb,jsonb)
 from public,anon,authenticated,service_role,static_weekly_control_plane,
 static_weekly_release_operator,custodial_application_reader;

revoke all on function custodial_coverall.assert_pending_dated_staffing(uuid,uuid,jsonb),
 custodial_coverall.assert_pending_dated_staffing_protected_work(uuid,date,jsonb,jsonb)
 from public,anon,authenticated,service_role,static_weekly_control_plane,
 static_weekly_release_operator,custodial_application_reader;

commit;
