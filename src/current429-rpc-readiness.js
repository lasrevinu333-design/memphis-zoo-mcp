const apiRoutines = [
  'custodial_feedback_create_current_employee',
  'custodial_assign_employee_device_at_epoch',
  'msg_set_memphis_thread_context_for_turn',
  'custodial_manager_inspection_v1',
  'custodial_inspection_feedback_job_v1',
];

// Used by the API dependency probe and the database integration test. This only reads the catalog.
export const inspectionCallerReadinessSql = `(select count(*) = 3 from (values
  ('public.custodial_manager_inspection_v1(uuid,uuid,text,text,text,text,jsonb)', 'service_role'),
  ('public.custodial_leadership_inspection_v1(uuid,uuid,text,text,jsonb)', 'static_weekly_control_plane'),
  ('public.custodial_inspection_feedback_job_v1(uuid,uuid,text)', 'service_role')
) as inspections(signature, caller)
where has_function_privilege(caller, to_regprocedure(signature), 'EXECUTE')
  and not exists (
    select 1 from unnest(array['anon', 'authenticated', 'service_role', 'static_weekly_control_plane',
      'custodial_application_reader', 'static_weekly_release_operator']) as other(role_name)
    where role_name <> caller and has_function_privilege(role_name, to_regprocedure(signature), 'EXECUTE')
  )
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
    return apiRoutines.every(name => !!paths?.['/rpc/'+name]?.post);
  } catch {
    return false;
  }
}
