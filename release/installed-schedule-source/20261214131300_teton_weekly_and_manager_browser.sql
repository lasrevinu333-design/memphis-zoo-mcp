begin;
-- The release engine owns the serializable transaction, ledger rows and commit.
-- No source, occurrence, loan, receipt or existing employee-target data is written.
select pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
-- Append only windows already authorized by the signed parent area and any covering loan.
create function custodial_coverall.teton_weekly_view_items(
  p_view jsonb, p_week_start date, p_primary_windows jsonb
) returns jsonb language plpgsql stable strict set search_path=pg_catalog set datestyle='ISO, YMD' as $$
declare
  original jsonb:=p_view->'raw_items';
  added jsonb:='[]';
  piece jsonb;
  start_time time;
  end_time time;
  previous_end time;
  parent_count integer;
  policy record;
  key text;
  role text;
begin
  if p_view->>'schema' is distinct from 'static-weekly.recurring-render-view.v1'
     or p_view->>'projection_status' is distinct from 'current'
     or p_view->'full_day' is distinct from 'true'::jsonb
     or jsonb_typeof(original) is distinct from 'array'
     or jsonb_typeof(p_primary_windows) is distinct from 'array'
     or p_view->'shift' is null or p_view->'shift'='null'::jsonb
     or (p_view->>'service_date')::date not between p_week_start and p_week_start+6 then return p_view; end if;
  select r.* into strict policy from custodial_coverall.teton_weekly_subarea() r;
  if p_week_start<policy.first_week or jsonb_array_length(p_primary_windows)>64 then return p_view; end if;
  key:=policy.parent_group_code||'/'||policy.subarea_code||'/'||p_week_start::text;
  if exists(select from jsonb_array_elements(original) r where r->>'weekly_work_id'=key) then
    return p_view; end if;

  for piece in select value from jsonb_array_elements(p_primary_windows)
      order by (value->>'start')::time,(value->>'end')::time loop
    start_time:=(piece->>'start')::time; end_time:=(piece->>'end')::time; role:=piece->>'role';
    if start_time is null or end_time is null or start_time>=end_time or previous_end>start_time
       or role is null or role not in ('normal','on_call','lunch') then
      return p_view; end if;
    previous_end:=end_time;
    select count(*) into parent_count from jsonb_array_elements(original) r
    where r->>'group_code'=policy.parent_group_code and r->>'occurrence_id'=piece->>'occurrence_id'
      and (r->>'coverage_start')::time<=start_time and end_time<=(r->>'coverage_end')::time
      and ((r->>'coverage_purpose'='lunch_coverage')=(role='lunch'))
      and (role<>'lunch' or r->>'coverer_person_id'=p_view->>'employee_id'
        and r->>'service_date'=p_view->>'service_date' and r->>'projection_id'=p_view->>'projection_id'
        and r->>'loan_id'~'^[a-f0-9]{64}$');
    if parent_count<>1 then return p_view; end if;
    added:=added||jsonb_build_array(jsonb_build_object(
      'name',case role when 'normal' then format('Weekly cleaning · %s (Teton, no NFC tag)',policy.display_name)
        else format('Teton · %s (weekly cleaning, on-call coverage only, no NFC tag)',policy.display_name) end,
      'coverage_purpose','reminder','service_mode','reminder_only','is_schedule_only_reminder',true,
      'coverage_start',start_time::text,'coverage_end',end_time::text,
      'included_locations',jsonb_build_array(),'included_location_ids',jsonb_build_array(),
      'weekly_work_id',key,'service_week_start',p_week_start,'service_week_end',p_week_start+6,
      'parent_group_code',policy.parent_group_code,'parent_occurrence_id',piece->>'occurrence_id',
      'subarea_code',policy.subarea_code,'subarea_name',policy.display_name,
      'cleaning_frequency',policy.frequency,'nfc_required',policy.nfc_required));
  end loop;
  return jsonb_set(p_view,'{raw_items}',original||added);
end $$;
revoke all on function custodial_coverall.teton_weekly_view_items(jsonb,date,jsonb) from public, anon, authenticated, service_role, static_weekly_control_plane, static_weekly_release_operator, custodial_application_reader;

-- One weekly manual cleaning child of the existing Teton group.
create function custodial_coverall.teton_weekly_subarea()
returns table(parent_group_id uuid, parent_group_code text, subarea_code text, display_name text, frequency text, nfc_required boolean,
              source_digest text, first_week date)
language sql immutable parallel safe set search_path=pg_catalog as $rule$
 values ('7b5749c0-f37b-4ffd-948d-ed09f3554b6b'::uuid,'TETON','GRIZZLY_UNDERWATER_VIEWING',
         'Grizzly Underwater Viewing', 'once_per_service_week', false,
         '91bb5c4fd1af9056bb9342b7755982e93a36ad4ab8651731ca564864e02ff83a', date '2026-12-28')
$rule$;

create function custodial_coverall.with_weekly_teton_reminder(p_view jsonb)
returns jsonb language plpgsql stable strict set search_path=pg_catalog set datestyle='ISO, YMD' as $$
declare
  view_date date:=(p_view->>'service_date')::date;
  employee uuid:=(p_view->>'employee_id')::uuid;
  start_week date;
  windows jsonb;
  dated_parents jsonb;
begin
  if p_view->>'projection_status' is distinct from 'current' or p_view->'shift'='null'::jsonb
     or not exists(select from jsonb_array_elements(p_view->'raw_items') r where r->>'group_code'='TETON') then return p_view; end if;
  if not exists(select from custodial_coverall.teton_weekly_subarea() r where r.first_week<=view_date) then return p_view; end if;
  -- An accepted absence can replace a source work ID. Only the exact
  -- dated occurrence and its single admitted parent may inherit the rule.
  if exists(select from public.weekly_schedule_occurrences o
      where o.projection_id=(p_view->>'projection_id')::uuid and o.work_id like 'manual-dated:%') then
    select jsonb_object_agg(work_id,parent_id) into dated_parents from (
      select o.work_id,min(link->>'parentWorkId') parent_id
      from public.weekly_schedule_compiled_projections p
      join public.weekly_schedule_occurrences o using(projection_id)
      join lateral jsonb_array_elements(p.projection_envelope#>'{authority,parentLinks}') link
        on link->>'workId'=o.work_id
      where p.projection_id=(p_view->>'projection_id')::uuid
        and p.publication_id=(p_view->>'publication_id')::uuid
        and o.service_date=view_date and o.work_id~'^manual-dated:[0-9a-f]{64}$'
        and o.location_code_snapshot='TETON'
      group by o.work_id
      having count(*)=1 and bool_and((link->>'serviceDate'=view_date::text
        and link->>'slotId'=o.owner_slot_id::text
        and link->'window'=o.authority_facts_json#>'{work_snapshot,window}') is true)
    ) links;
  end if;
  with frame as materialized (
    select a.week_start, a.version_id, a.publication_id, a.projection_id, s.canonical_source, rule.parent_group_id
    from public.static_weekly_v6_schedule_authority_state(view_date) a
    join public.weekly_schedule_versions v using(version_id)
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
    select f.week_start,r.occurrence_id,r.assigned_employee_id,r.coverage_start,r.coverage_end,r.assignment_status,
      case when r.authority_source='static_weekly_lunch_coverage' then 'lunch'
           when w->>'coveragePurpose'='NORMAL_AREA_OWNERSHIP' then 'normal'
           when w->>'coveragePurpose'='INHERITED_ALERTS_AND_ISSUES_ONLY' then 'on_call' end as role
    from frame f cross join lateral public.custodial_operational_location_assignments(view_date) r
    join public.weekly_schedule_occurrences o on o.occurrence_id=r.occurrence_id and o.projection_id=r.projection_id
    join lateral jsonb_array_elements(f.canonical_source#>'{version,assignments}') w
      on w->>'workId'=coalesce(dated_parents->>o.work_id,o.work_id)
      and w->>'locationCodeSnapshot'='TETON' and w->>'locationId'=r.location_id::text
      and w->>'dayOfWeek'=extract(dow from r.service_date)::int::text
    where r.service_date=(p_view->>'service_date')::date and r.publication_id=f.publication_id and r.projection_id=f.projection_id
      and r.version_id=f.version_id and r.projection_status='current' and r.location_group_id=f.parent_group_id
      and r.group_code='TETON' and r.location_code='TETX' and r.location_id=o.location_id
  )
  select min(p.week_start),jsonb_agg(jsonb_build_object('occurrence_id',p.occurrence_id,'start',p.coverage_start,'end',p.coverage_end,'role',p.role)
    order by p.coverage_start,p.coverage_end,p.occurrence_id)
  into start_week,windows from pieces p
  where p.assigned_employee_id=employee and upper(p.assignment_status)='ASSIGNED' and p.role is not null
    and not exists(select from pieces x where x.coverage_start<p.coverage_end and p.coverage_start<x.coverage_end
      and (x.occurrence_id,x.assigned_employee_id,x.coverage_start,x.coverage_end,x.role,x.assignment_status)
        is distinct from (p.occurrence_id,p.assigned_employee_id,p.coverage_start,p.coverage_end,p.role,p.assignment_status));
  if windows is null then return p_view; end if;
  return custodial_coverall.teton_weekly_view_items(p_view,start_week,windows);
end $$;
revoke all on function custodial_coverall.teton_weekly_subarea() from public, anon, authenticated, service_role, static_weekly_control_plane, static_weekly_release_operator, custodial_application_reader;
revoke all on function custodial_coverall.with_weekly_teton_reminder(jsonb) from public, anon, authenticated, service_role, static_weekly_control_plane, static_weekly_release_operator, custodial_application_reader;

-- A display-only note for the scheduled employee. No location, loan, occurrence or notification.
create function custodial_coverall.with_hospital_monday_reminder(p_view jsonb)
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
            and w->>'workId'=coalesce((select min(link->>'parentWorkId')
              from jsonb_array_elements(p.projection_envelope#>'{authority,parentLinks}') link
              where link->>'workId'=o.work_id and link->>'serviceDate'=service_day::text
              having count(*)=1),o.work_id))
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
revoke all on function custodial_coverall.with_hospital_monday_reminder(jsonb)
 from public, anon, authenticated, service_role, static_weekly_control_plane, static_weekly_release_operator, custodial_application_reader;

-- Preserve every existing projection and signed employee view. The control-plane
-- publisher and the standing-week materializer use this same transaction lock.
do $policy$
declare
  a record;
  last_day date;
  last_target date;
  required_first_week date;
  group_id uuid;
  observed_source text;
begin
  select * into strict a from public.static_weekly_v6_schedule_authority_state(public.sch_service_date(statement_timestamp()));
  if a.governed is not true or a.projection_status is distinct from 'current' then raise exception 'Current approved schedule required'; end if;
  select sd.source_digest into strict observed_source from public.weekly_schedule_versions v
    join public.static_weekly_authority_source_documents sd on sd.source_id=v.authority_source_id
    where v.version_id=a.version_id and sd.active and sd.source_digest=public.static_weekly_digest_jsonb(sd.canonical_source);
  if observed_source is distinct from '91bb5c4fd1af9056bb9342b7755982e93a36ad4ab8651731ca564864e02ff83a'
     or a.publication_id is distinct from '6c5a43e4-1a0e-4984-993f-89ce4f431e61'::uuid
     or a.version_id is distinct from 'b4bb3ab0-56b2-4e22-b100-41ccd19c98f3'::uuid then
    raise exception 'Requalify the original approved Teton source and publication'; end if;
  select g.id into strict group_id from public.location_groups g
    where g.id='7b5749c0-f37b-4ffd-948d-ed09f3554b6b' and g.group_code='TETON' and g.active;
  select max(p.week_end) into last_day from public.weekly_schedule_compiled_projections p where p.publication_id=a.publication_id;
  select max(i.service_date) into last_target from custodial_coverall.manual_application_intents i where i.publication_id=a.publication_id;
  required_first_week:=last_day+1;
  if last_day is null or last_day<a.week_start+6 or last_target is distinct from last_day or (required_first_week-a.week_start)%7<>0
     or required_first_week<>date '2026-12-28' then raise exception 'Recheck the next unpublished operational week'; end if;
  if not exists(select from custodial_coverall.teton_weekly_subarea() rule where rule.parent_group_id=group_id
     and rule.first_week=required_first_week and rule.source_digest=observed_source and rule.nfc_required=false) then
    raise exception 'Weekly Teton rule differs from the checked deployment window'; end if;
end
$policy$;
do $generator$
declare
 target constant regprocedure:='custodial_coverall.reconcile_manual_application_date(date)'::regprocedure;
 old_line constant text:=$old_line$  v_view:=public.static_weekly_v22_recurring_render_view(a.projection_id,p_date,person.employee_id);$old_line$;
 new_lines constant text:=$new_lines$  v_view:=public.static_weekly_v22_recurring_render_view(a.projection_id,p_date,person.employee_id);
  v_view:=custodial_coverall.with_weekly_teton_reminder(v_view);
  -- V5 retains baseline shift times on approved PTO. Use the dated
  -- employee authority and never remove a scheduled item or a lunch loan.
  if p_date>=date '2026-12-28' then
   if v_view->'raw_items'='[]'::jsonb and (select count(*)=1 and bool_and(r->>'status'='absent')
     from jsonb_array_elements(current_projection.projection_envelope#>'{authority,projectionAvailability}') r
     where r->>'incumbentPersonId'=person.employee_id::text and r->>'serviceDate'=p_date::text) then
    v_view:=jsonb_set(v_view,'{shift}','null'::jsonb);
   elsif p_date>=date '2027-01-04' and extract(isodow from p_date)=1 and (select count(*)=1 and bool_and(r->>'status'='working'
     and r#>>'{shift,start}'=v_view#>>'{shift,shift_start}' and r#>>'{shift,end}'=v_view#>>'{shift,shift_end}')
     from jsonb_array_elements(current_projection.projection_envelope#>'{authority,projectionAvailability}') r
     where r->>'incumbentPersonId'=person.employee_id::text and r->>'serviceDate'=p_date::text) then
    v_view:=custodial_coverall.with_hospital_monday_reminder(v_view);
   end if;
  end if;$new_lines$;
 before_definition text; after_definition text; new_body text; old_body text;
 before_attributes jsonb; after_attributes jsonb;
begin
 if encode(sha256(convert_to(pg_get_functiondef('public.static_weekly_v22_recurring_render_view(uuid,date,uuid)'::regprocedure),'UTF8')),'hex')<>'7505a5db14a9b48a36b8ce3eab32d6a4fcbfe234690dc4b0e3e166d6387ada61'
 then raise exception 'Exact signed-view renderer predecessor unavailable'; end if;
 select pg_get_functiondef(p.oid),p.prosrc,to_jsonb(p)-'prosrc' into strict before_definition,old_body,before_attributes
 from pg_proc p where p.oid=target and p.prosecdef and pg_get_userbyid(p.proowner)='postgres';
 if encode(sha256(convert_to(before_definition,'UTF8')),'hex')<>'83cbf831852c5a8c81e60727085f121dceac6ed30e4ce2104a1be3123c9aa514'
    or encode(sha256(convert_to(old_body,'UTF8')),'hex')<>'7bf3ee3a83585aebc22ff0a13a47256a711b46c3cd884dbf3b2e19b68c7792c2'
    or length(before_definition)-length(replace(before_definition,old_line,''))<>length(old_line)
    or exists(select from public.custodial_release_authority_restore_inventory i where
      case when i.object_kind='function' or (i.object_kind='grant' and position('(' in i.object_identity)>0) then to_regprocedure(i.object_identity) end=target)
 then raise exception 'Exact private manual target predecessor unavailable'; end if;
 after_definition:=replace(before_definition,old_line,new_lines);
 if replace(after_definition,new_lines,old_line) is distinct from before_definition then raise exception 'Teton generator inverse differs'; end if;
 execute after_definition;
 select p.prosrc,to_jsonb(p)-'prosrc' into strict new_body,after_attributes from pg_proc p where p.oid=target;
 if encode(sha256(convert_to(new_body,'UTF8')),'hex')<>'e030c4817847098a91165609a504e6744e31a8605ab3681b3b4d57d08caca6ad'
    or before_attributes is distinct from after_attributes or pg_get_functiondef(target) is distinct from after_definition
 then raise exception 'Private weekly target body or attributes differ'; end if;
end
$generator$;
do $access$
declare f regprocedure;r text;
begin
 foreach f in array array['custodial_coverall.reconcile_manual_application_date(date)'::regprocedure,
   'custodial_coverall.teton_weekly_subarea()'::regprocedure,
   'custodial_coverall.with_hospital_monday_reminder(jsonb)'::regprocedure,
   'custodial_coverall.with_weekly_teton_reminder(jsonb)'::regprocedure,
   'custodial_coverall.teton_weekly_view_items(jsonb,date,jsonb)'::regprocedure] loop
  if (select pg_get_userbyid(proowner) from pg_proc where oid=f)<>'postgres' then raise exception 'Unexpected private function owner'; end if;
  foreach r in array array['anon','authenticated','service_role','static_weekly_control_plane','static_weekly_release_operator','custodial_application_reader'] loop
   if has_function_privilege(r,f,'EXECUTE') then raise exception 'Weekly helper exposed to app role'; end if;
  end loop;
 end loop;
end $access$;

-- Independently authenticated prelaunch enrollment for each owner browser.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';
SET LOCAL search_path = pg_catalog, public, extensions;
LOCK TABLE public.custodial_release_authority_restore_inventory IN ACCESS EXCLUSIVE MODE;
DO $before_binding$
DECLARE
  ident constant text := 'custodial_leadership_private.execute(text,jsonb)';
  fn constant oid := ident::regprocedure;
  original constant text := '075a72969b50ddded398a13bde16447dae60d2dc293fcf9cf74b467b60c50b13';
  rights constant text := '52ba82714c3c5526b878370970d40bfeb57ce1fdda7d18ad8490b91e8f1d39cf';
BEGIN
  IF current_user <> session_user OR current_user <> 'postgres'
     OR current_setting('session_replication_role') <> 'origin'
     OR (SELECT count(*) FROM public.custodial_release_authority_restore_inventory) <> 7820
     OR (SELECT tgenabled FROM pg_trigger WHERE tgrelid='public.custodial_release_authority_restore_inventory'::regclass
       AND tgname='trg_custodial_release_authority_restore_inventory_immutable') IS DISTINCT FROM 'A'
     OR NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=fn AND p.prosecdef AND pg_get_userbyid(p.proowner)=current_user
        AND NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner))
  THEN RAISE EXCEPTION 'Unexpected recovery authority or owner'; END IF;
  IF (SELECT count(*) FROM public.custodial_release_authority_restore_inventory WHERE object_identity=ident) <> 2
    OR NOT EXISTS(SELECT FROM public.custodial_release_authority_restore_inventory
        WHERE object_kind='function' AND object_identity=ident AND restore_order=100626
          AND definition_sha256=original AND definition_sql=pg_get_functiondef(fn)
          AND public.static_weekly_digest_text(definition_sql)=original)
    OR NOT EXISTS(SELECT FROM public.custodial_release_authority_restore_inventory
        WHERE object_kind='grant' AND object_identity=ident AND restore_order=1000275
          AND definition_sha256=rights AND definition_sql=public.custodial_release_authority_current_grant_definition(ident)
          AND public.static_weekly_digest_text(definition_sql)=rights)
  THEN RAISE EXCEPTION 'Leadership predecessor or grant does not match recovery inventory'; END IF;
END $before_binding$;
DO $proof$
BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_roles r ON r.oid=p.proowner
    WHERE p.oid='custodial_leadership_private.execute(text,jsonb)'::regprocedure AND r.rolname=current_user
    AND p.prosecdef AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='7733055f9393656f2926f166fc6ab631c6e565b492315cf9b0444b1e1ae9d6f4')
 THEN RAISE EXCEPTION 'Unexpected leadership execution source or owner'; END IF;
END $proof$;
CREATE OR REPLACE FUNCTION custodial_leadership_private.execute(p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $execute$
DECLARE p custodial_leadership_private.policy%rowtype;v custodial_leadership_private.pin_versions%rowtype;
 c custodial_leadership_private.challenges%rowtype;r custodial_leadership_private.registrations%rowtype;
 rotation custodial_leadership_private.rotation_intents%rowtype;event custodial_leadership_private.owner_events%rowtype;
 names jsonb;chosen jsonb;result jsonb;verifier jsonb;stamp timestamptz:=clock_timestamp();owner_id uuid;new_id uuid;
 owner_action boolean:=p_action IN('install_initial','prepare_rotation','confirm_private_delivery','arm_enrollment_share','approve_owner_browser');
 prelaunch_id uuid; prelaunch_owner uuid; prelaunch_until timestamptz;
 prelaunch_version uuid; browser_check text; generation bigint;
BEGIN
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>4096 THEN RETURN jsonb_build_object('ok',false,'error','invalid_request');END IF;
 SELECT * INTO p FROM custodial_leadership_private.policy WHERE singleton FOR UPDATE;
 stamp:=clock_timestamp();
 IF p.singleton IS NULL THEN RETURN jsonb_build_object('ok',false,'error','policy_unavailable');END IF;
 IF owner_action THEN
  -- This ID is supplied ONLY by Main's independent owner authorizer, NEVER
  -- selected/claimed enrollment. No owner endpoints are mounted by this proposal.
  SELECT manager_id INTO owner_id FROM public.ops_manager_managers WHERE system_key='eric_custodial_manager'
   AND active AND revoked_at IS NULL AND is_system_principal=false;
  IF owner_id IS NULL OR p_data->>'owner_account_id' IS DISTINCT FROM owner_id::text OR p_data->>'approval_id' IS NULL
   THEN RETURN jsonb_build_object('ok',false,'error','owner_authorization_required');END IF;
  SELECT * INTO event FROM custodial_leadership_private.owner_events WHERE approval_id=(p_data->>'approval_id')::uuid;
  IF event.approval_id IS NOT NULL THEN
   IF event.action IS DISTINCT FROM p_action OR event.request_digest IS DISTINCT FROM public.static_weekly_digest_jsonb(p_data)
    THEN RETURN jsonb_build_object('ok',false,'error','owner_authorization_required');END IF;
   RETURN jsonb_build_object('ok',true,'data',event.result_json);
  END IF;
 ELSE
  IF NOT p.enabled OR p.cohort_principal_id IS NULL OR cardinality(p.permissions)=0 OR p.approved_at IS NULL
   OR NOT EXISTS(SELECT 1 FROM public.ops_manager_managers m WHERE m.manager_id=p.cohort_principal_id AND m.active AND m.revoked_at IS NULL AND m.is_system_principal=true)
   THEN RETURN jsonb_build_object('ok',false,'error','policy_unavailable');END IF;
 END IF;

 IF p_action='begin_challenge' THEN
  IF NOT custodial_leadership_private.take_attempt('challenge',p_data->>'source_hash',p_data->>'browser_hash')
   THEN RETURN jsonb_build_object('ok',false,'error','rate_limited');END IF;
 ELSIF p_action='enroll' THEN
  IF NOT custodial_leadership_private.take_attempt('enroll',p_data->>'source_hash',p_data->>'browser_hash',p_data->>'account_key')
   THEN RETURN jsonb_build_object('ok',false,'error','rate_limited');END IF;
  SELECT * INTO c FROM custodial_leadership_private.challenges WHERE challenge_hash=p_data->>'challenge_hash' FOR UPDATE;
 END IF;
 IF p_action IN('begin_challenge','finish_challenge','enroll')
    AND EXISTS(SELECT 1 FROM custodial_leadership_private.pin_versions WHERE state='UNUSED') THEN
  IF coalesce(p_data->>'browser_hash','') ~ '^[a-f0-9]{64}$' THEN
   browser_check:=left(encode(sha256(convert_to('custodial-owner-browser-v1/'||(p_data->>'browser_hash'),'UTF8')),'hex'),32);
   SELECT e.approval_id,m.manager_id,pv.pin_version,(e.result_json->>'validUntil')::timestamptz
    INTO prelaunch_id,prelaunch_owner,prelaunch_version,prelaunch_until
    FROM custodial_leadership_private.owner_events e
    JOIN public.ops_manager_managers m ON m.manager_id::text=e.result_json->>'ownerAccountId'
    JOIN public.ops_manager_trusted_devices d ON d.credential_id::text=e.result_json->>'credentialId' AND d.manager_id=m.manager_id
    JOIN custodial_leadership_private.pin_versions pv ON pv.pin_version::text=e.result_json->>'pinVersion'
    JOIN custodial_leadership_private.rotation_intents ri ON ri.replacement_pin=pv.pin_version AND ri.owner_account_id=m.manager_id
    JOIN custodial_dr.restore_control rc ON rc.singleton AND rc.authority_generation::text=e.result_json->>'generation'
   WHERE e.action='approve_owner_browser' AND e.result_json->>'browserCheck'=browser_check
     AND e.created_at<=stamp AND e.created_at>stamp-interval '5 minutes'
     AND (e.result_json->>'validUntil')::timestamptz>stamp
     AND e.result_json->>'policyVersion'=p.policy_version::text AND e.result_json->>'epoch'=p.security_epoch::text
     AND e.result_json->>'cohort'=p.cohort_principal_id::text AND 'custodialManagementAdmin'=ANY(p.permissions)
     AND NOT rc.mutations_paused AND rc.state IN('READY','COMPLETE')
     AND m.system_key='eric_custodial_manager' AND m.active AND m.revoked_at IS NULL AND NOT m.is_system_principal
     AND d.revoked_at IS NULL AND d.expires_at>stamp AND d.max_access_level='full_access'
     AND pv.state='UNUSED' AND pv.activated_at IS NULL AND pv.expires_at IS NULL
     AND ri.state='UNUSED' AND ri.private_delivery_receipt=pv.private_delivery_receipt
     AND ri.delivery_approval=pv.approval_ref AND ri.arm_approval IS NULL
     AND NOT EXISTS(SELECT 1 FROM custodial_leadership_private.audit a
        WHERE a.event='browser_enrolled' AND a.owner_approval_ref=e.approval_id)
     AND (p_action<>'enroll' OR (c.created_at>=e.created_at AND c.expires_at<=(e.result_json->>'validUntil')::timestamptz
         AND p_data->>'claimed_account_id'=m.manager_id::text))
   FOR SHARE OF e,m,d,pv,ri,rc;
  END IF;
 END IF;
 -- Independent approval is an owner operation on the maintenance connection.
 -- The existing runtime allowlist excludes it. A browser cannot authorize itself.
 IF p_action='approve_owner_browser' THEN
  IF NOT p.enabled OR p.approved_at IS NULL OR NOT ('custodialManagementAdmin'=ANY(p.permissions))
     OR coalesce(p_data->>'browser_check','') !~ '^[a-f0-9]{32}$'
     OR NOT EXISTS(SELECT 1 FROM public.ops_manager_managers m WHERE m.manager_id=p.cohort_principal_id
         AND m.active AND m.revoked_at IS NULL AND m.is_system_principal)
     OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(custodial_leadership_private.approved_names()) a
         WHERE a->>'accountId'=owner_id::text)
  THEN RETURN jsonb_build_object('ok',false,'error','owner_authorization_required');END IF;
  SELECT authority_generation INTO generation FROM custodial_dr.restore_control
   WHERE singleton AND NOT mutations_paused AND state IN('READY','COMPLETE') FOR SHARE;
  SELECT pv.* INTO v FROM custodial_leadership_private.pin_versions pv
    JOIN custodial_leadership_private.rotation_intents ri ON ri.replacement_pin=pv.pin_version
   WHERE pv.state='UNUSED' AND pv.activated_at IS NULL AND pv.expires_at IS NULL AND ri.state='UNUSED'
     AND ri.owner_account_id=owner_id AND ri.private_delivery_receipt=pv.private_delivery_receipt
     AND ri.delivery_approval=pv.approval_ref AND ri.arm_approval IS NULL FOR SHARE;
  SELECT least(d.expires_at,stamp+interval '5 minutes',(p_data->>'session_until')::timestamptz)
    INTO prelaunch_until FROM public.ops_manager_trusted_devices d
   WHERE d.credential_id=(p_data->>'credential_id')::uuid AND d.manager_id=owner_id
     AND d.max_access_level='full_access' AND d.revoked_at IS NULL AND d.expires_at>stamp FOR SHARE;
  IF generation IS NULL OR v.pin_version IS NULL OR prelaunch_until IS NULL OR prelaunch_until<=stamp
     OR p_data->>'session_until' IS NULL
     OR EXISTS(SELECT 1 FROM custodial_leadership_private.owner_events e
          WHERE e.action='approve_owner_browser' AND e.result_json->>'pinVersion'=v.pin_version::text
          -- policy FOR UPDATE serializes approvals with completion. Permit only
          -- one outstanding approval. A used reference stays spent for this
          -- version, while a different browser must earn its own approval.
          AND CASE WHEN EXISTS(SELECT 1 FROM custodial_leadership_private.audit a
                 WHERE a.event='browser_enrolled' AND a.owner_approval_ref=e.approval_id)
             THEN e.result_json->>'browserCheck'=p_data->>'browser_check'
             ELSE (e.result_json->>'validUntil')::timestamptz>stamp END)
  THEN RETURN jsonb_build_object('ok',false,'error','owner_authorization_required');END IF;
  result:=jsonb_build_object('ownerAccountId',owner_id,'credentialId',p_data->>'credential_id',
    'browserCheck',p_data->>'browser_check','validUntil',prelaunch_until,'policyVersion',p.policy_version,
    'cohort',p.cohort_principal_id,'epoch',p.security_epoch,'generation',generation,
    'pinVersion',v.pin_version,'enrollmentOpen',false);
 ELSIF p_action='begin_challenge' THEN
  SELECT * INTO v FROM custodial_leadership_private.pin_versions WHERE (state='ACTIVE' AND activated_at<=stamp AND expires_at>stamp) OR (state='UNUSED' AND pin_version=prelaunch_version);
  IF v.pin_version IS NULL THEN RETURN jsonb_build_object('ok',false,'error','enrollment_unavailable');END IF;
  RETURN jsonb_build_object('ok',true,'data',jsonb_build_object('pinVersion',v.pin_version,'verifier',v.verifier));
 ELSIF p_action='finish_challenge' THEN
  SELECT * INTO v FROM custodial_leadership_private.pin_versions WHERE pin_version=(p_data->>'pin_version')::uuid AND ((state='ACTIVE' AND expires_at>stamp AND activated_at<=stamp) OR (state='UNUSED' AND pin_version=prelaunch_version));
  names:=custodial_leadership_private.approved_names();
  IF v.pin_version IS NULL OR names IS NULL OR coalesce(p_data->>'challenge_hash','') !~ '^[a-f0-9]{64}$' OR coalesce(p_data->>'browser_hash','') !~ '^[a-f0-9]{64}$'
   THEN RETURN jsonb_build_object('ok',false,'error','enrollment_unavailable');END IF;
  INSERT INTO custodial_leadership_private.challenges(challenge_hash,browser_hash,pin_version,policy_version,created_at,expires_at)
   VALUES(p_data->>'challenge_hash',p_data->>'browser_hash',v.pin_version,p.policy_version,stamp,least(stamp+interval '5 minutes',prelaunch_until));
  RETURN jsonb_build_object('ok',true,'data',jsonb_build_object('challengeExpiresAt',least(stamp+interval '5 minutes',prelaunch_until),'approvedNames',names));
 ELSIF p_action='enroll' THEN
  SELECT * INTO v FROM custodial_leadership_private.pin_versions WHERE pin_version=c.pin_version;
  IF c.challenge_hash IS NULL OR c.browser_hash IS DISTINCT FROM p_data->>'browser_hash' OR c.consumed_at IS NOT NULL OR c.expires_at<=stamp
   OR c.policy_version<>p.policy_version OR NOT coalesce(((v.state='ACTIVE' AND v.expires_at>stamp AND c.created_at>=v.activated_at)
       OR (v.state='UNUSED' AND v.pin_version=prelaunch_version AND prelaunch_owner::text=p_data->>'claimed_account_id')),false)
   THEN RETURN jsonb_build_object('ok',false,'error','challenge_unavailable');END IF;
  names:=custodial_leadership_private.approved_names();
  SELECT n INTO chosen FROM jsonb_array_elements(names) n WHERE n->>'accountId'=p_data->>'claimed_account_id';
  IF chosen IS NULL OR coalesce(p_data->>'new_browser_hash','') !~ '^[a-f0-9]{64}$' OR coalesce(p_data->>'token_hash','') !~ '^[a-f0-9]{64}$'
   THEN RETURN jsonb_build_object('ok',false,'error','challenge_unavailable');END IF;
  IF EXISTS(SELECT 1 FROM custodial_leadership_private.registrations WHERE browser_hash=p_data->>'browser_hash' AND revoked_at IS NULL AND expires_at>stamp)
   THEN RETURN jsonb_build_object('ok',false,'error','browser_already_enrolled');END IF;
  INSERT INTO custodial_leadership_private.registrations(token_hash,browser_hash,claimed_account_id,cohort_principal_id,enrollment_policy_version,enrolled_at,expires_at)
   VALUES(p_data->>'token_hash',p_data->>'new_browser_hash',(p_data->>'claimed_account_id')::uuid,p.cohort_principal_id,p.policy_version,stamp,'infinity'::timestamptz) RETURNING * INTO r;
  UPDATE custodial_leadership_private.challenges SET consumed_at=stamp WHERE challenge_hash=c.challenge_hash;
  INSERT INTO custodial_leadership_private.audit(event,registration_id,claimed_account_id,cohort_principal_id,policy_version,identity_assurance,owner_approval_ref)
   VALUES('browser_enrolled',r.registration_id,r.claimed_account_id,p.cohort_principal_id,p.policy_version,'SELF_ASSERTED_NAME',prelaunch_id);
  result:=custodial_leadership_private.session_view(r.registration_id);
 ELSIF p_action='session' THEN
  SELECT * INTO r FROM custodial_leadership_private.registrations WHERE token_hash=p_data->>'token_hash' AND browser_hash=p_data->>'browser_hash';
  result:=custodial_leadership_private.session_view(r.registration_id);
 ELSIF p_action='credential_readback' THEN
  -- Only the private server connection calls this AFTER central signature
  -- verification; no public router exposes IDs as an authentication shortcut.
  SELECT * INTO r FROM custodial_leadership_private.registrations
   WHERE registration_id=(p_data->>'registration_id')::uuid AND browser_id=(p_data->>'browser_id')::uuid
    AND cohort_principal_id=(p_data->>'cohort_principal_id')::uuid;
  result:=custodial_leadership_private.session_view(r.registration_id);
 ELSIF p_action IN('security_scope_issue','security_scope_readback','security_scope_revoke') THEN
  SELECT * INTO r FROM custodial_leadership_private.registrations WHERE registration_id=(p_data->>'registration_id')::uuid
   AND browser_id=(p_data->>'browser_id')::uuid AND cohort_principal_id=(p_data->>'cohort_principal_id')::uuid;
  IF custodial_leadership_private.session_view(r.registration_id) IS NULL OR NOT('custodialManagementAdmin'=ANY(p.permissions))
   THEN RETURN jsonb_build_object('ok',false,'error','registration_unavailable');END IF;
  IF p_action='security_scope_issue' THEN
   IF (p_data->>'policy_version')::integer IS DISTINCT FROM p.policy_version OR (p_data->>'security_epoch')::integer IS DISTINCT FROM p.security_epoch
    OR coalesce(p_data->>'token_hash','')!~'^[a-f0-9]{64}$' OR coalesce(p_data->>'csrf_hash','')!~'^[a-f0-9]{64}$'
    OR (p_data->>'expires_at')::timestamptz<=stamp OR (p_data->>'expires_at')::timestamptz>least(stamp+interval '15 minutes',r.expires_at)
    THEN RETURN jsonb_build_object('ok',false,'error','registration_unavailable');END IF;
   INSERT INTO custodial_leadership_private.security_scopes(session_id,registration_id,cohort_principal_id,browser_id,policy_version,security_epoch,token_hash,csrf_hash,created_at,expires_at)
   VALUES((p_data->>'session_id')::uuid,r.registration_id,p.cohort_principal_id,r.browser_id,p.policy_version,p.security_epoch,p_data->>'token_hash',p_data->>'csrf_hash',stamp,(p_data->>'expires_at')::timestamptz);
  ELSIF p_action='security_scope_revoke' THEN
   UPDATE custodial_leadership_private.security_scopes SET revoked_at=coalesce(revoked_at,stamp) WHERE session_id=(p_data->>'session_id')::uuid AND registration_id=r.registration_id;
  END IF;
  SELECT jsonb_build_object('session_id',ss.session_id,'security_epoch',ss.security_epoch,'expires_at',ss.expires_at,'revoked_at',ss.revoked_at,'token_hash',ss.token_hash,'csrf_hash',ss.csrf_hash)
   INTO result FROM custodial_leadership_private.security_scopes ss WHERE ss.session_id=(p_data->>'session_id')::uuid AND ss.registration_id=r.registration_id
    AND ss.policy_version=p.policy_version AND ss.security_epoch=p.security_epoch AND ss.expires_at>stamp AND (ss.revoked_at IS NULL OR p_action='security_scope_revoke');
 ELSIF p_action IN('gemini_context','gemini_conversation','gemini_begin_turn','gemini_original_outcome') THEN
  result:=custodial_leadership_private.gemini_operation(p_action,p_data);
 ELSIF p_action='security_epoch_bump' THEN
  SELECT * INTO r FROM custodial_leadership_private.registrations WHERE registration_id=(p_data->>'registration_id')::uuid
   AND browser_id=(p_data->>'browser_id')::uuid AND cohort_principal_id=(p_data->>'cohort_principal_id')::uuid;
  IF custodial_leadership_private.session_view(r.registration_id) IS NULL OR NOT('custodialManagementAdmin'=ANY(p.permissions))
   THEN RETURN jsonb_build_object('ok',false,'error','registration_unavailable');END IF;
  UPDATE custodial_leadership_private.policy SET security_epoch=security_epoch+1 WHERE singleton RETURNING security_epoch INTO p.security_epoch;
  result:=jsonb_build_object('securityEpoch',p.security_epoch,'scope','custodial_leadership_device_security','revoked_all',true);
 ELSIF p_action='revoke' THEN
  SELECT * INTO r FROM custodial_leadership_private.registrations WHERE token_hash=p_data->>'token_hash' AND browser_hash=p_data->>'browser_hash' FOR UPDATE;
  IF r.registration_id IS NULL THEN RETURN jsonb_build_object('ok',false,'error','registration_unavailable');END IF;
  UPDATE custodial_leadership_private.registrations SET revoked_at=coalesce(revoked_at,stamp) WHERE registration_id=r.registration_id;
  UPDATE custodial_leadership_private.challenges SET consumed_at=coalesce(consumed_at,stamp) WHERE browser_hash=r.browser_hash;
  INSERT INTO custodial_leadership_private.audit(event,registration_id,claimed_account_id,cohort_principal_id,policy_version,identity_assurance)
   VALUES('browser_revoked',r.registration_id,r.claimed_account_id,p.cohort_principal_id,p.policy_version,'SELF_ASSERTED_NAME');
  result:=jsonb_build_object('revoked',true);
 ELSIF p_action='install_initial' THEN
  IF EXISTS(SELECT 1 FROM custodial_leadership_private.pin_versions) THEN RETURN jsonb_build_object('ok',false,'error','rotation_not_eligible');END IF;
  verifier:=p_data->'verifier';
  IF custodial_leadership_private.valid_verifier(verifier) IS NOT TRUE
   THEN RETURN jsonb_build_object('ok',false,'error','rotation_not_eligible');END IF;
  INSERT INTO custodial_leadership_private.pin_versions(state,verifier,activated_at,expires_at,approval_ref)
   VALUES('ACTIVE',verifier,stamp,stamp+interval '720 hours',(p_data->>'approval_id')::uuid) RETURNING pin_version INTO new_id;
  result:=jsonb_build_object('pinVersion',new_id,'state','ACTIVE','activeUntil',stamp+interval '720 hours','enrollmentOpen',true);
 ELSIF p_action='prepare_rotation' THEN
  SELECT * INTO rotation FROM custodial_leadership_private.rotation_intents WHERE state IN('AWAITING_PRIVATE_DELIVERY','UNUSED');
  IF rotation.rotation_id IS NOT NULL THEN
   result:=jsonb_build_object('rotationId',rotation.rotation_id,'state',rotation.state,'pinVersion',rotation.replacement_pin,'activeUntil',NULL,'enrollmentOpen',false);
  ELSE
   SELECT * INTO v FROM custodial_leadership_private.pin_versions WHERE state='ACTIVE' AND expires_at<=stamp;
   IF v.pin_version IS NULL THEN RETURN jsonb_build_object('ok',false,'error','rotation_not_eligible');END IF;
   INSERT INTO custodial_leadership_private.rotation_intents(previous_pin,state,owner_account_id,prepare_approval)
    VALUES(v.pin_version,'AWAITING_PRIVATE_DELIVERY',owner_id,(p_data->>'approval_id')::uuid) RETURNING * INTO rotation;
   result:=jsonb_build_object('rotationId',rotation.rotation_id,'state',rotation.state,'pinVersion',NULL,'activeUntil',NULL,'enrollmentOpen',false);
  END IF;
 ELSIF p_action='confirm_private_delivery' THEN
  SELECT * INTO rotation FROM custodial_leadership_private.rotation_intents WHERE rotation_id=(p_data->>'rotation_id')::uuid FOR UPDATE;
  IF rotation.rotation_id IS NULL OR rotation.state<>'AWAITING_PRIVATE_DELIVERY' OR rotation.owner_account_id<>owner_id OR p_data->>'delivery_receipt_id' IS NULL
   THEN RETURN jsonb_build_object('ok',false,'error','rotation_not_eligible');END IF;
  verifier:=p_data->'verifier';
  IF custodial_leadership_private.valid_verifier(verifier) IS NOT TRUE
   THEN RETURN jsonb_build_object('ok',false,'error','rotation_not_eligible');END IF;
  UPDATE custodial_leadership_private.pin_versions SET state='RETIRED' WHERE pin_version=rotation.previous_pin;
  INSERT INTO custodial_leadership_private.pin_versions(state,verifier,private_delivery_receipt,approval_ref)
   VALUES('UNUSED',verifier,(p_data->>'delivery_receipt_id')::uuid,(p_data->>'approval_id')::uuid) RETURNING pin_version INTO new_id;
  UPDATE custodial_leadership_private.rotation_intents AS ri SET state='UNUSED',replacement_pin=new_id,private_delivery_receipt=(p_data->>'delivery_receipt_id')::uuid,delivery_approval=(p_data->>'approval_id')::uuid WHERE ri.rotation_id=rotation.rotation_id;
  result:=jsonb_build_object('rotationId',rotation.rotation_id,'pinVersion',new_id,'state','UNUSED','activeUntil',NULL,'enrollmentOpen',false);
 ELSIF p_action='arm_enrollment_share' THEN
  SELECT * INTO v FROM custodial_leadership_private.pin_versions WHERE pin_version=(p_data->>'pin_version')::uuid FOR UPDATE;
  SELECT * INTO rotation FROM custodial_leadership_private.rotation_intents ri WHERE ri.replacement_pin=v.pin_version FOR UPDATE;
  IF v.pin_version IS NULL OR v.state<>'UNUSED' OR v.activated_at IS NOT NULL OR v.expires_at IS NOT NULL OR rotation.state IS DISTINCT FROM 'UNUSED' OR rotation.owner_account_id<>owner_id
   THEN RETURN jsonb_build_object('ok',false,'error','rotation_not_eligible');END IF;
  UPDATE custodial_leadership_private.pin_versions SET state='ACTIVE',activated_at=stamp,expires_at=stamp+interval '720 hours' WHERE pin_version=v.pin_version;
  UPDATE custodial_leadership_private.rotation_intents ri SET state='ARMED',arm_approval=(p_data->>'approval_id')::uuid WHERE ri.rotation_id=rotation.rotation_id;
  result:=jsonb_build_object('pinVersion',v.pin_version,'state','ACTIVE','activeUntil',stamp+interval '720 hours','enrollmentOpen',true);
 ELSE RETURN jsonb_build_object('ok',false,'error','invalid_request');END IF;
 IF owner_action THEN
  INSERT INTO custodial_leadership_private.owner_events(approval_id,action,request_digest,result_json) VALUES((p_data->>'approval_id')::uuid,p_action,public.static_weekly_digest_jsonb(p_data),result);
  INSERT INTO custodial_leadership_private.audit(event,claimed_account_id,owner_approval_ref,identity_assurance) VALUES(p_action,owner_id,(p_data->>'approval_id')::uuid,'INDEPENDENT_OWNER_APPROVAL');
 END IF;
 RETURN jsonb_build_object('ok',true,'data',result);
EXCEPTION WHEN data_exception OR check_violation OR unique_violation THEN RETURN jsonb_build_object('ok',false,'error','invalid_request');
END $execute$;
DO $proof$
BEGIN
 IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc p
    WHERE p.oid='custodial_leadership_private.execute(text,jsonb)'::regprocedure) IS DISTINCT FROM '321779ff2c489a06a529a22ac2999477bb406d7d034ef8e61a69bc522d663904'
 THEN RAISE EXCEPTION 'Changed leadership execution source'; END IF;
END $proof$;
DO $after_binding$
DECLARE
  ident constant text := 'custodial_leadership_private.execute(text,jsonb)';
  replacement constant text := pg_get_functiondef(ident::regprocedure);
  revised constant text := 'a43c513f12ff66cae0b04f1701297101bb6f9e31cef25163355cfc8de0de45d4';
  changed integer;
BEGIN
  IF public.static_weekly_digest_text(replacement) IS DISTINCT FROM revised
     OR public.static_weekly_digest_text(public.custodial_release_authority_current_grant_definition(ident)) IS DISTINCT FROM '52ba82714c3c5526b878370970d40bfeb57ce1fdda7d18ad8490b91e8f1d39cf'
  THEN RAISE EXCEPTION 'Unexpected leadership definition or permission change'; END IF;
  -- The protected migration and its recovery copy must commit or abort together.
  ALTER TABLE public.custodial_release_authority_restore_inventory
    DISABLE TRIGGER trg_custodial_release_authority_restore_inventory_immutable;
  UPDATE public.custodial_release_authority_restore_inventory SET
      definition_sql=replacement,definition_sha256=revised,captured_at=statement_timestamp()
    WHERE object_kind='function' AND object_identity=ident AND restore_order=100626
      AND definition_sha256='075a72969b50ddded398a13bde16447dae60d2dc293fcf9cf74b467b60c50b13';
  GET DIAGNOSTICS changed = ROW_COUNT;
  ALTER TABLE public.custodial_release_authority_restore_inventory
    ENABLE ALWAYS TRIGGER trg_custodial_release_authority_restore_inventory_immutable;
  IF changed<>1 OR (SELECT tgenabled FROM pg_trigger
        WHERE tgrelid='public.custodial_release_authority_restore_inventory'::regclass
          AND tgname='trg_custodial_release_authority_restore_inventory_immutable') IS DISTINCT FROM 'A'
    OR (SELECT count(*) FROM public.custodial_release_authority_restore_inventory)<>7820
    OR NOT EXISTS(SELECT FROM public.custodial_release_authority_restore_inventory
      WHERE object_kind='function' AND object_identity=ident AND restore_order=100626
        AND definition_sha256=revised AND definition_sql=pg_get_functiondef(ident::regprocedure)
        AND public.static_weekly_digest_text(definition_sql)=revised)
  THEN RAISE EXCEPTION 'Leadership recovery binding failed readback'; END IF;
END $after_binding$;
commit;
