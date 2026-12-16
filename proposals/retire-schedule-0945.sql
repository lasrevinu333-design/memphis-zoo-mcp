-- Review correction for the retired scheduled 09:45 rebalance and native cue.
-- Apply only to the exact reviewed predecessors. Existing schedule and receipt
-- rows remain readable. A current stale fact requires an owner decision.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog, public;

select pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority', 0));

do $preflight$
declare
  service_day date := public.sch_service_date(statement_timestamp());
begin
  if exists (
    select 1
    from public.weekly_schedule_exception_commands e
    join public.weekly_schedule_publications p using (publication_id)
    where e.exception_type = 'nine_forty_five_rebalance'
      and e.service_date >= service_day
      and p.version_id = public.static_weekly_effective_version(e.service_date)
      and not exists (
        select 1 from public.weekly_schedule_exception_commands r
        where r.reverses_exception_id = e.exception_id
      )
  ) or exists (
    select 1
    from public.weekly_schedule_compiled_projections p
    cross join lateral public.static_weekly_v6_schedule_authority_state(greatest(service_day, p.week_start)) a
    where service_day <= p.week_start + 6 and p.projection_id = a.projection_id
      and a.governed and a.projection_status = 'current'
      and p.projection_envelope -> 'applied_exceptions'
        @> jsonb_build_array(jsonb_build_object('type', 'nine_forty_five_rebalance'))
  ) then
    raise exception using errcode = '55000',
      message = 'Review the active schedule for retired 09:45 facts before applying this correction';
  end if;
end
$preflight$;

do $retire_commands$
declare
  app_command constant regprocedure := 'public.app_apply_schedule_command(text,jsonb)'::regprocedure;
  apply_exception constant regprocedure := 'public.static_weekly_v2_apply_exception(text,date,time,time,uuid,uuid,text,jsonb,bigint,uuid,text,text,uuid)'::regprocedure;
  dated_work constant regprocedure := 'public.static_weekly_approved_dated_effective_work(uuid,date,jsonb)'::regprocedure;
  pending_work constant regprocedure := 'public.static_weekly_pending_effective_work(uuid,date,uuid,date,jsonb)'::regprocedure;
  old_types constant text := $types$'lunch','nine_forty_five_rebalance','event_impact'$types$;
  new_types constant text := $types$'lunch','event_impact'$types$;
  first_branch constant text := $branch$  elsif v_command = 'restroom_rebalance_0945' then$branch$;
  next_branch constant text := $branch$  elsif v_command = 'coverall_assignment_apply' then$branch$;
  old_work_type constant text := $body$  IF e->>'type' NOT IN('event_impact','manager_correction','nine_forty_five_rebalance') THEN CONTINUE;END IF;$body$;
  new_work_type constant text := $body$  IF e->>'type'='nine_forty_five_rebalance' THEN
   RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Retired 09:45 rebalance facts cannot be materialized';END IF;
  IF e->>'type' NOT IN('event_impact','manager_correction') THEN CONTINUE;END IF;$body$;
  target regprocedure;
  expected_hash text;
  definition text;
  replacement text;
  attributes jsonb;
  first_at integer;
  next_at integer;
begin
  for target, expected_hash in values
    (app_command, 'd6e805b51e7ddfc47a22a16e538aaf82b15d49c0804bd1e6587dc916286e3786'),
    (apply_exception, 'c7c1da8ae50ab264acd27fee2a88f651e9b19de11e96f22213af8552d4111bb1'),
    (dated_work, 'd275e6e6bfa7de98679a168b5da859c09c610bffe5eabd1f045bc542deb300f2'),
    (pending_work, 'cb078339e0610bf3cfe6816bc783f7753ff3c2c838f30b32f1fe6896aa6cad15')
  loop
    select pg_get_functiondef(p.oid), to_jsonb(p) - 'prosrc' into strict definition, attributes
    from pg_proc p where p.oid = target;
    if encode(sha256(convert_to(definition, 'UTF8')), 'hex') is distinct from expected_hash then
      raise exception 'Exact 09:45 command or work predecessor differs for %', target;
    end if;
    if target = app_command then
      first_at := strpos(definition, first_branch);
      next_at := strpos(definition, next_branch);
      replacement := replace(
        overlay(definition placing '' from first_at for next_at - first_at),
        E'  v_assignment public.daily_schedule_assignments%rowtype;\n', ''
      );
    elsif target = apply_exception then
      -- The original-command receipt lookup is before the accepted-type check.
      replacement := replace(definition, old_types, new_types);
    else
      replacement := replace(replace(definition, old_work_type, new_work_type),
        $types$IN('manager_correction','nine_forty_five_rebalance')$types$, $types$='manager_correction'$types$);
    end if;
    if replacement = definition then
      raise exception '09:45 command or work retirement changed no SQL for %', target;
    end if;
    execute replacement;
    if (select to_jsonb(p) - 'prosrc' from pg_proc p where p.oid = target) is distinct from attributes then
      raise exception '09:45 command or work retirement changed function attributes for %', target;
    end if;
  end loop;
end
$retire_commands$;

-- Add write-time checks without a table scan or revalidation of originals.
alter table public.weekly_schedule_exception_commands
  add constraint weekly_schedule_exception_no_retired_rebalance
  check (exception_type <> 'nine_forty_five_rebalance') not valid;

alter table public.weekly_schedule_compiled_projections
  add constraint weekly_schedule_projection_no_retired_rebalance
  check (not (projection_envelope -> 'applied_exceptions'
    @> jsonb_build_array(jsonb_build_object('type', 'nine_forty_five_rebalance')))) not valid;

do $native_preflight$
declare
  entry record;
begin
  for entry in select * from (values
    ('public.custodial_native_schedule_source_requests_at(timestamptz)'::regprocedure,
     '9cd3c6ef14c52677c7c7ab55766cf28287b42c84a5f02828a76363b99b09faf2'),
    ('public.custodial_native_schedule_window_source_at(uuid,uuid,uuid,timestamptz)'::regprocedure,
     '9d3b83d1963b0a3301b2fda7e31b3fe1ee11c69acb9b8372eb71a5b243c5c6f4')
  ) as target(identity, digest)
  loop
    if encode(sha256(convert_to(pg_get_functiondef(entry.identity), 'UTF8')), 'hex')
       is distinct from entry.digest then
      raise exception 'Exact retired native 09:45 source predecessor differs for %', entry.identity;
    end if;
  end loop;
end
$native_preflight$;

-- The existing wrapper and clients already understand an empty, noncurrent
-- source. Keep native departure, lunch and dated notifications on their own paths.
create or replace function public.custodial_native_schedule_source_requests_at(p_at timestamptz)
returns jsonb
language plpgsql
stable security definer
set search_path to 'pg_catalog', 'public', 'extensions'
as $function$
begin
  if p_at is null or not isfinite(p_at) then
    raise exception 'finite source discovery time required' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'schema', 'custodial.native-schedule-source-requests.v1',
    'status', 'SOURCE_NOT_CURRENT', 'service_date', public.sch_service_date(p_at),
    'timezone', 'America/Chicago', 'authority', null, 'requests', '[]'::jsonb,
    'dispatch_authorized', false, 'delivery_admitted', false,
    'clock_effect_authority', null, 'retention_authority', null
  );
end
$function$;

-- Old reservation, job, finalization and dispatch retry paths consult this
-- predicate before taking new effects. Original receipt reads remain available.
create or replace function public.custodial_native_schedule_window_source_at(
  p_source_key uuid, p_employee_id uuid, p_generation_id uuid, p_at timestamptz
)
returns jsonb
language plpgsql
stable security definer
set search_path to 'pg_catalog', 'public', 'extensions'
as $function$
begin
  if p_source_key is null or p_employee_id is null or p_generation_id is null
     or p_at is null or not isfinite(p_at) then
    raise exception 'exact native SCHEDULE source and server time required' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'schema', 'custodial.native-schedule-server-window-source.v1',
    'status', 'SOURCE_STALE', 'window', null,
    'dispatch_authorized', false, 'delivery_admitted', false,
    'clock_effect_authority', null, 'retention_authority', null
  );
end
$function$;

commit;
