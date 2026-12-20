"""Calendar cases share the same published data as the continuation test."""
# Both deployment-controlled employment facts must be present. The real
# check constraint selects the fixture principals without naming staff here.
admissions="""
 INSERT INTO custodial_employment.admissions(employee_id,employment_revision,request_id,manager_id,authority_revision,effective_from,command)
 SELECT employee_id,1,request_id,fixture_id(1),41,sch_service_date(),jsonb_build_object('requestId',request_id,
  'fact',jsonb_build_object('state','ACTIVE_FOR_APPROVED_SCHEDULE','approvedLunch',NULL,'firstServiceDate',NULL))
 FROM (SELECT e.id employee_id,gen_random_uuid() request_id
  FROM public.employees e JOIN pg_constraint c ON c.conrelid='custodial_employment.admissions'::regclass
   AND c.contype='c' AND position(e.id::text in pg_get_constraintdef(c.oid))>0) selected;
"""
def original(initial):
 """An initial binding alone cannot confer approval. Seed a separate,
 synthetic initial record and ask for the first entirely unissued week.
 The real lunch reader is exercised on the edited weeks below.
 """
 prefix=initial.split(" INSERT INTO weekly_schedule_compiled_projections(",1)[0]
 assert prefix!=initial and prefix.startswith('BEGIN;')
 return prefix+admissions+"""
DO $original$
DECLARE d date:=(fixture_source()#>>'{version,effectiveStart}')::date;
 receipt jsonb:=jsonb_build_object('schema','custodial.approved-static-initial-confirmation.v1',
  'status','PERSISTED_CURRENT','ok',true,'publication_id',fixture_id(3),'source_id',fixture_id(5),
  'projection_id',fixture_id(301),'authority_revision',41);
 request jsonb:=jsonb_build_object('sourceId',fixture_id(5),'idempotencyKey','fixture');
 cfg jsonb:=jsonb_build_object('approvedManualDataDigest',fixture_source()#>'{version,lunchCoveragePolicy,sourceDigest}');
 cur jsonb;
BEGIN
 INSERT INTO static_weekly_approved_template_catalog(template_id,staffing_count,template_json,binding_json,owner_config,approval_evidence,catalog_entry_digest)
 VALUES('fixture',7,'{}','{}',cfg,'{}',static_weekly_digest_jsonb(jsonb_build_object('template','{}'::jsonb,
   'binding','{}'::jsonb,'ownerConfig',cfg,'approvalEvidence','{}'::jsonb)));
 INSERT INTO static_weekly_approved_initial_baselines(source_id,template_id,effective_start,feasibility,snapshot_digest)
 VALUES(fixture_id(5),'fixture',d,jsonb_build_object('candidateSource',fixture_source(),
   'initialBaseline',jsonb_build_object('projection',jsonb_build_object('week_start',d,'week_end',d+6)),
   'mapping',jsonb_build_object('scopeDays','[0,1,2,3,4,5,6]'::jsonb)),repeat('a',64));
 INSERT INTO weekly_schedule_compiled_projections(projection_id,publication_id,version_id,week_start,week_end,exception_set_json,exception_set_digest,
  compiler_version,objective_json,metrics_json,replay_digest,authority_digest,receipt_json,projection_envelope,compiled_by_manager_id)
 VALUES(fixture_id(301),fixture_id(3),fixture_id(4),d,d+6,'[]',static_weekly_digest_jsonb('[]'),'fixture','{}','{}',repeat('a',64),repeat('a',64),'{}','{}',fixture_id(1));
 INSERT INTO weekly_schedule_lunch_documents(projection_id,document_identity,document_json,accepted_by_manager_id)
 VALUES(fixture_id(301),repeat('b',64),jsonb_build_object('document_identity',repeat('b',64)),fixture_id(1));
 INSERT INTO custodial_coverall.manual_application_bindings(origin,publication_id,source_id,source_digest,version_id,
  initial_manager_id,initial_idempotency_key,initial_request_json,initial_receipt_json,initial_receipt_digest,
  initial_projection_id,original_projection_id,original_lunch_identity,original_authority_revision,frame_start,frame_end)
 VALUES('MANUAL_INITIAL',fixture_id(3),fixture_id(5),static_weekly_digest_jsonb(fixture_source()),fixture_id(4),
  fixture_id(1),'fixture',request,receipt,static_weekly_digest_jsonb(receipt),fixture_id(301),fixture_id(301),repeat('b',64),41,d,d+6);
 EXECUTE format('CREATE OR REPLACE FUNCTION public.sch_service_date(p_at timestamptz DEFAULT now())
  RETURNS date LANGUAGE sql STABLE AS %L','SELECT date '||quote_literal(d+7));
 SET ROLE static_weekly_control_plane;
 cur:=public.static_weekly_approved_calendar();
 ASSERT cur->>'state'='REVIEW' AND cur->>'reason'='REGULAR_APPROVAL_REQUIRED',cur::text;
 RESET ROLE;
 INSERT INTO public.static_weekly_approved_initial_confirmations(manager_id,idempotency_key,request_json,receipt_json,publication_id,projection_id)
 VALUES(fixture_id(1),'fixture',request,receipt,fixture_id(3),fixture_id(301));
 SET ROLE static_weekly_control_plane;
 cur:=public.static_weekly_approved_calendar();
 ASSERT cur->>'state'='DUE' AND cur->>'frameStart'=(d+7)::text AND cur->>'frameEnd'=(d+13)::text
  AND cur->>'pattern'='MANUAL_INITIAL' AND cur->>'reviewDigest'=static_weekly_digest_jsonb(receipt),cur::text;
 RESET ROLE;
 INSERT INTO public.static_weekly_approved_template_retirements(template_id,reason) VALUES('fixture','Synthetic retirement');
 SET ROLE static_weekly_control_plane;
 cur:=public.static_weekly_approved_calendar();
 ASSERT cur->>'state'='REVIEW' AND cur->>'reason'='REGULAR_APPROVAL_REQUIRED','Retired template was selected';
 RESET ROLE;
END $original$;
SELECT 'PASS original seven requires matching confirmation and picks exact next week until retired';
ROLLBACK;
"""

before="""
BEGIN;
CREATE OR REPLACE FUNCTION public.sch_service_date(p_at timestamptz DEFAULT now())
 RETURNS date LANGUAGE sql STABLE AS $$SELECT current_setting('test.service_day')::date$$;
DO $cases$
DECLARE first_day date:=(test_case()#>>'{request,effectiveStart}')::date;
 next_day date:=(test_case()#>>'{request,binding,publishedThrough}')::date+1;
 expected jsonb;cur jsonb;prior_rev bigint;person uuid;work_day date;choice text;fact jsonb;
 changed_request uuid:=gen_random_uuid();
BEGIN
 SELECT current_revision INTO STRICT prior_rev FROM public.static_weekly_schedule_control WHERE singleton;
 ASSERT NOT EXISTS(SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','custodial_application_reader')
  AND has_function_privilege(oid,'public.static_weekly_approved_calendar()','EXECUTE'));
 SET ROLE static_weekly_control_plane;
 PERFORM set_config('test.service_day',first_day::text,true);
 cur:=public.static_weekly_approved_calendar();
 ASSERT cur->>'state'='CURRENT' AND cur->>'publishedThrough'=(next_day-1)::text,cur::text;
 PERFORM set_config('test.service_day',(first_day+1)::text,true);
 cur:=public.static_weekly_approved_calendar();
 ASSERT cur->>'reason'='EMPLOYMENT_UNVERIFIED' AND cur->>'date'=next_day::text,
  'An unverified start date was treated as a working employee';
 RESET ROLE;
"""+admissions+"""
 SET ROLE static_weekly_control_plane;
 expected:=public.static_weekly_approved_calendar();
 ASSERT expected->>'state'='DUE' AND expected->>'frameStart'=next_day::text
  AND expected->>'frameEnd'=(next_day+6)::text AND expected->>'requiredThrough'=next_day::text
  AND expected->>'pattern'='REGULAR_WEEK' AND expected->>'basisDigest'~'^[0-9a-f]{64}$',expected::text;
 ASSERT NOT expected ?| ARRAY['team','managerId','credentialId','body','employees','employment','requestId','approvedLunch'];
 RESET ROLE;
 SELECT a.employee_id,next_day+i INTO STRICT person,work_day
  FROM custodial_employment.admissions a CROSS JOIN generate_series(1,6) g(i)
  JOIN LATERAL jsonb_array_elements(test_case()->'lunches') l ON (l->>'weekday')::int=extract(dow FROM next_day+i)::int
  WHERE l->>'owner'=a.employee_id::text ORDER BY i DESC,a.employee_id LIMIT 1;
 FOREACH choice IN ARRAY ARRAY['PRE_START','LATE','LUNCH','ON_DATE'] LOOP
  BEGIN
   fact:=jsonb_build_object('state',CASE WHEN choice='PRE_START' THEN 'PRE_START' ELSE 'START_DATE_CONFIRMED' END,
    'firstServiceDate',CASE WHEN choice='PRE_START' THEN NULL WHEN choice='LATE' THEN work_day+1 ELSE work_day END,
    'approvedLunch',CASE WHEN choice='LUNCH' THEN '{"start":"15:20","end":"16:20"}'::jsonb ELSE NULL END);
   INSERT INTO custodial_employment.admissions(employee_id,employment_revision,request_id,manager_id,authority_revision,effective_from,command)
    VALUES(person,2,changed_request,fixture_id(1),prior_rev,work_day,jsonb_build_object('requestId',changed_request,'fact',fact));
   SET ROLE static_weekly_control_plane;
   cur:=public.static_weekly_approved_calendar();
   IF choice='ON_DATE' THEN
    ASSERT cur->>'state'='DUE' AND cur->>'basisDigest'<>expected->>'basisDigest',cur::text;
   ELSE
    ASSERT cur->>'state'='REVIEW' AND cur->>'reason'='EMPLOYMENT_CHANGED' AND cur->>'date'=work_day::text,cur::text;
   END IF;
   RAISE EXCEPTION USING ERRCODE='P0101';
  EXCEPTION WHEN SQLSTATE 'P0101' THEN NULL;END;
 END LOOP;
 SET ROLE static_weekly_control_plane;
 ASSERT public.static_weekly_approved_calendar()=expected;
 RESET ROLE;
 BEGIN
  -- A saved identity alone cannot establish what the daily reader returns.
  EXECUTE $stub$CREATE OR REPLACE FUNCTION public.static_weekly_v8_read_lunch_document(p_service_date date)
   RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT '{"persistence_status":"MISSING"}'::jsonb$$$stub$;
  SET ROLE static_weekly_control_plane;
  cur:=public.static_weekly_approved_calendar();
  ASSERT cur->>'reason'='UNVERIFIED_LUNCH' AND cur->>'date'=(first_day+1)::text,cur::text;
  RAISE EXCEPTION USING ERRCODE='P0101';
 EXCEPTION WHEN SQLSTATE 'P0101' THEN NULL;END;
 BEGIN
  IF to_regclass('public.weekly_schedule_exception_commands') IS NULL THEN
   PERFORM set_config('test.exceptions',jsonb_build_array(jsonb_build_object('serviceDate',next_day+6))::text,true);
  ELSE
   INSERT INTO public.weekly_schedule_exception_commands(authority_revision,exception_type,service_date,
     base_version_id,publication_id,expected_revision,idempotency_key,actor_manager_id,actor_manager_name_snapshot,
     reason,payload_json,payload_digest)
   SELECT authority_revision,'manager_correction',next_day+6,version_id,publication_id,expected_revision,
     'calendar-block',fixture_id(1),'Synthetic Manager','Calendar must preserve a dated fact','{}',public.static_weekly_digest_jsonb('{}')
    FROM public.weekly_schedule_publications WHERE publication_id=(expected->>'publicationId')::uuid;
  END IF;
  ASSERT public.static_weekly_compiler_exception_set((expected->>'publicationId')::uuid,next_day)<>'[]'::jsonb;
  SET ROLE static_weekly_control_plane;
  cur:=public.static_weekly_approved_calendar();
  ASSERT cur->>'reason'='DATED_STAFFING',cur::text;
  RAISE EXCEPTION USING ERRCODE='P0101';
 EXCEPTION WHEN SQLSTATE 'P0101' THEN NULL;END;
 BEGIN
  INSERT INTO public.static_weekly_staffing_commands(operation_id,command_kind,employee_id,start_date,end_date,absence_kind,
    semantic_body,semantic_digest,client_prepare_key,expected_revision,prepared_by_manager_id)
   VALUES(gen_random_uuid(),'absence',(test_case()#>>'{people,0,id}')::uuid,next_day+6,next_day+7,'pto',
    '{}',public.static_weekly_digest_jsonb('{}'),gen_random_uuid(),prior_rev,fixture_id(1));
  SET ROLE static_weekly_control_plane;
  cur:=public.static_weekly_approved_calendar();
  ASSERT cur->>'reason'='DATED_STAFFING',cur::text;
  RAISE EXCEPTION USING ERRCODE='P0101';
 EXCEPTION WHEN SQLSTATE 'P0101' THEN NULL;END;
 BEGIN
  UPDATE public.employees SET active=false WHERE id=(test_case()#>>'{people,0,id}')::uuid;
  SET ROLE static_weekly_control_plane;
  cur:=public.static_weekly_approved_calendar();
  ASSERT cur->>'reason'='ROSTER_CHANGED' AND cur->>'date'=next_day::text,cur::text;
  RAISE EXCEPTION USING ERRCODE='P0101';
 EXCEPTION WHEN SQLSTATE 'P0101' THEN NULL;END;
 BEGIN
  INSERT INTO public.weekly_roster_slot_staffing_states(slot_id,employee_id,staffing_state,effective_start,authority_revision,
    actor_manager_id,actor_manager_name_snapshot,reason,content_digest)
   VALUES((test_case()#>>'{people,0,position}')::uuid,(test_case()#>>'{people,0,id}')::uuid,'departed_named_absent',
    next_day+6,39,fixture_id(1),'Fixture','Last day change',repeat('b',64));
  SET ROLE static_weekly_control_plane;
  cur:=public.static_weekly_approved_calendar();
  ASSERT cur->>'reason'='ROSTER_CHANGED' AND cur->>'date'=(next_day+6)::text,cur::text;
  RAISE EXCEPTION USING ERRCODE='P0101';
 EXCEPTION WHEN SQLSTATE 'P0101' THEN NULL;END;
 BEGIN
  UPDATE public.static_weekly_recurring_generation SET generation=generation+1;
  SET ROLE static_weekly_control_plane;
  cur:=public.static_weekly_approved_calendar();
  ASSERT cur->>'state'='DUE' AND cur->>'basisDigest'<>expected->>'basisDigest',cur::text;
  RAISE EXCEPTION USING ERRCODE='P0101';
 EXCEPTION WHEN SQLSTATE 'P0101' THEN NULL;END;
 SET ROLE static_weekly_control_plane;
 ASSERT public.static_weekly_approved_calendar()=expected;
 PERFORM set_config('test.service_day',next_day::text,true);
 cur:=public.static_weekly_approved_calendar();
 ASSERT cur->>'state'='DUE' AND cur->>'frameStart'=next_day::text,cur::text;
 PERFORM set_config('test.service_day',(next_day+1)::text,true);
 cur:=public.static_weekly_approved_calendar();
 ASSERT cur->>'reason'='UNISSUED_PAST_DATES',cur::text;
 RESET ROLE;
 ASSERT (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton)=prior_rev;
END $cases$;
SELECT 'PASS missing employment facts, pre-start, later start, changed lunch and exact first service day';\nSELECT 'PASS 14-day approved window, first unissued frame, missed dates, roster and exception holds, changed generation, no calendar write';
ROLLBACK;
"""
after="""
BEGIN;
CREATE OR REPLACE FUNCTION public.sch_service_date(p_at timestamptz DEFAULT now())
 RETURNS date LANGUAGE sql STABLE AS $$SELECT current_setting('test.service_day')::date$$;
DO $cases$
DECLARE d date:=(fixture_continuation()->>'frameStart')::date;cur jsonb;
BEGIN
 SET ROLE static_weekly_control_plane;
 PERFORM set_config('test.service_day',(d-7)::text,true);
 cur:=public.static_weekly_approved_calendar();
 ASSERT cur->>'state'='CURRENT' AND cur->>'publishedThrough'=(d+6)::text,cur::text;
 PERFORM set_config('test.service_day',(d-6)::text,true);
 cur:=public.static_weekly_approved_calendar();
 ASSERT cur->>'state'='DUE' AND cur->>'frameStart'=(d+7)::text AND cur->>'frameEnd'=(d+13)::text,cur::text;
 RESET ROLE;
END $cases$;
SELECT 'PASS independent calendar read after issue, no duplicate, next week aligned to publication';
ROLLBACK;
"""
