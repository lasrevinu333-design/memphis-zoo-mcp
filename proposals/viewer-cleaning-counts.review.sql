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
with day as (
 select public.operational_day_start(now()) as begins, public.sch_service_date(now()) as service_date
), area as (
 select count(*) as total,
        count(*) filter (where s.status_code='okay') as current_count,
        count(*) filter (where s.status_code='overdue') as overdue,
        count(*) filter (where s.status_code='due_soon') as due_soon,
        count(*) filter (where s.open_session_status='active') as active
 from public.v_location_dashboard_status s
 left join public.locations l on l.id=s.location_id and l.active
 having count(*)=(select count(*) from public.locations where active)
    and count(l.id)=count(*) and count(distinct s.location_id)=count(*)
    and count(s.open_session_uuid)=count(distinct s.open_session_uuid)
    and count(distinct upper(nullif(btrim(s.location_code),'')))=count(*)
    and count(*) filter (where (
         (s.open_session_status is null and s.open_session_uuid is null and s.open_session_started_at is null
          and s.status_code in ('okay','overdue','due_soon','not_cleaned'))
      or (s.open_session_status in ('active','pending_submit')
          and s.status_code in ('in_progress','overdue','due_soon')
          and char_length(s.open_session_uuid::text) between 1 and 200
          and btrim(s.open_session_uuid::text)=s.open_session_uuid::text
          and isfinite(s.open_session_started_at) and s.open_session_started_at<=now())
    ) is not true)=0
), visits as (
 -- One completion response per session. A check can reset a reminder without adding a cleaning.
 select s.id, s.ended_at, c.response_json as response, c.response_json->>'work_result' as result
 from public.sessions s
 left join public.completion_responses c on c.session_id=s.id
 cross join day d
 where s.status='closed' and coalesce(s.ended_at,s.started_at,s.created_at)>=d.begins
), cleaned as (
 select count(*) filter (where result is distinct from 'checked_no_cleaning_needed') as actual
 from visits
 having count(*)=(select closed_sessions_today from public.v_admin_health_snapshot)
    and count(distinct id)=count(*)
    and count(*) filter (where (
      isfinite(ended_at) and ended_at<=now() and jsonb_typeof(response)='object' and
      case when jsonb_typeof(response->'services_performed')='array' then
        case when result='checked_no_cleaning_needed' then response->'services_performed'='[]'::jsonb
             when result='full' then
               jsonb_array_length(response->'services_performed')=1
               and lower(public.custodial_oc24_service_trim(response->'services_performed'->>0))='full cleaning services'
             when result='details' or not (response ? 'work_result') then
               jsonb_array_length(response->'services_performed')>0
               and not exists (
                 select 1 from jsonb_array_elements(response->'services_performed') item
                 where jsonb_typeof(item)<>'string'
                    or public.custodial_oc24_service_trim(item#>>'{}')=''
                    or (result='details' and lower(public.custodial_oc24_service_trim(item#>>'{}'))='full cleaning services')
               )
             else false end
      else false end
    ) is not true)=0
), upcoming as (
 select count(*) as scheduled from public.events_app_events cross join day d
 where status='SCHEDULED' and coalesce(end_date,event_date)>=d.service_date and event_date<=d.service_date+30
)
select jsonb_build_object(
 'operational_date',d.service_date,'generated_at',now(),'locations_total',a.total,
 'locations_current',a.current_count,'locations_due_soon',a.due_soon,'locations_overdue',a.overdue,
 'locations_in_progress',a.active,'cleanings_completed_today',c.actual,
 'upcoming_event_count_30d',u.scheduled,'status',case when a.overdue>0 then 'attention' else 'current' end
)
from day d cross join area a cross join cleaned c cross join upcoming u
where d.service_date is not null and isfinite(d.begins) and d.begins<=now();
$function$
$ddl$;
begin
 select proowner,proacl into strict prior_owner,prior_acl from pg_proc where oid=target;
 if encode(sha256(convert_to(pg_get_functiondef(target),'UTF8')),'hex')<>'524f3c8e7272fa8eff809e907f37800fc4012f3df756c6481214abec6560d19d'
    or encode(sha256(convert_to(candidate,'UTF8')),'hex')<>'c0a39a993492c98c2d59477ee7d2eaaeab899ec7bb8b0ab59a1fe37427d9f046'
 then raise exception 'Viewer snapshot definition differs from the reviewed source'; end if;
 execute candidate;
 if pg_get_functiondef(target) is distinct from candidate
    or not exists(select 1 from pg_proc where oid=target and proowner=prior_owner and proacl is not distinct from prior_acl)
 then raise exception 'Viewer definition, owner or permissions changed unexpectedly'; end if;
end
$viewer$;
commit;
