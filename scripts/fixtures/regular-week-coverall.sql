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
INSERT INTO public.static_weekly_contractor_capacity_registrations(capacity_slot_id,capacity_code,source_id,slot_snapshot,source_digest,slot_digest,registered_by_manager_id,manager_name_snapshot)
 SELECT (z->>'id')::uuid,z->>'label',s.source_id,z,public.static_weekly_digest_jsonb(s.canonical_source),public.static_weekly_digest_jsonb(z),fixture_id(1),'Synthetic Manager A'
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
 -- The same capacity was already used by a dated manual change.
 -- A regular-week choice must use the actual projection week to detect it.
 BEGIN
  INSERT INTO custodial_coverall.recurring_materialization_operations
   (operation_id,manager_id,idempotency_key,request_json,owner_xid,backend_pid,credential_id,device_id,
    session_access,source_id,publication_id,version_id,frame_start,authority_revision,basis_json,
    source_digest,catalog_digest,generation)
  SELECT fixture_id(963),fixture_id(1),'occupied-day','{}',pg_current_xact_id(),pg_backend_pid(),fixture_id(200),
   'fixture-200','full_access',(body#>>'{days,0,sourceId}')::uuid,p.publication_id,p.version_id,p.week_start,1,
   jsonb_build_object('datedOperations',jsonb_build_array(jsonb_build_object('command',jsonb_build_object(
    'action','add_coverall','serviceDate',body#>'{days,0,serviceDate}','capacityId',body#>'{days,0,capacityId}')))),
   repeat('a',64),repeat('b',64),1
  FROM public.weekly_schedule_compiled_projections p
  WHERE p.projection_id=(body#>>'{days,0,retainedProjectionId}')::uuid;
  ASSERT FOUND;
  INSERT INTO custodial_coverall.recurring_materialization_receipts VALUES(fixture_id(963),'{"authorityRevision":1}');
  SET LOCAL ROLE static_weekly_control_plane;
  PERFORM public.static_weekly_prepare_coverall_choice(body,fixture_id(200),'fixture-200','full_access');
  RAISE EXCEPTION 'Overlapping contractor use was accepted';
 EXCEPTION WHEN raise_exception THEN
  ASSERT SQLERRM='CoverAll capacity is already engaged on this service date',SQLERRM;
 END;
 ASSERT NOT EXISTS(SELECT FROM custodial_coverall.choices WHERE operation_id=fixture_id(936));
 ASSERT NOT EXISTS(SELECT FROM custodial_coverall.request_actors WHERE operation_id=fixture_id(936));
 ASSERT NOT EXISTS(SELECT FROM custodial_coverall.recurring_materialization_operations WHERE operation_id=fixture_id(963));
 BEGIN
  SET LOCAL ROLE static_weekly_control_plane;
  PERFORM public.static_weekly_read_coverall_manager_basis(fixture_id(1),fixture_id(936),fixture_id(210),'fixture-210','full_access');
  RAISE EXCEPTION 'Another manager credential accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $refuse$;

CREATE FUNCTION pg_temp.coverall_request(op uuid) RETURNS jsonb LANGUAGE plpgsql AS $test$
DECLARE c public.static_weekly_staffing_commands%rowtype;rev bigint;request jsonb;
 pub uuid:=(fixture_continuation()#>>'{envelope,authority,compilerInput,version,publicationId}')::uuid;
 first_day date:=(fixture_continuation()->>'frameStart')::date;
BEGIN
 SELECT current_revision INTO STRICT rev FROM public.static_weekly_schedule_control WHERE singleton;
 SELECT * INTO STRICT c FROM public.static_weekly_staffing_commands WHERE operation_id=fixture_id(936);
 IF op=fixture_id(937) THEN
  ASSERT c.state='ACCEPTED';
  PERFORM pg_temp.stage_fixture(op,c.employee_id,c.start_date,c.end_date,c.operation_id,fixture_id(1),rev);
 ELSE ASSERT op=c.operation_id AND c.state='PREPARING';END IF;
 SET LOCAL ROLE static_weekly_control_plane;
 request:=jsonb_build_object('weeks',jsonb_build_array(
    public.static_weekly_read_regular_week_absence_basis(fixture_id(1),op,pub,first_day,rev)),
   'targets',public.static_weekly_v11_read_current_refresh_targets(c.start_date,c.end_date,fixture_id(1)),
   'period',public.static_weekly_staffing_period_frames(op,fixture_id(1)),
   'coverAll',public.static_weekly_read_coverall_choice_summary(op,fixture_id(1)));
 RESET ROLE;
 RETURN request;
END $test$;

CREATE FUNCTION pg_temp.check_third_pair(b jsonb,c jsonb) RETURNS void LANGUAGE plpgsql AS $test$
DECLARE bad jsonb;k int;n text;refused boolean;env jsonb;auth jsonb;reason text;
BEGIN
 PERFORM custodial_coverall.assert_regular_week_absence_pair(b,c);
 SELECT (pos-1)::text INTO STRICT n FROM jsonb_array_elements(c#>'{envelope,authority,dayBases}')
  WITH ORDINALITY t(d,pos) WHERE d?'contractor';
 FOR k IN 1..4 LOOP
  env:=c->'envelope';
  auth:=env->'authority';
  IF k=1 THEN
   auth:=jsonb_set(auth,ARRAY['dayBases',n,'contractor','shift','end'],'"19:00"');
  ELSIF k=2 THEN
   auth:=jsonb_set(auth,ARRAY['dayBases',n,'retainedTwo','authorityRevision'],'0');
  ELSIF k=3 THEN
   auth:=jsonb_set(auth,ARRAY['dayBases',n,'contractor','replacedPersonId'],to_jsonb(fixture_id(1)));
  END IF;
  env:=jsonb_set(env,'{authority}',auth)||jsonb_build_object('authority_digest',public.static_weekly_digest_jsonb(auth));
  bad:=c||jsonb_build_object('envelope',env||jsonb_build_object('database_projection_identity',
     public.static_weekly_digest_jsonb(env-'database_projection_identity')));
  IF k=4 THEN
   bad:=jsonb_set(bad,'{lunchDocument,loans}',(SELECT jsonb_agg(z ORDER BY ord)
     FROM jsonb_array_elements(c#>'{lunchDocument,loans}') WITH ORDINALITY u(z,ord) WHERE NOT z?'normal_owner_capacity_id'));
  END IF;
  refused:=false;
  BEGIN
   PERFORM custodial_coverall.assert_regular_week_absence_pair(b,bad);
  EXCEPTION WHEN raise_exception THEN
   reason:=SQLERRM;
   refused:=CASE WHEN k<4 THEN reason='Changed CoverAll shift, retained work, relief or original approval'
    ELSE reason='The proposed lunch document does not match the duties' END;
  END;
  ASSERT refused;
 END LOOP;
END $test$;

CREATE FUNCTION pg_temp.check_coverall(op uuid) RETURNS boolean LANGUAGE plpgsql AS $test$
DECLARE now_frame jsonb;prev_frame jsonb;now_doc jsonb;prev_doc jsonb;choice jsonb;day_date text;
BEGIN
 -- Neither absent employee with a device is a recipient of this change.
 -- Match each missing recipient, not just the count.
 ASSERT (SELECT c.accepted_receipt->'missing_device_targets'=(
    SELECT jsonb_agg(jsonb_build_object('employee_id',t.payload_json->>'employeeId','service_date',t.service_date,
      'status','NO_CURRENT_DEVICE') ORDER BY t.candidate_key)
    FROM public.static_weekly_staffing_staged_candidates t WHERE t.operation_id=c.operation_id AND t.candidate_kind='schedule_refresh')
   FROM public.static_weekly_staffing_commands c WHERE c.operation_id=op);
 SELECT p.projection_envelope,l.document_json INTO STRICT now_frame,now_doc
 FROM public.weekly_schedule_compiled_projections p JOIN public.weekly_schedule_lunch_documents l USING(projection_id)
 WHERE p.projection_envelope#>>'{authority,operationId}'=op::text;
 SELECT p.projection_envelope,l.document_json INTO STRICT prev_frame,prev_doc
 FROM public.weekly_schedule_compiled_projections p JOIN public.weekly_schedule_lunch_documents l USING(projection_id)
 WHERE p.projection_envelope#>>'{authority,operationId}'=fixture_id(934)::text;
 SELECT day_json INTO STRICT choice FROM custodial_coverall.accepted_days WHERE operation_id=fixture_id(936);
 day_date:=choice->>'serviceDate';
 ASSERT choice->>'retainedEnvelopeIdentity'=prev_frame->>'database_projection_identity';
 ASSERT (SELECT count(*) FROM custodial_coverall.staged_bindings WHERE operation_id=op AND choice_operation_id=fixture_id(936))=1;
 ASSERT NOT EXISTS(SELECT FROM public.static_weekly_staffing_staged_candidates
  WHERE operation_id=op AND candidate_kind='schedule_refresh'
   AND (service_date::text<>day_date OR payload_json->>'employeeId' IS NULL OR payload_json->'employeeId'=choice->'capacityId'));
 IF op=fixture_id(936) THEN
  ASSERT EXISTS(SELECT FROM jsonb_array_elements(now_frame->'assignments') r WHERE r->'capacity_id'=choice->'capacityId');
  ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(now_frame->'assignments') r WHERE r->'capacity_id'=choice->'capacityId'
   AND (r->>'owner_person_id' IS NOT NULL OR r#>>'{work_snapshot,window,end}'>choice#>>'{shift,end}'));
  ASSERT EXISTS(SELECT FROM jsonb_array_elements(now_frame->'assignments') r WHERE r->>'service_date'=day_date
    AND r->>'status'='open' AND r#>>'{work_snapshot,window,start}'=choice#>>'{shift,end}');
  ASSERT EXISTS(SELECT FROM jsonb_array_elements(now_doc->'loans') l WHERE l->'normal_owner_capacity_id'=choice->'capacityId'
    AND l->'coverage_start'=choice#>'{lunch,start}' AND l->'coverage_end'=choice#>'{lunch,end}');
 ELSE
  ASSERT op=fixture_id(937);
  ASSERT EXISTS(SELECT FROM custodial_coverall.cancellations WHERE operation_id=op
    AND original_operation_id=fixture_id(936) AND service_date::text=day_date);
  ASSERT now_frame->'assignments'=prev_frame->'assignments'
   AND now_frame#>'{authority,dayBases}'=prev_frame#>'{authority,dayBases}'
   AND now_frame#>'{authority,projectionAvailability}'=prev_frame#>'{authority,projectionAvailability}';
  ASSERT now_doc->'loans'=prev_doc->'loans' AND now_doc->'responsibilities'=prev_doc->'responsibilities'
    AND now_doc->'notification_intents'=prev_doc->'notification_intents';
 END IF;
 RETURN true;
END $test$;
