-- Audit 89 review proposal. Apply only after the reviewed dated staffing sequence.
-- The owner must bind these two definitions into the combined recovery candidate.
-- There are no record writes, permission changes or replacement entry points.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $predecessors$
DECLARE expected record;routine regprocedure;
BEGIN
 FOR expected IN SELECT * FROM (VALUES
  ('public.static_weekly_prepare_coverall_choice(jsonb,uuid,text,text)','f47dbcea999866530474ef83ec313a8b7a78113b1a66afdf74d5d44ce090ac15'),
  ('public.static_weekly_coverall_accept_companion(uuid,uuid,bigint)','0b14fa750ae46014d6b8606b3dcfe3021860eb40985a1825b06161d257f17fae'),
  ('public.static_weekly_read_coverall_manager_basis(uuid,uuid,uuid,text,text)','4d3e1149ff50f866670a30f7adc0dc8ab2d54bb9b42a4601b6345e3596914412'),
  ('public.static_weekly_coverall_validate_choice_day(uuid,uuid,jsonb)','358eb7bbc9483aa14143d5f889cf68146efd06bd435ded1129acb040925d43c7'),
  ('public.static_weekly_coverall_effective_facts(uuid,date,uuid)','783f7a05cb2c461b4ce1de550b5681518a2b7a6fb6fc024ab26327840f69987a')
 ) signatures(identity, digest) LOOP
  routine:=to_regprocedure(expected.identity);
  IF encode(sha256(convert_to(pg_get_functiondef(routine),'UTF8')),'hex') IS DISTINCT FROM expected.digest
  THEN RAISE EXCEPTION 'Audit 89 SQL fingerprint differs for %',expected.identity;END IF;
 END LOOP;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
     WHERE oid=to_regprocedure('custodial_coverall.dated_staffing_operations(uuid,date)'))
    IS DISTINCT FROM '804b7a72e6e234437df17278f89bc1b33dee5e904dcc081e521a4214e743c751'
 THEN RAISE EXCEPTION 'Audit 89 requires the reviewed active dated staffing reader';END IF;
END $predecessors$;

CREATE OR REPLACE FUNCTION public.static_weekly_prepare_coverall_choice(p_choice jsonb, p_credential uuid, p_device text, p_access text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE ctx jsonb;c public.static_weekly_staffing_commands%rowtype;prior custodial_coverall.choices%rowtype;d jsonb;actor jsonb;
 basis jsonb;retained jsonb;validated jsonb;seat jsonb;appointment jsonb;service date;frame date;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 IF p_choice IS NULL OR pg_column_size(p_choice)>262144 OR jsonb_typeof(p_choice->'days') IS DISTINCT FROM 'array'
  OR jsonb_array_length(p_choice->'days') NOT BETWEEN 1 AND 366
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
 -- Check fresh choices only. A saved choice above remains immutable and replayable.
 basis:=public.static_weekly_read_coverall_manager_basis(c.prepared_by_manager_id,c.operation_id,p_credential,p_device,p_access);
 IF basis->'eligible' IS DISTINCT FROM 'true'::jsonb
  OR jsonb_array_length(basis->'retainedDays') IS DISTINCT FROM jsonb_array_length(p_choice->'days')
 THEN RAISE EXCEPTION 'CoverAll requires all current retained third-absence days';END IF;
 FOR d IN SELECT value FROM jsonb_array_elements(p_choice->'days') LOOP
  SELECT value INTO retained FROM jsonb_array_elements(basis->'retainedDays')
   WHERE value->'serviceDate'=d->'serviceDate' AND value->'publicationId'=d->'publicationId'
    AND value->'sourceId'=d->'sourceId' AND value->'projectionId'=d->'retainedProjectionId'
    AND value->'envelopeIdentity'=d->'retainedEnvelopeIdentity';
  IF NOT FOUND THEN RAISE EXCEPTION 'CoverAll requires the current retained third-absence day';END IF;
  validated:=public.static_weekly_coverall_validate_choice_day(c.operation_id,c.prepared_by_manager_id,d);
  retained:=validated->'dayBasis';
  SELECT value INTO STRICT seat FROM jsonb_array_elements(retained#>'{input,roster}')
   WHERE value->'personId'=c.semantic_body->'employeeId';
  SELECT value INTO STRICT appointment FROM jsonb_array_elements(retained#>'{plan,lunchPlans}')
   WHERE value->'recipientSlotId'=seat->'slotId';
  IF d->'actualHoursConfirmed' IS DISTINCT FROM 'true'::jsonb
   OR jsonb_typeof(d->'confirmationReference') IS DISTINCT FROM 'string'
   OR d->>'confirmationReference' IS DISTINCT FROM btrim(d->>'confirmationReference')
  THEN RAISE EXCEPTION 'Exact confirmed CoverAll hours required';END IF;
  IF d->'shift' IS DISTINCT FROM seat->'shift' OR d->'lunch' IS DISTINCT FROM appointment->'window'
   OR d->'lunchCovererSlotId' IS DISTINCT FROM appointment->'covererSlotId'
   OR appointment->>'covererSlotId' IS NULL
  THEN RAISE EXCEPTION 'CoverAll must keep the retained shift, lunch and helper';END IF;
  service:=(d->>'serviceDate')::date;
  IF service+(d#>>'{shift,end}')::time <= clock_timestamp() AT TIME ZONE 'America/Chicago'
  THEN RAISE EXCEPTION 'CoverAll shift already ended';END IF;
  frame:=(validated#>>'{source,serviceDate}')::date;
  IF EXISTS (
   SELECT 1 FROM jsonb_array_elements(custodial_coverall.dated_staffing_operations((d->>'publicationId')::uuid,frame)) operation
   WHERE operation#>>'{command,action}'='add_coverall' AND operation#>'{command,serviceDate}'=d->'serviceDate'
    AND operation#>'{command,capacityId}'=d->'capacityId'
  ) OR EXISTS (
   SELECT 1 FROM jsonb_array_elements(public.static_weekly_coverall_effective_facts((d->>'publicationId')::uuid,frame,c.operation_id)) fact
   WHERE fact->>'type'='cover_all' AND fact->'serviceDate'=d->'serviceDate'
    AND fact#>'{payload,availability,slotId}'=d->'capacityId'
  ) THEN RAISE EXCEPTION 'CoverAll capacity is already engaged on this service date';END IF;
 END LOOP;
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
   -- Waiting for confirmation cannot extend the original confirmed shift.
   IF (d->>'serviceDate')::date+(d#>>'{shift,end}')::time <= clock_timestamp() AT TIME ZONE 'America/Chicago'
   THEN RAISE EXCEPTION 'CoverAll shift already ended';END IF;
   INSERT INTO custodial_coverall.accepted_days VALUES(p_operation,(d->>'serviceDate')::date,(d->>'sourceId')::uuid,(d->>'publicationId')::uuid,
    (d->>'capacityId')::uuid,p_revision,p_manager,d);
  END LOOP;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM public.static_weekly_staffing_absence_cancellations WHERE accepted_operation_id=p_operation AND absence_id=c.target_absence_id AND accepted_revision=p_revision) THEN RAISE EXCEPTION 'Canonical cancellation fact missing';END IF;
  INSERT INTO custodial_coverall.cancellations SELECT p_operation,a.operation_id,a.service_date,p_revision,p_manager FROM custodial_coverall.accepted_days a
   WHERE a.operation_id=c.target_absence_id AND a.service_date BETWEEN c.start_date AND c.end_date;
 END IF;
END $function$;

DO $postimages$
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
END $postimages$;
COMMIT;
