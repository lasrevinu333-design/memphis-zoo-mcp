-- Extend the existing control-plane read only. CREATE OR REPLACE preserves the existing grants.
-- No changes to the employee views, assignments, or notification/scan state.
-- Refuse a missing or changed predecessor instead of creating a new entry point.
do $predecessor$
begin
 if not exists(select from pg_catalog.pg_proc
   where oid='public.static_weekly_manual_projection_view_basis(uuid,uuid)'::regprocedure
     and proowner='postgres'::regrole and prosecdef and prorettype='jsonb'::regtype
     and proconfig=ARRAY['search_path=pg_catalog, public']
     and has_function_privilege('static_weekly_control_plane',oid,'execute')
     and not exists (select from aclexplode(coalesce(proacl,acldefault('f',proowner))) perm
       where perm.grantee not in (proowner,'static_weekly_control_plane'::regrole)
          or (perm.grantee<>proowner and perm.is_grantable))
     and encode(sha256(convert_to(prosrc,'UTF8')),'hex')='740f2274fda544574ec0a6aec3c88e6ad0bcad28db27a6a5fad5da88fce6ee9b') then
  raise exception 'Recheck the current manual manager projection reader before extending it';
 end if;
end
$predecessor$;
create or replace function public.static_weekly_manual_projection_view_basis(p_manager uuid,p_projection uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $fn$
declare p public.weekly_schedule_compiled_projections%rowtype;current_state record;reminders jsonb:='[]'::jsonb;verified_dates jsonb:='[]'::jsonb;
begin
 perform public.static_weekly_v3_assert_control_plane();perform public.static_weekly_v3_manager_actor(p_manager);
 perform pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 select * into strict p from public.weekly_schedule_compiled_projections where projection_id=p_projection;
 select * into current_state from public.static_weekly_v6_schedule_authority_state(p.week_start);
 if current_state.projection_status is distinct from 'current' or current_state.projection_id is distinct from p.projection_id
  or p.compiler_version is distinct from 'approved-manual-period-v1'
  or p.projection_envelope#>>'{adapter,schema}' is distinct from 'custodial.approved-manual-period-database-adapter.v1'
 then raise exception using errcode='40001',message='Exact current manual dated projection required for manager display';end if;
 -- Use the same materialized, revision-bound views used by My Schedule.
 -- A device reconnect may create several intents for a single employee view.
 if p.week_start>=date '2026-12-28' then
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
    and item->>'weekly_work_id' in ('TETON/GRIZZLY_UNDERWATER_VIEWING/'||p.week_start::text,
       'HOSPITAL_RESTROOMS/'||p.week_start::text)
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
