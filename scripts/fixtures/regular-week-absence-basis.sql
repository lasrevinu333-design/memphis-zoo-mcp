-- Private synthetic edited week. Never point this at an operational cluster.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
CREATE FUNCTION pg_temp.stage_fixture(op uuid,employee uuid,lo date,hi date,target uuid,manager uuid,rev bigint)
RETURNS void LANGUAGE plpgsql AS $fixture$
DECLARE b jsonb;
BEGIN
 b:=jsonb_build_object('employeeId',employee,'commandKind',CASE WHEN target IS NULL THEN 'absence' ELSE 'cancel_absence' END,
  'absenceKind',CASE WHEN target IS NULL THEN 'pto' END,'targetAbsenceId',target,'startDate',lo,'endDate',hi);
 INSERT INTO public.static_weekly_staffing_commands(operation_id,command_kind,employee_id,start_date,end_date,
  absence_kind,target_absence_id,semantic_body,semantic_digest,client_prepare_key,expected_revision,prepared_by_manager_id)
 VALUES(op,b->>'commandKind',employee,lo,hi,b->>'absenceKind',target,b,public.static_weekly_digest_jsonb(b),gen_random_uuid(),rev,manager);
END $fixture$;

DO $test$
DECLARE f jsonb:=fixture_continuation();d date:=(f->>'frameStart')::date;
 pub uuid:=(f#>>'{envelope,authority,compilerInput,version,publicationId}')::uuid;
 manager uuid:=fixture_id(1);op uuid:=fixture_id(930);employee uuid:=(test_case()#>>'{people,0,id}')::uuid;
 rev bigint;basis jsonb;frame jsonb;r record;peer uuid;wrong uuid:=fixture_id(2);
BEGIN
 SELECT current_revision INTO STRICT rev FROM public.static_weekly_schedule_control WHERE singleton;
 -- Prefer the newest appointment. At seven use a different incumbent.
 SELECT (p->>'id')::uuid INTO STRICT peer FROM jsonb_array_elements(test_case()->'people') p
  WHERE p->>'id'<>employee::text ORDER BY (p?'hireId') DESC,p->>'id' LIMIT 1;
 ASSERT (SELECT count(*) FROM custodial_coverall.regular_hires)=jsonb_array_length(test_case()->'people')-7;
 IF jsonb_array_length(test_case()->'people')>7 THEN
  ASSERT EXISTS(SELECT FROM custodial_coverall.regular_hires h WHERE h.employee_id=peer);
 END IF;
 PERFORM pg_temp.stage_fixture(op,employee,d-7,d+6,NULL,manager,rev);
 PERFORM pg_temp.stage_fixture(fixture_id(931),peer,d,d+6,NULL,manager,rev);
 ASSERT NOT EXISTS(SELECT FROM pg_roles WHERE rolname IN('anon','authenticated','service_role','static_weekly_release_operator',
   'custodial_application_reader') AND has_function_privilege(oid,
   'public.static_weekly_read_regular_week_absence_basis(uuid,uuid,uuid,date,bigint)'::regprocedure,'EXECUTE'));
 SET ROLE static_weekly_control_plane;
 frame:=public.static_weekly_staffing_period_frames(op,manager);
 basis:=public.static_weekly_read_regular_week_absence_basis(manager,op,pub,d,rev);
 ASSERT basis->'originalCommand'=frame->'originalCommand' AND basis->'body'=test_case();
 ASSERT basis->'originalSource'=f#>'{envelope,authority,compilerInput}' AND basis->'originalExceptions'='[]'::jsonb;
 ASSERT basis#>'{priorProjection,dayBases}'='[]'::jsonb AND basis#>'{priorProjection,envelopeIdentity}'=f#>'{envelope,database_projection_identity}';
 ASSERT basis#>'{priorProjection,lunchDocumentIdentity}'=f#>'{lunchDocument,document_identity}';
 ASSERT jsonb_array_length(basis->'days')=7 AND jsonb_array_length(basis->'preparedExceptions')=7 AND jsonb_array_length(basis->'preparedSummary')=7;
 ASSERT basis=public.static_weekly_read_regular_week_absence_basis(manager,op,pub,d,rev);
 ASSERT (public.static_weekly_read_regular_week_absence_basis(manager,op,pub,d-7,rev)->'originalSource')=basis->'originalSource';
 ASSERT (public.static_weekly_read_regular_week_absence_basis(manager,fixture_id(931),pub,d,rev)#>>'{originalCommand,semanticBody,employeeId}')=peer::text;
 FOR r IN SELECT z,n FROM jsonb_array_elements(basis->'days') WITH ORDINALITY t(z,n) LOOP
  ASSERT r.z->>'serviceDate'=(d+r.n::integer-1)::text;
  ASSERT r.z->'acceptedAbsences'='[]'::jsonb AND r.z->'offShiftAcceptedAbsences'='[]'::jsonb;
  ASSERT jsonb_array_length(r.z->'preparedAbsences')+jsonb_array_length(r.z->'offShiftPreparedAbsences')=1;
  ASSERT (r.z->'preparedAbsences'<>'[]'::jsonb)=EXISTS(
   SELECT FROM jsonb_array_elements(f#>'{envelope,authority,projectionAvailability}') z
   WHERE z->'serviceDate'=r.z->'serviceDate' AND z->>'incumbentPersonId'=employee::text);
 END LOOP;
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(basis->'days') z WHERE z->'offShiftPreparedAbsences'<>'[]'::jsonb);
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(basis->'days') z WHERE z->'preparedAbsences'<>'[]'::jsonb);
 BEGIN
  PERFORM public.static_weekly_read_regular_week_absence_basis(manager,op,pub,d,rev-1);
  RAISE EXCEPTION 'Stale revision accepted';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 BEGIN
  PERFORM public.static_weekly_read_regular_week_absence_basis(manager,op,pub,d+1,rev);
  RAISE EXCEPTION 'Shifted frame accepted';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 BEGIN
  PERFORM public.static_weekly_read_regular_week_absence_basis(manager,op,fixture_id(3),d,rev);
  RAISE EXCEPTION 'Replaced publication accepted';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 BEGIN
  PERFORM public.static_weekly_read_regular_week_absence_basis(wrong,op,pub,d,rev);
  RAISE EXCEPTION 'Different preparer accepted';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 RESET ROLE;
 ASSERT basis->>'basisDigest'=public.static_weekly_digest_jsonb(basis-'basisDigest');
 ASSERT basis->>'sourceDigest'=public.static_weekly_digest_jsonb(basis->'originalSource');
 ASSERT basis->'reviewedDigest'=test_case()->'reviewedDigest';
 BEGIN
  UPDATE public.employees SET active=false WHERE id=peer;
  SET ROLE static_weekly_control_plane;
  PERFORM public.static_weekly_read_regular_week_absence_basis(manager,op,pub,d,rev);
  RAISE EXCEPTION 'Inactive coworker accepted';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 BEGIN
  INSERT INTO custodial_employment.admissions(employee_id,employment_revision,request_id,manager_id,authority_revision,effective_from,command)
   SELECT employee_id,2,gen_random_uuid(),manager_id,authority_revision,d,jsonb_set(command,'{fact,state}','"PRE_START"')
   FROM custodial_employment.admissions;
  SET ROLE static_weekly_control_plane;
  PERFORM public.static_weekly_read_regular_week_absence_basis(manager,op,pub,d,rev);
  RAISE EXCEPTION 'Pre-start employee accepted';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
END $test$;
SELECT expected_revision AS fixture_revision FROM public.static_weekly_staffing_commands WHERE operation_id=fixture_id(930) \gset
SET ROLE static_weekly_control_plane;
SELECT 'BASIS:'||public.static_weekly_read_regular_week_absence_basis(fixture_id(1),fixture_id(930),
 (fixture_continuation()#>>'{envelope,authority,compilerInput,version,publicationId}')::uuid,
 (fixture_continuation()->>'frameStart')::date,
 :fixture_revision)::text;
SELECT 'FIRST:'||public.static_weekly_read_regular_week_absence_basis(fixture_id(1),fixture_id(930),
 (fixture_continuation()#>>'{envelope,authority,compilerInput,version,publicationId}')::uuid,
 (fixture_continuation()->>'frameStart')::date-7,
 :fixture_revision)::text;
RESET ROLE;
SELECT 'PASS regular-week absence basis original and continued weeks, stale identity, dated shifts, appointed employees and off days';

-- Synthetic ledger-only checks. No fabricated accepted dated projections.
-- The complete reader must fail until a real dated admission also exists.
CREATE FUNCTION pg_temp.accept_fixture(op uuid)
RETURNS void LANGUAGE plpgsql AS $fixture$
DECLARE c public.static_weekly_staffing_commands%rowtype;rev bigint;r jsonb;
BEGIN
 SELECT * INTO STRICT c FROM public.static_weekly_staffing_commands WHERE operation_id=op;
 rev:=public.static_weekly_advance_authority(c.expected_revision,'apply_staffing_command',c.prepared_by_manager_id,
   'Synthetic Manager A',op,c.semantic_digest);
 r:=jsonb_build_object('operation_id',op,'event','ACCEPTED','semantic_digest',c.semantic_digest,'authority_revision',rev);
 UPDATE public.static_weekly_staffing_commands SET state='ACCEPTED',confirmed_by_manager_id=c.prepared_by_manager_id,
  authority_command_id=op,confirmation_key=gen_random_uuid(),accepted_revision=rev,accepted_receipt=r,accepted_at=now()
  WHERE operation_id=op;
 INSERT INTO public.static_weekly_staffing_command_receipts(operation_id,event_kind,actor_manager_id,semantic_digest,
   receipt_json,receipt_digest) VALUES(op,'ACCEPTED',c.prepared_by_manager_id,c.semantic_digest,r,public.static_weekly_digest_jsonb(r));
 IF c.command_kind='absence' THEN
  INSERT INTO public.static_weekly_staffing_absences(absence_id,employee_id,absence_kind,start_date,end_date,
   accepted_operation_id,accepted_revision,accepted_by_manager_id)
   VALUES(op,c.employee_id,c.absence_kind,c.start_date,c.end_date,op,rev,c.prepared_by_manager_id);
 ELSE
  INSERT INTO public.static_weekly_staffing_absence_cancellations(absence_id,accepted_operation_id,
   remaining_start_date,remaining_end_date,accepted_revision,accepted_by_manager_id)
   VALUES(c.target_absence_id,op,c.start_date,c.end_date,rev,c.prepared_by_manager_id);
 END IF;
END $fixture$;

DO $test$
DECLARE f jsonb:=fixture_continuation();d date:=(f->>'frameStart')::date;today date:=public.sch_service_date();
 pub uuid:=(f#>>'{envelope,authority,compilerInput,version,publicationId}')::uuid;
 manager uuid:=fixture_id(1);absence uuid:=fixture_id(940);cancel uuid:=fixture_id(941);again uuid:=fixture_id(942);
 employee uuid;rev bigint;cmd jsonb;result jsonb;facts jsonb;shifts jsonb;who jsonb;
BEGIN
 SELECT p INTO STRICT who FROM jsonb_array_elements(test_case()->'people') p
   WHERE p->'id'=(SELECT z->'incumbentPersonId' FROM jsonb_array_elements(f#>'{envelope,authority,projectionAvailability}') z
       WHERE z->>'serviceDate'=d::text LIMIT 1);
 employee:=(who->>'id')::uuid;
 shifts:=jsonb_build_array(jsonb_build_object('employeeId',employee,'slotId',who->'position'));
 SELECT current_revision INTO STRICT rev FROM public.static_weekly_schedule_control WHERE singleton;
 PERFORM pg_temp.stage_fixture(absence,employee,today-1,d,NULL,manager,rev);
 PERFORM pg_temp.accept_fixture(absence);
 PERFORM pg_temp.stage_fixture(cancel,employee,today,d,absence,manager,rev+1);
 SET ROLE static_weekly_control_plane;
 cmd:=public.static_weekly_staffing_period_frames(cancel,manager)->'originalCommand';
 ASSERT cmd#>>'{originalCancellationTarget,startDate}'=(today-1)::text AND cmd#>>'{semanticBody,startDate}'=today::text;
 ASSERT cmd#>>'{originalCancellationTarget,acceptedOperationId}'=absence::text AND cmd#>>'{originalCancellationTarget,employeeId}'=employee::text;
 BEGIN
  PERFORM public.static_weekly_read_regular_week_absence_basis(manager,cancel,pub,d,rev+1);
  RAISE EXCEPTION 'Accepted absence with missing dated projection was ignored';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 RESET ROLE;
 facts:=public.static_weekly_compiler_exception_set(pub,d);
 ASSERT jsonb_array_length(facts)=1;
 result:=custodial_coverall.regular_week_absence_day(d,cmd,test_case()->'people',shifts,facts,'[]');
 ASSERT result#>>'{acceptedAbsences,0,absenceId}'=absence::text AND result->'preparedAbsences'='[]'::jsonb;
 BEGIN
  PERFORM custodial_coverall.regular_week_absence_day(d,cmd,test_case()->'people',shifts,
   jsonb_set(facts,'{0,payload,slotId}',to_jsonb(fixture_id(995))),'[]');
  RAISE EXCEPTION 'Incorrect retained slot was accepted';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 BEGIN
  PERFORM custodial_coverall.regular_week_absence_day(d,cmd,test_case()->'people',shifts,'[]','[]');
  RAISE EXCEPTION 'Omitted active absence was accepted';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 BEGIN
  PERFORM custodial_coverall.regular_week_absence_day(d,jsonb_set(cmd,'{originalCancellationTarget,employeeId}',
   to_jsonb(fixture_id(996))),test_case()->'people',shifts,facts,'[]');
  RAISE EXCEPTION 'Worker substitution accepted';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 -- An overlapping absence keeps two independent operation identities.
 -- Cancelling one cannot put the employee back while the other applies.
 BEGIN
  PERFORM pg_temp.stage_fixture(again,employee,d,d,NULL,manager,rev+1);
  PERFORM pg_temp.accept_fixture(again);
  result:=custodial_coverall.regular_week_absence_day(d,jsonb_set(cmd,'{expectedRevision}',to_jsonb(rev+2)),test_case()->'people',shifts,
   facts||jsonb_set(facts,'{0,staffingAbsenceId}',to_jsonb(again)),jsonb_set(facts,'{0,staffingAbsenceId}',to_jsonb(again)));
  ASSERT jsonb_array_length(result->'acceptedAbsences')=2 AND result#>>'{preparedAbsences,0,absenceId}'=again::text;
  RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='rollback overlapping fixture only';
 EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;END;
 PERFORM pg_temp.accept_fixture(cancel);
 PERFORM pg_temp.stage_fixture(again,employee,d,d,NULL,manager,rev+2);
 SET ROLE static_weekly_control_plane;
 cmd:=public.static_weekly_staffing_period_frames(again,manager)->'originalCommand';
 BEGIN
  PERFORM public.static_weekly_staffing_period_frames(cancel,manager);
  RAISE EXCEPTION 'Already accepted cancellation is still pending';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 RESET ROLE;
 ASSERT public.static_weekly_compiler_exception_set(pub,d)='[]'::jsonb;
 result:=custodial_coverall.regular_week_absence_day(d,cmd,test_case()->'people',shifts,'[]',
   jsonb_build_array(jsonb_build_object('serviceDate',d,'staffingAbsenceId',again,
    'staffingAbsenceKind','pto','payload',jsonb_build_object('slotId',who->'position'))));
 ASSERT result->'acceptedAbsences'='[]'::jsonb AND result#>>'{preparedAbsences,0,absenceId}'=again::text;
 BEGIN
  UPDATE public.static_weekly_staffing_command_receipts SET receipt_digest=repeat('0',64) WHERE operation_id=cancel;
  PERFORM custodial_coverall.regular_week_absence_day(d,cmd,test_case()->'people',shifts,'[]','[]');
  RAISE EXCEPTION 'Lost return receipt went unnoticed';
 EXCEPTION WHEN SQLSTATE '55000' THEN
  IF SQLERRM<>'Unverifiable absence return' THEN RAISE;END IF;
 END;
END $test$;
SELECT 'PASS accepted operation, remaining cancellation window, slot and actor substitution, omitted absence, missing projection, missing return receipt';
ROLLBACK;
