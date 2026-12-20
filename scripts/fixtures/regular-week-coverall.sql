SAVEPOINT third;
DO $test$
DECLARE d date;person uuid;first_day date:=(fixture_continuation()->>'frameStart')::date;
BEGIN
 SELECT start_date INTO STRICT d FROM public.static_weekly_staffing_commands WHERE operation_id=fixture_id(934);
 SELECT (r->>'owner_person_id')::uuid INTO STRICT person FROM public.weekly_schedule_compiled_projections q
  CROSS JOIN LATERAL jsonb_array_elements(q.projection_envelope->'assignments') r
 WHERE q.projection_envelope#>>'{authority,operationId}'=fixture_id(934)::text AND q.week_start=first_day
  AND r->>'status'='assigned' AND r->>'service_date'=d::text
 GROUP BY 1 ORDER BY count(*) DESC,1 LIMIT 1;
 PERFORM pg_temp.stage_fixture(fixture_id(936),person,d,d,NULL,fixture_id(1),
   (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton));
END $test$;
UPDATE public.ops_manager_trusted_devices SET max_access_level='full_access'
 WHERE credential_id=fixture_id(200) AND manager_id=fixture_id(1);
INSERT INTO public.static_weekly_contractor_capacity_registrations(capacity_slot_id,capacity_code,source_id,slot_snapshot,source_digest,slot_digest)
 SELECT (z->>'id')::uuid,z->>'label',s.source_id,z,public.static_weekly_digest_jsonb(s.canonical_source),public.static_weekly_digest_jsonb(z)
 FROM public.static_weekly_authority_source_documents s CROSS JOIN LATERAL jsonb_array_elements(s.canonical_source->'slots') z
 WHERE s.source_id=fixture_id(5) AND z->>'kind'='CONTRACTOR_CAPACITY';
-- Test the supplementary request without changing the saved two-absence
-- approval. Each failed subtransaction must release its original actor.
CREATE FUNCTION pg_temp.refuse_choice(body jsonb) RETURNS void LANGUAGE plpgsql AS $refuse$
DECLARE altered jsonb;item jsonb;refused boolean;
BEGIN
 FOR item IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
   jsonb_build_object('retainedProjectionId',fixture_id(930)),
   jsonb_build_object('retainedPlanDigest',repeat('a',64)),
   jsonb_build_object('actualHoursConfirmed',false),
   jsonb_build_object('lunchCovererSlotId',fixture_id(930)),
   jsonb_build_object('lunch',jsonb_build_object('start','04:00','end','05:00')),
   jsonb_build_object('capacityId',fixture_id(930)))) LOOP
  altered:=jsonb_set(body-'choiceDigest','{days,0}',(body#>'{days,0}')||item);
  altered:=altered||jsonb_build_object('choiceDigest',public.static_weekly_digest_jsonb(altered));
  refused:=false;
  BEGIN
   SET LOCAL ROLE static_weekly_control_plane;
   PERFORM public.static_weekly_prepare_coverall_choice(altered,fixture_id(200),'fixture-200','full_access');
   RESET ROLE;
  EXCEPTION WHEN raise_exception OR no_data_found OR check_violation THEN refused:=true;END;
  ASSERT refused;
  ASSERT NOT EXISTS(SELECT FROM custodial_coverall.choices WHERE operation_id=fixture_id(936));
  ASSERT NOT EXISTS(SELECT FROM custodial_coverall.request_actors WHERE operation_id=fixture_id(936));
 END LOOP;
 BEGIN
  SET LOCAL ROLE static_weekly_control_plane;
  PERFORM public.static_weekly_read_coverall_manager_basis(fixture_id(1),fixture_id(936),fixture_id(210),'fixture-210','full_access');
  RAISE EXCEPTION 'Another manager credential accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $refuse$;
