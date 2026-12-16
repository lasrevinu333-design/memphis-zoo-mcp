-- Review inverse. Keep accepted observations if there are any.
begin;
select pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
do $empty$
begin
  if exists (select from custodial_coverall.absence_alert_observations) then
    raise exception 'Accepted absence observations require preservation before schema withdrawal';
  end if;
end $empty$;
select custodial_coverall.absence_alert_acceptance_hooks(false);
drop function custodial_coverall.absence_alert_acceptance_hooks(boolean);
drop function custodial_coverall.absence_alert_due(date,uuid,timestamp with time zone,bigint);
drop function custodial_coverall.absence_alert_record(uuid,bigint,date,date,jsonb,jsonb);
drop function custodial_coverall.absence_alert_before(date[],date,date);
drop function custodial_coverall.absence_alert_day(date);
drop function custodial_coverall.absence_alert_day_facts(date,jsonb,jsonb,jsonb,jsonb);
drop table custodial_coverall.absence_alert_observations;
commit;
