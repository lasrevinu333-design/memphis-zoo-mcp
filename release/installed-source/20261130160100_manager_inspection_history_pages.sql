begin;
select custodial_dr.acquire_application_mutation_fence();

-- Page only identifiers and display fields. Large findings and accumulated
-- correction notes are fetched only when a manager opens a single inspection.
create function custodial_leadership_private.inspection_page_v1(input jsonb)
returns jsonb language sql stable security invoker set search_path=pg_catalog set timezone='UTC' as $$
 with args as (
  select (input->>'location_id')::uuid loc, (input->>'employee_id')::uuid emp,
    (input->>'session_id')::uuid sess, least(coalesce((input->>'limit')::int,25),50) lim,
    string_to_array(input->>'cursor',',') c
 ), keys as (
  select h.inspected_at stamp,h.id,true legacy from public.cleaning_inspections h,args
  where (loc is null or h.location_id=loc) and (emp is null or h.employee_id=emp) and (sess is null or h.session_id=sess)
   and (c is null or (h.inspected_at,h.id,true)<(c[1]::timestamptz,c[2]::uuid,c[3]::boolean))
  union all
  select n.inspected_at,n.id,false from custodial_leadership_private.manager_inspection_results n,args
  where (loc is null or n.location_id=loc) and (emp is null or n.employee_id=emp) and (sess is null or n.session_id=sess)
   and (c is null or (n.inspected_at,n.id,false)<(c[1]::timestamptz,c[2]::uuid,c[3]::boolean))
 ), candidates as materialized (
  select * from keys order by stamp desc,id desc,legacy desc limit (select lim+1 from args)
 ), page as (
  select * from candidates order by stamp desc,id desc,legacy desc limit (select lim from args)
 ), summaries as (
  select p.*,jsonb_build_object('summary_only',true,'id',p.id,'legacy',p.legacy,'inspected_at',p.stamp,
   'location_id',coalesce(n.location_id,h.location_id),'location_name_snapshot',left(coalesce(n.location_name,h.location_name_snapshot),256),
   'employee_name',left(coalesce(n.source_snapshot->>'employee_name',h.employee_name_snapshot),256),
   'inspector_name',left(coalesce(n.inspector_name,h.inspector_name_snapshot),256),
   'cleaned_at',coalesce(n.source_snapshot->'completed_at',to_jsonb(h.session_ended_at)),
   'follow_up_required',coalesce(n.follow_up_required,h.follow_up_required),
   'rubric_version',coalesce(n.rubric_version,h.rubric_version),'location_score',n.score,'score',coalesce(n.score,h.overall_score),
   'score_scale',case when p.legacy then 100 else n.score_scale end) item
  from page p left join public.cleaning_inspections h on p.legacy and h.id=p.id
  left join custodial_leadership_private.manager_inspection_results n on not p.legacy and n.id=p.id
 ) select jsonb_build_object('history',coalesce((select jsonb_agg(item order by stamp desc,id desc,legacy desc) from summaries),'[]'),
   'next_cursor',case when (select count(*) from candidates)>(select lim from args) then
    (select to_char(stamp at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')||','||id::text||','||legacy::text
     from page order by stamp,id,legacy limit 1) end)
$$;

-- The same bounded correction page serves saved receipts and both manager history screens.
create function custodial_leadership_private.inspection_corrections_page_v1(
 r custodial_leadership_private.manager_inspection_results, after_time timestamptz, after_id uuid)
returns jsonb language sql stable security invoker set search_path=pg_catalog set timezone='UTC' as $$
 with candidates as materialized (
  select c.* from custodial_leadership_private.manager_inspection_amendments_v1(r) c
  where after_time is null or (c.created_at,c.correction_id)>(after_time,after_id)
  order by c.created_at,c.correction_id limit 21
 ), page as (select * from candidates order by created_at,correction_id limit 20)
 select jsonb_build_object('amendments',coalesce((select jsonb_agg(jsonb_build_object('correction_id',c.correction_id,'operation_id',c.operation_id,
    'amended_at',c.created_at,'manager_id',c.corrected_by_manager_id,'manager_name',c.corrected_by_manager_name_snapshot,
    'reason',c.reason,'fields',c.changed_fields,'message_disposition',
    case when not exists (select 1 from custodial_leadership_private.manager_inspection_messenger_receipts m where m.inspection_id=r.id) then 'withheld_after_correction' else 'original_message_retained' end)
  order by c.created_at,c.correction_id) from page c),'[]'::jsonb),
  'next_amendment_cursor',case when (select count(*) from candidates)>20 then
    (select to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')||','||correction_id::text
     from page order by created_at desc,correction_id desc limit 1) end)
$$;

create or replace function custodial_leadership_private.manager_inspection_receipt_v1(r custodial_leadership_private.manager_inspection_results)
returns jsonb language sql stable security invoker set search_path=pg_catalog set timezone='UTC' as $$
 select jsonb_build_object('id',r.id,'created_at',r.inspected_at,'inspected_at',r.inspected_at,
   'location_id',r.location_id,'location_name',r.location_name,
   'recipient_name',r.source_snapshot->>'employee_name','employee_name',r.source_snapshot->>'employee_name',
   'cleaned_at',r.source_snapshot->'completed_at','inspector_name',r.inspector_name,'notes',r.location_note,
   'score',r.score,'location_score',r.score,'score_scale',r.score_scale,
   'met',r.met,'needs_attention',r.needs_attention,'unverified',r.unverified,'ratings',r.ratings,
   'rubric_version',r.rubric_version,'message',r.message,'follow_up_required',r.follow_up_required,
   'amendments',amendments.page->'amendments','next_amendment_cursor',amendments.page->'next_amendment_cursor',
   'delivery_status',case when r.employee_id is null then 'not_applicable'
    when delivery.message_id is not null then 'sent_to_messenger'
    when amendments.page->'amendments'<>'[]'::jsonb then 'withheld_after_correction'
    else coalesce((
     select case when j.status='pending' and j.attempts<j.max_attempts then 'queued'
       when j.status='leased' and j.leased_until is not null
         and (j.leased_until>statement_timestamp() or j.attempts<j.max_attempts) then 'queued'
       else 'needs_attention' end
     from public.operational_notification_jobs j where j.job_key='manager-inspection-feedback:'||r.id::text
       and j.job_type='manager_inspection_feedback_v1' and j.source_id=r.id),'needs_attention') end)
 from (select (select m.message_id from custodial_leadership_private.manager_inspection_messenger_receipts m
   where m.inspection_id=r.id) message_id) delivery
 cross join lateral (select custodial_leadership_private.inspection_corrections_page_v1(r,null,null) as page) amendments
$$;

alter function custodial_leadership_private.manager_inspection_operation_v1(jsonb,uuid,text,jsonb)
 rename to manager_inspection_original_operation_v1;
create function custodial_leadership_private.manager_inspection_operation_v1(actor jsonb, inspector uuid, action text, input jsonb)
returns jsonb language plpgsql volatile security invoker set search_path=pg_catalog set timezone='UTC' as $$
declare item jsonb; loc uuid; lim integer;
begin
 if action not in ('page','detail','context') then
  return custodial_leadership_private.manager_inspection_original_operation_v1(actor,inspector,action,input);
 end if;
 if not exists(select 1 from custodial_leadership_private.manager_inspection_managers_v1() m where m.id=inspector)
 then raise exception using errcode='42501',message='Current active manager required';end if;
 if jsonb_typeof(input) is distinct from 'object' or octet_length(input::text)>2048
 then raise exception using errcode='22023',message='Invalid inspection history input';end if;
 if action='detail' then
  if input-array['id','legacy','amendment_cursor']<>'{}' or (input->>'legacy') not in ('true','false')
   or input->>'legacy' is null or input->>'id' is null then raise exception using errcode='22023',message='Invalid inspection detail';end if;
  if input ? 'amendment_cursor' then
   if input->>'legacy'<>'false' or jsonb_typeof(input->'amendment_cursor') is distinct from 'string'
    or input->>'amendment_cursor' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{6}Z,[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
   then raise exception using errcode='22023',message='Invalid inspection corrections cursor';end if;
   select jsonb_build_object('id',n.id,'legacy',false)||custodial_leadership_private.inspection_corrections_page_v1(n,
    split_part(input->>'amendment_cursor',',',1)::timestamptz,split_part(input->>'amendment_cursor',',',2)::uuid)
   into item from custodial_leadership_private.manager_inspection_results n where n.id=(input->>'id')::uuid;
  elsif (input->>'legacy')::boolean then
   select to_jsonb(h)||jsonb_build_object('legacy',true,'score',h.overall_score,'score_scale',100,'location_score',null,
    'inspector_name',h.inspector_name_snapshot,'employee_name',h.employee_name_snapshot,
    'cleaned_at',h.session_ended_at,'ratings',null,'message',null) into item from public.cleaning_inspections h where h.id=(input->>'id')::uuid;
  else
   select custodial_leadership_private.manager_inspection_receipt_v1(n)||jsonb_build_object(
    'legacy',false,'overall_score',n.score,'passed',null,'critical_failure',null,'notes',n.location_note,
    'location_id',n.location_id,'location_name_snapshot',n.location_name,'session_id',n.session_id,
    'employee_id',n.employee_id,'employee_name',n.source_snapshot->>'employee_name',
    'employee_name_snapshot',n.source_snapshot->>'employee_name','cleaned_at',n.source_snapshot->'completed_at',
    'session_ended_at',n.source_snapshot->'completed_at','inspector_name',n.inspector_name,'inspector_name_snapshot',n.inspector_name,
    'inspection_type',case when n.employee_id is null then 'location_condition' else 'reported_work_verification' end) into item from custodial_leadership_private.manager_inspection_results n where n.id=(input->>'id')::uuid;
  end if;
  return jsonb_build_object('record',item);
 end if;
 loc:=(input->>'location_id')::uuid;
 if action='context' then
  lim:=coalesce((input->>'history_limit')::integer,5);
  if loc is null or input-array['location_id','history_limit']<>'{}' or lim not between 5 and 50
   then raise exception using errcode='22023',message='Invalid location history'; end if;
  return custodial_leadership_private.manager_inspection_context_v1(loc) ||
   custodial_leadership_private.inspection_page_v1(jsonb_build_object('location_id',loc,'limit',lim));
 end if;
 if input-array['location_id','employee_id','session_id','limit','cursor']<>'{}'
   or coalesce((input->>'limit')::integer,25) not between 1 and 50 or (input ? 'cursor' and
    (input->>'cursor' is null or input->>'cursor' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{6}Z,[0-9a-f-]{36},(true|false)$'))
 then raise exception using errcode='22023',message='Invalid history page';end if;
 return custodial_leadership_private.inspection_page_v1(input);
end $$;
-- Amend the existing private routines after the six qualified migrations.
do $place_review$
declare d text; old_text text; new_text text;
begin
 d:=pg_get_functiondef('custodial_leadership_private.manager_inspection_context_v1(uuid)'::regprocedure);
 for old_text,new_text in values
   ($prior$ select l.id,l.location_name,lower(coalesce(nullif(l.form_type,''),l.location_type)) kind into area$prior$,$next$ select l.id,public.place_operational_location_name(l.id,statement_timestamp()) as location_name,lower(coalesce(nullif(l.form_type,''),l.location_type)) kind into area$next$),
   ($prior$   if reason is null then binding:=encode(extensions.digest(convert_to(jsonb_build_array(loc,cleaning)::text,'UTF8'),'sha256'),'hex'); end if;$prior$,$next$   if reason is null then binding:=encode(extensions.digest(convert_to(jsonb_build_array(loc,area.location_name,kind,cleaning)::text,'UTF8'),'sha256'),'hex'); end if;$next$),
   ($prior$  'cleaning',cleaning,'earlier_reports',earlier_reports,'latest_visits',latest_visits,'latest_check',check_visit,'binding',binding,'eligible',reason is null,'reason',reason);$prior$,$next$  'location_binding',encode(extensions.digest(convert_to(jsonb_build_array(loc,area.location_name,kind)::text,'UTF8'),'sha256'),'hex'),
  'cleaning',cleaning,'earlier_reports',earlier_reports,'latest_visits',latest_visits,'latest_check',check_visit,'binding',binding,'eligible',reason is null,'reason',reason);$next$)
 loop
  if strpos(d,old_text)=0 or strpos(substr(d,strpos(d,old_text)+length(old_text)),old_text)>0 then
   raise exception 'Expected a unique inspection location predecessor in manager_inspection_context_v1(uuid)';
  end if;
  d:=replace(d,old_text,new_text);
 end loop;
 execute d;
 d:=pg_get_functiondef('custodial_leadership_private.manager_inspection_original_operation_v1(jsonb,uuid,text,jsonb)'::regprocedure);
 for old_text,new_text in values
   ($prior$  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'name',l.location_name,'kind',lower(coalesce(nullif(l.form_type,''),l.location_type)))
    order by l.location_name,l.id),'[]') into selector from public.locations l where active and lower(coalesce(nullif(l.form_type,''),l.location_type)) in ('restroom','exhibit');$prior$,$next$  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'name',label.name,'kind',lower(coalesce(nullif(l.form_type,''),l.location_type)))
    order by label.name,l.id),'[]') into selector from public.locations l
    cross join lateral (select public.place_operational_location_name(l.id,statement_timestamp()) as name) label where active and lower(coalesce(nullif(l.form_type,''),l.location_type)) in ('restroom','exhibit');$next$),
   ($prior$  if input->>'binding' is not null or jsonb_array_length(input->'ratings')<>0 then$prior$,$next$  if input->>'binding' is distinct from ctx->>'location_binding' then
   raise exception using errcode='40001',message='Inspection location changed; review the current location';end if;
  if jsonb_array_length(input->'ratings')<>0 then$next$)
 loop
  if strpos(d,old_text)=0 or strpos(substr(d,strpos(d,old_text)+length(old_text)),old_text)>0 then
   raise exception 'Expected a unique inspection location predecessor in manager_inspection_original_operation_v1(jsonb,uuid,text,jsonb)';
  end if;
  d:=replace(d,old_text,new_text);
 end loop;
 execute d;
end $place_review$;

revoke all on function custodial_leadership_private.inspection_corrections_page_v1(custodial_leadership_private.manager_inspection_results,timestamptz,uuid),
 custodial_leadership_private.inspection_page_v1(jsonb),
 custodial_leadership_private.manager_inspection_operation_v1(jsonb,uuid,text,jsonb)
 from public,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;
commit;
