-- Non-installed review only after regular-week-lunch. Employee-day and
-- operational routing must read the same accepted helper exactly once.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,public;
DO $review$
DECLARE change record; fn regprocedure; original text; amended text; metadata jsonb; step jsonb;
BEGIN
 IF to_regprocedure('custodial_coverall.assert_regular_week_lunch(uuid,jsonb)') IS NULL
 OR public.static_weekly_digest_text(pg_get_functiondef(
   'public.static_weekly_v5_read_employee_day_single_location_base(date,uuid,timestamptz)'::regprocedure))
   IS DISTINCT FROM '5c2e7295434497c92659ef1e746e7130c685665761d6ef63d320235a65b2fad2'
 THEN RAISE EXCEPTION 'Regular lunch and current employee reader prerequisites required';END IF;
 FOR change IN SELECT * FROM (VALUES
  ('public.static_weekly_v8_read_lunch_segments_dated_base(date)',
   '28e5cc7b22f8e033852289723b3fa2c3774951df2e5fdef79ceeb1778f857018','73a2329be316f68fe0e1aca9bfe3e333e98430a4c85bbb5256edb2f0305026af',
   jsonb_build_array(jsonb_build_array($old$declare authority record;$old$,$new$declare typed_week boolean;authority record;$new$),
    jsonb_build_array($old$ select count(*) into expected_count$old$,$new$ -- The persisted typed document reader already proved the exact projection.
 select p.projection_envelope#>>'{adapter,schema}'='custodial.regular-week-adapter.v1'
 into strict typed_week from public.weekly_schedule_compiled_projections p where p.projection_id=authority.projection_id;
 select count(*) into expected_count$new$),
    jsonb_build_array($old$ o.owner_person_id_snapshot,(r->>'coverer_person_id')::uuid$old$,$new$ case when typed_week then (r->>'normal_owner_person_id')::uuid else o.owner_person_id_snapshot end,(r->>'coverer_person_id')::uuid$new$),
    jsonb_build_array($old$  and o.owner_person_id_snapshot::text is not distinct from r->>'normal_owner_person_id'
  and o.owner_capacity_id::text is not distinct from r->>'normal_owner_capacity_id'
  and o.owner_slot_id::text=r->>'normal_owner_slot_id' and o.state='created'$old$,$new$  and o.state='created' and case when typed_week then
   o.owner_person_id_snapshot::text=r->>'coverer_person_id' and o.owner_slot_id::text=r->>'coverer_slot_id'
   and o.owner_capacity_id is null and r->>'normal_owner_person_id' is not null
   and o.authority_facts_json#>>'{work_snapshot,manualBaseOwnerSlotId}'=r->>'normal_owner_slot_id'
   and o.authority_facts_json#>>'{work_snapshot,coveragePurpose}'='lunch_coverage'
   and o.authority_facts_json#>>'{work_snapshot,workId}'=s->>'workId'
   and o.authority_facts_json#>'{work_snapshot,window}'=s->'window'
   and o.coverage_start=(s#>>'{window,start}')::time and o.coverage_end=(s#>>'{window,end}')::time
   and s->'normalWindow' is null
  else
   o.owner_person_id_snapshot::text is not distinct from r->>'normal_owner_person_id'
   and o.owner_capacity_id::text is not distinct from r->>'normal_owner_capacity_id'
   and o.owner_slot_id::text=r->>'normal_owner_slot_id'
  end$new$))),
  ('public.static_weekly_v5_read_employee_day_dated_base(date,uuid,timestamptz)',
   '38414f6e5c901b0edd5a8debb35f2a72cdff308bba262f715d218dabf1c97252','bb1ff53f4f7b450bb9262513a115e985c62687ca43c0f2e3736e8e7ab4172eba',
   jsonb_build_array(jsonb_build_array($old$  v_current_lunch jsonb;$old$,$new$  v_current_lunch jsonb;v_expected jsonb;v_mapped integer;v_unique integer;v_temporary integer;$new$),
    jsonb_build_array($old$    v_result:=jsonb_set(v_result,'{all_items}',coalesce(v_result->'all_items','[]')||v_lunch_items);
    v_result:=jsonb_set(v_result,'{current_items}',coalesce(v_result->'current_items','[]')||v_current_lunch);
    v_result:=jsonb_set(v_result,'{items}',coalesce(v_result->'items','[]')||v_current_lunch);$old$,$new$    if exists(select from public.weekly_schedule_compiled_projections p
      where p.projection_id=(v_result->>'projection_id')::uuid
      and p.projection_envelope#>>'{adapter,schema}'='custodial.regular-week-adapter.v1') then
      -- Effective assignments already contain these occurrences. Preserve
      -- their order and ordinary fields, overlaying only exact proven relief.
      foreach v_field in array array['items','all_items','current_items'] loop
        v_expected:=case when v_field='all_items' then v_lunch_items else v_current_lunch end;
        select coalesce(jsonb_agg(case when l is null then a else a||l||jsonb_build_object(
          'lunch_interval_schema','custodial.regular-week-lunch-interval.v1') end order by n),'[]'),
          count(l),count(distinct l->>'occurrence_id'),count(*) filter(where a->>'coverage_purpose'='lunch_coverage')
        into v_items,v_mapped,v_unique,v_temporary
        from jsonb_array_elements(v_result->v_field) with ordinality items(a,n)
        left join jsonb_array_elements(v_expected) expected(l) on l->>'occurrence_id'=a->>'occurrence_id'
          and l->>'projection_id'=a->>'projection_id' and l->>'service_date'=a->>'service_date'
          and a->>'coverage_purpose'='lunch_coverage'
          and (l->>'coverage_start')::time=(a->>'coverage_start')::time
          and (l->>'coverage_end')::time=(a->>'coverage_end')::time;
        if v_mapped<>jsonb_array_length(v_expected) or v_unique<>v_mapped or v_temporary<>v_mapped
        then raise exception 'Regular-week effective lunch assignment differs' using errcode='55000';end if;
        v_result:=jsonb_set(v_result,array[v_field],v_items);
      end loop;
    else
    v_result:=jsonb_set(v_result,'{all_items}',coalesce(v_result->'all_items','[]')||v_lunch_items);
    v_result:=jsonb_set(v_result,'{current_items}',coalesce(v_result->'current_items','[]')||v_current_lunch);
    v_result:=jsonb_set(v_result,'{items}',coalesce(v_result->'items','[]')||v_current_lunch);
    end if;$new$)))
 ) changes(signature,prior_hash,expected_hash,steps) LOOP
  fn:=change.signature::regprocedure;
  SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT original,metadata
   FROM pg_proc p WHERE p.oid=fn AND p.proowner=current_user::regrole;
  IF public.static_weekly_digest_text(original) IS DISTINCT FROM change.prior_hash
   THEN RAISE EXCEPTION 'Unexpected employee reader %',change.signature;END IF;
  amended:=original;
  FOR step IN SELECT value FROM jsonb_array_elements(change.steps) LOOP
   IF length(amended)-length(replace(amended,step->>0,''))<>length(step->>0)
    THEN RAISE EXCEPTION 'Unexpected substitution %',change.signature;END IF;
   amended:=replace(amended,step->>0,step->>1);
  END LOOP;
  IF public.static_weekly_digest_text(amended) IS DISTINCT FROM change.expected_hash
   THEN RAISE EXCEPTION 'Unexpected reader edit %',change.signature;END IF;
  EXECUTE amended;
  IF pg_get_functiondef(fn) IS DISTINCT FROM amended OR
   (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=fn) IS DISTINCT FROM metadata
   THEN RAISE EXCEPTION 'Reader or permissions changed unexpectedly for %',change.signature;END IF;
 END LOOP;
END $review$;
COMMIT;
