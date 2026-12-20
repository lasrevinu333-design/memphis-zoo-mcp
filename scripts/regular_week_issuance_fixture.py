"""Isolated extension to the real edited-week continuation contract."""
def exercise(test,admissions):
 frame_sql=test[test.index("CREATE FUNCTION fixture_continuation()"):test.index("DO $test$")]
 credentials=test[test.index("INSERT INTO ops_manager_trusted_devices"):test.index("-- Use only the two fixture")]
 # Retain the Manager and employee comparisons from the normal driver.
 check=test[test.index(' ASSERT NOT EXISTS(\n  WITH actual AS ('):test.index('END $test$;\n\nSELECT \'MGR:')]
 output=test[test.index("SELECT 'MGR:'"):]

 return """
BEGIN;
CREATE TEMP TABLE fixture_old_date AS SELECT pg_get_functiondef('public.sch_service_date(timestamptz)'::regprocedure) AS definition;
CREATE OR REPLACE FUNCTION sch_service_date(p_at timestamptz DEFAULT now()) RETURNS date
 LANGUAGE sql STABLE AS $$SELECT current_setting('test.service_day')::date$$;
"""+credentials+frame_sql+"""
SELECT set_config('test.service_day',((fixture_continuation()->>'frameStart')::date-10)::text,true);
"""+admissions.replace("1,request_id,fixture_id(1),41,sch_service_date()","1,request_id,fixture_id(1),41,sch_service_date()-7")+"""
DO $run$
DECLARE
 f jsonb:=fixture_continuation(); ticket jsonb; receipt jsonb; test_doc jsonb;
 d date:=(f->>'frameStart')::date; pub uuid:=(f#>>'{envelope,authority,compilerInput,version,publicationId}')::uuid;
 k text; prior bigint; saved record; latest_day date;
BEGIN
 IF to_regprocedure('public.static_weekly_issue_calendar(text,jsonb)') IS NULL
 THEN RAISE EXCEPTION 'Missing automatic continuation of the approved Manager week';END IF;
 SELECT current_revision INTO STRICT prior FROM static_weekly_schedule_control WHERE singleton;
 ASSERT NOT EXISTS(SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','static_weekly_release_operator','custodial_application_reader')
   AND (has_function_privilege(oid,'public.static_weekly_issue_calendar(text,jsonb)','EXECUTE')
    OR has_function_privilege(oid,'public.static_weekly_calendar_inputs(text)','EXECUTE')));
 SELECT max((a->>'serviceDate')::date) INTO latest_day FROM jsonb_array_elements(f#>'{envelope,authority,projectionAvailability}') a;
 SET ROLE static_weekly_control_plane;
 ticket:=public.static_weekly_approved_calendar();
 ASSERT ticket->>'state'='DUE' AND ticket->>'frameStart'=d::text,ticket::text;
 k:=ticket->>'basisDigest';
 test_doc:=public.static_weekly_calendar_inputs(k);
 ASSERT test_doc->'calendar'=ticket AND test_doc->'source'=f#>'{envelope,authority,compilerInput}';
 ASSERT test_doc->'body'=test_case();
 BEGIN
  PERFORM public.static_weekly_issue_calendar(repeat('f',64),f);
  RAISE EXCEPTION 'Stale approval accepted';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 BEGIN
  RESET ROLE;
  IF to_regclass('public.weekly_schedule_exception_commands') IS NULL THEN
   PERFORM set_config('test.exceptions',jsonb_build_array(jsonb_build_object('serviceDate',d+6,'type','absence'))::text,true);
  ELSE
   INSERT INTO public.weekly_schedule_exception_commands(authority_revision,exception_type,service_date,
     base_version_id,publication_id,expected_revision,idempotency_key,actor_manager_id,actor_manager_name_snapshot,
     reason,payload_json,payload_digest)
   SELECT authority_revision,'manager_correction',d+6,version_id,publication_id,expected_revision,
     'automatic-block',fixture_id(1),'Synthetic Manager','Calendar must preserve a dated fact','{}',public.static_weekly_digest_jsonb('{}')
    FROM public.weekly_schedule_publications WHERE publication_id=pub;
  END IF;
  ASSERT public.static_weekly_compiler_exception_set(pub,d)<>'[]'::jsonb;
  SET ROLE static_weekly_control_plane;
  ASSERT public.static_weekly_approved_calendar()->>'reason'='DATED_STAFFING';
  PERFORM public.static_weekly_issue_calendar(k,f);
  RAISE EXCEPTION 'Dated staffing exception ignored';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 BEGIN
  RESET ROLE;
  UPDATE public.employees SET active=false WHERE id=(test_case()#>>'{people,0,id}')::uuid;
  SET ROLE static_weekly_control_plane;
  PERFORM public.static_weekly_issue_calendar(k,f);
  RAISE EXCEPTION 'Roster change ignored';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 BEGIN
  PERFORM public.static_weekly_issue_calendar(k,jsonb_set(f,'{envelope,assignments,0,owner_person_id}',to_jsonb(gen_random_uuid())));
  RAISE EXCEPTION 'Different assigned owner accepted';
 EXCEPTION WHEN SQLSTATE '23514' THEN NULL;END;
 BEGIN
  PERFORM public.static_weekly_issue_calendar(k,jsonb_set(f,'{lunchDocument,document_identity}','"changed"'));
  RAISE EXCEPTION 'Different lunch accepted';
 EXCEPTION WHEN SQLSTATE '23514' THEN NULL;END;
 BEGIN
  PERFORM set_config('test.late',latest_day::text,true);
  PERFORM public.static_weekly_issue_calendar(k,f);
  RAISE EXCEPTION 'Late failure not propagated';
 EXCEPTION WHEN SQLSTATE 'P0100' THEN NULL;END;
 RESET ROLE;
 ASSERT NOT EXISTS(SELECT FROM custodial_coverall.regular_week_continuations);
 ASSERT NOT EXISTS(SELECT FROM public.weekly_schedule_compiled_projections WHERE publication_id=pub AND week_start=d);
 ASSERT (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton)=prior;
 SET ROLE static_weekly_control_plane;
 receipt:=public.static_weekly_issue_calendar(k,f);
 ASSERT receipt->>'status'='PERSISTED_CURRENT' AND receipt->>'authorityRevision'=(prior+1)::text
   AND receipt->>'publishedThrough'=(d+6)::text AND receipt->>'basisDigest'=k;
 ASSERT public.static_weekly_approved_calendar()->>'state'='CURRENT';
 ASSERT public.static_weekly_issue_calendar(k,f)=receipt;
 BEGIN
  PERFORM public.static_weekly_issue_calendar(k,f-'lunchDocument');
  RAISE EXCEPTION 'Unequal retry accepted';
 EXCEPTION WHEN SQLSTATE '23505' THEN NULL;END;
 RESET ROLE;
 SELECT * INTO STRICT saved FROM custodial_coverall.regular_week_continuations WHERE publication_id=pub AND frame_start=d;
 ASSERT saved.receipt_json=receipt AND saved.approving_manager_id=fixture_id(1)
  AND saved.manager_id<>fixture_id(1) AND saved.manager_id<>fixture_id(2)
  AND saved.credential_id IS NULL AND saved.device_id IS NULL AND saved.claimed_account_id IS NULL;
 ASSERT NOT EXISTS(SELECT FROM ops_manager_managers WHERE manager_id=saved.manager_id);
 ASSERT EXISTS(SELECT FROM weekly_schedule_command_receipts r JOIN weekly_schedule_compiled_projections p
  ON p.projection_id=saved.projection_id JOIN weekly_schedule_lunch_documents l USING(projection_id)
  WHERE r.command_id=saved.operation_id AND r.actor_manager_id=saved.manager_id AND p.compiled_by_manager_id=r.actor_manager_id
   AND r.actor_manager_name_snapshot='Approved schedule calendar' AND l.accepted_by_manager_id=r.actor_manager_id
   AND l.document_json=f->'lunchDocument' AND p.projection_envelope=f->'envelope');
 ASSERT (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton)=prior+1;
END $run$;
SELECT 'PASS automatic calendar matches exact Manager continuation, rejects changes and rolls back interruption';
DO $restore$ BEGIN EXECUTE (SELECT definition FROM fixture_old_date);END $restore$;
COMMIT;
BEGIN;
DO $reopen$
DECLARE f jsonb:=fixture_continuation();r jsonb;k text;rev bigint;reopened jsonb;pub uuid;dt date;
BEGIN
 SELECT receipt_json,reference_json->>'basisDigest',publication_id INTO STRICT r,k,pub
 FROM custodial_coverall.regular_week_continuations;
 SELECT current_revision INTO STRICT rev FROM public.static_weekly_schedule_control WHERE singleton;
 ASSERT rev=(r->>'authorityRevision')::bigint;
 SET ROLE static_weekly_control_plane;
 ASSERT public.static_weekly_issue_calendar(k,f)=r;
 reopened:=public.static_weekly_read_regular_week_continuation(fixture_id(2),pub,fixture_id(210),'fixture-210','read_only');
 ASSERT reopened#>>'{reference,previousPublishedThrough}'=f->>'frameEnd'
  AND (reopened#>>'{reference,frameStart}')::date=(f->>'frameEnd')::date+1;
 RESET ROLE;
 ASSERT (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton)=rev;
 PERFORM custodial_coverall.assert_regular_week_delivery(pub,(r->>'projectionId')::uuid,rev);
 FOR i IN 0..6 LOOP
  dt:=(f->>'frameStart')::date+i;
  ASSERT public.static_weekly_v8_read_lunch_document(dt)->'document_identity'=r->'lunchDocumentIdentity';
  PERFORM custodial_coverall.reconcile_manual_application_date(dt);
 END LOOP;
 ASSERT (SELECT count(*) FROM public.weekly_schedule_occurrences WHERE projection_id=(r->>'projectionId')::uuid)=jsonb_array_length(f#>'{envelope,assignments}');
"""+check+"""
END $reopen$;
SELECT 'PASS committed automatic week, credentialless retry, Manager next dates and employee records';
"""+output
