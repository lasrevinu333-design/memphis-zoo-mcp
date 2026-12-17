-- REVIEW ONLY. Existing prepared-preview reader. No grant or command change.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
DO $repair$
DECLARE signature regprocedure:='public.static_weekly_v10_read_staffing_command(uuid,uuid)'::regprocedure;
 src text:=pg_get_functiondef(signature);
BEGIN
 IF encode(sha256(convert_to(src,'UTF8')),'hex') IS DISTINCT FROM 'd6a89513c6049b728fc19dbe916dfa2f270c02c03e058684bf6f1492f28db2bb' THEN
  RAISE EXCEPTION 'Unexpected staffing preview predecessor';
 END IF;
 EXECUTE replace(src,$before$   -- Carry only intervals the approved planner explicitly leaves unowned.
   -- The enclosing staged projection digest has already been verified.
   if envelope->>'compiler_version'='approved-manual-period-v1' then
    declare gaps jsonb:=envelope#>'{authority,prearrivalUnowned}';
     parents jsonb:=envelope#>'{authority,compilerInput,version,assignments}';
     gap jsonb; parent jsonb; gap_day date; gap_label text;
     openings jsonb:='[]'::jsonb;
    begin
     if jsonb_typeof(gaps) is distinct from 'array' or jsonb_typeof(parents) is distinct from 'array' then
      raise exception using errcode='23514',message='prepared preview early coverage is unavailable';
     end if;
     if jsonb_array_length(gaps)>1024 then
      raise exception using errcode='54000',message='prepared preview early coverage bound exceeded';
     end if;
     for gap in select item from jsonb_array_elements(gaps) item loop
      if (gap->>'reason'='NO_APPROVED_TEMPORARY_PREARRIVAL_OWNER'
       and jsonb_typeof(gap->'parentWorkId')='string' and jsonb_typeof(gap->'locationCode')='string'
       and gap->>'serviceDate'~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       and gap#>>'{window,start}'~'^([01][0-9]|2[0-3]):[0-5][0-9]$'
       and gap#>>'{window,end}'~'^([01][0-9]|2[0-3]):[0-5][0-9]$'
       and gap#>>'{window,start}'<gap#>>'{window,end}') is not true then
       raise exception using errcode='23514',message='prepared preview early coverage is invalid';
      end if;
      gap_day:=(gap->>'serviceDate')::date;
      if gap_day not between projection.service_date and projection.service_date+6 then
       raise exception using errcode='23514',message='prepared preview early coverage outside period';
      end if;
      select item into strict parent from jsonb_array_elements(parents) item
       where item->>'workId'=gap->>'parentWorkId' and item->>'locationCodeSnapshot'=gap->>'locationCode'
        and item->>'dayOfWeek'=extract(dow from gap_day)::int::text
        and item#>>'{window,start}'=gap#>>'{window,start}'
        and item#>>'{window,end}'>=gap#>>'{window,end}';
      gap_label:=parent->>'locationNameSnapshot';
      if jsonb_typeof(parent->'locationNameSnapshot') is distinct from 'string'
       or length(btrim(gap_label)) not between 1 and 300 or length(gap_label)>300
       or exists(select 1 from jsonb_array_elements(openings) w0 where w0->>'serviceDate'=gap->>'serviceDate'
         and w0->>'area'=gap_label and w0->>'start'<gap#>>'{window,end}' and w0->>'end'>gap#>>'{window,start}')
       or exists(select 1 from jsonb_array_elements(prepared_week->'assignments') a0
         where a0->>'service_date'=gap->>'serviceDate'
          and a0#>>'{work_snapshot,locationCodeSnapshot}'=gap->>'locationCode'
          and a0#>>'{work_snapshot,window,start}'<gap#>>'{window,end}' and a0#>>'{work_snapshot,window,end}'>gap#>>'{window,start}') then
       raise exception using errcode='23514',message='prepared preview early coverage conflict';
      end if;
      openings:=openings||jsonb_build_array(jsonb_build_object(
       'serviceDate',gap->>'serviceDate','area',gap_label,'start',gap#>>'{window,start}','end',gap#>>'{window,end}'));
     end loop;
     prepared_week:=prepared_week||jsonb_build_object('prearrivalUnowned',openings);
    end;
   end if;
   if octet_length(prepared_week::text)>4194304 then$before$,$after$   if octet_length(prepared_week::text)>4194304 then$after$);
 IF encode(sha256(convert_to(pg_get_functiondef(signature),'UTF8')),'hex') IS DISTINCT FROM 'a42058840724610b796b63ae7eeb3a27e1f3248298068cc3cc2f7570ed993f95' THEN
  RAISE EXCEPTION 'Unexpected staffing preview result';
 END IF;
END $repair$;
COMMIT;
