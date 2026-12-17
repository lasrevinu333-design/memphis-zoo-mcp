-- Review only. Apply after the two December 16 dated-staffing migrations.
-- These facts are private. No operational job, public RPC or delivery receipt is created.
begin;
select pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));

create table custodial_coverall.absence_alert_observations (
  service_date date not null,
  authority_revision bigint not null,
  operation_id uuid not null,
  accepted_at timestamptz not null,
  prior_day jsonb not null,
  accepted_day jsonb not null,
  primary key(service_date,authority_revision)
);
alter table custodial_coverall.absence_alert_observations enable row level security;
revoke all on custodial_coverall.absence_alert_observations from public, anon, authenticated,
  service_role, static_weekly_control_plane, static_weekly_release_operator, custodial_application_reader;
create trigger immutable before update or delete on custodial_coverall.absence_alert_observations
  for each row execute function public.static_weekly_reject_update_delete();
alter table custodial_coverall.absence_alert_observations enable always trigger immutable;
create trigger custodial_disaster_restore_mutation_fence
  before insert or update or delete or truncate on custodial_coverall.absence_alert_observations
  for each statement execute function custodial_dr.guard_application_mutation();
alter table custodial_coverall.absence_alert_observations enable always trigger custodial_disaster_restore_mutation_fence;

-- Compare obligations, not row, segment, projection, or receipt identities.
create function custodial_coverall.absence_alert_day_facts(
  p_day date,p_availability jsonb,p_assignments jsonb,p_lunch jsonb,p_reminders jsonb
) returns jsonb language sql immutable strict
set search_path=pg_catalog set datestyle='ISO, YMD' set timezone='UTC' as $fn$
  with staff as (
    select a->>'incumbentPersonId' employee,
      (p_day+(a#>>'{shift,start}')::time) at time zone 'America/Chicago' starts,
      (p_day+(a#>>'{shift,end}')::time) at time zone 'America/Chicago' ends,
      jsonb_build_array((a#>>'{lunch,start}')::time,(a#>>'{lunch,end}')::time) own_lunch
    from jsonb_array_elements(p_availability) a
    where a->>'serviceDate'=p_day::text and a->>'status'='working'
      and a->>'incumbentPersonId' is not null
      and a->>'ownerKind' is distinct from 'CONTRACTOR_CAPACITY'
  ), duties as (
    select x->>'owner_person_id' employee,
      jsonb_build_array('assigned',w->>'serviceMode',
        coalesce(w->>'coveragePurpose','NORMAL_AREA_OWNERSHIP'),w->>'locationId',
        coalesce(member->>'locationId',w->>'locationId')) duty,
      (w#>>'{window,start}')::time lo,(w#>>'{window,end}')::time hi
    from jsonb_array_elements(p_assignments) x
    cross join lateral (select x->'work_snapshot' w) snapshot
    left join lateral jsonb_array_elements(w->'includedLocations') member on true
    where x->>'service_date'=p_day::text and x->>'status'='assigned'
    union all
    select x->>'coverer_person_id',
      jsonb_build_array('relief',x->>'coverage_purpose',
        coalesce(x->>'normal_owner_person_id',x->>'normal_owner_slot_id'),segment->>'serviceMode',
        coalesce(member->>'locationId',segment->>'locationId',x->>'normal_owner_slot_id')),
      coalesce(segment#>>'{window,start}',x->>'coverage_start')::time,
      coalesce(segment#>>'{window,end}',x->>'coverage_end')::time
    from jsonb_array_elements(p_lunch->'responsibilities') x
    left join lateral jsonb_array_elements(x->'segments') segment on true
    left join lateral jsonb_array_elements(segment->'includedLocations') member on true
    where x->>'service_date'=p_day::text
    union all
    select x->>'normal_owner_person_id',jsonb_build_array('break',x->>'status',
      coalesce(helper->>'incumbentPersonId',slot)),
      (x->>'coverage_start')::time,(x->>'coverage_end')::time
    from jsonb_array_elements(p_lunch->'loans') x
    left join lateral jsonb_array_elements_text(x->'helper_slot_ids') slot on true
    left join lateral jsonb_array_elements(p_availability) helper
      on helper->>'serviceDate'=p_day::text and helper->>'slotId'=slot
    where x->>'service_date'=p_day::text
    union all
    select x->>'employeeId',jsonb_build_array('reminder',x->>'weekly_work_id'),
      (x->>'coverage_start')::time,(x->>'coverage_end')::time
    from jsonb_array_elements(p_reminders) x
  ), merged as (
    select d.employee,d.duty,range_agg(tsrange(p_day+d.lo,p_day+d.hi,'[)')) spans
    from duties d join staff s using(employee)
    group by d.employee,d.duty
  ), personal as (
    select employee,jsonb_agg(jsonb_build_array(duty,spans) order by duty) work
    from merged group by employee
  )
  select coalesce(jsonb_object_agg(employee,jsonb_build_object(
    'starts',starts,'ends',ends,'key',encode(sha256(convert_to(
      jsonb_build_array(starts,ends,own_lunch,coalesce(work,'[]'::jsonb))::text,'UTF8')),'hex'))),'{}'::jsonb)
  from staff left join personal using(employee);
$fn$;

create function custodial_coverall.absence_alert_day(p_day date)
returns jsonb language plpgsql stable set search_path=pg_catalog,public
set datestyle='ISO, YMD' set timezone='UTC' as $fn$
declare
  -- The seven official incumbents of the reviewed standing pattern.
  approved constant text[]:=array[
    '77d50e9a-6338-43b1-aed5-9f47d7129466','8067cca2-7487-4589-ba7c-aa442e135045',
    'd5fecc86-659b-464a-bc99-f0d914385db4','3da709bb-2223-4e15-8e3a-db02e3f32e97',
    '30ec85e0-a579-45a8-9c27-c164e77a9190','cd97111e-cfa0-4228-b4d7-401bc7a5ac13',
    '1318b295-fd70-4e78-8828-62c29302f96f'];
  a record; p jsonb; lunch jsonb; availability jsonb; view jsonb;
  person record; reminders jsonb:='[]'::jsonb;
begin
  select * into strict a from public.static_weekly_v6_schedule_authority_state(p_day);
  if a.governed is not true or a.projection_status is distinct from 'current'
    or (p_day between a.week_start and a.week_start+6) is not true
    or a.projection_authority_revision is null then return null; end if;
  select c.projection_envelope,l.document_json into p,lunch
  from public.weekly_schedule_compiled_projections c
  join public.weekly_schedule_lunch_documents l using(projection_id)
  where c.projection_id=a.projection_id and c.publication_id=a.publication_id and c.version_id=a.version_id
    and c.week_start=a.week_start and c.week_end=a.week_start+6
    and c.compiler_version in ('approved-static-fixed-v1','approved-manual-repeat-v1','approved-manual-period-v1')
    and l.document_identity=l.document_json->>'document_identity'
    and l.document_json->>'week_start'=a.week_start::text
    and l.document_json->>'verification_status'='VERIFIED';
  availability:=p#>'{authority,projectionAvailability}';
  if jsonb_typeof(availability) is distinct from 'array'
    or jsonb_typeof(p->'assignments') is distinct from 'array'
    or jsonb_typeof(lunch->'loans') is distinct from 'array'
    or jsonb_typeof(lunch->'responsibilities') is distinct from 'array'
    or not exists(select from jsonb_array_elements(availability) x where x->>'serviceDate'=p_day::text)
    or exists(select from jsonb_array_elements(availability) x
      where x->>'incumbentPersonId' is not null and not ((x->>'incumbentPersonId')=any(approved)))
    or exists(select from jsonb_array_elements(availability) x
      where x->>'serviceDate'=p_day::text and x->>'incumbentPersonId' is not null
      group by x->>'incumbentPersonId' having count(*)<>1)
    or exists(select from jsonb_array_elements(availability) x
      where x->>'serviceDate'=p_day::text and x->>'status'='working' and x->>'incumbentPersonId' is not null
        and ((x#>>'{shift,start}')::time<(x#>>'{shift,end}')::time) is not true)
  then return null; end if;

  -- Read the same schedule-only reminder rules as the accepted employee view,
  -- without depending on a device, creating targets, or changing reader behavior.
  if p_day>=date '2026-12-28' then
    for person in select x->>'incumbentPersonId' id,x->'shift' shift
      from jsonb_array_elements(availability) x
      where x->>'serviceDate'=p_day::text and x->>'status'='working'
        and x->>'incumbentPersonId' is not null and x->>'ownerKind' is distinct from 'CONTRACTOR_CAPACITY'
    loop
      begin
        view:=public.static_weekly_v22_recurring_render_view(a.projection_id,p_day,person.id::uuid);
      exception when check_violation then
        return null; -- existing reader cannot verify the full day at this point
      end;
      view:=custodial_coverall.with_weekly_teton_reminder(view);
      if view#>>'{shift,shift_start}'=person.shift->>'start'
        and view#>>'{shift,shift_end}'=person.shift->>'end' then
        view:=custodial_coverall.with_hospital_monday_reminder(view);
      end if;
      reminders:=reminders||coalesce((select jsonb_agg(x||jsonb_build_object('employeeId',person.id))
        from jsonb_array_elements(view->'raw_items') x
        where x->>'coverage_purpose'='reminder' and x->>'weekly_work_id' is not null),'[]'::jsonb);
    end loop;
  end if;

  return jsonb_build_object('publication',a.publication_id,'projection',a.projection_id,
    'revision',a.projection_authority_revision,'lunch',lunch->>'document_identity',
    'people',custodial_coverall.absence_alert_day_facts(p_day,availability,p->'assignments',lunch,reminders));
end $fn$;

create function custodial_coverall.absence_alert_before(p_frames date[],p_start date,p_end date)
returns jsonb language sql stable set search_path=pg_catalog,public set datestyle='ISO, YMD' as $fn$
  select coalesce(jsonb_object_agg(d::text,custodial_coverall.absence_alert_day(d)),'{}'::jsonb)
  from (select distinct frame+n d from unnest(p_frames) frame cross join generate_series(0,6) n) days
  where d>=public.sch_service_date(statement_timestamp())
    and (d between p_start and p_end or exists(
      select from custodial_coverall.absence_alert_observations o where o.service_date=d));
$fn$;

create function custodial_coverall.absence_alert_record(
  p_operation uuid,p_revision bigint,p_start date,p_end date,p_before jsonb,p_projections jsonb
) returns void language plpgsql set search_path=pg_catalog,public set datestyle='ISO, YMD' as $fn$
declare
  accepted timestamptz:=clock_timestamp();
  observed record; day date; frame date; after_day jsonb;
begin
  for observed in select key,value from jsonb_each(p_before) loop
    day:=observed.key::date;
    if observed.value='null'::jsonb or day<public.sch_service_date(accepted) then continue; end if;
    select max(k::date) into frame from jsonb_object_keys(p_projections) k where day between k::date and k::date+6;
    if frame is null then continue; end if;
    after_day:=custodial_coverall.absence_alert_day(day);
    if after_day is null or after_day->>'projection' is distinct from p_projections->>frame::text
      or (after_day->>'revision')::bigint is distinct from p_revision
      or after_day->>'publication' is distinct from observed.value->>'publication'
      or (observed.value->>'revision')::bigint>=p_revision then continue; end if;
    if observed.value->'people' is distinct from after_day->'people' then
      if day not between p_start and p_end then continue; end if;
    elsif not exists(select from custodial_coverall.absence_alert_observations o where o.service_date=day) then
      continue;
    end if;
    insert into custodial_coverall.absence_alert_observations
    values(day,p_revision,p_operation,accepted,observed.value,after_day);
  end loop;
end $fn$;

-- Private eligibility only. The future consumer must attest the exact last
-- successful personal notification, or attest that none was delivered.
-- A null result never authorizes sending a different message.
create function custodial_coverall.absence_alert_due(
  p_day date,p_employee uuid,p_now timestamptz,p_last_delivered_revision bigint
) returns table(authority_revision bigint,operation_id uuid,due_at timestamptz,expires_at timestamptz,personal_key text)
language plpgsql volatile set search_path=pg_catalog,public set datestyle='ISO, YMD' as $fn$
declare current_day jsonb; employee text:=p_employee::text;
begin
  if p_day is null or p_now is null or not isfinite(p_day) or not isfinite(p_now)
    or public.sch_service_date(p_now)<>p_day then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
  if not exists(select from public.employees e where e.id=p_employee and e.active) then return; end if;
  current_day:=custodial_coverall.absence_alert_day(p_day);
  if current_day#>array['people',employee] is null then return; end if;
  return query
  with recursive history as (
    select o.* from custodial_coverall.absence_alert_observations o
    where o.service_date=p_day and o.authority_revision=(current_day->>'revision')::bigint
      and o.accepted_at<=p_now and o.accepted_day=current_day
    union all
    select o.* from history h join custodial_coverall.absence_alert_observations o
      on o.service_date=p_day and o.authority_revision=(h.prior_day->>'revision')::bigint
      and o.authority_revision<h.authority_revision and o.accepted_day=h.prior_day
  ), baseline as (
    select case when p_last_delivered_revision is null then h.prior_day#>array['people',employee]
      else h.accepted_day#>array['people',employee] end personal
    from history h
    where p_last_delivered_revision is null or (
      h.authority_revision=p_last_delivered_revision and h.accepted_day#>array['people',employee] is not null
      and h.accepted_day#>array['people',employee] is distinct from h.prior_day#>array['people',employee])
    order by h.authority_revision limit 1
  ), change as (
    select h.*,h.accepted_day#>array['people',employee] personal
    from history h
    where h.authority_revision>coalesce(p_last_delivered_revision,0)
      and h.accepted_day#>array['people',employee] is distinct from h.prior_day#>array['people',employee]
    order by h.authority_revision desc limit 1
  ), timing as (
    select c.*, (personal->>'ends')::timestamptz deadline,
      case when c.accepted_at>=(personal->>'starts')::timestamptz then c.accepted_at
        else (personal->>'starts')::timestamptz+interval '15 minutes' end ready
    from change c
  )
  select t.authority_revision,t.operation_id,t.ready,t.deadline,t.personal->>'key'
  from timing t cross join baseline b
  where t.personal=current_day#>array['people',employee] and t.personal is distinct from b.personal
    and t.ready<=p_now and p_now<t.deadline;
end $fn$;

-- Exact December 16 predecessors. The same private helper proves the full
-- definition inverse. CREATE OR REPLACE keeps the existing entry-point ACLs.
create function custodial_coverall.absence_alert_acceptance_hooks(p_apply boolean)
returns void language plpgsql set search_path=pg_catalog as $fn$
declare target regprocedure; prior_hash text; successor_hash text; edits text[];
  edit text[]; definition text; replaced text; from_text text; to_text text;
begin
  foreach target in array array[
    'public.static_weekly_v11_accept_staffing_command(uuid,text,uuid,uuid)'::regprocedure,
    'public.static_weekly_finalize_manual_recurring(uuid,uuid,text)'::regprocedure
  ] loop
  case target
  when 'public.static_weekly_v11_accept_staffing_command(uuid,text,uuid,uuid)'::regprocedure then
    prior_hash:='3f8d989fb9bd1c296e9321fddbd271b93bf7c77cc3719e155e2ba0c1d59f951f';
    successor_hash:='80c9ffb1b105d16406bf154b9dfa90db44602063ad4860a35c60d494d6ed1b22';
    edits:=array[
    array[$needle$ v_missing_device jsonb:$needle$,$replacement$ v_alert_before jsonb; v_missing_device jsonb:$replacement$],
    array[$needle$ v_prior_refresh:=public.static_weekly_v11_read_current_refresh_targets($needle$,$replacement$ v_alert_before:=custodial_coverall.absence_alert_before(
  array(select (w->>'weekStart')::date from jsonb_array_elements(command.publication_vector->'weeks') w),
  command.start_date,command.end_date);
 v_prior_refresh:=public.static_weekly_v11_read_current_refresh_targets($replacement$],
    array[$needle$ return v_receipt||jsonb_build_object('replayed',false);$needle$,$replacement$ perform custodial_coverall.absence_alert_record(command.operation_id,v_revision,command.start_date,command.end_date,
  v_alert_before,(select jsonb_object_agg(key,value->'projection_id') from jsonb_each(v_projection_map)));
 return v_receipt||jsonb_build_object('replayed',false);$replacement$]];
  when 'public.static_weekly_finalize_manual_recurring(uuid,uuid,text)'::regprocedure then
    prior_hash:='e159d9281ed6982548c5a115cf952c97d85426d9ea1a7b43b820030996fb96c5';
    successor_hash:='254f5b62f5d553794ec3fb56cdb4784026e09fd1fa0e2286085431fe7b055220';
    edits:=array[
    array[$needle$ actor jsonb;stored jsonb;lunch jsonb;receipt jsonb;projection uuid;revision bigint;$needle$,$replacement$ actor jsonb;stored jsonb;lunch jsonb;receipt jsonb;projection uuid;revision bigint; alert_date date; alert_before jsonb;$replacement$],
    array[$needle$ stored:=public.static_weekly_manual_recurring_projection_sink($needle$,$replacement$ IF a.request_json ? 'datedCommand' THEN
  alert_date:=(a.request_json#>>'{datedCommand,serviceDate}')::date;
  alert_before:=custodial_coverall.absence_alert_before(array[a.frame_start],alert_date,alert_date);
 END IF;
 stored:=public.static_weekly_manual_recurring_projection_sink($replacement$],
    array[$needle$ INSERT INTO custodial_coverall.recurring_materialization_receipts VALUES(p_operation,receipt);RETURN receipt;$needle$,$replacement$ INSERT INTO custodial_coverall.recurring_materialization_receipts VALUES(p_operation,receipt);
 IF alert_date IS NOT NULL THEN
  PERFORM custodial_coverall.absence_alert_record(p_operation,revision,alert_date,alert_date,
   alert_before,jsonb_build_object(a.frame_start,projection));
 END IF;
 RETURN receipt;$replacement$]];

  end case;
  select pg_get_functiondef(p.oid) into strict definition from pg_proc p
  where p.oid=target and p.prosecdef and p.proowner=(current_user::regrole)::oid
    and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=case when p_apply then prior_hash else successor_hash end;
  foreach edit slice 1 in array edits loop
    from_text:=case when p_apply then edit[1] else edit[2] end;
    to_text:=case when p_apply then edit[2] else edit[1] end;
    if length(definition)-length(replace(definition,from_text,''))<>length(from_text) then
      raise exception 'Accepted absence alert hook differs for %',target;
    end if;
    replaced:=replace(definition,from_text,to_text);
    if replace(replaced,to_text,from_text) is distinct from definition then
      raise exception 'Accepted absence alert hook inverse differs for %',target;
    end if;
    definition:=replaced;
  end loop;
  execute definition;
  if (select encode(sha256(convert_to(prosrc,'UTF8')),'hex') from pg_proc where oid=target)
    is distinct from (case when p_apply then successor_hash else prior_hash end) then
    raise exception 'Accepted absence alert installed body differs for %',target;
  end if;
  end loop;
end $fn$;

do $private$
declare f regprocedure;
begin
  foreach f in array array[
    'custodial_coverall.absence_alert_day_facts(date,jsonb,jsonb,jsonb,jsonb)'::regprocedure,
    'custodial_coverall.absence_alert_day(date)'::regprocedure,
    'custodial_coverall.absence_alert_before(date[],date,date)'::regprocedure,
    'custodial_coverall.absence_alert_record(uuid,bigint,date,date,jsonb,jsonb)'::regprocedure,
    'custodial_coverall.absence_alert_due(date,uuid,timestamp with time zone,bigint)'::regprocedure,
    'custodial_coverall.absence_alert_acceptance_hooks(boolean)'::regprocedure
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role,
      static_weekly_control_plane, static_weekly_release_operator, custodial_application_reader',f);
  end loop;
end $private$;
select custodial_coverall.absence_alert_acceptance_hooks(true);
commit;
