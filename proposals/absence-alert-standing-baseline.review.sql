-- Review only. Supply the genuine standing comparison for a previously
-- unmaterialized date. No projection, receipt, or prior observation is written.
begin;
select pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));

do $guard$
begin
  if public.static_weekly_digest_text(pg_get_functiondef(
    'custodial_coverall.absence_alert_before(date[],date,date)'::regprocedure
  )) is distinct from 'ef6dc2830c0ee32a5d136fd1e61a4c5239d1342aa891f3496461e28765f64746' then
    raise exception 'Standing comparison requires the reviewed absence hook';
  end if;
end $guard$;

create function custodial_coverall.absence_alert_standing_day(p_day date)
returns jsonb language plpgsql stable set search_path=pg_catalog,public
set datestyle='ISO, YMD' set timezone='UTC' as $standing$
declare
  a record; standing record; target_roster jsonb; source_roster jsonb;
  source_day date; availability jsonb; assignments jsonb; lunch jsonb; reminders jsonb;
  recorded_employment jsonb; current_employment jsonb;
begin
  select * into strict a from public.static_weekly_v6_schedule_authority_state(p_day);
  if a.governed is not true or a.projection_status is distinct from 'missing_projection'
    or a.publication_id is null or a.version_id is null
    or (p_day between a.week_start and a.week_start+6) is not true
    or exists(select from public.weekly_schedule_compiled_projections p
       where p.publication_id=a.publication_id and p.version_id=a.version_id and p.week_start=a.week_start)
    or exists(select from custodial_coverall.absence_alert_observations o where o.service_date=p_day)
    or exists(select from jsonb_array_elements(public.static_weekly_compiler_exception_set(a.publication_id,a.week_start)) f
       where f->>'serviceDate'=p_day::text)
  then return null; end if;

  -- Take the receipt-backed initial standing week of this very publication.
  -- Neither a prior absence nor a client preview can act as the baseline.
  select p.projection_id, p.week_start, p.projection_envelope envelope, l.document_json lunch,
    l.document_identity, (r.response_json->>'revision')::bigint revision
  into standing
  from public.weekly_schedule_publications pub
  join public.weekly_schedule_versions v using(version_id)
  join public.static_weekly_authority_source_documents s on s.source_id=v.authority_source_id
  join public.static_weekly_approved_initial_baselines b on b.source_id=s.source_id
  join public.static_weekly_approved_template_catalog c using(template_id)
  join public.weekly_schedule_compiled_projections p
    on p.publication_id=pub.publication_id and p.version_id=pub.version_id
    and p.week_start=pub.effective_start and p.week_end=p.week_start+6
  join public.weekly_schedule_lunch_documents l using(projection_id)
  join public.weekly_schedule_command_receipts r on r.command_type='materialize_projection'
    and r.response_json#>>'{data,projection_id}'=p.projection_id::text
    and r.response_json#>>'{data,publication_id}'=p.publication_id::text
  where pub.publication_id=a.publication_id and pub.version_id=a.version_id and p.week_start<a.week_start
    and s.active and s.source_digest=public.static_weekly_digest_jsonb(s.canonical_source)
    and not exists(select from public.static_weekly_approved_template_retirements recent
       where recent.template_id=c.template_id)
    and p.compiler_version='approved-manual-period-v1'
    and p.projection_envelope#>>'{semantic_snapshot,initialActivation,kind}'='INITIAL_EMPLOYMENT_OPERATIONALIZATION'
    and p.projection_envelope#>>'{semantic_snapshot,initialActivation,sourceId}'=s.source_id::text
    and p.projection_envelope#>>'{semantic_snapshot,catalogEntryDigest}'=c.catalog_entry_digest
    and p.projection_envelope#>>'{authority,sourcePublicationId}'=a.publication_id::text
    and p.projection_envelope#>>'{authority,sourceVersionId}'=a.version_id::text
    and p.projection_envelope#>>'{authority,compilerInput,version,manualGroupRatingAuthority,acceptedSevenOnCallLunch,manualDataDigest}'
       ='fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58'
    and p.exception_set_json='[]'::jsonb and p.projection_envelope#>'{authority,datedDayBases}'='[]'::jsonb
    and p.projection_envelope#>>'{semantic_snapshot,generation}'=(select g.generation::text from public.static_weekly_recurring_generation g where g.singleton)
    and l.document_json->>'verification_status'='VERIFIED'
    and l.document_identity=l.document_json->>'document_identity'
    and l.document_identity=public.static_weekly_digest_jsonb(l.document_json-'document_identity')
  order by (r.response_json->>'revision')::bigint desc, p.projection_id
  limit 1;
  if not found or standing.revision is null then return null; end if;
  source_day:=standing.week_start+(p_day-a.week_start);

  -- A matching weekday is insufficient if employment or an accepted
  -- slot incumbent changed. Prove the same binding for the new date.
  select jsonb_agg(jsonb_build_array(e.slot_id,e.person_id) order by e.slot_id,e.person_id)
    into source_roster from public.v_weekly_roster_slot_incumbency_ranges e
    where e.effective_start<=source_day and (e.effective_end is null or source_day<e.effective_end);
  select jsonb_agg(jsonb_build_array(e.slot_id,e.person_id) order by e.slot_id,e.person_id)
    into target_roster from public.v_weekly_roster_slot_incumbency_ranges e
    where e.effective_start<=p_day and (e.effective_end is null or p_day<e.effective_end);
  if jsonb_array_length(source_roster) is distinct from 7 or target_roster is distinct from source_roster
    or exists(select from public.weekly_roster_slot_staffing_states s
       where s.effective_start<=p_day and s.authority_revision>=standing.revision)
  then return null; end if;
  select jsonb_agg(jsonb_build_array(item->'employeeId',item->'employmentRevision',item->'requestId')
    order by item->>'employeeId') into recorded_employment
    from jsonb_array_elements(standing.envelope#>'{authority,employmentRevisionVector}') item
    where item->>'serviceDate'=source_day::text;
  select jsonb_agg(jsonb_build_array(e.employee_id,e.employment_revision,e.command->'requestId') order by e.employee_id)
    into current_employment from (
      select distinct on (x.employee_id) x.employee_id,x.employment_revision,x.command
      from custodial_employment.admissions x where x.effective_from<=p_day
      order by x.employee_id,x.employment_revision desc
    ) e;
  if jsonb_array_length(recorded_employment) is distinct from 2
     or current_employment is distinct from recorded_employment then return null; end if;

  select jsonb_agg(item||jsonb_build_object('serviceDate',p_day)) into availability
    from jsonb_array_elements(standing.envelope#>'{authority,projectionAvailability}') item
    where item->>'serviceDate'=source_day::text;
  select jsonb_agg(item||jsonb_build_object('service_date',p_day)) into assignments
    from jsonb_array_elements(standing.envelope->'assignments') item
    where item->>'service_date'=source_day::text;
  if availability is null or assignments is null then return null; end if;
  lunch:=jsonb_build_object(
    'loans',(select coalesce(jsonb_agg(item||jsonb_build_object('service_date',p_day)),'[]')
      from jsonb_array_elements(standing.lunch->'loans') item where item->>'service_date'=source_day::text),
    'responsibilities',(select coalesce(jsonb_agg(item||jsonb_build_object('service_date',p_day)),'[]')
      from jsonb_array_elements(standing.lunch->'responsibilities') item where item->>'service_date'=source_day::text));

  -- Grizzly follows the signed Teton physical assignment. Apply the signed
  -- loan geometry to its base owner, and the same intervals to the relief
  -- worker. Hospital's normal rotation is evaluated for the real target date.
  with rule as (
    select * from custodial_coverall.teton_weekly_subarea() where first_week<=p_day
  ), teton as (
    select x->>'work_id' work_id,x->>'owner_person_id' employee,
      tsrange(p_day+(w#>>'{window,start}')::time,p_day+(w#>>'{window,end}')::time,'[)') span,
      rule.parent_group_code,rule.subarea_code
    from rule cross join jsonb_array_elements(assignments) x
    cross join lateral (select x->'work_snapshot' w) source
    where w->>'locationCodeSnapshot'=rule.parent_group_code and x->>'status'='assigned'
  ), relief as (
    select t.work_id,x->>'coverer_person_id' employee,t.parent_group_code,t.subarea_code,
      t.span*tsrange(p_day+(s#>>'{window,start}')::time,p_day+(s#>>'{window,end}')::time,'[)') span
    from teton t cross join jsonb_array_elements(lunch->'responsibilities') x
    cross join lateral jsonb_array_elements(x->'segments') s
    where s->>'workId'=t.work_id and x->>'normal_owner_person_id'=t.employee
  ), physical as (
    select t.employee,t.parent_group_code,t.subarea_code,c.span from teton t
    cross join lateral unnest(tsmultirange(t.span)-coalesce((
      select range_agg(r.span) from relief r where r.work_id=t.work_id
    ),'{}'::tsmultirange)) c(span)
    union all
    select employee,parent_group_code,subarea_code,span from relief where not isempty(span)
  ), reminder_rows as (
    select jsonb_build_object('employeeId',employee,'weekly_work_id',parent_group_code||'/'||subarea_code||'/'||a.week_start,
      'coverage_start',lower(span)::time,'coverage_end',upper(span)::time) row from physical
    union all
    select reminder||jsonb_build_object('employeeId',person->>'incumbentPersonId')
    from jsonb_array_elements(availability) person
    cross join lateral jsonb_array_elements(custodial_coverall.with_hospital_monday_reminder(jsonb_build_object(
      'schema','static-weekly.recurring-render-view.v1','service_date',p_day,'projection_status','current',
      'full_day',true,'raw_items','[]'::jsonb,'shift',person->'shift','employee_id',person->>'incumbentPersonId'))->'raw_items') reminder
    where person->>'status'='working'
  )
  select coalesce(jsonb_agg(row),'[]') into reminders from reminder_rows;

  return jsonb_build_object('publication',a.publication_id,'projection',null,'lunch',null,'revision',standing.revision,
    'standing_source',jsonb_build_object('service_date',source_day,'projection',standing.projection_id,'lunch',standing.document_identity),
    'people',custodial_coverall.absence_alert_day_facts(p_day,availability,assignments,lunch,reminders));
end $standing$;
revoke all on function custodial_coverall.absence_alert_standing_day(date) from public,anon,authenticated,service_role,
  static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;

create or replace function custodial_coverall.absence_alert_before(p_frames date[],p_start date,p_end date)
returns jsonb language sql stable set search_path=pg_catalog,public set datestyle='ISO, YMD' as $fn$
  select coalesce(jsonb_object_agg(d::text,coalesce(custodial_coverall.absence_alert_day(d),
    case when d between p_start and p_end then custodial_coverall.absence_alert_standing_day(d) end)),'{}'::jsonb)
  from (select distinct frame+n d from unnest(p_frames) frame cross join generate_series(0,6) n) days
  where d>=public.sch_service_date(statement_timestamp())
    and (d between p_start and p_end or exists(
      select from custodial_coverall.absence_alert_observations o where o.service_date=d));
$fn$;
commit;
