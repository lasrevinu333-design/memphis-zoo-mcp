-- Standalone Viewer aggregate correction. Independent of the scheduling and foundation plans.
-- Replace only the exact verified definition and preserve the existing owner and permissions.
begin;
set local lock_timeout='3s';
set local statement_timeout='15s';
do $viewer$
declare
 target constant regprocedure:='public.public_viewer_dashboard_snapshot()'::regprocedure;
 prior_owner oid;
 prior_acl aclitem[];
 candidate constant text:=$ddl$CREATE OR REPLACE FUNCTION public.public_viewer_dashboard_snapshot()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
with health as(select * from public.v_admin_health_snapshot order by snapshot_at desc limit 1),
status_counts as(select count(*) filter(where status_code='okay') okay_locations,count(*) filter(where status_code='overdue') overdue_locations,count(*) filter(where status_code='due_soon') due_soon_locations,count(*) filter(where open_session_status is not null) in_progress_locations,count(*) total_locations from public.v_location_dashboard_status),
upcoming as(select count(*) upcoming_event_count from public.events_app_events where status='SCHEDULED' and coalesce(end_date,event_date)>=public.sch_service_date(now()) and event_date<=public.sch_service_date(now())+30)
select jsonb_build_object('operational_date',public.sch_service_date(now()),'generated_at',now(),'locations_total',coalesce(s.total_locations,h.active_locations,0),'locations_current',coalesce(s.okay_locations,0),'locations_due_soon',coalesce(s.due_soon_locations,0),'locations_overdue',coalesce(s.overdue_locations,0),'locations_in_progress',coalesce(s.in_progress_locations,0),'cleanings_completed_today',coalesce(h.closed_sessions_today,0),'upcoming_event_count_30d',coalesce(u.upcoming_event_count,0),'status',case when coalesce(s.overdue_locations,0)>0 then 'attention' else 'current' end) from health h cross join status_counts s cross join upcoming u;
$function$
$ddl$;
begin
 select proowner,proacl into strict prior_owner,prior_acl from pg_proc where oid=target;
 if encode(sha256(convert_to(pg_get_functiondef(target),'UTF8')),'hex')<>'c0a39a993492c98c2d59477ee7d2eaaeab899ec7bb8b0ab59a1fe37427d9f046'
    or encode(sha256(convert_to(candidate,'UTF8')),'hex')<>'524f3c8e7272fa8eff809e907f37800fc4012f3df756c6481214abec6560d19d'
 then raise exception 'Viewer snapshot definition differs from the reviewed source'; end if;
 execute candidate;
 if pg_get_functiondef(target) is distinct from candidate
    or not exists(select 1 from pg_proc where oid=target and proowner=prior_owner and proacl is not distinct from prior_acl)
 then raise exception 'Viewer definition, owner or permissions changed unexpectedly'; end if;
end
$viewer$;
commit;
