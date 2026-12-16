-- Review only. Five existing validation routines after the accepted-seven
-- and composed dated staffing corrections. No new routine, grant or table.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $midpoint_change$
DECLARE
 entry record; active text; updated text;
 anchor constant text:=$point$ select coalesce(jsonb_agg(r order by (r->>'dayOfWeek')::integer,r->>'slotId' collate "C"),'[]') into expected from jsonb_array_elements(expected_availability) r;$point$;
 logic constant text:=$logic$ -- Derive adjustment times only from the accepted seven-person week, the
 -- effective absences and any verified retained pair. Leave authority,
 -- scoring, named relief, on-call restrictions and actual shift checks intact.
 if policy->>'manualDataDigest'='fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58' then
  <<midpoint_lunch>>
  declare
   change jsonb; replaced text; crew text[]; original integer[]; starts integer[]; ends integer[];
   trial integer[]; width integer; gap_count integer; local_day text; chosen boolean; reserve text;
  begin
   for change in select value from jsonb_array_elements(a->'datedDayBases') loop
    local_day:=change->>'serviceDate';
    replaced:=case when change->>'kind'='COVERALL' then change#>>'{overlay,replacedPersonId}' end;
    -- For the third absence, reconstruct the two-absence day first. The
    -- original retained-day checks separately bind the seat and its lunch.
    select array_agg(slot_key order by position_no),array_agg(old_start order by position_no),
           array_agg(shift_start order by position_no),array_agg(shift_end order by position_no),
           count(*) filter (where off_duty),max(slot_key) filter (where is_tammy)
     into crew,original,starts,ends,gap_count,reserve
    from (
     select case when not unavailable then av->>'slotId' end slot_key,position_no,member->>'name'='Tammy Miller' is_tammy,
      (extract(epoch from (av#>>'{lunch,start}')::time)/60)::int old_start,
      (extract(epoch from (av#>>'{shift,start}')::time)/60)::int shift_start,
      (extract(epoch from (av#>>'{shift,end}')::time)/60)::int shift_end,unavailable off_duty
     from jsonb_array_elements(expected_availability) av
     join jsonb_array_elements(policy->'days') cal on cal->'weekday'=av->'dayOfWeek'
     cross join lateral jsonb_array_elements(cal->'employees') with ordinality emp(member,position_no)
     cross join lateral (select av->>'status'='absent' and (av->>'incumbentPersonId') is distinct from replaced as unavailable) flag
     where av->>'serviceDate'=local_day and av->>'status' in ('working','absent')
      and av->>'incumbentPersonId' is not null and member->'name'=av->'incumbentName'
      and member->'shift'=av->'shift' and member->'lunch'=av->'lunch'
    ) original_day;
    select array_agg(crew[j] order by j),array_agg(original[j] order by j),
           array_agg(starts[j] order by j),array_agg(ends[j] order by j)
     into crew,original,starts,ends
     from generate_subscripts(crew,1) j where crew[j] is not null;
    width:=cardinality(crew);
    if width is null or width not between 2 and 5 or gap_count not between 1 and 2 then continue; end if;
    -- Prefer complete coverage with Tammy kept in reserve. Within each
    -- pass minimize moved lunches, then minutes, then use accepted week order.
    <<relief_priority>>
    for attempt in (case when reserve is not null and width>2 then 1 else 2 end)..2 loop
     for trial in
      with recursive possibilities(times,rank_order,moves,minutes_moved) as (
       select array[]::int[],array[]::int[],0,0
       union all
       select times||slot_start,rank_order||preference,moves+(slot_start<>original[pos])::int,
              minutes_moved+abs(slot_start-original[pos])
       from possibilities
       cross join lateral (select cardinality(times)+1 as pos) step
       cross join (values (1,30),(2,60),(3,0)) as offsets(preference,delta)
       cross join lateral (select (starts[pos]+ends[pos])/2-delta as slot_start) proposed
       where pos<=width and slot_start>=starts[pos] and slot_start+60<=ends[pos]
      ), candidates as (
       select original as times,array[]::int[] as rank_order,0 as moves,0 as minutes_moved
       union all select * from possibilities where cardinality(times)=width and moves>0
      )
      select times from candidates order by moves,minutes_moved,rank_order
     loop
      -- Every recipient needs one different colleague for all 60 minutes.
      -- The same helper may handle two lunches only when they do not overlap.
      with recursive matching(helpers) as (
       select array[]::int[]
       union all
       select helpers||helper from matching
       cross join lateral (select cardinality(helpers)+1 as pos) step
       cross join generate_series(1,width) helper
       where pos<=width and (attempt=2 or crew[helper]<>reserve) and helper<>pos and starts[helper]<=trial[pos] and ends[helper]>=trial[pos]+60
        and abs(trial[pos]-trial[helper])>=60
        and not exists(select from generate_subscripts(helpers,1) prior_index
         where helpers[prior_index]=helper and abs(trial[pos]-trial[prior_index])<60)
      ) select exists(select from matching where cardinality(helpers)=width) into chosen;
      if not chosen then continue; end if;
      if trial is distinct from original then
       select jsonb_agg(case when av->>'serviceDate'=local_day and av->>'status'='working'
         and pos is not null and trial[pos]<>original[pos]
        then jsonb_set(av,'{lunch}',jsonb_build_object(
          'start',to_char(time '00:00'+trial[pos]*interval '1 min','HH24:MI'),
          'end',to_char(time '00:00'+(trial[pos]+60)*interval '1 min','HH24:MI')),false)
        else av end order by seq)
       into expected_availability
       from jsonb_array_elements(expected_availability) with ordinality v(av,seq)
       cross join lateral (select array_position(crew,av->>'slotId') as pos) target;
      end if;
      exit relief_priority;
     end loop;
    end loop relief_priority;
   end loop;
  end midpoint_lunch;
 end if;
$logic$;
BEGIN
 FOR entry IN SELECT * FROM (VALUES
  ('public.static_weekly_manual_assert_native_projection(uuid,uuid,jsonb)','b1e88173b35ddbb1b8d7be3d3f620666bef65c0825c55f65074e61694f99f0ec','07db3490ebc678212abbb532f983b619c223d9d08e329a28bcc6bb0011d9124d'),
  ('public.static_weekly_manual_assert_recurring_projection(uuid,uuid,jsonb,jsonb)','ed72efbee9a59b32b0784b3fd9f2b36afb849ec5399d6faffcdec5bf81a30475','3a68eaa2804a12bf7d0d37f7446fc21a6b48c29ecf8fe557c07a1c8608baf72b'),
  ('public.static_weekly_manual_assert_initial_employment_projection(uuid,uuid,jsonb,jsonb)','878464d54010d02a69bdbe371d4e38c3273fd930768eb3b7eaf42bf95120e36b','2842e1677947de5e238b347b8033cc2b553567bd9b761a88c193fc8556dbc4b4'),
  ('public.static_weekly_coverall_assert_native_projection(uuid,uuid,jsonb)','b4527fc454229d63311147dbaa620e12a53e9aeb339e0f73af41bc4159d64eda','ce555862174766f6810d2d3c8f5dad28761ca640312639462268648780139150'),
  ('custodial_coverall.assert_dated_staffing_baseline(uuid,uuid,jsonb,jsonb)','8044972746f6d9616a137f733f4dc4a5db8f1d6edb55a91b7157f82c8440af0c','401bef76f8e48d8b974fdad8f5cdf62af5e24c714962287cae55565a10eea6df')
 ) as required(signature,preimage,postimage) LOOP
  active:=pg_get_functiondef(entry.signature::regprocedure);
  IF public.static_weekly_digest_text(active) IS DISTINCT FROM entry.preimage
   THEN RAISE EXCEPTION 'Dated lunch validator input differs for %',entry.signature; END IF;
  updated:=replace(active,logic||anchor,anchor);
  IF public.static_weekly_digest_text(updated) IS DISTINCT FROM entry.postimage
   THEN RAISE EXCEPTION 'Dated lunch validator edit differs for %',entry.signature; END IF;
  EXECUTE updated;
  IF public.static_weekly_digest_text(pg_get_functiondef(entry.signature::regprocedure)) IS DISTINCT FROM entry.postimage
   THEN RAISE EXCEPTION 'Dated lunch validator readback differs for %',entry.signature; END IF;
 END LOOP;
END $midpoint_change$;
COMMIT;
