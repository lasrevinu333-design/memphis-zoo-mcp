-- Disposable audit inverse. Existing rows are outside this operation.
BEGIN;
DO $before_inverse$
DECLARE expected record;routine regprocedure;
BEGIN
 FOR expected IN SELECT * FROM (VALUES
  ('public.static_weekly_prepare_coverall_choice(jsonb,uuid,text,text)','d30b36db77e51823d3222640478d962ecb3c4535858dbf8925b40018a035f771'),
  ('public.static_weekly_coverall_accept_companion(uuid,uuid,bigint)','69c55c59db9d95e7b2f33794e1254f636a7f3666fd33579ad4e4e805e000dc5f')
 ) signatures(identity, digest) LOOP
  routine:=to_regprocedure(expected.identity);
  IF encode(sha256(convert_to(pg_get_functiondef(routine),'UTF8')),'hex') IS DISTINCT FROM expected.digest
  THEN RAISE EXCEPTION 'Audit 89 SQL fingerprint differs for %',expected.identity;END IF;
 END LOOP;
END $before_inverse$;
CREATE OR REPLACE FUNCTION public.static_weekly_prepare_coverall_choice(p_choice jsonb, p_credential uuid, p_device text, p_access text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE ctx jsonb;c public.static_weekly_staffing_commands%rowtype;prior custodial_coverall.choices%rowtype;d jsonb;actor jsonb;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 IF p_choice IS NULL OR pg_column_size(p_choice)>262144 OR jsonb_array_length(p_choice->'days') NOT BETWEEN 1 AND 366
  OR p_choice->>'choiceDigest' IS DISTINCT FROM public.static_weekly_digest_jsonb(p_choice-'choiceDigest')
  OR p_choice->>'schema' IS DISTINCT FROM 'custodial.approved-manual-coverall-choice.v1'
  OR p_choice->'contractorBooked' IS DISTINCT FROM 'false'::jsonb OR p_choice->'vendorApprovalClaimed' IS DISTINCT FROM 'false'::jsonb
 THEN RAISE EXCEPTION 'Exact bounded CoverAll preparing DATA required';END IF;
 PERFORM public.static_weekly_assert_exact_object(p_choice,
 ARRAY['schema','choiceId','operationId','managerId','semanticDigest','expectedRevision','days','canonicalSemanticBody','contractorBooked','vendorApprovalClaimed','choiceDigest'],
 ARRAY['schema','choiceId','operationId','managerId','semanticDigest','expectedRevision','days','canonicalSemanticBody','contractorBooked','vendorApprovalClaimed','choiceDigest'],'original CoverAll choice');
 actor:=public.custodial_action_actor_v1((p_choice->>'managerId')::uuid,p_credential,p_device,p_access,'manage_coverall');
 PERFORM public.static_weekly_coverall_bind_actor((p_choice->>'operationId')::uuid,(p_choice->>'managerId')::uuid,p_credential,p_device,p_access);
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 SELECT * INTO STRICT c FROM public.static_weekly_staffing_commands WHERE operation_id=(p_choice->>'operationId')::uuid FOR UPDATE;
 ctx:=public.static_weekly_pending_context(c.operation_id,(p_choice->>'managerId')::uuid);
 IF c.state<>'PREPARING' OR c.command_kind<>'absence' OR c.prepared_by_manager_id::text<>p_choice->>'managerId'
  OR c.semantic_body IS DISTINCT FROM p_choice->'canonicalSemanticBody' OR c.semantic_digest IS DISTINCT FROM p_choice->>'semanticDigest'
  OR to_jsonb(c.expected_revision) IS DISTINCT FROM p_choice->'expectedRevision'
 THEN RAISE EXCEPTION 'Supplement cannot change six-field canonical command or its original PREPARING owner';END IF;
 IF (SELECT count(*)<>count(DISTINCT x->>'serviceDate') FROM jsonb_array_elements(p_choice->'days') x) THEN RAISE EXCEPTION 'Duplicate actual day choice';END IF;
 SELECT * INTO prior FROM custodial_coverall.choices WHERE operation_id=c.operation_id;
 IF FOUND THEN
  IF prior.choice_json IS DISTINCT FROM p_choice THEN RAISE EXCEPTION USING ERRCODE='23505',MESSAGE='Original CoverAll choice is immutable';END IF;
  RETURN jsonb_build_object('state','PREPARING','operationId',c.operation_id,'choiceId',prior.choice_id,'choiceDigest',prior.choice_digest,'replayed',true);
 END IF;
 FOR d IN SELECT value FROM jsonb_array_elements(p_choice->'days') LOOP PERFORM public.static_weekly_coverall_validate_choice_day(c.operation_id,c.prepared_by_manager_id,d);END LOOP;
 INSERT INTO custodial_coverall.choices VALUES(c.operation_id,(p_choice->>'choiceId')::uuid,c.prepared_by_manager_id,c.semantic_digest,c.expected_revision,
  p_credential,p_device,p_access,p_choice,p_choice->>'choiceDigest',clock_timestamp());
 RETURN jsonb_build_object('state','PREPARING','operationId',c.operation_id,'choiceId',p_choice->'choiceId','choiceDigest',p_choice->'choiceDigest','accepted',false);
END $function$;

CREATE OR REPLACE FUNCTION public.static_weekly_coverall_accept_companion(p_operation uuid, p_manager uuid, p_revision bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE c public.static_weekly_staffing_commands%rowtype;b custodial_coverall.staged_bindings%rowtype;q custodial_coverall.choices%rowtype;d jsonb;request_actor custodial_coverall.request_actors%rowtype;
BEGIN
 SELECT * INTO STRICT c FROM public.static_weekly_staffing_commands WHERE operation_id=p_operation FOR UPDATE;
 SELECT * INTO b FROM custodial_coverall.staged_bindings WHERE operation_id=p_operation;IF NOT FOUND THEN
  IF EXISTS(SELECT 1 FROM custodial_coverall.choices WHERE operation_id=CASE WHEN c.command_kind='cancel_absence' THEN c.target_absence_id ELSE p_operation END) THEN RAISE EXCEPTION 'CoverAll cannot accept without its staged original binding';END IF;RETURN;END IF;
 SELECT * INTO STRICT q FROM custodial_coverall.choices WHERE operation_id=b.choice_operation_id;
 SELECT * INTO STRICT request_actor FROM custodial_coverall.request_actors WHERE operation_id=p_operation;
 PERFORM public.custodial_action_actor_v1(p_manager,request_actor.credential_id,request_actor.device_id,request_actor.session_access,'manage_coverall');
 IF c.state<>'PREPARED' OR c.prepared_by_manager_id<>p_manager OR p_revision<>c.expected_revision+1
  OR (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton)<>p_revision
  OR current_setting('app.static_weekly_staffing_batch_operation',true) IS DISTINCT FROM p_operation::text
  OR NOT EXISTS(SELECT 1 FROM public.weekly_schedule_authority_revisions r WHERE r.authority_revision=p_revision AND r.command_id=p_operation AND r.operation='apply_staffing_command' AND r.actor_manager_id=p_manager)
  OR c.candidate_set_digest<>b.candidate_set_digest OR c.preview_digest<>b.preview_digest OR q.choice_digest<>b.choice_digest
 THEN RAISE EXCEPTION 'CoverAll acceptance must share the exact canonical native transaction/revision';END IF;
 IF c.command_kind='absence' THEN
  IF NOT EXISTS(SELECT 1 FROM public.static_weekly_staffing_absences WHERE absence_id=p_operation AND accepted_revision=p_revision) THEN RAISE EXCEPTION 'Canonical third absence fact missing';END IF;
  FOR d IN SELECT value FROM jsonb_array_elements(q.choice_json->'days') LOOP
   INSERT INTO custodial_coverall.accepted_days VALUES(p_operation,(d->>'serviceDate')::date,(d->>'sourceId')::uuid,(d->>'publicationId')::uuid,
    (d->>'capacityId')::uuid,p_revision,p_manager,d);
  END LOOP;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM public.static_weekly_staffing_absence_cancellations WHERE accepted_operation_id=p_operation AND absence_id=c.target_absence_id AND accepted_revision=p_revision) THEN RAISE EXCEPTION 'Canonical cancellation fact missing';END IF;
  INSERT INTO custodial_coverall.cancellations SELECT p_operation,a.operation_id,a.service_date,p_revision,p_manager FROM custodial_coverall.accepted_days a
   WHERE a.operation_id=c.target_absence_id AND a.service_date BETWEEN c.start_date AND c.end_date;
 END IF;
END $function$;
DO $after_inverse$
DECLARE expected record;routine regprocedure;
BEGIN
 FOR expected IN SELECT * FROM (VALUES
  ('public.static_weekly_prepare_coverall_choice(jsonb,uuid,text,text)','f47dbcea999866530474ef83ec313a8b7a78113b1a66afdf74d5d44ce090ac15'),
  ('public.static_weekly_coverall_accept_companion(uuid,uuid,bigint)','0b14fa750ae46014d6b8606b3dcfe3021860eb40985a1825b06161d257f17fae')
 ) signatures(identity, digest) LOOP
  routine:=to_regprocedure(expected.identity);
  IF encode(sha256(convert_to(pg_get_functiondef(routine),'UTF8')),'hex') IS DISTINCT FROM expected.digest
  THEN RAISE EXCEPTION 'Audit 89 SQL fingerprint differs for %',expected.identity;END IF;
 END LOOP;
END $after_inverse$;
COMMIT;
