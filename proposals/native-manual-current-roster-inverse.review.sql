-- Review-only inverse of native manual roster reader.
-- Apply in the isolated review catalog. Existing release selection is unchanged.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $review137$
begin
  if public.static_weekly_digest_text(pg_get_functiondef('public.static_weekly_v6_read_roster_dated_base(date)'::regprocedure))
     is distinct from '771a8d69cb4c7cfdff6dbd8f19c135021720301b8096bf6b642c8ef806422239' then
    raise exception 'Review 137 canonical roster preimage differs';
  end if;
  execute $definition$CREATE OR REPLACE FUNCTION public.static_weekly_v6_read_roster_dated_base(p_service_date date)
 RETURNS TABLE(employee_id uuid, employee_name text, employee_code text, shift_start text, shift_end text, lunch_start text, lunch_end text, active boolean, source_type text, notes text, slot_id uuid, slot_code text, slot_label text, staffing_state text, governed boolean, projection_status text, version_id uuid, publication_id uuid, projection_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  authority record;
begin
  select * into strict authority
  from public.static_weekly_v6_schedule_authority_state(p_service_date);

  if authority.governed and authority.projection_status <> 'current' then
    return;
  end if;

  if not authority.governed then
    return query
    select roster.employee_id, employee.display_name, employee.employee_code,
      to_char(roster.shift_start, 'HH24:MI:SS'), to_char(roster.shift_end, 'HH24:MI:SS'),
      null::text, null::text, roster.active, roster.source_type, roster.notes,
      null::uuid, null::text, null::text, case when roster.active then 'working' else 'unavailable' end,
      false, authority.projection_status, null::uuid, null::uuid, null::uuid
    from public.daily_work_roster roster
    join public.employees employee on employee.id = roster.employee_id
    where roster.service_date = p_service_date;
    return;
  end if;

  return query
  select incumbent.person_id,
    coalesce(employee.display_name, incumbent.person_name_snapshot),
    employee.employee_code,
    case when availability.shift_start is null then null else to_char(availability.shift_start, 'HH24:MI:SS') end,
    case when availability.shift_end is null then null else to_char(availability.shift_end, 'HH24:MI:SS') end,
    case when availability.lunch_start is null then null else to_char(availability.lunch_start, 'HH24:MI:SS') end,
    case when availability.lunch_end is null then null else to_char(availability.lunch_end, 'HH24:MI:SS') end,
    availability.availability_state = 'working'
      and coalesce(staffing.staffing_state, 'working') = 'working'
      and coalesce(employee.active, false),
    'static_weekly_projection'::text,
    case
      when incumbent.person_id is null then 'Open roster slot'
      when coalesce(staffing.staffing_state, availability.availability_state) = 'departed_named_absent'
        then 'Departed employee placeholder; replacement not yet approved'
      when availability.availability_state <> 'working' then initcap(replace(availability.availability_state, '_', ' '))
      else null
    end,
    slot.slot_id,
    slot.slot_code,
    slot.slot_label,
    coalesce(staffing.staffing_state, availability.availability_state),
    true,
    authority.projection_status,
    authority.version_id,
    authority.publication_id,
    authority.projection_id
  from public.weekly_roster_slots slot
  join public.weekly_schedule_slot_availability availability
    on availability.slot_id = slot.slot_id
   and availability.version_id = authority.version_id
   and availability.day_of_week = extract(dow from p_service_date)::integer
  left join lateral (
    select range.person_id, range.person_name_snapshot
    from public.v_weekly_roster_slot_incumbency_ranges range
    where range.slot_id = slot.slot_id
      and range.effective_start <= p_service_date
      and (range.effective_end is null or p_service_date < range.effective_end)
    order by range.effective_start desc, range.incumbency_id desc
    limit 1
  ) incumbent on true
  left join public.employees employee on employee.id = incumbent.person_id
  left join lateral (
    select state.staffing_state
    from public.weekly_roster_slot_staffing_states state
    where state.slot_id = slot.slot_id and state.effective_start <= p_service_date
    order by state.effective_start desc, state.authority_revision desc
    limit 1
  ) staffing on true
  order by availability.shift_start nulls last, slot.slot_label;
end
$function$
$definition$;
  if public.static_weekly_digest_text(pg_get_functiondef('public.static_weekly_v6_read_roster_dated_base(date)'::regprocedure))
     is distinct from 'f078873ee28f85ce9a84d2732c62970a12d67186a4ac431b6fc2c989fc1910f7' then
    raise exception 'Review 137 canonical roster postimage differs';
  end if;
end $review137$;
commit;
