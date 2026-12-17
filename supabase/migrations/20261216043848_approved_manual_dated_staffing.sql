begin;

-- Dated facts share the native recurring transaction and its immutable receipt.
-- The existing function signatures, owners and caller ACLs stay in place.
create table custodial_coverall.dated_staffing_baselines (
  operation_id uuid primary key references custodial_coverall.recurring_materialization_operations,
  envelope jsonb not null,
  lunch jsonb not null
);
alter table custodial_coverall.dated_staffing_baselines enable row level security;
revoke all on custodial_coverall.dated_staffing_baselines from public, anon, authenticated, service_role,
  static_weekly_control_plane, static_weekly_release_operator, custodial_application_reader;
create trigger immutable before update or delete on custodial_coverall.dated_staffing_baselines
for each row execute function public.static_weekly_reject_update_delete();
alter table custodial_coverall.dated_staffing_baselines enable always trigger immutable;
create trigger custodial_disaster_restore_mutation_fence
  before insert or update or delete or truncate on custodial_coverall.dated_staffing_baselines
  for each statement execute function custodial_dr.guard_application_mutation();
alter table custodial_coverall.dated_staffing_baselines enable always trigger custodial_disaster_restore_mutation_fence;

create function custodial_coverall.dated_staffing_operations(p_publication uuid,p_frame date)
returns jsonb language sql stable set search_path=pg_catalog,public as $fn$
  select coalesce((
    select o.basis_json->'datedOperations'
    from custodial_coverall.recurring_materialization_operations o
    join custodial_coverall.recurring_materialization_receipts r using(operation_id)
    where o.publication_id=p_publication and o.frame_start=p_frame and o.basis_json ? 'datedOperations'
    order by (r.receipt_json->>'authorityRevision')::bigint desc limit 1
  ),'[]'::jsonb)
$fn$;

create function custodial_coverall.dated_staffing_permission(p_command jsonb)
returns text language sql immutable set search_path=pg_catalog as $fn$
 select case when (case when p_command->>'action'='reverse' then p_command->>'originalAction' else p_command->>'action' end)
  ='add_coverall' then 'manage_coverall' else 'write' end
$fn$;

create function custodial_coverall.assert_dated_staffing_command(p_command jsonb)
returns void language plpgsql immutable set search_path=pg_catalog,public as $fn$
declare keys text[];link jsonb;action text:=p_command->>'action';
begin
 if coalesce(action,'') not in('add_coverall','reassign','reverse') then
  raise exception using errcode='22023',message='Unknown dated staffing action';end if;
 keys:=array['action','serviceDate','projectionId']||case action
  when 'add_coverall' then array['capacityId','shift','break','confirmationReference','links']
  when 'reassign' then array['targetSlotId','links']
  when 'reverse' then array['originalOperationId','originalAction'] end;
 perform public.static_weekly_assert_exact_object(p_command,keys,keys,'dated staffing command');
 if p_command->>'serviceDate' is null or not isfinite((p_command->>'serviceDate')::date)
  or to_jsonb((p_command->>'serviceDate')::date) is distinct from p_command->'serviceDate'
  or to_jsonb((p_command->>'projectionId')::uuid) is distinct from p_command->'projectionId'
  or p_command->>'projectionId' is null then raise exception 'Canonical dated staffing identity required'; end if;
 if action='reverse' then
  if p_command->>'originalOperationId' is null or to_jsonb((p_command->>'originalOperationId')::uuid) is distinct from p_command->'originalOperationId'
   or coalesce(p_command->>'originalAction','') not in('add_coverall','reassign') then raise exception 'Exact original dated staffing action required';end if;
  return;
 end if;
 if jsonb_typeof(p_command->'links') is distinct from 'array' or jsonb_array_length(p_command->'links') not between 1 and 4096
 then raise exception 'Explicit bounded dated assignment links required';end if;
 for link in select value from jsonb_array_elements(p_command->'links') loop
  perform public.static_weekly_assert_exact_object(link,array['workId','ownerSlotId','window'],array['workId','ownerSlotId','window'],'dated assignment link');
  perform public.static_weekly_v3_assert_window(link->'window','dated assignment link');
  if to_jsonb((link->>'ownerSlotId')::uuid) is distinct from link->'ownerSlotId' or link->>'ownerSlotId' is null
   or jsonb_typeof(link->'workId') is distinct from 'string' or length(link->>'workId') not between 1 and 512
  then raise exception 'Exact dated assignment and owner required';end if;
 end loop;
 if action='reassign' then
  if p_command->>'targetSlotId' is null or to_jsonb((p_command->>'targetSlotId')::uuid) is distinct from p_command->'targetSlotId'
  then raise exception 'Exact working target required';end if;
  return;
 end if;
 if p_command->>'capacityId' is null or to_jsonb((p_command->>'capacityId')::uuid) is distinct from p_command->'capacityId'
  or jsonb_typeof(p_command->'confirmationReference') is distinct from 'string'
  or length(p_command->>'confirmationReference') not between 1 and 256
  or btrim(p_command->>'confirmationReference')<>p_command->>'confirmationReference'
 then raise exception 'Exact confirmed nonemployee engagement required';end if;
 perform public.static_weekly_v3_assert_window(p_command->'shift','actual engagement');
 if p_command#>>'{break,choice}'='NONE' then
  perform public.static_weekly_assert_exact_object(p_command->'break',array['choice'],array['choice'],'actual no break');
 else
  perform public.static_weekly_assert_exact_object(p_command->'break',array['choice','window','covererSlotId'],array['choice','window','covererSlotId'],'actual scheduled break');
  perform public.static_weekly_v3_assert_window(p_command#>'{break,window}','actual scheduled break');
  if p_command#>>'{break,choice}' is distinct from 'SCHEDULED'
   or p_command#>>'{break,covererSlotId}' is null
   or to_jsonb((p_command#>>'{break,covererSlotId}')::uuid) is distinct from p_command#>'{break,covererSlotId}'
   or p_command#>>'{break,covererSlotId}'=p_command->>'capacityId'
   or p_command#>>'{break,window,start}'<p_command#>>'{shift,start}'
   or p_command#>>'{break,window,end}'>p_command#>>'{shift,end}'
   or (p_command#>>'{break,window,end}')::time-(p_command#>>'{break,window,start}')::time<>interval '1 hour'
  then raise exception 'Exact full-hour scheduled break and helper required';end if;
 end if;
end $fn$;

create function custodial_coverall.begin_dated_staffing(p_request jsonb,p_credential uuid,p_device text,p_access text)
returns jsonb language plpgsql set search_path=pg_catalog,public as $fn$
declare manager uuid;op uuid;pub uuid;revision bigint;frame date;command jsonb:=p_request->'datedCommand';
 actor jsonb;basis jsonb;body jsonb;prior custodial_coverall.recurring_materialization_operations%rowtype;
 operations jsonb;original jsonb;activity jsonb;current_row record;source_digest text;keys text[];
begin
 perform public.static_weekly_v3_assert_control_plane();
 perform pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 keys:=array['schema','kind','operationId','managerId','publicationId','serviceDate','expectedRevision','idempotencyKey'];
 if p_request ? 'datedCommand' then
  keys:=keys||'datedCommand'::text;
  perform public.static_weekly_assert_exact_object(p_request,keys,keys||'reviewDigest'::text,'original dated staffing request');
  if not (p_request ? 'reviewDigest') or (jsonb_typeof(p_request->'reviewDigest') is distinct from 'null'
   and (jsonb_typeof(p_request->'reviewDigest') is distinct from 'string' or p_request->>'reviewDigest' !~ '^[a-f0-9]{64}$'))
  then raise exception using errcode='22023',message='Exact preview or confirmed dated staffing review digest required';end if;
 else
  perform public.static_weekly_assert_exact_object(p_request,keys,keys,'original dated staffing request');
 end if;
 if p_request->>'schema' is distinct from 'custodial.approved-manual-recurring-request.v1'
  or p_request->>'kind' is distinct from 'RECURRING_MANUAL_MATERIALIZATION'
  or pg_column_size(p_request)>200000
  or jsonb_typeof(p_request->'idempotencyKey') is distinct from 'string'
  or length(p_request->>'idempotencyKey') not between 1 and 200
  or p_request->>'idempotencyKey'<>btrim(p_request->>'idempotencyKey')
  or jsonb_typeof(p_request->'expectedRevision') is distinct from 'number'
 then raise exception 'Exact original dated staffing request required';end if;
 manager:=(p_request->>'managerId')::uuid;op:=(p_request->>'operationId')::uuid;pub:=(p_request->>'publicationId')::uuid;
 revision:=(p_request->>'expectedRevision')::bigint;frame:=(p_request->>'serviceDate')::date;
 if manager is null or op is null or pub is null or revision not between 0 and 9007199254740991
  or frame is null or not isfinite(frame) then raise exception 'Exact dated staffing principal, revision and frame required';end if;
 if command is not null then perform custodial_coverall.assert_dated_staffing_command(command);end if;
 actor:=public.custodial_action_actor_v1(manager,p_credential,p_device,p_access,custodial_coverall.dated_staffing_permission(command));
 if command is not null and custodial_coverall.dated_staffing_permission(command)='write' and actor->'owner' is distinct from 'true'::jsonb
 then raise exception using errcode='42501',message='Dated reassignment requires existing owner authority';end if;
 select * into prior from custodial_coverall.recurring_materialization_operations
 where manager_id=manager and idempotency_key=p_request->>'idempotencyKey';
 if found then
  if prior.request_json is distinct from p_request then raise exception using errcode='23505',message='Original dated staffing request changed';end if;
  select receipt_json into strict original from custodial_coverall.recurring_materialization_receipts where operation_id=prior.operation_id;
  return jsonb_build_object('state','ORIGINAL_RECEIPT','operationId',op,'receipt',original,'currentReadbackRepeated',false);
 end if;
 if revision is distinct from (select current_revision from public.static_weekly_schedule_control where singleton)
 then raise exception using errcode='40001',message='The dated staffing revision is stale';end if;
 basis:=public.static_weekly_manual_recurring_basis(manager,pub,frame,revision);
 if basis->>'frameStart' is distinct from frame::text then raise exception 'Exact publication-origin aligned date required';end if;
 operations:=custodial_coverall.dated_staffing_operations(pub,frame);
 if command is not null then
  if (command->>'serviceDate')::date not between frame and frame+6
   or (command->>'serviceDate')::date<public.sch_service_date(statement_timestamp())
  then raise exception using errcode='40001',message='Dated staffing action is outside the current period';end if;
  select * into strict current_row from public.static_weekly_v6_schedule_authority_state((command->>'serviceDate')::date);
  if current_row.projection_status is distinct from 'current' or current_row.publication_id is distinct from pub
   or current_row.projection_id::text is distinct from command->>'projectionId' or current_row.week_start is distinct from frame
  then raise exception using errcode='40001',message='Review the exact current projection again';end if;
  if command->>'action'='reverse' then
   select value into strict original from jsonb_array_elements(operations)
    where value->>'operationId'=command->>'originalOperationId';
   if original#>>'{command,serviceDate}' is distinct from command->>'serviceDate'
    or original#>>'{command,action}' is distinct from command->>'originalAction'
   then raise exception using errcode='40001',message='The original dated staffing action changed';end if;
   select coalesce(jsonb_agg(value order by n),'[]'::jsonb) into operations
   from jsonb_array_elements(operations) with ordinality rows(value,n)
   where value->>'operationId'<>command->>'originalOperationId';
   activity:=original->'command';
  else
   operations:=operations||jsonb_build_array(jsonb_build_object('operationId',op,'command',command));
   activity:=command;
  end if;
 end if;
 body:=(basis-'basisDigest')||jsonb_build_object('datedOperations',operations,'datedActivity',activity);
 basis:=body||jsonb_build_object('basisDigest',public.static_weekly_digest_jsonb(body));
 select s.source_digest into strict source_digest from public.static_weekly_authority_source_documents s where s.source_id=(basis->>'sourceId')::uuid;
 perform public.custodial_begin_application_mutation();
 insert into custodial_coverall.recurring_materialization_operations values(
  op,manager,p_request->>'idempotencyKey',p_request,pg_current_xact_id(),pg_backend_pid(),p_credential,p_device,p_access,
  (basis->>'sourceId')::uuid,pub,(basis->>'versionId')::uuid,frame,revision,basis,null,source_digest,
  basis->>'catalogEntryDigest',(basis->>'generation')::bigint);
 return jsonb_build_object('state','NATIVE_ADJUSTMENT_REQUIRED','operationId',op,'backendPid',pg_backend_pid(),
  'transactionId',pg_current_xact_id()::text,'basis',basis,'accepted',false,'committed',false);
end $fn$;

create function custodial_coverall.dated_staffing_baseline_context(p_operation uuid,p_manager uuid)
returns jsonb language plpgsql set search_path=pg_catalog,public as $fn$
declare ctx jsonb;baseline custodial_coverall.dated_staffing_baselines%rowtype;
begin
 ctx:=public.static_weekly_manual_recurring_context(p_operation,p_manager);
 select * into strict baseline from custodial_coverall.dated_staffing_baselines where operation_id=p_operation;
 return ctx||jsonb_build_object('stagedEnvelope',baseline.envelope,'stagedLunch',baseline.lunch,
  'candidateDigest',public.static_weekly_digest_jsonb(jsonb_build_object('envelope',baseline.envelope,'lunch',baseline.lunch)));
end $fn$;

-- Keep the exact established guard on the unmodified accepted schedule.
do $policy_snapshot$
declare r record; d text;
begin
 for r in select * from (values
('public.static_weekly_manual_assert_native_projection(uuid,uuid,jsonb)','2bc871b5dd4b133a42863eea171b83661ee130feaafd0b9253703f68e9b5a5ad'),
('public.static_weekly_manual_assert_recurring_projection(uuid,uuid,jsonb,jsonb)','3a68eaa2804a12bf7d0d37f7446fc21a6b48c29ecf8fe557c07a1c8608baf72b'),
('public.static_weekly_manual_assert_initial_employment_projection(uuid,uuid,jsonb,jsonb)','2842e1677947de5e238b347b8033cc2b553567bd9b761a88c193fc8556dbc4b4'),
('public.static_weekly_coverall_assert_native_projection(uuid,uuid,jsonb)','a1ea248b8ec628e6ad6aa1f4ed5ef74ae5fc4f0e5c152dfe6a3faf63417d4e1d')
 ) expected(identity_text,expected_hash) loop
  d:=pg_get_functiondef(r.identity_text::regprocedure);
  if public.static_weekly_digest_text(d) is distinct from r.expected_hash
    or public.static_weekly_digest_text(split_part(d,'$accepted_seven_manual_policy$',2)) is distinct from '8ab3ad2f5e5de8352846188479029f4813a9c51f29bc3b2a2b288b620a7a53c1'
   then raise exception 'Dated staffing source mismatch in %',r.identity_text; end if;
 end loop;
end $policy_snapshot$;
do $baseline$
declare original text;derived text;
begin
 if to_regprocedure('custodial_coverall.assert_dated_staffing_baseline(uuid,uuid,jsonb,jsonb)') is not null then raise exception 'Dated staffing baseline already exists';end if;
 original:=pg_get_functiondef('public.static_weekly_manual_assert_recurring_projection(uuid,uuid,jsonb,jsonb)'::regprocedure);
 if public.static_weekly_digest_text(original) is distinct from '3a68eaa2804a12bf7d0d37f7446fc21a6b48c29ecf8fe557c07a1c8608baf72b'
 then raise exception 'Dated staffing requires its reviewed accepted-seven baseline validator';end if;
 derived:=replace(replace(original,'FUNCTION public.static_weekly_manual_assert_recurring_projection(',
  'FUNCTION custodial_coverall.assert_dated_staffing_baseline('),
  'public.static_weekly_manual_recurring_context(p_operation,p_manager)',
  'custodial_coverall.dated_staffing_baseline_context(p_operation,p_manager)');
 if derived=original then raise exception 'Dated staffing baseline dispatch differs';end if;
 execute derived;
end $baseline$;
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
   then raise exception 'Dated staffing baseline mismatch in %',r.identity_text; end if;
 end loop;
end $policy_snapshot$;

create function custodial_coverall.dated_staffing_capacity(p_source jsonb,p_command jsonb)
returns jsonb language plpgsql stable set search_path=pg_catalog,public as $fn$
declare day date:=(p_command->>'serviceDate')::date;slot jsonb;template jsonb;unpaid int;break_window jsonb;
begin
 select value into strict slot from jsonb_array_elements(p_source->'slots') where value->'id'=p_command->'capacityId';
 if slot->>'kind' is distinct from 'CONTRACTOR_CAPACITY' or slot->'incumbencies' is distinct from '[]'::jsonb
  or public.static_weekly_capacity_registered(slot) is not true then raise exception 'Exact registered dated nonemployee capacity required';end if;
 select value into strict template from jsonb_array_elements(slot->'contractorAvailability')
 where value->>'dayOfWeek'=extract(dow from day)::int::text;
 unpaid:=case when p_command#>>'{break,choice}'='NONE' then 0 else 60 end;
 break_window:=case when unpaid=0 then 'null'::jsonb else p_command#>'{break,window}' end;
 return (template-'breakChoice')||jsonb_build_object(
  'slotId',slot->'id','status','working','shift',p_command->'shift','lunch',break_window,
  'maxDutyMinutes',(extract(epoch from ((p_command#>>'{shift,end}')::time-(p_command#>>'{shift,start}')::time))/60)::int-unpaid,
  'maxDutyProvenance',template->'productiveCapacityProvenance','blockedWindows','[]'::jsonb,
  'serviceDate',day,'incumbentPersonId',null,'incumbentName',null,'ownerKind','CONTRACTOR_CAPACITY','capacityId',slot->'id')
  ||case when unpaid=0 then '{"breakChoice":"NONE"}'::jsonb else '{}'::jsonb end;
end $fn$;

create function custodial_coverall.assert_dated_staffing_overlay(p_operation uuid,p_envelope jsonb,p_baseline jsonb,
 p_proof jsonb,p_operations jsonb,p_activity jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,public as $fn$
declare operation jsonb;command jsonb;link jsonb;parent jsonb;scope jsonb;operation_links jsonb:='[]';source jsonb;
  expected_availability jsonb;actual_availability jsonb;availability jsonb;
  row jsonb;piece jsonb;approved_link jsonb;work_id text;row_ids jsonb:='{}';assignment_links jsonb:='{}';
  parts jsonb;coverage_start text;coverage_end text;owner_slot text;person_id jsonb;effort int;length int;
  expected_pieces jsonb:='[]';actual_pieces jsonb;
  protected_command jsonb;service_day date;now_memphis timestamp;
begin
 source:=p_baseline#>'{authority,compilerInput}';
 if p_envelope#>'{authority,datedOperations}' is distinct from p_operations
  or p_envelope#>'{authority,datedTransitionId}' is distinct from to_jsonb(p_operation)
  or p_envelope->'semantic_snapshot' is distinct from p_baseline->'semantic_snapshot'
  or p_envelope->'applied_exceptions' is distinct from p_baseline->'applied_exceptions'
  or (p_envelope-'authority'-'assignments'-'receipt'-'metrics'-'authority_digest'-'replay_digest'-'database_projection_identity')
   is distinct from (p_baseline-'authority'-'assignments'-'receipt'-'metrics'-'authority_digest'-'replay_digest'-'database_projection_identity')
  or (p_envelope->'authority')-array['datedOperations','datedTransitionId','pendingDatedBaseline','datedCoverAllDigest','datedReassignmentDigest','datedCoverAllLinks',
       'projectionAvailability','overlayInputDigest','hardConstraintCount','hardConstraintDigest','fixedWitnessDigest','lunchIdentityRetention']
   is distinct from (p_baseline->'authority')-array['projectionAvailability','overlayInputDigest','hardConstraintCount','hardConstraintDigest','fixedWitnessDigest','lunchIdentityRetention']
  or p_envelope->>'authority_digest' is distinct from public.static_weekly_digest_jsonb(p_envelope->'authority')
  or p_envelope->>'database_projection_identity' is distinct from public.static_weekly_digest_jsonb(p_envelope-'database_projection_identity')
  or jsonb_typeof(p_envelope->'assignments') is distinct from 'array'
  or jsonb_array_length(p_envelope->'assignments') not between 1 and 4096
 then raise exception 'Dated projection does not bind its verified native baseline, operation set and lunch';end if;

 expected_availability:=p_baseline#>'{authority,projectionAvailability}';
 for operation in select value from jsonb_array_elements(p_operations) loop
  command:=operation->'command';
  perform custodial_coverall.assert_dated_staffing_command(command);
  if command->>'action'='add_coverall' then
   availability:=custodial_coverall.dated_staffing_capacity(source,command);
   if exists(select 1 from jsonb_array_elements(expected_availability) a
    where a->'slotId'=availability->'slotId' and a->'serviceDate'=availability->'serviceDate' and a->>'status'='working')
   then raise exception 'Dated capacity is already engaged on that service date';end if;
   select coalesce(jsonb_agg(a),'[]'::jsonb) into expected_availability
   from jsonb_array_elements(expected_availability) a
   where not (a->'slotId'=availability->'slotId' and a->'serviceDate'=availability->'serviceDate');
   expected_availability:=expected_availability||jsonb_build_array(availability);
  else
   select value into strict availability from jsonb_array_elements(expected_availability)
    where value->'slotId'=command->'targetSlotId' and value->'serviceDate'=command->'serviceDate'
     and value->>'status'='working' and value->>'incumbentPersonId' is not null;
  end if;
  for link in select value from jsonb_array_elements(command->'links') loop
   select value into strict parent from jsonb_array_elements(p_baseline->'assignments')
    where value->'service_date'=command->'serviceDate' and value->'work_id'=link->'workId'
     and value->'owner_slot_id'=link->'ownerSlotId' and value->>'status'='assigned';
   if link#>>'{window,start}'<greatest(parent#>>'{work_snapshot,window,start}',availability#>>'{shift,start}')
    or link#>>'{window,end}'>least(parent#>>'{work_snapshot,window,end}',availability#>>'{shift,end}')
    or link->'ownerSlotId'=availability->'slotId'
    or not ((availability->'qualifications') @> (parent#>'{work_snapshot,requiredQualifications}'))
    or (parent#>'{work_snapshot,restrictedSlotIds}') ? (availability->>'slotId')
    or exists(select 1 from jsonb_array_elements(parent#>'{work_snapshot,includedLocations}') place
     where availability->'restrictions' ? (place->>'locationId'))
   then raise exception 'Dated assignment violates accepted ownership, actual shift or eligibility';end if;
   if exists(select 1 from jsonb_array_elements(operation_links) l
    where l->'serviceDate'=command->'serviceDate' and l->'workId'=link->'workId'
     and l#>>'{window,start}'<link#>>'{window,end}' and link#>>'{window,start}'<l#>>'{window,end}')
   then raise exception 'Dated assignment links overlap';end if;
   operation_links:=operation_links||jsonb_build_array(link||jsonb_build_object('serviceDate',command->'serviceDate',
    'targetSlotId',availability->'slotId','targetPersonId',availability->'incumbentPersonId','targetCapacityId',availability->'capacityId',
    'action',command->'action','operationId',operation->'operationId'));
  end loop;
 end loop;
 select jsonb_agg(value order by value->>'serviceDate',value->>'slotId') into expected_availability
 from jsonb_array_elements(expected_availability);
 select jsonb_agg(value order by value->>'serviceDate',value->>'slotId') into actual_availability
 from jsonb_array_elements(p_envelope#>'{authority,projectionAvailability}');
 if expected_availability is distinct from actual_availability then raise exception 'Dated staffing cannot change employee hours, lunches or roster';end if;

 for parent in select value from jsonb_array_elements(p_baseline->'assignments') loop
  select coalesce(jsonb_agg(l),'[]'::jsonb) into scope from jsonb_array_elements(operation_links) l
   where l->'serviceDate'=parent->'service_date' and l->'workId'=parent->'work_id';
  if jsonb_array_length(scope)=0 then
   if not (p_envelope->'assignments') @> jsonb_build_array(parent)
   then raise exception 'Unlinked work was changed by dated staffing';end if;
   row_ids:=row_ids||jsonb_build_object(parent->>'plan_work_id',true);
   assignment_links:=assignment_links||jsonb_build_object(parent->>'plan_work_id',p_proof#>array['assignment_links',parent->>'plan_work_id']);
   continue;
  end if;
  select jsonb_agg(jsonb_build_object('start',edge,'end',next_edge) order by edge) into parts
   from (select edge,lead(edge) over(order by edge) next_edge from (
    select parent#>>'{work_snapshot,window,start}' edge union select parent#>>'{work_snapshot,window,end}'
    union select l#>>'{window,start}' from jsonb_array_elements(scope) l
    union select l#>>'{window,end}' from jsonb_array_elements(scope) l) endpoints) sliced
   where next_edge is not null;
  effort:=0;
  for piece in select value from jsonb_array_elements(parts) loop
   coverage_start:=piece->>'start';coverage_end:=piece->>'end';
   select value into approved_link from jsonb_array_elements(scope) where value->'window'=piece;
   owner_slot:=coalesce(approved_link->>'targetSlotId',parent->>'owner_slot_id');
   person_id:=case when approved_link is null then parent->'owner_person_id' else approved_link->'targetPersonId' end;
   work_id:=case when approved_link is null and coverage_start=parent#>>'{work_snapshot,window,start}' then parent->>'work_id'
    else 'manual-coverall:'||public.static_weekly_digest_jsonb(jsonb_build_object('parent',parent->>'work_id','ownerSlotId',owner_slot,'window',piece)) end;
   select value into strict row from jsonb_array_elements(p_envelope->'assignments')
    where value->'service_date'=parent->'service_date' and value->>'work_id'=work_id;
   if row->>'plan_work_id' is distinct from (parent->>'day_of_week')||':'||work_id
    or row->'day_of_week' is distinct from parent->'day_of_week'
    or row->>'status' is distinct from 'assigned'
    or row->>'owner_slot_id' is distinct from owner_slot or row->'owner_person_id' is distinct from person_id
    or row->'owner_kind' is distinct from (case when approved_link is null then parent->'owner_kind' when approved_link->>'targetCapacityId' is not null then '"CONTRACTOR_CAPACITY"'::jsonb end)
    or row->'capacity_id' is distinct from (case when approved_link is null then parent->'capacity_id' else nullif(approved_link->'targetCapacityId','null'::jsonb) end)
    or row->>'optimized_owner_slot_id' is distinct from owner_slot or row->'optimized_owner_person_id' is distinct from person_id
    or (row-array['plan_work_id','work_id','work_snapshot','owner_slot_id','owner_person_id','owner_kind','capacity_id',
      'optimized_owner_slot_id','optimized_owner_person_id','owner_digest','exact_owner_identity','explanation'])
     is distinct from (parent-array['plan_work_id','work_id','work_snapshot','owner_slot_id','owner_person_id','owner_kind','capacity_id',
      'optimized_owner_slot_id','optimized_owner_person_id','owner_digest','exact_owner_identity','explanation'])
    or (row->'work_snapshot')-array['workId','window','serviceEffortMinutes','manualLock','manualLockSlotId']
     is distinct from (parent->'work_snapshot')-array['workId','window','serviceEffortMinutes','manualLock','manualLockSlotId']
    or row#>'{work_snapshot,window}' is distinct from piece
    or row#>>'{work_snapshot,workId}' is distinct from work_id
    or row->>'owner_digest' is distinct from public.static_weekly_digest_jsonb(jsonb_build_object(
      'planWorkId',row->'plan_work_id','slotId',owner_slot,'personId',person_id,'serviceDate',row->'service_date'))
    or row->>'exact_owner_identity' is distinct from public.static_weekly_digest_jsonb(jsonb_build_object(
      'plan_work_id',row->'plan_work_id','service_date',row->'service_date','optimized_owner_slot_id',owner_slot,
      'optimized_owner_person_id',person_id,'baseline_owner_slot_id',parent->'baseline_owner_slot_id',
      'baseline_owner_person_id',parent->'baseline_owner_person_id'))
   then raise exception 'Dated staffing piece did not match the exact linked owner and original work';end if;
   length:=(row#>>'{work_snapshot,serviceEffortMinutes}')::int;
   if length is null or length<1 then raise exception 'Dated assignment has no conserved work budget';end if;
   effort:=effort+length;
   row_ids:=row_ids||jsonb_build_object(row->>'plan_work_id',true);
   assignment_links:=assignment_links||jsonb_build_object(row->>'plan_work_id',p_proof#>array['assignment_links',parent->>'plan_work_id']);
   expected_pieces:=expected_pieces||jsonb_build_array(jsonb_build_object('operationId',approved_link->'operationId',
    'serviceDate',parent->'service_date','parentWorkId',parent->'work_id','workId',work_id,'ownerSlotId',owner_slot,'window',piece));
  end loop;
  if effort is distinct from (parent#>>'{work_snapshot,serviceEffortMinutes}')::int then raise exception 'Dated staffing changed the original work budget';end if;
 end loop;
 if (select count(*) from jsonb_object_keys(row_ids))<>jsonb_array_length(p_envelope->'assignments')
 then raise exception 'Extra or duplicate dated staffing work';end if;
 select coalesce(jsonb_agg(x order by x::text),'[]'::jsonb) into expected_pieces from jsonb_array_elements(expected_pieces) x;
 select coalesce(jsonb_agg(x order by x::text),'[]'::jsonb) into actual_pieces
 from jsonb_array_elements(p_envelope#>'{authority,datedCoverAllLinks}') x;
 if actual_pieces is distinct from expected_pieces then raise exception 'Exact dated work links changed';end if;

 protected_command:=p_activity;
 if jsonb_typeof(protected_command)='object' then
  service_day:=(protected_command->>'serviceDate')::date;
  now_memphis:=clock_timestamp() at time zone 'America/Chicago';
  if service_day<public.sch_service_date(clock_timestamp()) or (service_day=now_memphis::date and exists(
   select 1 from jsonb_array_elements(protected_command->'links') l where (l#>>'{window,start}')::time<=now_memphis::time))
  then raise exception using errcode='40001',message='Elapsed linked work cannot be rewritten';end if;
  if service_day=now_memphis::date then
   lock table public.sessions in share mode;
   if exists(select 1 from jsonb_array_elements(protected_command->'links') l
    join lateral (select a from jsonb_array_elements(p_baseline->'assignments') a
     where a->'work_id'=l->'workId' and a->>'service_date'=service_day::text) linked on true
    cross join lateral jsonb_array_elements(linked.a#>'{work_snapshot,includedLocations}') place
    join public.sessions s on s.location_id=(place->>'locationId')::uuid
    where s.status in('active','pending_submit'))
   then raise exception using errcode='40001',message='Linked locations have protected active or pending work';end if;
  end if;
 end if;
 return p_proof||jsonb_build_object('assignment_links',assignment_links,'projection_assignments',p_envelope->'assignments');
end $fn$;

create function custodial_coverall.assert_dated_staffing_projection(p_operation uuid,p_manager uuid,p_envelope jsonb,p_lunch jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,public as $fn$
declare ctx jsonb;prior custodial_coverall.dated_staffing_baselines%rowtype;proof jsonb;
begin
 ctx:=public.static_weekly_manual_recurring_context(p_operation,p_manager);
 select * into strict prior from custodial_coverall.dated_staffing_baselines where operation_id=p_operation;
 proof:=custodial_coverall.assert_dated_staffing_baseline(p_operation,p_manager,prior.envelope,prior.lunch);
 if (p_envelope->'authority') ? 'pendingDatedBaseline'
  or p_envelope->>'replay_digest' is distinct from public.static_weekly_digest_jsonb(jsonb_build_object(
    'projectionAssignments',p_envelope->'assignments','lunchDocument',p_lunch-array['document_identity','base_authority_digest','base_replay_digest']))
 then raise exception 'Dated projection does not bind its reviewed lunch and native operation';end if;
 proof:=custodial_coverall.assert_dated_staffing_overlay(p_operation,p_envelope,prior.envelope,proof,
  ctx#>'{basis,datedOperations}',ctx#>'{basis,datedActivity}');
 perform custodial_coverall.assert_dated_staffing_lunch(null,p_lunch,p_envelope,(ctx->>'publicationId')::uuid,(ctx->>'frameStart')::date);
 return proof||jsonb_build_object('kind','RECURRING_MANUAL_MATERIALIZATION');
end $fn$;

create function custodial_coverall.stage_dated_staffing(p_operation uuid,p_manager uuid,p_projection jsonb,p_lunch jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,public as $fn$
declare ctx jsonb;envelope jsonb;lunch jsonb;fingerprint text;
begin
 ctx:=public.static_weekly_manual_recurring_context(p_operation,p_manager);
 if not (ctx->'basis' ? 'datedOperations') or pg_column_size(p_projection)>33554432 or pg_column_size(p_lunch)>33554432
 then raise exception 'Bounded and exact dated staffing projections required';end if;
 perform public.static_weekly_assert_exact_object(p_projection,array['datedProjection','checkedBaseline'],array['datedProjection','checkedBaseline'],'dated projection and baseline');
 perform public.static_weekly_assert_exact_object(p_lunch,array['datedLunch','checkedBaselineLunch'],array['datedLunch','checkedBaselineLunch'],'dated lunch and baseline');
 perform public.custodial_begin_application_mutation();
 envelope:=p_projection->'datedProjection';lunch:=p_lunch->'datedLunch';
 fingerprint:=public.static_weekly_digest_jsonb(jsonb_build_object('envelope',envelope,'lunch',lunch));
 insert into custodial_coverall.dated_staffing_baselines values(p_operation,p_projection->'checkedBaseline',p_lunch->'checkedBaselineLunch');
 insert into custodial_coverall.recurring_materialization_stages values(p_operation,envelope,lunch,fingerprint);
 perform custodial_coverall.assert_dated_staffing_projection(p_operation,p_manager,envelope,lunch);
 return jsonb_build_object('state','STAGED_UNCOMMITTED','operationId',p_operation,'candidateDigest',fingerprint,'committed',false);
end $fn$;

-- Preserve the installed lunch proof closure and every earlier proof. Dated
-- operations have their own full validator and immutable admission record.
create function custodial_coverall.dated_staffing_lunch_policy(p_envelope jsonb)
returns jsonb language plpgsql stable set search_path=pg_catalog,public as $fn$
declare body jsonb;command jsonb;loans jsonb;areas jsonb;
begin
 body:=public.static_weekly_manual_native_lunch_policy(p_envelope)-'policyDigest';
 loans:=body->'loans';
 for command in select value->'command' from jsonb_array_elements(p_envelope#>'{authority,datedOperations}')
  where value#>>'{command,action}'='add_coverall' and value#>>'{command,break,choice}'='SCHEDULED' loop
  select coalesce(jsonb_agg(jsonb_build_object('locationCode',code,'covererSlotId',command#>'{break,covererSlotId}') order by code),'[]')
   into areas from (select distinct r#>>'{work_snapshot,locationCodeSnapshot}' code
    from jsonb_array_elements(p_envelope->'assignments') r
    where r->'service_date'=command->'serviceDate' and r->'capacity_id'=command->'capacityId'
     and r#>>'{work_snapshot,serviceMode}'<>'reminder_only'
     and r#>>'{work_snapshot,window,start}'<command#>>'{break,window,end}'
     and command#>>'{break,window,start}'<r#>>'{work_snapshot,window,end}') q;
  loans:=loans||jsonb_build_array(jsonb_build_object(
   'dayOfWeek',extract(dow from (command->>'serviceDate')::date)::int,'normalOwnerSlotId',command->'capacityId',
   'window',command#>'{break,window}','areas',areas));
 end loop;
 body:=jsonb_set(body,'{loans}',loans);
 return body||jsonb_build_object('policyDigest',public.static_weekly_digest_jsonb(body));
end $fn$;

do $lunch$
declare original text;derived text;needle text;
begin
 original:=pg_get_functiondef('public.static_weekly_manual_assert_native_lunch(uuid,jsonb,jsonb,uuid,date)'::regprocedure);
 if public.static_weekly_digest_text(original) is distinct from '028bb6256c9ca777f562aca1f3975b340739ffb5e0fbcc069edc05141e69cfcb'
 then raise exception 'Dated staffing requires its reviewed accepted-seven lunch validator';end if;
 derived:=replace(original,'FUNCTION public.static_weekly_manual_assert_native_lunch(','FUNCTION custodial_coverall.assert_dated_staffing_lunch(');
 derived:=replace(derived,'public.static_weekly_manual_native_lunch_policy(p_envelope)','custodial_coverall.dated_staffing_lunch_policy(p_envelope)');
 needle:=$line$   select value into strict native_day from jsonb_array_elements(p_envelope#>'{authority,datedDayBases}')$line$;
 if length(derived)-length(replace(derived,needle,''))<>length(needle) then raise exception 'Exact dated lunch capacity seam differs';end if;
 derived:=replace(derived,needle,$change$   select value->'command' into native_day from jsonb_array_elements(p_envelope#>'{authority,datedOperations}')
    where value#>>'{command,action}'='add_coverall'
     and value#>'{command,serviceDate}'=native_availability->'serviceDate'
     and value#>'{command,capacityId}'=native_availability->'slotId';
   if found then
    if native_availability is distinct from custodial_coverall.dated_staffing_capacity(native_source,native_day)
     then raise exception 'Dated capacity lunch hours differ from the confirmed engagement';end if;
    native_parties:=native_parties||jsonb_build_array(jsonb_build_object(
     'service_date',native_availability->'serviceDate','day_of_week',native_availability->'dayOfWeek',
     'slot_id',native_slot->'id','capacity_id',native_slot->'id','person_id','null'::jsonb));
    continue;
   end if;
   select value into strict native_day from jsonb_array_elements(p_envelope#>'{authority,datedDayBases}')$change$);
 execute derived;
end $lunch$;

create table custodial_coverall.dated_staffing_lunch_proofs (
  projection_id uuid primary key references public.weekly_schedule_compiled_projections,
  document_identity text not null,
  projection_json jsonb not null,
  document_json jsonb not null,
  validator_fingerprint text not null
);
alter table custodial_coverall.dated_staffing_lunch_proofs enable row level security;
revoke all on custodial_coverall.dated_staffing_lunch_proofs from public, anon, authenticated, service_role,
  static_weekly_control_plane, static_weekly_release_operator, custodial_application_reader;
create trigger immutable before update or delete on custodial_coverall.dated_staffing_lunch_proofs
for each row execute function public.static_weekly_reject_update_delete();
alter table custodial_coverall.dated_staffing_lunch_proofs enable always trigger immutable;
create trigger restore_fence before insert or update or delete or truncate on custodial_coverall.dated_staffing_lunch_proofs
for each statement execute function custodial_dr.guard_application_mutation();
alter table custodial_coverall.dated_staffing_lunch_proofs enable always trigger restore_fence;

create function custodial_coverall.dated_staffing_lunch_fingerprint()
returns text language sql stable set search_path=pg_catalog,public as $fn$
 select public.static_weekly_digest_jsonb(jsonb_build_object('unchangedClosure',custodial_coverall.lunch_validator_fingerprint(),
  'definitions',(select jsonb_agg(jsonb_build_array(signature,pg_get_functiondef(p.oid),p.proacl::text,p.proowner,p.prosecdef)
   order by signature) from unnest(array[
   'custodial_coverall.assert_dated_staffing_lunch(uuid,jsonb,jsonb,uuid,date)',
   'custodial_coverall.dated_staffing_lunch_policy(jsonb)',
   'custodial_coverall.dated_staffing_capacity(jsonb,jsonb)',
   'custodial_coverall.materialize_dated_staffing_lunch(uuid,jsonb,uuid)',
   'custodial_coverall.require_current_staffing_lunch_proof(uuid,jsonb)'
   ]) signature join pg_proc p on p.oid=to_regprocedure(signature))))
$fn$;

create function custodial_coverall.materialize_dated_staffing_lunch(p_projection uuid,p_document jsonb,p_manager uuid)
returns jsonb language plpgsql set search_path=pg_catalog,public as $fn$
declare projection public.weekly_schedule_compiled_projections%rowtype;document public.weekly_schedule_lunch_documents%rowtype;
 state record;fingerprint text;
begin
 select * into strict projection from public.weekly_schedule_compiled_projections where projection_id=p_projection;
 select * into strict state from public.static_weekly_v6_schedule_authority_state(projection.week_start);
 if state.projection_status is distinct from 'current' or state.projection_id is distinct from p_projection
 then raise exception 'Dated lunch projection is not current';end if;
 fingerprint:=custodial_coverall.dated_staffing_lunch_fingerprint();
 perform custodial_coverall.assert_dated_staffing_lunch(p_projection,p_document,projection.projection_envelope,projection.publication_id,projection.week_start);
 insert into public.weekly_schedule_lunch_documents(projection_id,document_identity,document_json,accepted_by_manager_id)
 values(p_projection,p_document->>'document_identity',p_document,p_manager) on conflict (projection_id) do nothing;
 select * into strict document from public.weekly_schedule_lunch_documents where projection_id=p_projection;
 if document.document_json is distinct from p_document or fingerprint is distinct from custodial_coverall.dated_staffing_lunch_fingerprint()
 then raise exception 'Original dated lunch store or full validator changed';end if;
 insert into custodial_coverall.dated_staffing_lunch_proofs values(
  p_projection,document.document_identity,to_jsonb(projection),p_document,fingerprint);
 return jsonb_build_object('ok',true,'persistence_status','PERSISTED','projection_id',p_projection,'document_identity',document.document_identity);
end $fn$;

create function custodial_coverall.require_current_staffing_lunch_proof(p_projection uuid,p_document jsonb)
returns void language plpgsql stable set search_path=pg_catalog,public as $fn$
declare projection public.weekly_schedule_compiled_projections%rowtype;proof custodial_coverall.dated_staffing_lunch_proofs%rowtype;
begin
 select * into strict projection from public.weekly_schedule_compiled_projections where projection_id=p_projection;
 if not (projection.projection_envelope->'authority' ? 'datedOperations') then
  perform custodial_coverall.require_lunch_admission_proof(p_projection,p_document);
  return;
 end if;
 select * into strict proof from custodial_coverall.dated_staffing_lunch_proofs where projection_id=p_projection;
 if proof.validator_fingerprint is distinct from custodial_coverall.dated_staffing_lunch_fingerprint()
  or proof.projection_json is distinct from to_jsonb(projection) or proof.document_json is distinct from p_document
  or proof.document_identity is distinct from p_document->>'document_identity'
  or not exists(select 1 from public.weekly_schedule_lunch_documents l
   where l.projection_id=p_projection and l.document_identity=proof.document_identity and l.document_json=p_document)
 then raise exception using errcode='55000',message='Exact admitted dated staffing lunch proof is missing or changed';end if;
end $fn$;

create function custodial_coverall.with_dated_staffing_snapshot(p_snapshot jsonb)
returns jsonb language plpgsql stable set search_path=pg_catalog,public as $fn$
declare operations jsonb;
begin
 if p_snapshot->>'projection_status' is distinct from 'current' then return p_snapshot;end if;
 select coalesce((select jsonb_agg(value||jsonb_build_object('command',(value->'command')-'confirmationReference') order by n)
   from jsonb_array_elements(p.projection_envelope#>'{authority,datedOperations}') with ordinality rows(value,n)),'[]'::jsonb) into operations
 from public.weekly_schedule_compiled_projections p
 join custodial_coverall.dated_staffing_lunch_proofs proof using(projection_id)
 where p.projection_id::text=p_snapshot#>>'{latest_projection,projection_id}';
 if operations is null then return p_snapshot;end if;
 return p_snapshot||jsonb_build_object('dated_staffing',operations);
end $fn$;

-- Install narrow branches on the existing authorized transaction entry points.
-- Refuse an unexpected predecessor or an ambiguous textual insertion.
do $dispatch$
declare entry record;definition text;updated text;
begin
 for entry in select * from (values
  ('public.static_weekly_begin_manual_recurring(jsonb,uuid,text,text)',
   $before$ IF p_request IS NULL OR pg_column_size(p_request)>16384 THEN$before$,
   $after$ IF p_request ? 'datedCommand' THEN
   RETURN custodial_coverall.begin_dated_staffing(p_request,p_credential,p_device,p_access);
 END IF;
 IF p_request IS NULL OR pg_column_size(p_request)>16384 THEN$after$),
  ('public.static_weekly_begin_manual_recurring(jsonb,uuid,text,text)',
   $before$ needs_native:=frame=origin;$before$,
   $after$ IF jsonb_array_length(custodial_coverall.dated_staffing_operations(pub,frame))>0 THEN
   RETURN custodial_coverall.begin_dated_staffing(p_request,p_credential,p_device,p_access);
 END IF;
 needs_native:=frame=origin;$after$),
  ('public.static_weekly_manual_recurring_context(uuid,uuid)',
   $before$ PERFORM public.custodial_action_actor_v1(p_manager,a.credential_id,a.device_id,a.session_access,'write');$before$,
   $after$ PERFORM public.custodial_action_actor_v1(p_manager,a.credential_id,a.device_id,a.session_access,
    custodial_coverall.dated_staffing_permission(a.request_json->'datedCommand'));$after$),
  ('public.static_weekly_stage_manual_recurring(uuid,uuid,jsonb,jsonb)',
   $before$ ctx:=public.static_weekly_manual_recurring_context(p_operation,p_manager);PERFORM public.custodial_begin_application_mutation();$before$,
   $after$ ctx:=public.static_weekly_manual_recurring_context(p_operation,p_manager);
 IF ctx->'basis' ? 'datedOperations' THEN
  RETURN custodial_coverall.stage_dated_staffing(p_operation,p_manager,p_envelope,p_lunch);
 END IF;
 PERFORM public.custodial_begin_application_mutation();$after$),
  ('public.static_weekly_manual_recurring_assert_payload(uuid,uuid,jsonb)',
   $before$ proof:=public.static_weekly_manual_assert_recurring_projection(p_operation,p_manager,p_envelope,ctx->'stagedLunch');$before$,
   $after$ IF ctx->'basis' ? 'datedOperations' THEN
  proof:=custodial_coverall.assert_dated_staffing_projection(p_operation,p_manager,p_envelope,ctx->'stagedLunch');
 ELSE
  proof:=public.static_weekly_manual_assert_recurring_projection(p_operation,p_manager,p_envelope,ctx->'stagedLunch');
 END IF;$after$),
  ('public.static_weekly_finalize_manual_recurring(uuid,uuid,text)',
   $before$ actor:=public.custodial_action_actor_v1(p_manager,a.credential_id,a.device_id,a.session_access,'write');$before$,
   $after$ IF a.request_json ? 'datedCommand' AND a.request_json->>'reviewDigest' IS DISTINCT FROM s.candidate_digest
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Original reviewed dated staffing candidate required';END IF;
 actor:=public.custodial_action_actor_v1(p_manager,a.credential_id,a.device_id,a.session_access,
   custodial_coverall.dated_staffing_permission(a.request_json->'datedCommand'));$after$),
  ('public.static_weekly_finalize_manual_recurring(uuid,uuid,text)',
   $before$ lunch:=public.static_weekly_v8_materialize_lunch_document(projection,s.lunch_json,p_manager);$before$,
   $after$ IF a.basis_json ? 'datedOperations' THEN
  lunch:=custodial_coverall.materialize_dated_staffing_lunch(projection,s.lunch_json,p_manager);
 ELSE lunch:=public.static_weekly_v8_materialize_lunch_document(projection,s.lunch_json,p_manager);END IF;$after$),
  ('public.static_weekly_v3_read_manager_snapshot(date)',
   $before$    return v_snapshot;$before$,
   $after$    return custodial_coverall.with_dated_staffing_snapshot(v_snapshot);$after$)
 ) patches(signature,old_text,new_text) loop
  definition:=pg_get_functiondef(entry.signature::regprocedure);
  if length(definition)-length(replace(definition,entry.old_text,''))<>length(entry.old_text)
   then raise exception 'Native dated staffing seam differs: %',entry.signature;end if;
  updated:=replace(definition,entry.old_text,entry.new_text);
  if replace(updated,entry.new_text,entry.old_text) is distinct from definition
   then raise exception 'Native dated staffing changes unrelated code: %',entry.signature;end if;
  execute updated;
 end loop;
end $dispatch$;

do $readers$
declare signature text;definition text;updated text;
begin
 foreach signature in array array[
  'public.static_weekly_v8_read_lunch_document(date)',
  'public.static_weekly_manual_lunch_current_basis(uuid,text,text,date)',
  'public.mz_enqueue_employee_lunch_coverage_pushes(timestamp with time zone)',
  'public.custodial_native_target_source_at(text,uuid,uuid,uuid,timestamp with time zone)',
  'public.static_weekly_v27_notification_plan_at(date,uuid,uuid,uuid,bigint,uuid,text,timestamp with time zone)'
 ] loop
  definition:=pg_get_functiondef(signature::regprocedure);
  updated:=replace(definition,'perform custodial_coverall.require_lunch_admission_proof(',
   'perform custodial_coverall.require_current_staffing_lunch_proof(');
  updated:=replace(updated,'PERFORM custodial_coverall.require_lunch_admission_proof(',
   'PERFORM custodial_coverall.require_current_staffing_lunch_proof(');
  if updated=definition then raise exception 'Dated staffing lunch reader predecessor differs: %',signature;end if;
  execute updated;
 end loop;
end $readers$;

do $private$
declare routine record;
begin
 for routine in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='custodial_coverall' and p.proname=any(array[
   'dated_staffing_operations','dated_staffing_permission','assert_dated_staffing_command','begin_dated_staffing',
   'dated_staffing_baseline_context','assert_dated_staffing_baseline','dated_staffing_capacity','assert_dated_staffing_projection','assert_dated_staffing_overlay',
   'stage_dated_staffing','dated_staffing_lunch_policy','assert_dated_staffing_lunch','dated_staffing_lunch_fingerprint',
   'materialize_dated_staffing_lunch','require_current_staffing_lunch_proof','with_dated_staffing_snapshot'
  ]) loop
  execute format('revoke all on function %s from public, anon, authenticated, service_role, static_weekly_control_plane, static_weekly_release_operator, custodial_application_reader',routine.signature);
 end loop;
end $private$;
commit;
