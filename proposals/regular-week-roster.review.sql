-- Manager week proposal only. Requires the accepted native reader from Scheduler step 24.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
set local search_path=pg_catalog,public;

do $review$
declare
  reader constant regprocedure := 'public.static_weekly_v6_read_roster_dated_base(date)'::regprocedure;
  original constant text := pg_get_functiondef(reader);
  marker constant text := $anchor$  return query
  select incumbent.person_id,$anchor$;
  attributes jsonb;
  addition constant text := $patch$  -- A published Manager week has its own dated shifts and relief.
  -- Never substitute the recurring shift for a missing or stale dated row.
  if native_availability is null then
    declare
      frame record;
      env jsonb;
      src jsonb;
      dated boolean;
    begin
      select p.compiler_version,p.week_start,p.week_end,p.projection_envelope
        into frame from public.weekly_schedule_compiled_projections p
        where p.projection_id=authority.projection_id and p.version_id=authority.version_id
          and p.publication_id=authority.publication_id and p_service_date between p.week_start and p.week_end;
      if not found then
        raise exception using errcode='55000', message='current roster projection is unavailable';
      end if;
      env:=frame.projection_envelope;
      if frame.compiler_version='regular-week-v1' or env->>'compiler_version'='regular-week-v1'
         or env#>>'{adapter,version}'='regular-week-v1'
         or env#>>'{authority,schema}' in ('custodial.regular-week-authority.v1','custodial.regular-week-dated-authority.v1') then
        src:=env->'authority';
        dated:=src->>'schema'='custodial.regular-week-dated-authority.v1';
        if authority.projection_status is distinct from 'current'
          or frame.compiler_version is distinct from 'regular-week-v1'
          or frame.week_end<>frame.week_start+6
          or env->>'compiler_version' is distinct from frame.compiler_version
          or env->>'service_date' is distinct from frame.week_start::text
          or env->>'week_start' is distinct from frame.week_start::text
          or env->>'week_end' is distinct from frame.week_end::text
          or src->>'effectiveDate' is distinct from frame.week_start::text
          or src#>>'{compilerInput,version,id}' is distinct from authority.version_id::text
          or src#>>'{compilerInput,version,publicationId}' is distinct from authority.publication_id::text
          or (case when dated then
                env->'adapter'='{"schema":"custodial.regular-week-dated-adapter.v1","version":"regular-week-v1"}'::jsonb
                and src->>'versionId'=authority.version_id::text and src->>'publicationId'=authority.publication_id::text
              else src->>'schema'='custodial.regular-week-authority.v1'
                and env->'adapter'='{"schema":"custodial.regular-week-adapter.v1","version":"regular-week-v1"}'::jsonb
              end) is not true
          or jsonb_typeof(src->'projectionAvailability') is distinct from 'array'
          or env->>'authority_digest' is distinct from public.static_weekly_digest_jsonb(src) then
          raise exception using errcode='55000', message='current regular roster authority differs';
        end if;

        -- A CoverAll capacity never becomes an employee, even on a third absence.
        select coalesce(jsonb_agg(item),'[]'::jsonb) into native_availability
          from jsonb_array_elements(src->'projectionAvailability') a(item)
          where (item->>'serviceDate'=p_service_date::text
                 or item->'dayOfWeek'=to_jsonb(extract(dow from p_service_date)::integer))
            and (dated and item->>'ownerKind'='CONTRACTOR_CAPACITY'
                 and item->>'capacityId'=item->>'slotId' and item->'incumbentPersonId'='null'::jsonb) is not true;

        -- Check both directions. No extra, duplicated or missing person can
        -- silently become a working shift or make a published absence disappear.
        if exists (
          with expected as (
            select s.slot_id::text as slot,r.person_id::text as person
            from public.weekly_schedule_slot_availability a
            join public.weekly_roster_slots s on s.slot_id=a.slot_id
            left join public.v_weekly_roster_slot_incumbency_ranges r on r.slot_id=s.slot_id
              and r.effective_start<=p_service_date and (r.effective_end is null or p_service_date<r.effective_end)
            where a.version_id=authority.version_id and a.day_of_week=extract(dow from p_service_date)::integer
          ), issued as (
            select item,item->>'slotId' as slot,item->>'incumbentPersonId' as person,
              count(*) over (partition by item->>'slotId') as slots,
              count(*) over (partition by item->>'incumbentPersonId') as people
            from jsonb_array_elements(native_availability) a(item)
          )
          select from expected e full join issued i using(slot,person)
          where e.person is null or i.person is null or i.slots<>1 or i.people<>1
            or i.item->>'serviceDate' is distinct from p_service_date::text
            or i.item->'dayOfWeek' is distinct from to_jsonb(extract(dow from p_service_date)::integer)
            or i.item ? 'ownerKind'
            or (i.item->>'status'='working' or (dated and i.item->>'status'='absent')) is not true
            or exists (select from (values (i.item#>>'{shift,start}'),(i.item#>>'{shift,end}'),
                                   (i.item#>>'{lunch,start}'),(i.item#>>'{lunch,end}')) t(clock)
                       where (clock ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') is not true)
        ) then
          raise exception using errcode='55000', message='current regular roster does not match its dated staff';
        end if;
      end if;
    end;
  end if;

$patch$;
begin
  if public.static_weekly_digest_text(original) is distinct from
    '771a8d69cb4c7cfdff6dbd8f19c135021720301b8096bf6b642c8ef806422239' then
    raise exception 'Unexpected Scheduler roster reader';
  end if;
  select to_jsonb(p)-'prosrc' into strict attributes from pg_proc p where p.oid=reader;
  execute replace(original,marker,addition||marker);
  if public.static_weekly_digest_text(pg_get_functiondef(reader)) is distinct from
    '6cfc52de5b4ab51c490fffc8f4699f5cb0103df6c5cf0d96f2d4d7980c9d78e9' then
    raise exception 'Unexpected Manager roster reader';
  end if;
  if (select to_jsonb(p)-'prosrc' from pg_proc p where p.oid=reader) is distinct from attributes then
    raise exception 'Roster reader identity or privileges changed';
  end if;
end $review$;
commit;
