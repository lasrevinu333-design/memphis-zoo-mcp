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

-- The accepted-seven dated worker uses the two tracked NFC member identities
-- from the bound compiler and GPS sources. The existing fe0257 policy literal
-- still records their group identities. Correct only those two member fields.
do $accepted_seven_member_policy$
declare signature text;definition text;changed text;before_policy text;after_policy text;
 tag constant text:='$accepted_seven_manual_policy$';
 before_cat constant text:='{"code":"CAT_COUNTRY","name":"Cat Country","points":2,"locationId":"6bab7a02-7053-4dc3-88b2-784b15e48d4a"}';
 after_cat constant text:='{"code":"CAT_COUNTRY","name":"Cat Country","points":2,"locationId":"e7b43219-6b61-4c08-aabf-9205dc16efdb"}';
 before_primate constant text:='{"code":"PRIMATE_CANYON","name":"Primate Canyon","points":1,"locationId":"0da4b781-f2d2-49c5-af9a-a81e607a85e2"}';
 after_primate constant text:='{"code":"PRIMATE_CANYON","name":"Primate Canyon","points":1,"locationId":"bba5732d-2851-4b19-b06c-45d57da46af0"}';
 coverall_old constant text:='policy:=public.static_weekly_manual_absence_policy();';
 coverall_new text;
begin
 definition:=pg_get_functiondef('public.static_weekly_manual_assert_native_projection(uuid,uuid,jsonb)'::regprocedure);
 before_policy:=split_part(definition,tag,2);
 if public.static_weekly_digest_text(before_policy) is distinct from 'fd97d271cf38c8208971858ed003ec22cb8c87bd5d15d53f1906b426a84e2cd6'
  or length(before_policy)-length(replace(before_policy,before_cat,''))<>length(before_cat)
  or length(before_policy)-length(replace(before_policy,before_primate,''))<>length(before_primate)
 then raise exception 'Exact accepted-seven dated NFC policy predecessor differs';end if;
 after_policy:=replace(replace(before_policy,before_cat,after_cat),before_primate,after_primate);
 if public.static_weekly_digest_text(after_policy) is distinct from '8ab3ad2f5e5de8352846188479029f4813a9c51f29bc3b2a2b288b620a7a53c1'
  or replace(replace(after_policy,after_cat,before_cat),after_primate,before_primate) is distinct from before_policy
 then raise exception 'Accepted-seven dated NFC policy changes unrelated fields';end if;
 foreach signature in array array[
  'public.static_weekly_manual_assert_native_projection(uuid,uuid,jsonb)',
  'public.static_weekly_manual_assert_recurring_projection(uuid,uuid,jsonb,jsonb)',
  'custodial_coverall.assert_dated_staffing_baseline(uuid,uuid,jsonb,jsonb)'
 ] loop
  definition:=pg_get_functiondef(signature::regprocedure);
  if length(definition)-length(replace(definition,tag||before_policy||tag,''))<>length(before_policy)+2*length(tag)
   then raise exception 'Exact accepted-seven dated NFC validator seam differs: %',signature;end if;
  changed:=replace(definition,tag||before_policy||tag,tag||after_policy||tag);
  if replace(changed,tag||after_policy||tag,tag||before_policy||tag) is distinct from definition
   then raise exception 'Accepted-seven dated NFC validator changes unrelated fields: %',signature;end if;
  execute changed;
 end loop;
 definition:=pg_get_functiondef('public.static_weekly_coverall_assert_native_projection(uuid,uuid,jsonb)'::regprocedure);
 if public.static_weekly_digest_text(definition) is distinct from '30779d91a29d25011a3490f67bb8615ac939b10d3dfc985f37ac17b4b65f2431'
  or length(definition)-length(replace(definition,coverall_old,''))<>length(coverall_old)
 then raise exception 'Exact accepted-seven third-absence policy predecessor differs';end if;
 coverall_new:='policy:=case source#>>''{version,lunchCoveragePolicy,sourceDigest}''
  when ''fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58'' then '||tag||after_policy||tag||
  '::jsonb else public.static_weekly_manual_absence_policy() end;';
 changed:=replace(definition,coverall_old,coverall_new);
 if replace(changed,coverall_new,coverall_old) is distinct from definition
  then raise exception 'Accepted-seven third-absence validator changes unrelated fields';end if;
 execute changed;
end $accepted_seven_member_policy$;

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
