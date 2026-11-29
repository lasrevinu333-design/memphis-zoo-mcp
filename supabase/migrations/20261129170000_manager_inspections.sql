-- Separate manager-inspection policy. The historical OC24 table stays read-only.
begin;
set local lock_timeout = '5s';

create table custodial_leadership_private.manager_inspection_results (
  id uuid primary key,
  inspected_at timestamptz not null,
  authority jsonb not null,
  inspector_id uuid not null references public.ops_manager_managers(manager_id) on delete restrict,
  inspector_name text not null,
  location_id uuid not null references public.locations(id) on delete restrict,
  location_name text not null,
  kind text not null check (kind in ('restroom','exhibit')),
  employee_id uuid references public.employees(id) on delete restrict,
  session_id uuid references public.sessions(id) on delete restrict,
  completion_id uuid references public.completion_responses(id) on delete restrict,
  source_snapshot jsonb,
  request_digest text not null,
  ratings jsonb not null,
  location_note text not null,
  score integer not null check (score between 1 and 10),
  score_scale integer not null check (score_scale=10),
  rubric_version text not null check (rubric_version='manager-location-10.v1'),
  met integer not null, needs_attention integer not null, unverified integer not null,
  follow_up_required boolean not null,
  message text, client_message_id text unique,
  check (jsonb_typeof(ratings)='array' and met>=0 and needs_attention>=0 and unverified>=0
    and met+needs_attention+unverified=jsonb_array_length(ratings)),
  check ((employee_id is null and session_id is null and completion_id is null and source_snapshot is null
    and message is null and client_message_id is null and ratings='[]'::jsonb)
    or (employee_id is not null and session_id is not null and completion_id is not null and source_snapshot is not null
      and message is not null and client_message_id is not null))
);
create index manager_inspection_location_date on custodial_leadership_private.manager_inspection_results(location_id,inspected_at desc,id);
create index manager_inspection_employee_date on custodial_leadership_private.manager_inspection_results(employee_id,inspected_at desc);
alter table custodial_leadership_private.manager_inspection_results enable row level security;
alter table custodial_leadership_private.manager_inspection_results force row level security;
revoke all on custodial_leadership_private.manager_inspection_results from public, anon, authenticated, service_role,
 static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;
create trigger custodial_disaster_restore_mutation_fence before insert or update or delete or truncate
 on custodial_leadership_private.manager_inspection_results for each statement execute function custodial_dr.guard_application_mutation();
alter table custodial_leadership_private.manager_inspection_results enable always trigger custodial_disaster_restore_mutation_fence;

-- The sender writes this alongside the exact original Messenger message. Its
-- immutable identifiers survive job retention and Messenger history cleanup.
create table custodial_leadership_private.manager_inspection_messenger_receipts (
 inspection_id uuid primary key references custodial_leadership_private.manager_inspection_results(id) on delete restrict,
 message_id uuid not null unique, recipient_user_id uuid not null, recorded_at timestamptz not null default clock_timestamp()
);
alter table custodial_leadership_private.manager_inspection_messenger_receipts enable row level security;
alter table custodial_leadership_private.manager_inspection_messenger_receipts force row level security;
revoke all on custodial_leadership_private.manager_inspection_messenger_receipts from public,anon,authenticated,service_role,
 static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;
create trigger custodial_disaster_restore_mutation_fence before insert or update or delete or truncate
 on custodial_leadership_private.manager_inspection_messenger_receipts for each statement execute function custodial_dr.guard_application_mutation();
alter table custodial_leadership_private.manager_inspection_messenger_receipts enable always trigger custodial_disaster_restore_mutation_fence;

-- No writable client table or general manager command. Ordinary web roles can
-- only pass through one of the restricted SECURITY DEFINER wrappers below.
create function custodial_leadership_private.manager_inspection_managers_v1()
returns table(id uuid,name text) language sql stable security invoker set search_path=pg_catalog as $$
 select m.manager_id,m.display_name from public.ops_manager_managers m
 where m.active and m.revoked_at is null and m.is_system_principal=false and btrim(m.display_name)<>''
   and m.roles && array['OPS_MANAGER','CUSTODIAL_MANAGER','DIRECTOR','SECURITY_ADMIN']::text[]
$$;

-- The completion correction ledger is append-only. The source snapshot holds
-- its revision at scoring time so a correction and its reversal remain visible.
create function custodial_leadership_private.manager_inspection_amendments_v1(r custodial_leadership_private.manager_inspection_results)
returns setof public.custodial_session_corrections language sql stable security invoker set search_path=pg_catalog as $$
 select c.* from public.custodial_session_corrections c
 left join public.custodial_session_corrections base
   on base.session_id=r.session_id and base.correction_id=(r.source_snapshot->>'correction_id')::uuid
 where c.session_id=r.session_id and (base.correction_id is null or (c.created_at,c.correction_id)>(base.created_at,base.correction_id))
$$;

create function custodial_leadership_private.manager_inspection_receipt_v1(r custodial_leadership_private.manager_inspection_results)
returns jsonb language sql stable security invoker set search_path=pg_catalog set timezone='UTC' as $$
 select jsonb_build_object('id',r.id,'created_at',r.inspected_at,'inspected_at',r.inspected_at,
   'location_id',r.location_id,'location_name',r.location_name,
   'recipient_name',r.source_snapshot->>'employee_name','employee_name',r.source_snapshot->>'employee_name',
   'cleaned_at',r.source_snapshot->'completed_at','inspector_name',r.inspector_name,'notes',r.location_note,
   'score',r.score,'location_score',r.score,'score_scale',r.score_scale,
   'met',r.met,'needs_attention',r.needs_attention,'unverified',r.unverified,'ratings',r.ratings,
   'rubric_version',r.rubric_version,'message',r.message,'follow_up_required',r.follow_up_required,
   'amendments',amendments.items,
   'delivery_status',case when r.employee_id is null then 'not_applicable'
    when delivery.message_id is not null then 'sent_to_messenger'
    when amendments.items<>'[]'::jsonb then 'withheld_after_correction'
    else coalesce((
     select case when j.status='pending' and j.attempts<j.max_attempts then 'queued'
       when j.status='leased' and j.leased_until is not null
         and (j.leased_until>statement_timestamp() or j.attempts<j.max_attempts) then 'queued'
       else 'needs_attention' end
     from public.operational_notification_jobs j where j.job_key='manager-inspection-feedback:'||r.id::text
       and j.job_type='manager_inspection_feedback_v1' and j.source_id=r.id),'needs_attention') end)
 from (select (select m.message_id from custodial_leadership_private.manager_inspection_messenger_receipts m
   where m.inspection_id=r.id) message_id) delivery
 cross join lateral (
  select coalesce(jsonb_agg(jsonb_build_object('correction_id',c.correction_id,'operation_id',c.operation_id,
    'amended_at',c.created_at,'manager_id',c.corrected_by_manager_id,'manager_name',c.corrected_by_manager_name_snapshot,
    'reason',c.reason,'fields',c.changed_fields,'message_disposition',
    case when delivery.message_id is null then 'withheld_after_correction' else 'original_message_retained' end)
    order by c.created_at,c.correction_id),'[]') items
  from custodial_leadership_private.manager_inspection_amendments_v1(r) c
 ) amendments
$$;

create function custodial_leadership_private.manager_inspection_history_v1(loc uuid, emp uuid, sess uuid, lim integer)
returns jsonb language sql stable security invoker set search_path=pg_catalog set timezone='UTC' as $$
 select coalesce(jsonb_agg(page.item order by page.stamp desc,page.id desc),'[]'::jsonb)
 from (select * from (
   select h.inspected_at stamp,h.id,to_jsonb(h)||jsonb_build_object('legacy',true,'score',h.overall_score,'score_scale',100,'location_score',null,
    'inspector_name',h.inspector_name_snapshot,'employee_name',h.employee_name_snapshot,
    'cleaned_at',h.session_ended_at,'ratings',null,'message',null) item
   from public.cleaning_inspections h where (loc is null or h.location_id=loc)
    and (emp is null or h.employee_id=emp) and (sess is null or h.session_id=sess)
   union all
   select n.inspected_at,n.id,custodial_leadership_private.manager_inspection_receipt_v1(n)||jsonb_build_object(
    'legacy',false,'overall_score',n.score,'passed',null,'critical_failure',null,'notes',n.location_note,
    'location_id',n.location_id,'location_name_snapshot',n.location_name,'session_id',n.session_id,
    'employee_id',n.employee_id,'employee_name',n.source_snapshot->>'employee_name',
    'employee_name_snapshot',n.source_snapshot->>'employee_name','cleaned_at',n.source_snapshot->'completed_at',
    'session_ended_at',n.source_snapshot->'completed_at','inspector_name',n.inspector_name,'inspector_name_snapshot',n.inspector_name,
    'inspection_type',case when n.employee_id is null then 'location_condition' else 'reported_work_verification' end)
   from custodial_leadership_private.manager_inspection_results n where (loc is null or n.location_id=loc)
    and (emp is null or n.employee_id=emp) and (sess is null or n.session_id=sess)
 ) both_versions order by stamp desc,id desc limit lim) page
$$;

-- The original response supplies labels, order and OTHER text. Full is one
-- ordinary claim in this form version; its descriptive catalog expands no rows.
create function custodial_leadership_private.manager_inspection_claims_v1(raw jsonb, expected_kind text, taxonomy_status text)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog as $$
declare services jsonb:=raw->'services_performed'; selected jsonb:=raw#>'{taxonomy,services}';
  item jsonb; label text; cid text; claims jsonb:='[]'; seen text[]:='{}'; i integer;
begin
 if raw->>'form_type' is distinct from expected_kind or jsonb_typeof(services) is distinct from 'array'
   or coalesce(raw->>'work_result','') not in ('details','selective','full') then return null; end if;
 if jsonb_array_length(services) not between 1 and 64 then return null; end if;
 if raw?'taxonomy' then
   if taxonomy_status is distinct from 'versioned_current_catalog' then return null; end if;
   begin perform public.custodial_completion_assert_taxonomy(raw);
   exception when sqlstate '22023' then return null; end;
   if jsonb_typeof(selected) is distinct from 'array' or jsonb_array_length(selected)<>jsonb_array_length(services)
    then return null; end if;
 end if;
 for i in 0..jsonb_array_length(services)-1 loop
   if jsonb_typeof(services->i) is distinct from 'string' then return null; end if;
   label:=services->>i;
   if nullif(public.custodial_oc24_service_trim(label),'') is null or label=any(seen) then return null; end if;
   if raw?'taxonomy' then
     item:=selected->i;
     if item->>'label' is distinct from label or nullif(item->>'id','') is null then return null; end if;
     cid:=item->>'id';
   else cid:='legacy.service.'||(i+1)::text;
   end if;
   if exists(select 1 from jsonb_array_elements(claims) old where old->>'id'=cid) then return null; end if;
   seen:=array_append(seen,label);
   claims:=claims || jsonb_build_array(jsonb_build_object('id',cid,'label',label));
 end loop;
 if raw->>'work_result'='full' and (jsonb_array_length(claims)<>1 or lower(public.custodial_oc24_service_trim(services->>0))<>'full cleaning services')
   or raw->>'work_result' in ('details','selective') and exists(select 1 from unnest(seen) s where lower(public.custodial_oc24_service_trim(s))='full cleaning services')
 then return null; end if;
 return claims;
end $$;

-- Pure identity check against the source catalog's removal archives. Some
-- rebuilt installations omit the historical archive schema.
create function custodial_leadership_private.manager_inspection_archived_v1(sess uuid, response uuid)
returns boolean language plpgsql stable security invoker set search_path=pg_catalog as $$
declare archived boolean;
begin
 if exists(select 1 from public.foundation_removal_archive a where
  (a.source_table='public.sessions' and a.source_id=sess::text)
  or (a.source_table='public.completion_responses' and a.source_id=response::text)) then return true;end if;
 if to_regclass('archive.removed_operational_test_rows') is null then return false;end if;
 execute 'select exists(select 1 from archive.removed_operational_test_rows a where
   (a.source_table=''public.sessions'' and a.source_id=$1) or (a.source_table=''public.completion_responses'' and a.source_id=$2))'
 into archived using sess::text,response::text;
 return archived;
end $$;

create function custodial_leadership_private.manager_inspection_context_v1(loc uuid)
returns jsonb language plpgsql volatile security invoker set search_path=pg_catalog set timezone='UTC' as $$
declare area record; cleaner record; check_visit jsonb; cleaning jsonb; evidence jsonb; raw jsonb;
 claims jsonb; binding text; reason text; kind text; latest_visits jsonb:='[]'; earlier_reports jsonb:='[]';
begin
 select l.id,l.location_name,lower(coalesce(nullif(l.form_type,''),l.location_type)) kind into area
 from public.locations l where l.id=loc and l.active;
 if not found or area.kind not in ('restroom','exhibit') then raise exception using errcode='P0002', message='Inspection location unavailable'; end if;
 kind:=area.kind;
 select jsonb_build_object('session_id',s.id,'session_uuid',s.session_uuid,'employee_id',s.employee_id,
  'employee_name',coalesce(s.employee_name_snapshot,e.display_name),'completed_at',s.ended_at,
  'ambiguous',count(*) over(partition by s.ended_at)>1)
 into check_visit from public.sessions s join public.completion_responses cr on cr.session_id=s.id
 join public.employees e on e.id=s.employee_id
 join public.v_custodial_cleaning_session_truth t on t.session_id=s.id
 where s.location_id=loc and s.status='closed' and s.ended_at is not null
   and t.current_employee_id=s.employee_id and t.current_location_id=s.location_id and t.current_device_id=s.device_id
   and t.current_started_at=s.started_at and t.current_ended_at=s.ended_at
   and not custodial_leadership_private.manager_inspection_archived_v1(s.id,cr.id)
   and cr.response_json->>'work_result'='checked_no_cleaning_needed'
   and custodial_leadership_private.completion_evidence_v1(s.session_uuid)->'native_exact_receipt_admitted'='true'::jsonb
 order by s.ended_at desc,s.id limit 1;
 -- Unknown historical responses are potential cleanings. They block an
 -- older employee from being credited until the uncertainty is resolved.
 with visits as (
   select s.id,s.session_uuid,s.employee_id,s.ended_at,coalesce(s.employee_name_snapshot,e.display_name) employee_name,
     cr.id completion_id,cr.response_json,greatest(s.ended_at,t.current_ended_at) visit_time,
     t.correction_id,t.current_location_id,t.current_ended_at,t.current_employee_name,
     (row(t.current_employee_id,t.current_location_id,t.current_device_id,t.current_started_at,t.current_ended_at)
       is distinct from row(s.employee_id,s.location_id,s.device_id,s.started_at,s.ended_at)) corrected
   from public.sessions s left join public.completion_responses cr on cr.session_id=s.id
   left join public.employees e on e.id=s.employee_id
   join public.v_custodial_cleaning_session_truth t on t.session_id=s.id
   where (s.location_id=loc or t.current_location_id=loc) and s.status='closed' and s.ended_at is not null
     and not custodial_leadership_private.manager_inspection_archived_v1(s.id,cr.id)
     and (cr.response_json->>'work_result' is distinct from 'checked_no_cleaning_needed'
       or custodial_leadership_private.completion_evidence_v1(s.session_uuid)->'native_exact_receipt_admitted' is distinct from 'true'::jsonb)
 ), latest as (
   select * from visits order by visit_time desc fetch first 1 row with ties
 )
 select latest.*,count(*) over() peers,
   jsonb_agg(jsonb_build_object('session_id',id,'employee_name',coalesce(current_employee_name,employee_name),
     'completed_at',current_ended_at,'at_this_location',current_location_id=loc)) over
     (order by id rows between unbounded preceding and unbounded following) visits
 into cleaner from latest order by id limit 1;
 if not found then reason:='no_cleaning';
 elsif cleaner.peers>1 then reason:='ambiguous_cleaning';latest_visits:=cleaner.visits;
 elsif cleaner.corrected then reason:='corrected_completion';latest_visits:=cleaner.visits;
 elsif cleaner.completion_id is null then
   reason:='completion_missing';latest_visits:=cleaner.visits;
   select coalesce(jsonb_agg(to_jsonb(prior) order by prior.session_id),'[]') into earlier_reports from (
     select s.id session_id,s.employee_name_snapshot employee_name,s.ended_at completed_at
     from public.sessions s join public.completion_responses cr on cr.session_id=s.id
     join public.v_custodial_cleaning_session_truth t on t.session_id=s.id
     where s.location_id=loc and t.current_location_id=loc and s.status='closed' and s.ended_at<cleaner.visit_time
       and row(t.current_employee_id,t.current_device_id,t.current_started_at,t.current_ended_at)
           is not distinct from row(s.employee_id,s.device_id,s.started_at,s.ended_at)
       and cr.response_json->>'work_result' in ('full','details','selective')
       and not custodial_leadership_private.manager_inspection_archived_v1(s.id,cr.id)
       and custodial_leadership_private.completion_evidence_v1(s.session_uuid)->'native_exact_receipt_admitted'='true'::jsonb
     order by s.ended_at desc fetch first 1 row with ties
   ) prior;
 else
   evidence:=custodial_leadership_private.completion_evidence_v1(cleaner.session_uuid);
   raw:=evidence->'original_response';
   if evidence->>'session_id' is distinct from cleaner.id::text or evidence->>'employee_id' is distinct from cleaner.employee_id::text
     or evidence->>'location_id' is distinct from loc::text or evidence->>'completion_response_id' is distinct from cleaner.completion_id::text
     or raw is distinct from cleaner.response_json then raise exception using errcode='40001',message='Original completion changed'; end if;
   claims:=custodial_leadership_private.manager_inspection_claims_v1(raw,kind,evidence->>'taxonomy_status');
   cleaning:=jsonb_build_object('session_id',cleaner.id,'session_uuid',cleaner.session_uuid,'completion_id',cleaner.completion_id,
    'employee_id',cleaner.employee_id,'employee_name',cleaner.employee_name,'completed_at',cleaner.ended_at,'correction_id',cleaner.correction_id,
    'mode',raw->>'work_result','form_type',raw->>'form_type','taxonomy_version',raw#>>'{taxonomy,version}',
    'taxonomy_digest',raw#>>'{taxonomy,digest}','claims',coalesce(claims,'[]'::jsonb),
    'issues',coalesce(raw->'maintenance_issues_found','[]'::jsonb),'notes',coalesce(raw->'note',raw->'notes'),
    'out_of_order_signed',raw->'out_of_order_signed','out_of_order_details',raw->'out_of_order_details',
    'original_response',raw,'classification',evidence->'classification','native_exact_receipt_admitted',evidence->'native_exact_receipt_admitted');
   reason:=case when evidence->'native_exact_receipt_admitted' is distinct from 'true'::jsonb then 'completion_unverified'
     when claims is null then 'service_details_unavailable'
     when cleaner.ended_at>clock_timestamp() then 'completion_time_invalid'
     when cleaner.ended_at<clock_timestamp()-interval '24 hours' then 'attribution_expired' else null end;
   if reason is null then binding:=encode(extensions.digest(convert_to(jsonb_build_array(loc,cleaning)::text,'UTF8'),'sha256'),'hex'); end if;
 end if;
 return jsonb_build_object('location',jsonb_build_object('id',loc,'name',area.location_name,'kind',kind),
  'cleaning',cleaning,'earlier_reports',earlier_reports,'latest_visits',latest_visits,'latest_check',check_visit,'binding',binding,'eligible',reason is null,'reason',reason);
end $$;


create function custodial_leadership_private.manager_inspection_operation_v1(actor jsonb, inspector uuid, action text, input jsonb)
returns jsonb language plpgsql volatile security invoker set search_path=pg_catalog set timezone='UTC' as $$
declare op uuid; loc uuid; sel uuid; current_name text; ctx jsonb; cleaning jsonb; claims jsonb;
 row_result custodial_leadership_private.manager_inspection_results%rowtype; answer jsonb; claim jsonb; supplied jsonb; result_rows jsonb:='[]';
 opts jsonb; selector jsonb; location_note text; msg text; details text:=''; line text; finding text; coaching text;
 mode text; n_met integer:=0; n_attention integer:=0; n_unverified integer:=0; chosen_score numeric; lim integer;
 digest text; identity jsonb; expected text[]; eligible boolean; is_submit boolean:=action='submit';
begin
 if jsonb_typeof(input) is distinct from 'object' or octet_length(input::text)>65536 then
  raise exception using errcode='22023',message='Invalid inspection input'; end if;
 expected:=case action when 'options' then array[]::text[] when 'lookup' then array['operation_id']
   when 'history' then array['location_id','employee_id','session_id','limit']
   when 'summary' then array['location_id','employee_id','session_id']
   when 'context' then array['location_id','history_limit']
   when 'preview' then array['operation_id','manager_id','location_id','mode','binding','ratings','location_note','location_score']
   when 'submit' then array['operation_id','manager_id','location_id','mode','binding','ratings','location_note','location_score'] end;
 if expected is null or input-expected<>'{}'::jsonb then raise exception using errcode='22023',message='Unknown inspection action or fields'; end if;
 identity:=jsonb_build_object('principal',actor->>'manager_id','selected',inspector,'kind',coalesce(actor->>'actor_kind','NAMED_MANAGER'));
 select m.name into current_name from custodial_leadership_private.manager_inspection_managers_v1() m where m.id=inspector;
 if not found then raise exception using errcode='42501',message='Current active manager required';end if;
 if action='options' then
  select coalesce(jsonb_agg(to_jsonb(m) order by m.name,m.id),'[]') into opts from custodial_leadership_private.manager_inspection_managers_v1() m;
  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'name',l.location_name,'kind',lower(coalesce(nullif(l.form_type,''),l.location_type)))
    order by l.location_name,l.id),'[]') into selector from public.locations l where active and lower(coalesce(nullif(l.form_type,''),l.location_type)) in ('restroom','exhibit');
  return jsonb_build_object('current_manager_id',inspector,'managers',opts,'locations',selector);
 end if;
 if action in ('lookup','submit','preview') then
  op:=(input->>'operation_id')::uuid;
  if op is null then raise exception using errcode='22023',message='Stable inspection operation ID required';end if;
 end if;
 if action='lookup' then
  select * into row_result from custodial_leadership_private.manager_inspection_results n where n.id=op and n.authority->'identity'=identity;
  if not found then return jsonb_build_object('found',false);end if;
  return jsonb_build_object('found',true,'receipt',custodial_leadership_private.manager_inspection_receipt_v1(row_result));
 end if;
 loc:=(input->>'location_id')::uuid;
 if action='summary' then
  return (select jsonb_build_object('rubric_version','manager-location-10.v1','score_scale',10,'attributed_inspections',count(n.employee_id),
    'inspected_sessions',count(distinct n.session_id),'total_inspections',count(*),
    'average_score',case when loc is not null then round(avg(n.score),2) end,
    'location_observations',count(*) filter(where n.employee_id is null))
   from custodial_leadership_private.manager_inspection_results n where (loc is null or n.location_id=loc)
    and (input->>'employee_id' is null or n.employee_id=(input->>'employee_id')::uuid)
    and (input->>'session_id' is null or n.session_id=(input->>'session_id')::uuid));
 end if;
 if action='history' then
  lim:=coalesce((input->>'limit')::integer,100);
  if lim not between 1 and 500 then raise exception using errcode='22023',message='History limit outside range';end if;
  return jsonb_build_object('history',custodial_leadership_private.manager_inspection_history_v1(loc,(input->>'employee_id')::uuid,(input->>'session_id')::uuid,lim));
 end if;
 if loc is null then raise exception using errcode='22023',message='Exact inspection location required';end if;
 if action='context' then
  lim:=coalesce((input->>'history_limit')::integer,5);
  if lim not between 5 and 50 then raise exception using errcode='22023',message='Location history limit outside range';end if;
  return custodial_leadership_private.manager_inspection_context_v1(loc)||jsonb_build_object('history',custodial_leadership_private.manager_inspection_history_v1(loc,null,null,lim));
 end if;
 sel:=(input->>'manager_id')::uuid;
 if sel is distinct from inspector then raise exception using errcode='40001',message='Selected inspector differs from current manager enrollment';end if;
 -- Both submission modes require the manager's one deliberate score for this
 -- location. The checklist below supplies observations and coaching only.
 if jsonb_typeof(input->'location_score') is distinct from 'number' then
  raise exception using errcode='22023',message='Choose a whole-number location score from 1 to 10';end if;
 chosen_score:=(input->>'location_score')::numeric;
 if chosen_score<>trunc(chosen_score) or chosen_score not between 1 and 10 then
  raise exception using errcode='22023',message='Choose a whole-number location score from 1 to 10';end if;
 mode:=coalesce(input->>'mode','employee');
 if mode not in ('location_only','employee') then raise exception using errcode='22023',message='Unknown inspection mode';end if;
 if jsonb_typeof(input->'ratings') is distinct from 'array' or jsonb_array_length(input->'ratings')>64
   or (input?'location_note' and jsonb_typeof(input->'location_note') is distinct from 'string')
 then raise exception using errcode='22023',message='Invalid inspection observations';end if;
 location_note:=coalesce(input->>'location_note','');
 if length(location_note)>2000 then raise exception using errcode='22023',message='Location observation too long';end if;
 digest:=encode(extensions.digest(convert_to(input::text,'UTF8'),'sha256'),'hex');
 if is_submit then
  perform public.custodial_begin_application_mutation();
  perform pg_advisory_xact_lock(hashtextextended('custodial.inspection.'||op::text,0));
  select * into row_result from custodial_leadership_private.manager_inspection_results n where n.id=op;
  if found then
   if row_result.authority->'identity' is distinct from identity or row_result.request_digest<>digest then
    raise exception using errcode='40001',message='Inspection operation already belongs to another submission';end if;
   return custodial_leadership_private.manager_inspection_receipt_v1(row_result);
  end if;
  -- The locations FK serializes new session creation here. Row locks also
  -- cover completion insertion/updates for existing sessions in the window.
  perform 1 from public.locations l where l.id=loc for update;
  perform 1 from public.sessions s where s.location_id=loc and
    (s.status<>'closed' or s.ended_at is null or s.ended_at>=clock_timestamp()-interval '24 hours') order by s.id for update;
  perform 1 from public.completion_responses cr join public.sessions s on s.id=cr.session_id where s.location_id=loc
   and (s.status<>'closed' or s.ended_at is null or s.ended_at>=clock_timestamp()-interval '24 hours') order by cr.id for share of cr;
 end if;
 ctx:=custodial_leadership_private.manager_inspection_context_v1(loc);
 eligible:=(ctx->>'eligible')::boolean; cleaning:=ctx->'cleaning';
 if mode='location_only' then
  if eligible then
   raise exception using errcode='40001',message='Cleaning attribution changed; review current completion';end if;
  if input->>'binding' is not null or jsonb_array_length(input->'ratings')<>0 then
   raise exception using errcode='22023',message='Location-only inspection cannot attribute employee claims';end if;
  cleaning:=null;
 else
  if not eligible or input->>'binding' is null or input->>'binding' is distinct from ctx->>'binding' then
   raise exception using errcode='40001',message='Cleaning attribution changed or expired; review current completion';end if;
  claims:=cleaning->'claims';
  if jsonb_array_length(input->'ratings')<>jsonb_array_length(claims) then
   raise exception using errcode='22023',message='Rate every original claim exactly once';end if;
  for claim in select value from jsonb_array_elements(claims) loop
   select jsonb_agg(value) into supplied from jsonb_array_elements(input->'ratings') where value->>'claim_id'=claim->>'id';
   if coalesce(jsonb_array_length(supplied),0)<>1 then raise exception using errcode='22023',message='Missing or duplicate original claim';end if;
   answer:=supplied->0;
   if jsonb_typeof(answer) is distinct from 'object' or answer-array['claim_id','outcome','note','improvement']<>'{}'
     or jsonb_typeof(answer->'claim_id') is distinct from 'string'
     or (answer?'note' and jsonb_typeof(answer->'note') is distinct from 'string')
     or (answer?'improvement' and jsonb_typeof(answer->'improvement') is distinct from 'string') then
    raise exception using errcode='22023',message='Invalid claim observation';end if;
   finding:=public.custodial_oc24_service_trim(coalesce(answer->>'note','')); coaching:=public.custodial_oc24_service_trim(coalesce(answer->>'improvement',''));
   if length(finding)>1000 or length(coaching)>1000 then raise exception using errcode='22023',message='Claim note too long';end if;
   case answer->>'outcome'
   when 'met' then
    n_met:=n_met+1; line:=null;
   when 'needs_attention' then
    if finding='' or coaching='' then raise exception using errcode='22023',message='Needs-attention requires a finding and improvement';end if;
    n_attention:=n_attention+1; line:=claim->>'label'||' — needs attention. '||finding||' '||coaching;
   when 'unverified' then
    if finding='' then raise exception using errcode='22023',message='Unable-to-verify requires a reason';end if;
    n_unverified:=n_unverified+1; line:=claim->>'label'||' — unable to verify. '||finding;
   else raise exception using errcode='22023',message='Every original claim requires a disposition';
   end case;
   if line is not null then details:=details||E'\n'||line;end if;
   result_rows:=result_rows||jsonb_build_array(claim||answer);
  end loop;
  msg:=format('Your %s inspection: %s/10. Checklist observations: %s met standard, %s need attention, %s unable to verify.',
    ctx#>>'{location,name}',chosen_score::integer,n_met,n_attention,n_unverified)||details;
  if length(msg)>2000 then raise exception using errcode='22023',message='inspection_feedback_too_long';end if;
 end if;
 row_result.id:=op; row_result.inspected_at:=clock_timestamp(); row_result.authority:=jsonb_build_object('identity',identity,
   'credential_id',actor->>'credential_id','device_id',actor->>'device_id','claimed_account_id',actor->>'claimed_account_id',
   'request_id',actor->>'request_id','identity_assurance',actor->>'identity_assurance');
 row_result.inspector_id:=inspector; row_result.inspector_name:=current_name; row_result.location_id:=loc;
 row_result.location_name:=ctx#>>'{location,name}'; row_result.kind:=ctx#>>'{location,kind}';
 row_result.employee_id:=(cleaning->>'employee_id')::uuid; row_result.session_id:=(cleaning->>'session_id')::uuid;
 row_result.completion_id:=(cleaning->>'completion_id')::uuid; row_result.source_snapshot:=cleaning;
 row_result.request_digest:=digest; row_result.ratings:=result_rows; row_result.location_note:=location_note;
 row_result.score:=chosen_score::integer; row_result.score_scale:=10; row_result.rubric_version:='manager-location-10.v1';
 row_result.met:=n_met; row_result.needs_attention:=n_attention; row_result.unverified:=n_unverified;
 row_result.follow_up_required:=n_attention>0; row_result.message:=msg;
 if row_result.employee_id is not null then row_result.client_message_id:='manager-inspection:'||op::text||':'||row_result.employee_id::text;end if;
 if not is_submit then
  return custodial_leadership_private.manager_inspection_receipt_v1(row_result)||jsonb_build_object('created_at',null,'inspected_at',null,'delivery_status','preview');
 end if;
 if mode='employee' and (cleaning->>'completed_at')::timestamptz<clock_timestamp()-interval '24 hours' then
  raise exception using errcode='40001',message='Cleaning attribution expired';end if;
 insert into custodial_leadership_private.manager_inspection_results select row_result.*;
 if row_result.employee_id is not null then
  insert into public.operational_notification_jobs(job_key,job_type,source_id,payload_json)
   values('manager-inspection-feedback:'||op::text,'manager_inspection_feedback_v1',op,jsonb_build_object('inspection_id',op));
 end if;
 return custodial_leadership_private.manager_inspection_receipt_v1(row_result);
end $$;

create function public.custodial_manager_inspection_v1(p_manager_id uuid,p_credential_id uuid,p_device_id text,
 p_session_access text,p_backend_execution_secret text,p_action text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare actor jsonb;
begin
 perform public.custodial_require_backend_execution_secret(p_backend_execution_secret);
 actor:=public.custodial_action_actor_v1(p_manager_id,p_credential_id,p_device_id,p_session_access,'read');
 if actor->>'manager_id' is distinct from p_manager_id::text or actor->>'credential_id' is distinct from p_credential_id::text
   or actor->>'device_id' is distinct from p_device_id or actor?'actor_kind'
   or (p_action in ('submit','preview') and exists(select 1 from public.ops_manager_managers m where m.manager_id=p_manager_id
     and m.system_key='eric_custodial_manager' and actor->'owner' is distinct from 'true'::jsonb)) then
  raise exception using errcode='42501',message='Current named manager inspection credential required';end if;
 return custodial_leadership_private.manager_inspection_operation_v1(actor,p_manager_id,p_action,p_input);
end $$;
create function public.custodial_leadership_inspection_v1(p_manager_id uuid,p_credential_id uuid,p_device_id text,p_action text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare actor jsonb;
begin
 perform public.static_weekly_v3_assert_control_plane();
 actor:=public.custodial_action_actor_v1(p_manager_id,p_credential_id,p_device_id,'full_access',
  case when p_action in ('submit','preview') then 'write' else 'read' end);
 perform custodial_leadership_private.assert_scoped_cohort_actor_v1(actor,p_manager_id);
 return custodial_leadership_private.manager_inspection_operation_v1(actor,(actor->>'claimed_account_id')::uuid,p_action,p_input);
end $$;
revoke all on function custodial_leadership_private.manager_inspection_managers_v1(),
 custodial_leadership_private.manager_inspection_amendments_v1(custodial_leadership_private.manager_inspection_results),
 custodial_leadership_private.manager_inspection_receipt_v1(custodial_leadership_private.manager_inspection_results),
 custodial_leadership_private.manager_inspection_history_v1(uuid,uuid,uuid,integer),
 custodial_leadership_private.manager_inspection_claims_v1(jsonb,text,text),
 custodial_leadership_private.manager_inspection_archived_v1(uuid,uuid),
 custodial_leadership_private.manager_inspection_context_v1(uuid),
 custodial_leadership_private.manager_inspection_operation_v1(jsonb,uuid,text,jsonb) from public,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;
revoke all on function public.custodial_manager_inspection_v1(uuid,uuid,text,text,text,text,jsonb),
 public.custodial_leadership_inspection_v1(uuid,uuid,text,text,jsonb) from public,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;
grant execute on function public.custodial_manager_inspection_v1(uuid,uuid,text,text,text,text,jsonb) to service_role;
grant execute on function public.custodial_leadership_inspection_v1(uuid,uuid,text,text,jsonb) to static_weekly_control_plane;
commit;
