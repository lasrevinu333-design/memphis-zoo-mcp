-- Test-only records inside the disposable instance. No phone or worker.
-- The second employee is one who would otherwise own work on the date.
CREATE FUNCTION pg_temp.short_request(op uuid) RETURNS jsonb LANGUAGE plpgsql AS $short$
DECLARE d date;person uuid;pub uuid;first_day date;target uuid;rev bigint;result jsonb;frames jsonb;
BEGIN
 IF op=fixture_id(934) THEN
  SELECT q.week_start,(r->>'service_date')::date,(r->>'owner_person_id')::uuid,q.publication_id
   INTO STRICT first_day,d,person,pub
   FROM public.weekly_schedule_compiled_projections q
   CROSS JOIN LATERAL jsonb_array_elements(q.projection_envelope->'assignments') r
   JOIN public.employees e ON e.id=(r->>'owner_person_id')::uuid
   WHERE q.projection_envelope#>>'{authority,operationId}'=fixture_id(933)::text
     AND q.week_start=(fixture_continuation()->>'frameStart')::date
     AND r->>'status'='assigned'
     AND EXISTS(SELECT FROM jsonb_array_elements(q.projection_envelope#>'{authority,dayBases}') day
       WHERE day->>'serviceDate'=r->>'service_date' AND day->'absenceIds'=jsonb_build_array(fixture_id(933)))
   ORDER BY EXISTS(SELECT FROM custodial_coverall.regular_hires h WHERE h.employee_id=e.id) DESC,
    r->>'service_date',r->>'owner_person_id' LIMIT 1;
  ASSERT NOT EXISTS(SELECT FROM public.devices);
  INSERT INTO public.devices(id,assigned_employee_id,active,assignment_epoch)
   SELECT fixture_id(400+i),person,i<>2,10+i FROM generate_series(1,6) g(i);
  INSERT INTO public.device_auth_credentials(credential_id,device_id,confirmed_at,revoked_at,expires_at)
   SELECT fixture_id(500+i),fixture_id(400+i),CASE WHEN i<>3 THEN now() END,CASE WHEN i=4 THEN now() END,
    CASE WHEN i=5 THEN now()-interval '1 hour' ELSE now()+interval '1 hour' END FROM generate_series(1,6) g(i);
 ELSIF op=fixture_id(935) THEN
  target:=fixture_id(934);
  SELECT start_date,employee_id INTO STRICT d,person FROM public.static_weekly_staffing_commands WHERE operation_id=target;
  first_day:=(fixture_continuation()->>'frameStart')::date;
  pub:=(fixture_continuation()#>>'{envelope,authority,compilerInput,version,publicationId}')::uuid;
 ELSE RAISE EXCEPTION 'Unknown one-day fixture';END IF;
 SELECT current_revision INTO STRICT rev FROM public.static_weekly_schedule_control WHERE singleton;
 PERFORM pg_temp.stage_fixture(op,person,d,d,target,fixture_id(1),rev);
 SET LOCAL ROLE static_weekly_control_plane;
 frames:=public.static_weekly_staffing_period_frames(op,fixture_id(1));
 result:=jsonb_build_object('weeks',jsonb_build_array(
    public.static_weekly_read_regular_week_absence_basis(fixture_id(1),op,pub,first_day,rev)),
   'targets',public.static_weekly_v11_read_current_refresh_targets(d,d,fixture_id(1)),'period',frames);
 RESET ROLE;
 ASSERT jsonb_array_length(frames->'frames')=1 AND frames#>>'{frames,0,serviceDate}'=d::text;
 RETURN result;
END $short$;

CREATE FUNCTION pg_temp.change_phone(op uuid) RETURNS void LANGUAGE plpgsql AS $switch$
BEGIN
 IF op=fixture_id(934) THEN
  -- A phone changes employees after preview. Its new employee is absent
  -- for the whole frame and not a recipient of this one-day change.
  UPDATE public.devices SET assigned_employee_id=(SELECT employee_id FROM public.static_weekly_staffing_commands
    WHERE operation_id=fixture_id(933)),assignment_epoch=17 WHERE id=fixture_id(406);
 ELSIF op=fixture_id(935) THEN
  UPDATE public.devices SET assignment_epoch=18 WHERE id=fixture_id(401);
 END IF;
END $switch$;

CREATE FUNCTION pg_temp.check_one_day(op uuid) RETURNS jsonb LANGUAGE plpgsql AS $verify$
DECLARE c public.static_weekly_staffing_commands%rowtype;ticket public.static_weekly_schedule_application_intents%rowtype;
 missing jsonb;current_frame jsonb;previous_frame jsonb;before_meals jsonb;current_meals jsonb;item text;
 first_day date:=(fixture_continuation()->>'frameStart')::date;is_return boolean:=op=fixture_id(935);
BEGIN
 SELECT * INTO STRICT c FROM public.static_weekly_staffing_commands WHERE operation_id=op;
 ASSERT c.start_date=c.end_date AND c.accepted_receipt->>'device_intent_count'='1';
 SELECT * INTO STRICT ticket FROM public.static_weekly_schedule_application_intents WHERE operation_id=op;
 ASSERT ticket.service_date=c.start_date AND ticket.employee_id=c.employee_id AND ticket.device_id=fixture_id(401)
   AND ticket.credential_id=fixture_id(501) AND ticket.assignment_epoch=CASE WHEN is_return THEN 18 ELSE 11 END
   AND ticket.authority_revision=c.accepted_revision
   AND ticket.publication_id::text=c.accepted_receipt#>>ARRAY['projections',first_day::text,'publication_id']
   AND ticket.projection_id::text=c.accepted_receipt#>>ARRAY['projections',first_day::text,'projection_id']
   AND ticket.lunch_document_identity=c.accepted_receipt#>>ARRAY['projections',first_day::text,'lunch_document_identity'];
 ASSERT NOT EXISTS(SELECT FROM public.static_weekly_staffing_staged_candidates
  WHERE operation_id=op AND candidate_kind='schedule_refresh' AND service_date<>c.start_date);
 SELECT jsonb_agg(jsonb_build_object('employee_id',payload_json->>'employeeId','service_date',service_date,
   'status','NO_CURRENT_DEVICE') ORDER BY candidate_key) INTO missing FROM public.static_weekly_staffing_staged_candidates
  WHERE operation_id=op AND candidate_kind='schedule_refresh' AND payload_json->>'employeeId'<>c.employee_id::text;
 ASSERT jsonb_array_length(missing)>0 AND c.accepted_receipt->'missing_device_targets'=missing;
 SELECT q.projection_envelope,l.document_json INTO STRICT current_frame,current_meals FROM public.weekly_schedule_compiled_projections q
   JOIN public.weekly_schedule_lunch_documents l USING(projection_id) WHERE q.projection_id=ticket.projection_id;
 SELECT q.projection_envelope,l.document_json INTO STRICT previous_frame,before_meals FROM public.weekly_schedule_compiled_projections q
   JOIN public.weekly_schedule_lunch_documents l USING(projection_id) WHERE q.week_start=first_day
    AND q.projection_envelope#>>'{authority,operationId}'=fixture_id(933)::text;
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(current_frame#>'{authority,dayBases}') day
   WHERE day->>'serviceDate'=c.start_date::text AND day->'absenceIds'=CASE WHEN is_return
    THEN jsonb_build_array(fixture_id(933)) ELSE jsonb_build_array(fixture_id(933),fixture_id(934)) END);
 -- On return the first employee remains out. Check all seven days against
 -- that exact saved plan. Before the return only one date may differ.
 FOR i IN 0..6 LOOP
  IF NOT is_return AND first_day+i=c.start_date THEN CONTINUE;END IF;
  ASSERT (SELECT jsonb_agg(r ORDER BY n) FROM jsonb_array_elements(current_frame->'assignments') WITH ORDINALITY t(r,n)
    WHERE r->>'service_date'=(first_day+i)::text)=(SELECT jsonb_agg(r ORDER BY n)
    FROM jsonb_array_elements(previous_frame->'assignments') WITH ORDINALITY t(r,n) WHERE r->>'service_date'=(first_day+i)::text);
  FOR item IN SELECT unnest(ARRAY['loans','responsibilities']) LOOP
   ASSERT (SELECT jsonb_agg(r ORDER BY n) FROM jsonb_array_elements(current_meals->item) WITH ORDINALITY t(r,n)
    WHERE r->>'service_date'=(first_day+i)::text) IS NOT DISTINCT FROM (SELECT jsonb_agg(r ORDER BY n)
    FROM jsonb_array_elements(before_meals->item) WITH ORDINALITY t(r,n) WHERE r->>'service_date'=(first_day+i)::text);
  END LOOP;
 END LOOP;
 ASSERT (SELECT count(*) FROM public.static_weekly_schedule_application_intents)=CASE WHEN is_return THEN 2 ELSE 1 END;
 RETURN jsonb_build_object('oneDayOnly',true,'matchingIntents',1,'missingPhones',jsonb_array_length(missing),
   'unchangedDays',CASE WHEN is_return THEN 7 ELSE 6 END,'assignmentEpoch',ticket.assignment_epoch);
END $verify$;
