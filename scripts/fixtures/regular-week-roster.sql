-- Two synthetic dated shifts and an unchanged day in an empty, temporary PG17 database.
begin;
set local plpgsql.check_asserts=on;
create table public.weekly_roster_slots(slot_id uuid primary key,slot_code text,slot_label text);
create table public.employees(id uuid primary key,display_name text,employee_code text,active boolean);
create table public.v_weekly_roster_slot_incumbency_ranges(
 slot_id uuid,person_id uuid,person_name_snapshot text,effective_start date,effective_end date,incumbency_id bigint);
create table public.weekly_roster_slot_staffing_states(
 slot_id uuid,staffing_state text,effective_start date,authority_revision bigint);
create table public.weekly_schedule_slot_availability(
 slot_id uuid,version_id uuid,day_of_week integer,shift_start time,shift_end time,lunch_start time,lunch_end time,
 availability_state text,primary key(slot_id,version_id,day_of_week));
create table public.weekly_schedule_compiled_projections(
 version_id uuid,publication_id uuid,projection_id uuid,week_start date,week_end date,compiler_version text,projection_envelope jsonb);
create table public.daily_work_roster(employee_id uuid,service_date date,active boolean,source_type text,notes text,shift_start time,shift_end time);
create table test_authority(status text,governed boolean,version_id uuid,publication_id uuid,projection_id uuid);
create function public.static_weekly_v6_schedule_authority_state(date)
returns table(projection_status text,governed boolean,version_id uuid,publication_id uuid,projection_id uuid)
language sql stable as $$select * from test_authority$$;
create function public.static_weekly_digest_text(text) returns text language sql immutable strict
as $$select encode(sha256(convert_to($1,'UTF8')),'hex')$$;
create function public.static_weekly_digest_jsonb(jsonb) returns text language sql stable strict
as $$select public.static_weekly_digest_text($1::text)$$;

-- SCHEDULER_READER
revoke all on function public.static_weekly_v6_read_roster_dated_base(date) from public;
create function sample_id(i integer) returns uuid language sql immutable
as $$select ('20000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid$$;
insert into test_authority values('current',true,sample_id(1),sample_id(2),sample_id(3));
insert into weekly_roster_slots select sample_id(n),'TEST','Position '||n from generate_series(4,5) n;
insert into employees select sample_id(n+2),'Worker '||n,'TEST',true from generate_series(4,5) n;
insert into v_weekly_roster_slot_incumbency_ranges
 select sample_id(n),sample_id(n+2),'Worker '||n,'2027-01-01',null,n from generate_series(4,5) n;
insert into weekly_schedule_slot_availability
 select slot_id,sample_id(1),weekday,'07:00','16:00','11:00','12:00','working'
 from weekly_roster_slots cross join generate_series(1,2) weekday;

-- On Monday one employee is absent and the other's lunch moves. Tuesday is unchanged.
with issued as (
 select jsonb_agg(jsonb_build_object(
    'slotId',sample_id(n),'incumbentPersonId',sample_id(n+2),'serviceDate',date '2027-01-03'+d,
    'dayOfWeek',d,'status',case when n=4 and d=1 then 'absent' else 'working' end,
    'shift',jsonb_build_object('start','07:00','end','16:00'),
    'lunch',case when n=5 and d=1 then jsonb_build_object('start','12:30','end','13:30')
                 else jsonb_build_object('start','11:00','end','12:00') end) order by d,n) items
 from generate_series(4,5) n cross join generate_series(1,2) d
), src as (
 select jsonb_build_object('schema','custodial.regular-week-dated-authority.v1','effectiveDate','2027-01-04',
  'versionId',sample_id(1),'publicationId',sample_id(2),'projectionAvailability',items,
  'compilerInput',jsonb_build_object('version',jsonb_build_object('id',sample_id(1),'publicationId',sample_id(2)))) a
 from issued
)
insert into weekly_schedule_compiled_projections
 select sample_id(1),sample_id(2),sample_id(3),'2027-01-04','2027-01-10','regular-week-v1',
 jsonb_build_object('compiler_version','regular-week-v1','week_start','2027-01-04','week_end','2027-01-10',
  'service_date','2027-01-04','adapter','{"version":"regular-week-v1","schema":"custodial.regular-week-dated-adapter.v1"}'::jsonb,
  'authority',a,'authority_digest',public.static_weekly_digest_jsonb(a)) from src;

create view monday as select * from public.static_weekly_v6_read_roster_dated_base('2027-01-04');
do $before$
begin
  assert (select count(*)=2 from monday where active and lunch_start='11:00:00');
end $before$;

-- MANAGER_READER
-- PERSON_TEST

do $after$
declare
  env jsonb:=(select projection_envelope from weekly_schedule_compiled_projections);
  a jsonb:=env->'authority';
  items jsonb:=a->'projectionAvailability';
  changed jsonb;
  contractor jsonb;
begin
  assert (select count(*)=2 and count(*) filter(where active)=1 from monday);
  assert (select not active and staffing_state='absent' and notes='Absent' from monday where employee_id=sample_id(6));
  assert (select active and lunch_start='12:30:00' and lunch_end='13:30:00' from monday where employee_id=sample_id(7));
  assert (select count(*)=2 from public.static_weekly_v6_read_roster_dated_base('2027-01-05')
          where active and lunch_start='11:00:00' and shift_start='07:00:00' and shift_end='16:00:00');
  assert not exists (select from public.static_weekly_v6_read_roster_dated_base('2027-01-06'));
  update employees set active=false where id=sample_id(7);
  assert not exists (select from monday where active);
  update employees set active=true;
  update test_authority set status='stale_staffing_change';
  assert not exists (table monday);
  update test_authority set status='current';

  contractor:=(items->1)||jsonb_build_object('ownerKind','CONTRACTOR_CAPACITY','slotId',sample_id(8),
                  'capacityId',sample_id(8),'incumbentPersonId',null);
  changed:=jsonb_set(a,'{projectionAvailability}',items||contractor);
  update weekly_schedule_compiled_projections set projection_envelope=env||jsonb_build_object(
      'authority',changed,'authority_digest',public.static_weekly_digest_jsonb(changed));
  assert (select count(*)=2 and count(*) filter(where active)=1 from monday);

  -- Recalculate the digest to exercise the independent date and person checks.
  for changed in select * from (values
    (a-'projectionAvailability'),(a-'schema'),(a-'publicationId'),
    (jsonb_set(a,'{compilerInput,version,id}',to_jsonb(sample_id(9)))),
    (jsonb_set(a,'{compilerInput,version,publicationId}',to_jsonb(sample_id(9)))),
    (jsonb_set(a,'{projectionAvailability}',items-0)),
    (jsonb_set(a,'{projectionAvailability}',items||(items->0))),
    (jsonb_set(a,'{projectionAvailability}',items||(contractor-'ownerKind'))),
    (jsonb_set(a,'{projectionAvailability,0,incumbentPersonId}',to_jsonb(sample_id(9)))),
    (jsonb_set(a,'{projectionAvailability,0,serviceDate}','"2027-01-11"')),
    (jsonb_set(a,'{projectionAvailability,0,dayOfWeek}','2')),
    (jsonb_set(a,'{projectionAvailability,0,status}','"unknown"')),
    (jsonb_set(a,'{projectionAvailability,1,lunch,start}','"28:00"'))
  ) bad(src) loop
    update weekly_schedule_compiled_projections set projection_envelope=env||jsonb_build_object(
      'authority',changed,'authority_digest',public.static_weekly_digest_jsonb(changed));
    begin
      perform * from monday;
      raise exception 'Invalid roster accepted';
    exception when sqlstate '55000' then null;
    end;
  end loop;
  for changed in select * from (values (env-'adapter'),(env-'authority_digest'),(env-'week_end'),
        (jsonb_set(env,'{authority,projectionAvailability,0,status}','"working"'))) bad(doc) loop
    update weekly_schedule_compiled_projections set projection_envelope=changed;
    begin
      perform * from monday;
      raise exception 'Invalid publication accepted';
    exception when sqlstate '55000' then null;
    end;
  end loop;

  -- Preserve the manual reader and historical daily records under their own authority.
  update weekly_schedule_compiled_projections set compiler_version='approved-manual-period-v1',
    projection_envelope=jsonb_build_object('adapter',
      '{"schema":"custodial.approved-manual-period-database-adapter.v1","version":"approved-manual-period-v1"}'::jsonb,
      'authority',jsonb_build_object('schema','custodial.approved-manual-period-projection-authority.v1',
       'sourcePublicationId',sample_id(2),'sourceVersionId',sample_id(1),'projectionAvailability',items));
  assert (select count(*)=1 from monday where active and lunch_start='12:30:00');
  assert sample_employee_day('2027-01-04',6)->>'phase'='off_day';
  insert into daily_work_roster values(sample_id(6),'2027-01-04',true,'historical',null,'08:00','17:00');
  update test_authority set governed=false,status='legacy_ungoverned';
  assert (select count(*)=1 from monday where active and not governed and shift_start='08:00:00');
end $after$;
rollback;
