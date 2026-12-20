-- Review only after the separate 24-step Scheduler candidate. Always roll back.
-- The release selector, recovery inventory, privileges and deployed source stay unchanged.
-- Admission requires a new recovery binding for this canary root and separate qualification.
begin;
set local lock_timeout='5s';
set local statement_timeout='15s';
set local search_path=pg_catalog,public;
do $review$
declare
  plan constant regprocedure := 'public.static_weekly_v27_notification_plan_at(date,uuid,uuid,uuid,bigint,uuid,text,timestamp with time zone)'::regprocedure;
  reader constant regprocedure := 'public.static_weekly_v6_read_roster_dated_base(date)'::regprocedure;
  old_query constant text := $old$  select * into roster from public.daily_work_roster r where r.service_date=p_date and r.employee_id=p_employee and r.active=true
   order by r.updated_at desc nulls last,r.created_at desc nulls last limit 1;
$old$;
  new_query constant text := $new$  -- Read the active employee shift from the same governed version as the accepted target.
  if a.service_date is distinct from p_date or a.governed is not true
     or a.version_id is null or a.publication_id is null or a.projection_id is null then
    raise exception 'Current shift authority unavailable' using errcode='40001';
  end if;
  select r.employee_id as id, nullif(r.shift_start,'')::time as shift_start,
         nullif(r.shift_end,'')::time as shift_end, count(*) over () as active_count,
         (r.governed and r.projection_status='current' and r.version_id=a.version_id
          and r.publication_id=a.publication_id and r.projection_id=a.projection_id) is true as matches_publication
    into roster from public.static_weekly_v6_read_roster(p_date) r
   where r.employee_id=p_employee and r.active is true;
  if found and (roster.active_count<>1 or not roster.matches_publication) then
    raise exception 'Current shift ambiguous or superseded' using errcode='40001';
  end if;
$new$;
  before_sha constant text := '7eea43585ef43d9e272a5888bbe7820d62ecb5f4900ce8bcaf16a17cd916b61b';
  after_sha constant text := '79aba4c9c6d05a036f32ba542c73619dacda36aeae58c1d72099dd1b37ed05d7';
  reader_sha constant text := '771a8d69cb4c7cfdff6dbd8f19c135021720301b8096bf6b642c8ef806422239';
  acl_sha constant text := 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f';
  definition text;
  fingerprint text;
begin
  definition:=pg_get_functiondef(plan);
  if encode(sha256(convert_to(definition,'UTF8')),'hex') is distinct from before_sha
     or encode(sha256(convert_to(pg_get_functiondef(reader),'UTF8')),'hex') is distinct from reader_sha then
    raise exception 'The reviewed Scheduler plan or current roster predecessor differs';
  end if;
  select encode(sha256(convert_to(jsonb_build_array(pg_get_userbyid(p.proowner),p.proacl)::text,'UTF8')),'hex')
    into strict fingerprint from pg_proc p where p.oid=plan;
  if fingerprint is distinct from acl_sha then raise exception 'The reviewed plan owner or grants differ';end if;
  definition:=replace(replace(definition,'roster public.daily_work_roster%rowtype;','roster record;'),old_query,new_query);
  if encode(sha256(convert_to(definition,'UTF8')),'hex') is distinct from after_sha then
    raise exception 'The proposed roster replacement differs';
  end if;
  execute definition;
  select encode(sha256(convert_to(jsonb_build_array(pg_get_userbyid(p.proowner),p.proacl)::text,'UTF8')),'hex')
    into strict fingerprint from pg_proc p where p.oid=plan;
  if fingerprint is distinct from acl_sha
     or encode(sha256(convert_to(pg_get_functiondef(plan),'UTF8')),'hex') is distinct from after_sha then
    raise exception 'The reviewed plan definition or privileges changed unexpectedly';
  end if;
end $review$;
rollback;
