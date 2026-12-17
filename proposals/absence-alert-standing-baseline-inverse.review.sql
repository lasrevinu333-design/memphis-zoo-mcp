-- Review-only inverse. Restore the exact existing comparator and retire its
-- new private helper. Existing accepted observations remain immutable.
begin;
select pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));

do $guard$
begin
  if public.static_weekly_digest_text(pg_get_functiondef(
      'custodial_coverall.absence_alert_before(date[],date,date)'::regprocedure))
       is distinct from 'a4b3e4e40b4fd5f93a1ca243471b6d299b24eeff4e128af116ece2eafe807315'
    or public.static_weekly_digest_text(pg_get_functiondef(
      'custodial_coverall.absence_alert_standing_day(date)'::regprocedure))
       is distinct from '136fcc1474e062eb72f71b3408d7b10e41a7d1e32432eee31a3aab0a35cb026f'
  then raise exception 'Unexpected standing comparison definition'; end if;
end $guard$;

create or replace function custodial_coverall.absence_alert_before(p_frames date[],p_start date,p_end date)
returns jsonb language sql stable set search_path=pg_catalog,public set datestyle='ISO, YMD' as $fn$
  select coalesce(jsonb_object_agg(d::text,custodial_coverall.absence_alert_day(d)),'{}'::jsonb)
  from (select distinct frame+n d from unnest(p_frames) frame cross join generate_series(0,6) n) days
  where d>=public.sch_service_date(statement_timestamp())
    and (d between p_start and p_end or exists(
      select from custodial_coverall.absence_alert_observations o where o.service_date=d));
$fn$;

drop function custodial_coverall.absence_alert_standing_day(date);
do $guard$
begin
  if public.static_weekly_digest_text(pg_get_functiondef(
      'custodial_coverall.absence_alert_before(date[],date,date)'::regprocedure))
       is distinct from 'ef6dc2830c0ee32a5d136fd1e61a4c5239d1342aa891f3496461e28765f64746'
  then raise exception 'Existing absence comparator did not restore'; end if;
end $guard$;
commit;
