-- Local review proposal. Forward overlay for the exact ordered step-20 catalog.
-- Match the current Scheduler lunch options without widening shift, relief or roster authority.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $review135$
DECLARE
 entry record; active text; updated text;
 before_block constant text := $before_block$ -- Derive adjustment times only from the accepted seven-person week, the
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
$before_block$;
 after_block constant text := $after_block$ -- Derive adjustment times only from the accepted seven-person week, the
 -- effective absences and any verified retained pair. Leave authority,
 -- scoring, named relief, on-call restrictions and actual shift checks intact.
 if policy->>'manualDataDigest'='fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58' then
  <<midpoint_lunch>>
  declare
   change jsonb; replaced text; crew text[]; original integer[]; starts integer[]; ends integer[];
   trial integer[]; retained_times integer[]; width integer; gap_count integer; local_day text; chosen boolean; reserve text;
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
    -- Only a matching SQL-owned prior day can request its previous search
    -- result. The legacy search must independently reproduce that exact hour
    -- vector. A current retained plan can still match the current search.
    select array_agg((extract(epoch from (r#>>'{lunch,start}')::time)/60)::int order by j)
      into retained_times
    from jsonb_array_elements(coalesce(basis->'priorDayBases','[]')) prior
    cross join generate_subscripts(crew,1) j
    cross join lateral jsonb_array_elements(prior#>'{input,roster}') r
    where prior->>'serviceDate'=local_day and prior->>'kind'='ABSENCE'
      and (change->>'kind' in ('ABSENCE','COVERALL'))
      and prior->'input'=change->'input' and prior->'plan'=change->'plan'
      and r->>'slotId'=crew[j];
    if cardinality(retained_times) is distinct from width then retained_times:=null; end if;
    <<lunch_search>>
    for search_pass in (case when retained_times is not null then 1 else 2 end)..2 loop
     for attempt in (case when reserve is not null and width>2 then 1 else 2 end)..2 loop
     for trial in
      with recursive possibilities(times,rank_order,moves,minutes_moved,kept_outside) as (
       select array[]::int[],array[]::int[],0,0,false
       union all
       select times||slot_start,rank_order||preference,moves+(slot_start<>original[pos])::int,
              minutes_moved+abs(slot_start-original[pos]),kept_outside or preference=4
       from possibilities
       cross join lateral (select cardinality(times)+1 as pos) step
       cross join lateral (select (starts[pos]+ends[pos])/2 as midpoint) shift_center
       cross join lateral (
        select offsets.preference,midpoint-offsets.delta as slot_start
        from (values (1,30),(2,60),(3,0)) as offsets(preference,delta)
        union all
        -- Outside the shift-midpoint grid, the only legal option is the
        -- employee's unchanged approved appointment from the bound source.
        select 4,original[pos] where search_pass=2
          and original[pos] not in (midpoint-30,midpoint-60,midpoint)
       ) proposed
       where pos<=width and slot_start>=starts[pos] and slot_start+60<=ends[pos]
      ), candidates as (
       select original as times,array[]::int[] as rank_order,0 as moves,0 as minutes_moved,false as kept_outside
       union all select * from possibilities where cardinality(times)=width and moves>0
      )
      select times from candidates order by moves,minutes_moved,kept_outside,rank_order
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
      if search_pass=1 and trial is distinct from retained_times then continue lunch_search; end if;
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
      exit lunch_search;
     end loop;
    end loop;
   end loop lunch_search;
   end loop;
  end midpoint_lunch;
 end if;
$after_block$;
BEGIN
 FOR entry IN SELECT * FROM (VALUES
  ('public.static_weekly_manual_assert_native_projection(uuid,uuid,jsonb)','b1e88173b35ddbb1b8d7be3d3f620666bef65c0825c55f65074e61694f99f0ec','d06320a9367dc588e5411faf49b692a7a2f1cee62312bf509c4c8478447020ab'),
  ('public.static_weekly_manual_assert_recurring_projection(uuid,uuid,jsonb,jsonb)','ed72efbee9a59b32b0784b3fd9f2b36afb849ec5399d6faffcdec5bf81a30475','43407cafaca4b84ff4dfbb628b133c991e166f720880fdadbad064d3f9bdc536'),
  ('public.static_weekly_manual_assert_initial_employment_projection(uuid,uuid,jsonb,jsonb)','878464d54010d02a69bdbe371d4e38c3273fd930768eb3b7eaf42bf95120e36b','3599ae33ddda6c16dc37e5767aff6426fa9f4334c17dee9ca607077e117597cd'),
  ('public.static_weekly_coverall_assert_native_projection(uuid,uuid,jsonb)','b4527fc454229d63311147dbaa620e12a53e9aeb339e0f73af41bc4159d64eda','1aabbac5e286792802f3d01429184e1eca34ab586a6a2c39b349496cb64c4dec'),
  ('custodial_coverall.assert_dated_staffing_baseline(uuid,uuid,jsonb,jsonb)','8044972746f6d9616a137f733f4dc4a5db8f1d6edb55a91b7157f82c8440af0c','0531825e1c07a0846ef2e1b2adb83083ffd7e24aac01fc644570a30e19dc20e9')
 ) AS required(signature,preimage,postimage) LOOP
  active:=pg_get_functiondef(to_regprocedure(entry.signature));
  IF public.static_weekly_digest_text(active) IS DISTINCT FROM entry.preimage
    OR length(active)-length(replace(active,before_block,''))<>length(before_block)
  THEN RAISE EXCEPTION 'Review 135 exact midpoint predecessor required for %',entry.signature; END IF;
  updated:=replace(active,before_block,after_block);
  IF public.static_weekly_digest_text(updated) IS DISTINCT FROM entry.postimage
  THEN RAISE EXCEPTION 'Review 135 midpoint edit differs for %',entry.signature; END IF;
  EXECUTE updated;
  IF public.static_weekly_digest_text(pg_get_functiondef(to_regprocedure(entry.signature))) IS DISTINCT FROM entry.postimage
  THEN RAISE EXCEPTION 'Review 135 midpoint readback differs for %',entry.signature; END IF;
 END LOOP;
END $review135$;
COMMIT;
