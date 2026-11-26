const apiRoutines = [
  'custodial_feedback_create_current_employee',
  'custodial_assign_employee_device_at_epoch',
  'msg_set_memphis_thread_context_for_turn',
];

// The SQL grant check is separate. This read also proves the production
// PostgREST schema cache exposes every new service-role caller.
export async function current429PostgrestReady({url, key, fetchImpl = fetch}) {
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
