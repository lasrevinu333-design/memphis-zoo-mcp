-- Additional relations for the per-employee reader in the isolated synthetic fixture.
alter table weekly_schedule_compiled_projections add column exception_set_digest text
 default public.static_weekly_digest_jsonb('[]'::jsonb);
create view public.weekly_schedule_publications as select publication_id,version_id from weekly_schedule_compiled_projections;
create view public.weekly_schedule_command_receipts as
 select 'materialize_projection'::text command_type,1::integer command_id,
   jsonb_build_object('revision',10,'data',jsonb_build_object('projection_id',projection_id)) response_json
 from weekly_schedule_compiled_projections;
create function public.static_weekly_projection_window_start(date) returns date language sql stable as
 $$select week_start from weekly_schedule_compiled_projections where $1 between week_start and week_end$$;
create function public.static_weekly_effective_version(date) returns uuid language sql stable as
 $$select version_id from weekly_schedule_compiled_projections where $1 between week_start and week_end$$;
create function public.static_weekly_accepted_exception_set(uuid,date) returns jsonb language sql stable as $$select '[]'::jsonb$$;
create table public.weekly_schedule_occurrences(
 occurrence_id uuid default gen_random_uuid(), projection_id uuid,service_date date,owner_person_id_snapshot uuid,
 state text,location_id uuid,work_id text,coverage_start time,coverage_end time,location_name_snapshot text,
 location_code_snapshot text,authority_facts_json jsonb);
-- EMPLOYEE_READER

revoke all on function public.static_weekly_v5_read_employee_day_single_location_base(date,uuid,timestamptz) from public;
create function public.sample_employee_day(d date, person integer) returns jsonb language sql stable
as $$select public.static_weekly_v5_read_employee_day_single_location_base(d,sample_id(person),
      (d+time '10:00') at time zone 'America/Chicago')$$;

-- Seed actual duties, including one for the returning employee on Tuesday.
insert into weekly_schedule_occurrences(projection_id,service_date,owner_person_id_snapshot,state,work_id,
  coverage_start,coverage_end,location_name_snapshot,location_code_snapshot,authority_facts_json)
 select sample_id(3),d,sample_id(n),'created','fixture','09:00','11:00','Area','AREA','{}'::jsonb
 from (values(date '2027-01-04',7),(date '2027-01-05',6)) shifts(d,n);
do $previous$
begin
  assert sample_employee_day('2027-01-04',6)#>>'{shift,active}'='true';
  assert sample_employee_day('2027-01-04',6)->>'phase'='schedule_missing';
end $previous$;

-- PERSONAL_READER

do $personal$
declare
  day jsonb;
begin
  day:=sample_employee_day('2027-01-04',6);
  assert day->>'phase'='off_day' and day->>'schedule_status'='off';
  assert day->'shift'='null'::jsonb and day->'all_items'='[]'::jsonb and day->'current_items'='[]'::jsonb;
  assert day->>'projection_id'=sample_id(3)::text and day->>'employee_id'=sample_id(6)::text;
  day:=sample_employee_day('2027-01-04',7);
  assert day->>'phase'='assigned_areas' and jsonb_array_length(day->'current_items')=1;
  assert day#>>'{shift,shift_start}'='07:00' and day#>>'{shift,shift_end}'='16:00';
  assert day#>>'{shift,active}'='true' and day#>>'{all_items,0,group_code}'='AREA';
  day:=sample_employee_day('2027-01-05',6);
  assert day->>'phase'='assigned_areas' and jsonb_array_length(day->'all_items')=1;
  assert day#>>'{shift,active}'='true';
  assert sample_employee_day('2027-01-05',7)->>'phase'='schedule_missing';
  assert sample_employee_day('2027-01-06',6)->>'phase'='off_day';

  update test_authority set status='stale_staffing_change';
  begin
    perform sample_employee_day('2027-01-04',6);
    raise exception 'Stale scheduled day returned';
  exception when sqlstate '55000' then null;
  end;
  begin
    perform sample_employee_day('2027-01-06',6);
    raise exception 'Missing off-day authority returned as a day off';
  exception when sqlstate '55000' then null;
  end;
  update test_authority set status='current';
  begin
    update weekly_schedule_occurrences set owner_person_id_snapshot=sample_id(6) where service_date='2027-01-04';
    perform sample_employee_day('2027-01-04',6);
    raise exception 'Absent worker received a duty';
  exception when sqlstate '55000' then null;
  end;
  begin
    update weekly_schedule_compiled_projections set projection_envelope=projection_envelope-'authority_digest';
    perform sample_employee_day('2027-01-04',7);
    raise exception 'Unverified shift was returned';
  exception when sqlstate '55000' then null;
  end;
end $personal$;
