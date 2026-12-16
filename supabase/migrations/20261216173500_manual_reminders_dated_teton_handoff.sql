-- Review successor for the reminder readers. Use the current accepted
-- projection's parent links, retaining the existing work and NFC scope.
select pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));

do $predecessors$
begin
  if exists (
    select from (values
      ('custodial_coverall.with_weekly_teton_reminder(jsonb)','fd59c5067435dcd4c771c178196f2902e6d219470551e880d85e5da5efb9fd7f'),
      ('custodial_coverall.with_hospital_monday_reminder(jsonb)','7eeb44880deb23a35f056cfeee4d0ed81fe88abf0907c3e409f5e2280b7f0465'),
      ('public.static_weekly_manual_projection_view_basis(uuid,uuid)','248e55cdc08857cdf9f3b5cf1d7f3a06095cce32609ab57d17c74d151a673b60')
    ) expected(signature, source_sha256)
    left join pg_catalog.pg_proc p on p.oid=to_regprocedure(expected.signature)
    where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') is distinct from expected.source_sha256
  ) then raise exception 'Exact installed reminder reader predecessors required'; end if;
end $predecessors$;

-- A manager transfer or CoverAll engagement can split an earlier absence
-- piece. Resolve the exact current slice first, then its earlier source link.
create function custodial_coverall.teton_reminder_source_work(
  p_envelope jsonb, p_date date, p_work_id text, p_slot uuid, p_window jsonb
) returns text language plpgsql stable strict set search_path=pg_catalog set datestyle='ISO, YMD' as $fn$
declare
  overlay_links integer;
  valid_link boolean;
  parent_work_id text;
  source_work_id text;
begin
  if jsonb_typeof(p_window) is distinct from 'object'
     or not coalesce(p_window->>'start'<p_window->>'end',false) then return null; end if;

  select count(*), min(link->>'parentWorkId'),
    bool_and((link->>'ownerSlotId'=p_slot::text and link->'window'=p_window) is true)
  into overlay_links,parent_work_id,valid_link
  from jsonb_array_elements(p_envelope#>'{authority,datedCoverAllLinks}') link
  where link->>'workId'=p_work_id and link->>'serviceDate'=p_date::text;

  if overlay_links>0 then
    if overlay_links<>1 or valid_link is distinct from true or parent_work_id is null
       or parent_work_id like 'manual-coverall:%' then return null; end if;
  elsif p_work_id like 'manual-coverall:%' then
    return null;
  else
    parent_work_id:=p_work_id;
  end if;

  if parent_work_id not like 'manual-dated:%' then return parent_work_id; end if;

  select min(link->>'parentWorkId') into source_work_id
  from jsonb_array_elements(p_envelope#>'{authority,parentLinks}') link
  where link->>'workId'=parent_work_id and link->>'serviceDate'=p_date::text
  having count(*)=1 and bool_and((
    case when overlay_links=0 then link->>'slotId'=p_slot::text and link->'window'=p_window
         else link#>>'{window,start}'<=p_window->>'start' and p_window->>'end'<=link#>>'{window,end}'
    end) is true);
  return source_work_id;
end $fn$;
revoke all on function custodial_coverall.teton_reminder_source_work(jsonb,date,text,uuid,jsonb)
  from public, anon, authenticated, service_role, static_weekly_control_plane, static_weekly_release_operator, custodial_application_reader;

create or replace function custodial_coverall.with_weekly_teton_reminder(p_view jsonb)
returns jsonb language plpgsql stable strict set search_path=pg_catalog set datestyle='ISO, YMD' as $$
declare
  view_date date:=(p_view->>'service_date')::date;
  employee uuid:=(p_view->>'employee_id')::uuid;
  start_week date;
  windows jsonb;
begin
  if p_view->>'projection_status' is distinct from 'current' or p_view->'shift'='null'::jsonb
     or not exists(select from jsonb_array_elements(p_view->'raw_items') r where r->>'group_code'='TETON') then return p_view; end if;
  if not exists(select from custodial_coverall.teton_weekly_subarea() r where r.first_week<=view_date) then return p_view; end if;
  with frame as materialized (
    select a.week_start, a.version_id, a.publication_id, a.projection_id, s.canonical_source, p.projection_envelope, rule.parent_group_id
    from public.static_weekly_v6_schedule_authority_state(view_date) a
    join public.weekly_schedule_compiled_projections p on p.projection_id=a.projection_id
      and p.publication_id=a.publication_id and p.version_id=a.version_id and p.week_start=a.week_start
    join public.weekly_schedule_versions v on v.version_id=a.version_id
    join public.static_weekly_authority_source_documents s on s.source_id=v.authority_source_id
    -- The apply-time policy pins the original publication. Runtime follows the
    -- current governed Teton assignment after a legitimately approved republish.
    join custodial_coverall.teton_weekly_subarea() rule
      on rule.subarea_code='GRIZZLY_UNDERWATER_VIEWING' and rule.first_week<=a.week_start
    join public.location_groups g on g.id=rule.parent_group_id and g.group_code=rule.parent_group_code and g.active
    where a.governed and a.projection_status='current' and s.active
      and s.source_digest=public.static_weekly_digest_jsonb(s.canonical_source)
      and a.publication_id::text=p_view->>'publication_id'
      and a.projection_id::text=p_view->>'projection_id' and view_date between a.week_start and a.week_start+6
  ), pieces as materialized (
    select f.week_start,r.occurrence_id,r.assigned_employee_id,r.coverage_start,r.coverage_end,r.assignment_status,r.location_id,
      coalesce(f.projection_envelope#>>'{authority,compilerInput,version,lunchCoveragePolicy,schema}'
        ='memphis-zoo.static-weekly-full-hour-lunch-policy.v1',false) full_scheduled_lunch,
      case when r.authority_source='static_weekly_lunch_coverage' then 'lunch'
           when w->>'coveragePurpose'='NORMAL_AREA_OWNERSHIP' then 'normal'
           when w->>'coveragePurpose'='INHERITED_ALERTS_AND_ISSUES_ONLY' then 'on_call' end as role
    from frame f cross join lateral public.custodial_operational_location_assignments(view_date) r
    join public.weekly_schedule_occurrences o on o.occurrence_id=r.occurrence_id and o.projection_id=r.projection_id
    join lateral jsonb_array_elements(f.canonical_source#>'{version,assignments}') w
      on w->>'workId'=custodial_coverall.teton_reminder_source_work(f.projection_envelope,view_date,
        o.work_id,o.owner_slot_id,o.authority_facts_json#>'{work_snapshot,window}')
      and w->>'locationCodeSnapshot'='TETON' and w->>'locationId'=r.location_id::text
      and w->>'dayOfWeek'=extract(dow from r.service_date)::int::text
    where r.service_date=(p_view->>'service_date')::date and r.publication_id=f.publication_id and r.projection_id=f.projection_id
      and r.version_id=f.version_id and r.projection_status='current' and r.location_group_id=f.parent_group_id
      and r.group_code='TETON' and r.location_code='TETX' and r.location_id=o.location_id
  )
  select min(p.week_start),jsonb_agg(jsonb_build_object(
    'occurrence_id',case when p.role='lunch' then lunch.parent_occurrence_id else p.occurrence_id::text end,
    'start',p.coverage_start,'end',p.coverage_end,'role',p.role)
    order by p.coverage_start,p.coverage_end,p.occurrence_id)
  into start_week,windows
  from pieces p
  left join lateral (
    -- A full-hour loan can span more than one dated piece. Bind each
    -- physical cut to the same unique signed lunch row when applicable.
    select min(item->>'occurrence_id') parent_occurrence_id
    from jsonb_array_elements(p_view->'raw_items') item
    where p.role='lunch' and item->>'group_code'='TETON'
      and item->>'coverage_purpose'='lunch_coverage'
      and item->>'coverer_person_id'=employee::text
      and item->>'service_date'=view_date::text and item->>'projection_id'=p_view->>'projection_id'
      and item->>'loan_id'~'^[a-f0-9]{64}$'
      and item->'included_location_ids' ? p.location_id::text
      and (item->>'occurrence_id'=p.occurrence_id::text or p.full_scheduled_lunch)
      and (item->>'coverage_start')::time<=p.coverage_start and p.coverage_end<=(item->>'coverage_end')::time
    having count(*)=1
  ) lunch on p.role='lunch'
  where p.assigned_employee_id=employee and upper(p.assignment_status)='ASSIGNED' and p.role is not null
    and (p.role<>'lunch' or lunch.parent_occurrence_id is not null)
    and not exists(select from pieces x where x.coverage_start<p.coverage_end and p.coverage_start<x.coverage_end
      and (x.occurrence_id,x.assigned_employee_id,x.coverage_start,x.coverage_end,x.role,x.assignment_status)
        is distinct from (p.occurrence_id,p.assigned_employee_id,p.coverage_start,p.coverage_end,p.role,p.assignment_status));
  if windows is null then return p_view; end if;
  return custodial_coverall.teton_weekly_view_items(p_view,start_week,windows);
end $$;

create or replace function custodial_coverall.with_hospital_monday_reminder(p_view jsonb)
returns jsonb language plpgsql stable strict set search_path=pg_catalog set datestyle='ISO, YMD' as $$
declare
  first_monday constant date:=date '2027-01-04';
  service_day date;
  expected_employee text;
  start_time time;
  end_time time;
  work_key text;
begin
  if p_view->>'schema' is distinct from 'static-weekly.recurring-render-view.v1'
     or p_view->>'projection_status' is distinct from 'current'
     or p_view->'full_day' is distinct from 'true'::jsonb
     or jsonb_typeof(p_view->'raw_items') is distinct from 'array'
     or jsonb_typeof(p_view->'shift') is distinct from 'object'
     or p_view#>'{shift,active}'='false'::jsonb then return p_view; end if;
  service_day:=(p_view->>'service_date')::date;
  if service_day is null or not isfinite(service_day) or service_day<first_monday
     or extract(isodow from service_day)<>1 then return p_view; end if;
  -- Count civil weeks continuously, including Mondays off and changes in UTC offset.
  expected_employee:=case when (service_day-first_monday)%14=0 then '3da709bb-2223-4e15-8e3a-db02e3f32e97' else 'cd97111e-cfa0-4228-b4d7-401bc7a5ac13' end;
  if p_view->>'employee_id' is distinct from expected_employee then
    -- Only the verified Teton child can introduce a substitute. Temporary
    -- lunch relief and end-of-day inheritance do not acquire the weekly duty.
    if not exists(select from jsonb_array_elements(p_view->'raw_items') i
        where i->>'subarea_code'='GRIZZLY_UNDERWATER_VIEWING' and i->>'parent_group_code'='TETON')
       then return p_view; end if;
    if not exists(
      select from public.static_weekly_v6_schedule_authority_state(service_day) a
      join public.weekly_schedule_compiled_projections p using(projection_id,publication_id,version_id)
      join public.weekly_schedule_versions v using(version_id)
      join public.static_weekly_authority_source_documents s on s.source_id=v.authority_source_id
      join public.weekly_schedule_occurrences o on o.projection_id=p.projection_id and o.service_date=service_day
        and o.location_code_snapshot='TETON' and o.state='created'
      join public.employees e on e.id=o.owner_person_id_snapshot and e.active
      where a.governed and a.projection_status='current' and s.active
        and s.source_digest=public.static_weekly_digest_jsonb(s.canonical_source)
        and p.projection_id::text=p_view->>'projection_id' and p.publication_id::text=p_view->>'publication_id'
        and p.week_start=a.week_start and service_day between p.week_start and p.week_start+6
        and e.id::text=p_view->>'employee_id'
        and p_view#>'{shift,active}'='true'::jsonb
        and (select count(*)=1 and bool_and(r->>'status'='absent' and r->>'dayOfWeek'='1'
             and r->>'unavailabilityClassification' is distinct from 'PRE_START_NOT_PTO')
          from jsonb_array_elements(p.projection_envelope#>'{authority,projectionAvailability}') r
          where r->>'serviceDate'=service_day::text and r->>'incumbentPersonId'=expected_employee)
        and (select count(*)=1 and bool_and(case b->>'kind'
            when 'ABSENCE' then (b#>'{input,absentPersonIds}') ? expected_employee
            when 'COVERALL' then (b#>'{overlay,absentPersonIds}') ? expected_employee else false end)
          from jsonb_array_elements(p.projection_envelope#>'{authority,datedDayBases}') b
          where b->>'serviceDate'=service_day::text)
        and not exists(select from public.weekly_schedule_lunch_documents l
          cross join lateral jsonb_array_elements(l.document_json->'responsibilities') duty
          where l.projection_id=p.projection_id and duty->>'service_date'=service_day::text
            and duty->>'coverer_person_id'=expected_employee)
        and not exists(select from public.weekly_schedule_occurrences x
          where x.projection_id=p.projection_id and x.service_date=service_day
            and (x.owner_person_id_snapshot::text=expected_employee and x.state='created'
              or x.location_code_snapshot='TETON' and x.occurrence_id<>o.occurrence_id and x.coverage_start<o.coverage_end))
        and (select count(*)=1 and bool_and(r->>'status'='working' and r->>'dayOfWeek'='1'
            and r->>'slotId'=o.owner_slot_id::text
            and r#>>'{shift,start}'=p_view#>>'{shift,shift_start}' and r#>>'{shift,end}'=p_view#>>'{shift,shift_end}')
          from jsonb_array_elements(p.projection_envelope#>'{authority,projectionAvailability}') r
          where r->>'serviceDate'=service_day::text and r->>'incumbentPersonId'=e.id::text)
        and exists(select from jsonb_array_elements(p_view->'raw_items') i
          where i->>'subarea_code'='GRIZZLY_UNDERWATER_VIEWING' and i->>'parent_group_code'='TETON'
            and i->>'parent_occurrence_id'=o.occurrence_id::text)
        and exists(select from jsonb_array_elements(s.canonical_source#>'{version,assignments}') w
          where w->>'locationCodeSnapshot'='TETON' and w->>'dayOfWeek'='1' and w->>'coveragePurpose'='NORMAL_AREA_OWNERSHIP'
            and w->>'locationId'=o.location_id::text
            and w->>'workId'=custodial_coverall.teton_reminder_source_work(p.projection_envelope,service_day,
              o.work_id,o.owner_slot_id,o.authority_facts_json#>'{work_snapshot,window}'))
    ) then return p_view; end if;
  end if;
  start_time:=coalesce(p_view#>>'{shift,shift_start}',p_view#>>'{shift,start}')::time;
  end_time:=coalesce(p_view#>>'{shift,shift_end}',p_view#>>'{shift,end}')::time;
  if start_time is null or end_time is null or end_time<=start_time then return p_view; end if;
  work_key:='HOSPITAL_RESTROOMS/'||service_day::text;
  if exists(select from jsonb_array_elements(p_view->'raw_items') item
            where item->>'weekly_work_id'=work_key) then return p_view; end if;
  return jsonb_set(p_view,'{raw_items}',(p_view->'raw_items')||jsonb_build_array(jsonb_build_object(
    'name','Clean the hospital restrooms after public-area work',
    'coverage_purpose','reminder','service_mode','reminder_only','is_schedule_only_reminder',true,
    'coverage_start',start_time::text,'coverage_end',end_time::text,
    'included_locations',jsonb_build_array(),'included_location_ids',jsonb_build_array(),
    'weekly_work_id',work_key,'nfc_required',false)));
end $$;

create or replace function public.static_weekly_manual_projection_view_basis(p_manager uuid,p_projection uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $fn$
declare p public.weekly_schedule_compiled_projections%rowtype;current_state record;reminders jsonb:='[]'::jsonb;verified_dates jsonb:='[]'::jsonb;
begin
 perform public.static_weekly_v3_assert_control_plane();perform public.static_weekly_v3_manager_actor(p_manager);
 perform pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 select * into strict p from public.weekly_schedule_compiled_projections where projection_id=p_projection;
 select * into current_state from public.static_weekly_v6_schedule_authority_state(p.week_start);
 if current_state.projection_status is distinct from 'current' or current_state.projection_id is distinct from p.projection_id
  or current_state.governed is distinct from true
  or (p.compiler_version in ('approved-static-fixed-v1','approved-manual-repeat-v1') and not exists(
    select from custodial_coverall.manual_application_bindings b
    join public.weekly_schedule_versions v on v.version_id=b.version_id
    join public.static_weekly_authority_source_documents s on s.source_id=v.authority_source_id
    where b.publication_id=p.publication_id and b.version_id=p.version_id
      and s.source_id=b.source_id and s.source_digest=b.source_digest and s.active
  ))
  or current_state.publication_id is distinct from p.publication_id
  or current_state.version_id is distinct from p.version_id
  or p.week_end is distinct from p.week_start+6
  or p.projection_envelope#>>'{adapter,version}' is distinct from p.compiler_version
  or not exists (
   select from (values
     ('approved-static-fixed-v1','custodial.approved-static-baseline-adapter.v1'),
     ('approved-manual-repeat-v1','custodial.approved-manual-recurring-reference-adapter.v1'),
     ('approved-manual-period-v1','custodial.approved-manual-period-database-adapter.v1')
   ) as allowed(compiler,adapter)
   where allowed.compiler=p.compiler_version and allowed.adapter=p.projection_envelope#>>'{adapter,schema}'
  )
 then raise exception using errcode='40001',message='Exact current manual projection required for manager display';end if;
 -- Use the same materialized, revision-bound views used by My Schedule.
 -- A device reconnect may create several intents for a single employee view.
 -- Match the employee reader. A repeat adapter or dated recurring operation
 -- alone cannot establish acceptance of this exact projection and lunch.
 -- A service week can begin midweek. The weekly Teton key belongs to
 -- the publication frame. Hospital restrooms belong to the actual Monday.
 if p.week_end>=date '2026-12-28' and
    ((p.compiler_version<>'approved-manual-repeat-v1'
      and p.projection_envelope#>'{semantic_snapshot,recurringOperation}' is null)
     or exists(select from custodial_coverall.manual_application_bindings b
       where b.publication_id=p.publication_id and b.version_id=p.version_id
       and custodial_coverall.manual_recurring_projection_accepted(b.operation_id,p.projection_id,current_state.projection_authority_revision)))
 then
  with views as materialized (
   select distinct i.employee_id,i.service_date,i.view_digest,i.view_json
   from custodial_coverall.manual_application_intents i
   join public.weekly_schedule_lunch_documents l on l.projection_id=i.projection_id
    and l.document_identity=i.lunch_document_identity
   where i.projection_id=p.projection_id and i.publication_id=p.publication_id
    and i.authority_revision=current_state.projection_authority_revision
    and i.service_date between p.week_start and p.week_end
    and i.view_json->>'schema'='static-weekly.recurring-render-view.v1'
    and i.view_json->>'projection_status'='current' and i.view_json->'full_day'='true'::jsonb
    and jsonb_typeof(i.view_json->'raw_items')='array'
    and i.view_json->>'projection_id'=p.projection_id::text
    and i.view_json->>'publication_id'=p.publication_id::text
    and i.view_json->>'employee_id'=i.employee_id::text
    and i.view_json->>'service_date'=i.service_date::text
    and i.view_digest=public.static_weekly_digest_jsonb(i.view_json)
  ), expected as (
   -- A missing working employee can hide a duty even if other intents arrived.
   select a->>'serviceDate' as day,a->>'incumbentPersonId' as employee
   from jsonb_array_elements(p.projection_envelope#>'{authority,projectionAvailability}') a
   where a->>'status'='working'
     -- A registered capacity engagement has no employee schedule intent.
     and not coalesce(a->>'ownerKind'='CONTRACTOR_CAPACITY' and a->>'incumbentPersonId' is null
       and a->>'capacityId'=a->>'slotId',false)
  ), verified as (
   select e.day from expected e left join views v
    on v.service_date::text=e.day and v.employee_id::text=e.employee
   group by e.day
   having count(*)=count(distinct e.employee) and count(v.view_digest)=count(*)
  ), pieces as (
   select v.service_date,v.employee_id,item->>'weekly_work_id' work_key,item->>'name' label
   from views v cross join lateral jsonb_array_elements(v.view_json->'raw_items') item
   where v.service_date::text in (select day from verified)
    and item->>'coverage_purpose'='reminder' and item->>'service_mode'='reminder_only'
    and item->'is_schedule_only_reminder'='true'::jsonb and item->'nfc_required'='false'::jsonb
    and ((p.week_start>=date '2026-12-28'
          and item->>'weekly_work_id'='TETON/GRIZZLY_UNDERWATER_VIEWING/'||p.week_start::text)
      or (v.service_date>=date '2027-01-04' and extract(isodow from v.service_date)=1
          and item->>'weekly_work_id'='HOSPITAL_RESTROOMS/'||v.service_date::text))
    and not exists(select from views other where other.service_date=v.service_date
     and other.employee_id=v.employee_id and other.view_digest<>v.view_digest)
  )
  select coalesce(jsonb_agg(jsonb_build_object('serviceDate',service_date,'personId',employee_id,
    'weeklyWorkId',work_key,'name',label) order by service_date,employee_id,work_key,label),'[]'::jsonb)
    ,coalesce((select jsonb_agg(day order by day) from verified),'[]'::jsonb)
  into reminders,verified_dates from pieces;
 end if;
 return jsonb_build_object('schema','custodial.approved-manual-projection-view-basis.v1','projectionId',p.projection_id,
  'publicationId',p.publication_id,'versionId',p.version_id,'frameStart',p.week_start::text,'frameEnd',p.week_end::text,
  'verifiedReminderDates',verified_dates,'reminderItems',reminders,'projectionAvailability',p.projection_envelope#>'{authority,projectionAvailability}');
end $fn$;
