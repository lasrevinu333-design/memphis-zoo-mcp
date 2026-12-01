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
   'rubric_version',coalesce(n.rubric_version,h.rubric_version),'location_score',n.score,'score',coalesce(n.score,h.overall_score),
   'score_scale',case when p.legacy then 100 else n.score_scale end) item
  from page p left join public.cleaning_inspections h on p.legacy and h.id=p.id
  left join custodial_leadership_private.manager_inspection_results n on not p.legacy and n.id=p.id
 ) select jsonb_build_object('history',coalesce((select jsonb_agg(item order by stamp desc,id desc,legacy desc) from summaries),'[]'),
   'next_cursor',case when (select count(*) from candidates)>(select lim from args) then
    (select to_char(stamp at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')||','||id::text||','||legacy::text
     from page order by stamp,id,legacy limit 1) end)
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
  if input-array['id','legacy']<>'{}' or (input->>'legacy') not in ('true','false')
   or input->>'legacy' is null or input->>'id' is null then raise exception using errcode='22023',message='Invalid inspection detail';end if;
  if (input->>'legacy')::boolean then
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
revoke all on function custodial_leadership_private.inspection_page_v1(jsonb),
 custodial_leadership_private.manager_inspection_operation_v1(jsonb,uuid,text,jsonb)
 from public,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;
commit;
