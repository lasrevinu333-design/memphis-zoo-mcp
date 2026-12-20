-- Noninstalled review only. No job, login, timer or public HTTP route.
-- The control plane may extend a committed regular pattern by its next
-- seven dates only. The database independently checks the entire frame.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,public;

CREATE FUNCTION public.static_weekly_calendar_inputs(p_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $inputs$
DECLARE c jsonb;pub uuid;a record;previous record;next_day date;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 c:=public.static_weekly_approved_calendar();
 IF p_digest IS NULL OR c->>'state' IS DISTINCT FROM 'DUE' OR c->>'basisDigest' IS DISTINCT FROM p_digest
  OR c->>'pattern' IS DISTINCT FROM 'REGULAR_WEEK'
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Check the approved calendar again';END IF;
 pub:=(c->>'publicationId')::uuid;next_day:=(c->>'frameStart')::date;
 SELECT n.body,s.canonical_source INTO STRICT a
 FROM custodial_coverall.regular_week_native_admissions n
 JOIN public.static_weekly_authority_source_documents s USING(source_id)
 WHERE n.publication_id=pub AND n.source_id=(c->>'sourceId')::uuid AND n.version_id=(c->>'versionId')::uuid
  AND n.body->>'reviewedDigest'=c->>'reviewDigest' AND n.source_digest=c->>'sourceDigest'
  AND n.source_digest=public.static_weekly_digest_jsonb(s.canonical_source);
 IF (SELECT max(frame_start) FROM custodial_coverall.regular_week_native_frames WHERE publication_id=pub)
    IS DISTINCT FROM next_day-7
 OR EXISTS(SELECT FROM generate_series((c->>'origin')::timestamp,(next_day-7)::timestamp,interval '7 days') t
  LEFT JOIN custodial_coverall.regular_week_native_frames f ON f.publication_id=pub AND f.frame_start=t::date
  WHERE f.publication_id IS NULL)
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Missing prior approved week';END IF;
 SELECT * INTO STRICT previous FROM public.static_weekly_v6_schedule_authority_state(next_day-1);
 IF previous.projection_status IS DISTINCT FROM 'current' OR previous.publication_id IS DISTINCT FROM pub
   OR previous.week_start IS DISTINCT FROM next_day-7
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Previous issued week is no longer current';END IF;
 PERFORM custodial_coverall.assert_regular_week_delivery(pub,previous.projection_id,previous.projection_authority_revision);
 RETURN jsonb_build_object('calendar',c,'body',a.body,'source',a.canonical_source);
END $inputs$;

-- Restricted to the exact new machine projection in this transaction. A
-- system execution ID has no account, login, device, credential or roles.
CREATE FUNCTION custodial_coverall.persist_calendar_lunch(p_id uuid,p_doc jsonb,p_executor uuid,p_op uuid,p_key text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,public AS $lunch$
DECLARE p public.weekly_schedule_compiled_projections%rowtype;fingerprint text;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 SELECT q.* INTO STRICT p FROM public.weekly_schedule_compiled_projections q
 JOIN custodial_coverall.regular_week_native_frames f ON f.publication_id=q.publication_id AND f.frame_start=q.week_start
 JOIN public.weekly_schedule_command_receipts r ON r.command_id=p_op AND r.idempotency_key=f.continuation_key
 WHERE q.projection_id=p_id AND f.continuation_xid=pg_current_xact_id()
  AND f.continuation_key=p_key AND p_key~'^regular-week-calendar-[a-f0-9]{64}$'
  AND f.continuation_manager_id=p_executor AND q.compiled_by_manager_id=p_executor
  AND p_executor='2601a2c9-6815-479f-95bc-7ce692ad1f45' AND r.actor_manager_id=p_executor
  AND r.command_type='materialize_projection' AND r.response_json#>>'{data,projection_id}'=p_id::text;
 fingerprint:=custodial_coverall.regular_week_lunch_fingerprint();
 PERFORM custodial_coverall.assert_regular_week_lunch(p_id,p_doc);
 INSERT INTO public.weekly_schedule_lunch_documents(projection_id,document_identity,document_json,accepted_by_manager_id)
 VALUES(p_id,p_doc->>'document_identity',p_doc,p_executor);
 INSERT INTO custodial_coverall.manual_lunch_admission_proofs(projection_id,document_identity,validator_fingerprint,
  projection_digest,document_digest,full_projection_json,full_document_json)
 VALUES(p_id,p_doc->>'document_identity',fingerprint,public.static_weekly_digest_jsonb(to_jsonb(p)),
  public.static_weekly_digest_jsonb(p_doc),to_jsonb(p),p_doc);
 PERFORM custodial_coverall.require_current_staffing_lunch_proof(p_id,p_doc);
 IF fingerprint IS NULL OR fingerprint IS DISTINCT FROM custodial_coverall.regular_week_lunch_fingerprint()
 THEN RAISE EXCEPTION 'Calendar lunch validator changed';END IF;
 RETURN jsonb_build_object('persistence_status','PERSISTED','projection_id',p_id,'document_identity',p_doc->'document_identity');
END $lunch$;

CREATE FUNCTION public.static_weekly_issue_calendar(p_digest text,p_frame jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $issue$
DECLARE executor_id constant uuid:='2601a2c9-6815-479f-95bc-7ce692ad1f45';
 k text;prev record;basis jsonb;c jsonb;approver uuid;result jsonb;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 IF p_digest IS NULL OR p_digest!~'^[a-f0-9]{64}$' OR jsonb_typeof(p_frame) IS DISTINCT FROM 'object'
  OR pg_column_size(p_frame)>16777216
 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Calendar approval and one bounded frame required';END IF;
 PERFORM public.custodial_begin_application_mutation();
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 IF EXISTS(SELECT FROM public.ops_manager_managers WHERE manager_id=executor_id)
  OR EXISTS(SELECT FROM public.employees WHERE id=executor_id)
  OR EXISTS(SELECT FROM public.static_weekly_recurring_dependency_changes WHERE owner_xid=pg_current_xact_id())
 THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Separate calendar transaction required';END IF;
 k:='regular-week-calendar-'||p_digest;
 SELECT * INTO prev FROM custodial_coverall.regular_week_continuations WHERE manager_id=executor_id AND idempotency_key=k;
 IF FOUND THEN
  IF prev.frame_digest IS DISTINCT FROM public.static_weekly_digest_jsonb(p_frame)
   OR prev.receipt_digest IS DISTINCT FROM public.static_weekly_digest_jsonb(prev.receipt_json)
   OR prev.reference_digest IS DISTINCT FROM public.static_weekly_digest_jsonb(prev.reference_json)
   OR prev.reference_json->>'basisDigest' IS DISTINCT FROM p_digest
  THEN RAISE EXCEPTION USING ERRCODE='23505',MESSAGE='Calendar replay differs from original';END IF;
  -- An immutable receipt is not proof that these dates are still current.
  RETURN prev.receipt_json;
 END IF;
 basis:=public.static_weekly_calendar_inputs(p_digest);
 c:=basis->'calendar';
 SELECT initial_manager_id INTO STRICT approver FROM custodial_coverall.manual_application_bindings
 WHERE operation_id=(c->>'bindingId')::uuid AND publication_id=(c->>'publicationId')::uuid AND origin='REGULAR_WEEK';
 result:=custodial_coverall.persist_regular_frame(executor_id,approver,k,c,
  jsonb_build_object('reference',c,'body',basis->'body','source',basis->'source'),p_frame,
  jsonb_build_object('manager_name','Approved schedule calendar'),NULL,NULL,NULL);
 PERFORM custodial_coverall.assert_regular_week_delivery((result->>'publicationId')::uuid,
   (result->>'projectionId')::uuid,(result->>'authorityRevision')::bigint);
 RETURN result;
END $issue$;

REVOKE ALL ON FUNCTION public.static_weekly_calendar_inputs(text),public.static_weekly_issue_calendar(text,jsonb),
 custodial_coverall.persist_calendar_lunch(uuid,jsonb,uuid,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;
GRANT EXECUTE ON FUNCTION public.static_weekly_calendar_inputs(text),public.static_weekly_issue_calendar(text,jsonb)
 TO static_weekly_control_plane;
COMMIT;
