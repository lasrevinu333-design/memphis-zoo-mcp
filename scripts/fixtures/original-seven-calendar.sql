-- Empty device inventory. These are employee assignment records, not
-- claims of delivery. No device operation runs in this database.
CREATE TEMP TABLE synthetic_saved AS SELECT NULL::text AS basis,NULL::jsonb AS receipt WHERE false;
GRANT SELECT,INSERT ON synthetic_saved TO static_weekly_control_plane;
DO $conflicts$
DECLARE c jsonb;d date;
BEGIN
 ASSERT NOT EXISTS(SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','static_weekly_release_operator','custodial_application_reader')
   AND has_function_privilege(oid,'public.static_weekly_issue_initial_calendar(text)','EXECUTE'));
 SET ROLE static_weekly_control_plane;
 c:=public.static_weekly_approved_calendar();
 ASSERT c->>'state'='DUE' AND c->>'pattern'='MANUAL_INITIAL';
 d:=(c->>'frameStart')::date;
 BEGIN
  PERFORM public.static_weekly_issue_initial_calendar(repeat('f',64));
  RAISE EXCEPTION 'Incorrect approval accepted';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 BEGIN
  PERFORM public.static_weekly_issue_calendar(c->>'basisDigest','{}'::jsonb);
  RAISE EXCEPTION 'Initial publication accepted as an edit';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 BEGIN
  IF to_regclass('public.weekly_schedule_exception_commands') IS NULL THEN
   PERFORM set_config('test.exceptions',jsonb_build_array(jsonb_build_object('serviceDate',d+6,'type','absence'))::text,true);
  ELSE
   RESET ROLE;
   PERFORM pg_temp.stage_fixture(fixture_id(911),(SELECT id FROM public.employees ORDER BY id LIMIT 1),d+6,d+6,NULL,fixture_id(1),41);
   SET ROLE static_weekly_control_plane;
  END IF;
  ASSERT public.static_weekly_approved_calendar()->>'reason'='DATED_STAFFING';
  PERFORM public.static_weekly_issue_initial_calendar(c->>'basisDigest');
  RAISE EXCEPTION 'Dated change ignored';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 BEGIN
  PERFORM set_config('test.late',(d+6)::text,true);
  PERFORM public.static_weekly_issue_initial_calendar(c->>'basisDigest');
  RAISE EXCEPTION 'Last date did not interrupt the employee read';
 EXCEPTION WHEN SQLSTATE 'P0100' THEN NULL;END;
 RESET ROLE;
 ASSERT (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton)=41;
 ASSERT NOT EXISTS(SELECT FROM public.weekly_schedule_compiled_projections WHERE week_start>=d);
 ASSERT NOT EXISTS(SELECT FROM custodial_coverall.manual_application_intents WHERE service_date>=d);
 ASSERT NOT EXISTS(SELECT FROM public.weekly_schedule_command_receipts WHERE idempotency_key LIKE 'initial-week-calendar-%');
END $conflicts$;
COMMIT;
SELECT 'PASS stale approval, wrong writer, dated absence and interrupted last-day rollback';

BEGIN;
SET LOCAL ROLE static_weekly_control_plane;
WITH due AS MATERIALIZED (SELECT public.static_weekly_approved_calendar()->>'basisDigest' k)
INSERT INTO synthetic_saved SELECT k,public.static_weekly_issue_initial_calendar(k) FROM due;
COMMIT;
BEGIN;
SET LOCAL ROLE static_weekly_control_plane;
WITH due AS MATERIALIZED (SELECT public.static_weekly_approved_calendar()->>'basisDigest' k)
INSERT INTO synthetic_saved SELECT k,public.static_weekly_issue_initial_calendar(k) FROM due;
COMMIT;

BEGIN;
DO $reopen$
DECLARE
 s record;c jsonb;w jsonb;p public.weekly_schedule_compiled_projections%rowtype;l jsonb;b uuid;r bigint;dt date;
BEGIN
 ASSERT (SELECT count(DISTINCT basis) FROM synthetic_saved)=2;
 SET LOCAL ROLE static_weekly_control_plane;
 c:=public.static_weekly_approved_calendar();
 ASSERT c->>'state'='CURRENT' AND c->>'publishedThrough'='2027-01-12';
 RESET ROLE;
 SELECT operation_id INTO STRICT b FROM custodial_coverall.manual_application_bindings WHERE publication_id=fixture_id(3);
 FOR s IN SELECT * FROM synthetic_saved ORDER BY receipt->>'frameStart' LOOP
  SET LOCAL ROLE static_weekly_control_plane;
  ASSERT public.static_weekly_issue_initial_calendar(s.basis)=s.receipt;
  RESET ROLE;
  ASSERT s.receipt->>'pattern'='MANUAL_INITIAL' AND s.receipt->>'approvedBy'=fixture_id(1)::text
    AND s.receipt->>'executionId'='2601a2c9-6815-479f-95bc-7ce692ad1f45' AND s.receipt->>'basisDigest'=s.basis;
  SELECT * INTO STRICT p FROM public.weekly_schedule_compiled_projections WHERE projection_id=(s.receipt->>'projectionId')::uuid;
  SELECT document_json INTO STRICT l FROM public.weekly_schedule_lunch_documents WHERE projection_id=p.projection_id;
  SELECT value INTO STRICT w FROM jsonb_array_elements(fixture_expected_periods()) WHERE value->>'frameStart'=p.week_start::text;
  r:=(s.receipt->>'authorityRevision')::bigint;
  ASSERT custodial_coverall.manual_recurring_projection_accepted(b,p.projection_id,r);
  ASSERT NOT custodial_coverall.manual_recurring_projection_accepted(b,p.projection_id,r-1);
  ASSERT NOT custodial_coverall.manual_recurring_projection_accepted(b,p.projection_id,r,(s.receipt->>'operationId')::uuid);
  ASSERT p.projection_envelope->'assignments'=w->'assignments'
    AND p.projection_envelope#>'{authority,projectionAvailability}'=w->'projectionAvailability';
  ASSERT l->'loans'=w->'loans' AND l->'responsibilities'=w->'responsibilities'
    AND l->'notification_intents'=w->'notification_intents';
  ASSERT (SELECT count(*) FROM public.weekly_schedule_occurrences WHERE projection_id=p.projection_id)=323;
  ASSERT (SELECT count(*) FROM public.weekly_schedule_projection_assignments WHERE projection_id=p.projection_id)=323;
  FOR i IN 0..6 LOOP
   dt:=p.week_start+i;
   ASSERT public.static_weekly_v8_read_lunch_document(dt)->'document_identity'=l->'document_identity';
   ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(w->'projectionAvailability') a
    WHERE a->>'serviceDate'=dt::text AND NOT EXISTS(
     SELECT FROM custodial_coverall.manual_application_intents t
     WHERE t.projection_id=p.projection_id AND t.service_date=dt AND t.employee_id=(a->>'incumbentPersonId')::uuid
      AND t.authority_revision=r AND t.lunch_document_identity=l->>'document_identity'));
  END LOOP;
  BEGIN
   PERFORM custodial_coverall.require_lunch_admission_proof(p.projection_id,jsonb_set(l,'{loans}',(l->'loans')-1));
   RAISE EXCEPTION 'Altered document accepted';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
  BEGIN
   EXECUTE $changed$CREATE OR REPLACE FUNCTION custodial_coverall.lunch_validator_fingerprint()
    RETURNS text LANGUAGE sql STABLE AS $$SELECT repeat('b',64)$$$changed$;
   PERFORM public.static_weekly_v8_read_lunch_document(p.week_start);
   RAISE EXCEPTION 'Stale lunch proof accepted';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 END LOOP;
 ASSERT (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton)=43;
END $reopen$;
ROLLBACK;
SELECT 'PASS two signed-off original weeks, 646 assignments, 70 shifts, 70 lunches, all relief and open dates, exact retries and invalid proofs';
