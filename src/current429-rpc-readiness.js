const apiRoutines = [
  'custodial_feedback_create_current_employee',
  'custodial_assign_employee_device_at_epoch',
  'msg_set_memphis_thread_context_for_turn',
  'custodial_manager_inspection_v1',
  'custodial_inspection_feedback_job_v1',
  'custodial_named_insights_archive_v1',
];

// Used by the API dependency probe and the database integration test. Bind $1 to the function privilege name in both catalog expressions.
export const inspectionCallerReadinessSql = `(select count(*) = 3 from (values
  ('public.custodial_manager_inspection_v1(uuid,uuid,text,text,text,text,jsonb)', 'service_role'),
  ('public.custodial_leadership_inspection_v1(uuid,uuid,text,text,jsonb)', 'static_weekly_control_plane'),
  ('public.custodial_inspection_feedback_job_v1(uuid,uuid,text)', 'service_role')
) as inspections(signature, caller)
where has_function_privilege(caller, to_regprocedure(signature), $1::text)
  and not exists (
    select 1 from unnest(array['anon', 'authenticated', 'service_role', 'static_weekly_control_plane',
      'custodial_application_reader', 'static_weekly_release_operator']) as other(role_name)
    where role_name <> caller and has_function_privilege(role_name, to_regprocedure(signature), $1::text)
  )
)`;

export const insightsDependencyReadinessSql = `(select
  (select count(*)=2 from (values
    ('public.custodial_named_insights_archive_v1(uuid,text,text,jsonb)','service_role'),
    ('public.custodial_leadership_insights_archive_v1(uuid,uuid,text,text,jsonb)','static_weekly_control_plane')
  ) f(signature,caller) where has_function_privilege(caller,to_regprocedure(signature),$1::text)
    and not exists(select from unnest(array['anon','authenticated','custodial_application_reader','static_weekly_release_operator','service_role','static_weekly_control_plane']) r
      where r<>caller and has_function_privilege(r,to_regprocedure(signature),$1::text)))
  and (select count(*)=2 from unnest(array['public.v_insights_cleaning_session_facts','public.v_insights_cleaning_performance_comparison']) v
    where has_table_privilege('service_role',to_regclass(v),'SELECT') and not exists(
      select from unnest(array['anon','authenticated','custodial_application_reader','static_weekly_release_operator','static_weekly_control_plane']) r
      where has_table_privilege(r,to_regclass(v),'SELECT'))))`;

// Only the authenticated release monitor runs the operational day reader.
// Early on Monday the active service day can still be the preceding Sunday.
export const currentWeekScheduleReadinessSql = `(
  with dates as (
    select date_trunc('week', transaction_timestamp() at time zone 'America/Chicago')::date + offset_days as day
    from generate_series(0, 6) as offsets(offset_days)
    union select public.sch_service_date(transaction_timestamp())
  ), days as materialized (
    select day, public.custodial_memphis_schedule_day(day) as payload from dates
  )
  select count(*) between 7 and 8 and bool_and((
    payload->>'schema' = 'memphis.schedule-day.v1'
    and payload->'service_date' = to_jsonb(day)
    and payload->>'status' = 'current'
    and payload->'governed' = 'true'::jsonb
    and nullif(payload->>'publication_id', '') is not null
    and nullif(payload->>'projection_id', '') is not null
    and case when jsonb_typeof(payload->'rows') = 'array' then jsonb_array_length(payload->'rows') > 0 else false end
  ) is true) from days
)`;

// The SQL grant check is separate. This read also proves the production
// PostgREST schema cache exposes every new service-role caller.
export async function releasePostgrestReady({url, key, fetchImpl = fetch}) {
  try {
    const api = new URL(url);
    if (api.origin !== 'https://rqquvtjdmugpigbndmne.supabase.co' || api.username || api.password || !key) return false;
    const response = await fetchImpl(new URL('/rest/v1/', api), {
      method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(4000),
      headers: {accept:'application/openapi+json', apikey:key, authorization:'Bearer '+key},
    });
    if (!response.ok) return false;
    const {paths} = await response.json();
    return apiRoutines.every(name => !!paths?.['/rpc/'+name]?.post) &&
      ['v_insights_cleaning_session_facts','v_insights_cleaning_performance_comparison'].every(name=>!!paths?.['/'+name]?.get);
  } catch {
    return false;
  }
}
