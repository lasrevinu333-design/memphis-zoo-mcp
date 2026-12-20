-- Noninstalled review after the regular-week absence staging proposal.
-- One original Manager command owns the revision, dated duties and lunches.
-- The existing lock, actor, v11 replay, cancellation, refresh and season
-- checks remain in the owner. No new public authority or release selection.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,public;

-- The regular lunch proof includes its reader. Install the reviewed reader
-- before issuing any regular frame. Never re-sign an earlier proof.
DO $before$
BEGIN
 IF EXISTS(SELECT FROM custodial_coverall.regular_week_native_admissions)
 OR EXISTS(SELECT FROM custodial_coverall.manual_lunch_admission_proofs
  WHERE full_projection_json#>>'{projection_envelope,adapter,schema}' IN
   ('custodial.regular-week-adapter.v1','custodial.regular-week-dated-adapter.v1'))
 THEN RAISE EXCEPTION 'Dated staffing requires the empty pre-activation regular-week candidate';END IF;
END $before$;

-- Verify exact staged bytes against the newly accepted fact in the locked
-- v11 transaction. A tag, a session setting or a valid digest alone cannot
-- admit a projection. The whole pair has already been rebuilt against the
-- current before-image under this same lock.
CREATE FUNCTION custodial_coverall.require_regular_week_batch(
 op uuid,manager uuid,pub uuid,d date,env jsonb,exceptions jsonb)
RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $batch$
BEGIN
 IF op IS NULL OR manager IS NULL OR pub IS NULL OR d IS NULL
 OR current_setting('app.static_weekly_staffing_batch_operation',true) IS DISTINCT FROM op::text
 OR env#>>'{authority,operationId}' IS DISTINCT FROM op::text
 OR env#>>'{authority,publicationId}' IS DISTINCT FROM pub::text
 OR env->>'week_start' IS DISTINCT FROM d::text
 OR env->>'week_end' IS DISTINCT FROM (d+6)::text
 OR env->'adapter' IS DISTINCT FROM '{"schema":"custodial.regular-week-dated-adapter.v1","version":"regular-week-v1"}'::jsonb
 OR env#>>'{semantic_snapshot,schema}' IS DISTINCT FROM 'custodial.regular-week-pending-staffing-snapshot.v1'
 OR env->'applied_exceptions' IS DISTINCT FROM exceptions
 OR exceptions IS DISTINCT FROM public.static_weekly_accepted_exception_set(pub,d)
 OR NOT EXISTS(
  SELECT FROM public.static_weekly_staffing_commands c
  JOIN public.weekly_schedule_authority_revisions v ON v.command_id=c.operation_id AND v.operation='apply_staffing_command'
   AND v.authority_revision=c.expected_revision+1 AND v.actor_manager_id=manager
  JOIN public.static_weekly_staffing_staged_candidates z ON z.operation_id=c.operation_id
   AND z.service_date=d AND z.candidate_kind='projection' AND z.payload_json->'envelope'=env
  JOIN public.static_weekly_sch022_staffing_witnesses w ON w.operation_id=c.operation_id
   AND w.manager_id=manager AND w.preview_digest=c.preview_digest
  JOIN custodial_coverall.regular_week_native_admissions n ON n.publication_id=pub
   AND n.version_id=public.static_weekly_effective_version(d)
  JOIN custodial_coverall.regular_week_native_frames f ON f.publication_id=pub AND f.frame_start=d
  WHERE c.operation_id=op AND c.state='PREPARED' AND c.prepared_by_manager_id=manager
   AND v.authority_revision=(SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton)
   AND z.payload_json->>'actorManagerId'=manager::text AND z.payload_json->>'publicationId'=pub::text
   AND z.payload_json->>'exceptionSetDigest'=public.static_weekly_digest_jsonb(exceptions)
   AND CASE WHEN c.command_kind='absence' THEN EXISTS(
    SELECT FROM public.static_weekly_staffing_absences a WHERE a.absence_id=op AND a.accepted_operation_id=op
     AND a.employee_id=c.employee_id AND a.absence_kind=c.absence_kind AND a.start_date=c.start_date AND a.end_date=c.end_date
     AND a.accepted_revision=v.authority_revision AND a.accepted_by_manager_id=manager)
   ELSE c.command_kind='cancel_absence' AND EXISTS(
    SELECT FROM public.static_weekly_staffing_absence_cancellations k WHERE k.absence_id=c.target_absence_id
     AND k.accepted_operation_id=op AND k.accepted_revision=v.authority_revision AND k.accepted_by_manager_id=manager
     AND k.remaining_start_date=c.start_date AND k.remaining_end_date=c.end_date) END)
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Regular staffing is not the locked accepted fact';END IF;
END $batch$;

CREATE FUNCTION custodial_coverall.regular_week_dated_fingerprint()
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $fingerprint$
 SELECT public.static_weekly_digest_jsonb(jsonb_build_object('schema','custodial.regular-week-dated-proof.v1',
  'base',custodial_coverall.regular_week_lunch_fingerprint(),
  'validators',jsonb_agg(jsonb_build_array(name,pg_get_functiondef(p.oid),p.proowner,p.proacl::text,p.prosecdef) ORDER BY name)))
 FROM unnest(ARRAY[
  'custodial_coverall.require_regular_week_batch(uuid,uuid,uuid,date,jsonb,jsonb)',
  'custodial_coverall.save_regular_week_dated_lunch(uuid,jsonb,uuid,uuid)',
  'custodial_coverall.assert_regular_week_absence_pair(jsonb,jsonb)',
  'custodial_coverall.assert_regular_week_work(uuid,uuid,uuid,jsonb)',
  'custodial_coverall.check_regular_week_stage(uuid,uuid,jsonb,jsonb)',
  'custodial_coverall.regular_week_accepted_command(uuid,uuid,text,date,date,uuid,uuid,bigint)',
  'public.static_weekly_read_regular_week_absence_basis(uuid,uuid,uuid,date,bigint)',
  'public.static_weekly_v11_accept_staffing_command(uuid,text,uuid,uuid)',
  'public.static_weekly_v11_staged_projection_digest_matches(uuid,text,uuid)']) name
 JOIN pg_proc p ON p.oid=name::regprocedure HAVING count(*)=9
$fingerprint$;

CREATE FUNCTION custodial_coverall.save_regular_week_dated_lunch(
 projection uuid,doc jsonb,manager uuid,op uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $save$
DECLARE p public.weekly_schedule_compiled_projections%rowtype;s record;fingerprint text;
BEGIN
 SELECT * INTO STRICT p FROM public.weekly_schedule_compiled_projections WHERE projection_id=projection;
 SELECT * INTO STRICT s FROM public.static_weekly_v6_schedule_authority_state(p.week_start);
 PERFORM custodial_coverall.require_regular_week_batch(op,manager,p.publication_id,p.week_start,p.projection_envelope,p.exception_set_json);
 IF p.compiled_by_manager_id IS DISTINCT FROM manager OR s.projection_id IS DISTINCT FROM projection
 OR s.projection_status IS DISTINCT FROM 'current' OR s.version_id IS DISTINCT FROM p.version_id
 OR s.projection_authority_revision IS DISTINCT FROM (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton)
 OR doc->>'base_authority_digest' IS DISTINCT FROM p.authority_digest OR doc->>'base_replay_digest' IS DISTINCT FROM p.replay_digest
 OR doc->>'document_identity' IS DISTINCT FROM public.static_weekly_digest_jsonb(doc-'document_identity')
 OR NOT EXISTS(SELECT FROM public.static_weekly_staffing_staged_candidates z WHERE z.operation_id=op AND z.candidate_kind='lunch'
    AND z.service_date=p.week_start AND z.payload_json=doc AND z.payload_digest=public.static_weekly_digest_jsonb(doc))
 THEN RAISE EXCEPTION 'Dated staffing projection, lunch or revision changed';END IF;
 PERFORM custodial_coverall.assert_regular_week_work(projection,p.publication_id,p.version_id,p.projection_envelope);
 fingerprint:=custodial_coverall.regular_week_dated_fingerprint();
 IF fingerprint IS NULL THEN RAISE EXCEPTION 'Dated staffing validators missing';END IF;
 INSERT INTO public.weekly_schedule_lunch_documents(projection_id,document_identity,document_json,accepted_by_manager_id)
  VALUES(projection,doc->>'document_identity',doc,manager);
 INSERT INTO custodial_coverall.manual_lunch_admission_proofs(projection_id,document_identity,validator_fingerprint,
  projection_digest,document_digest,full_projection_json,full_document_json)
 VALUES(projection,doc->>'document_identity',fingerprint,public.static_weekly_digest_jsonb(to_jsonb(p)),
  public.static_weekly_digest_jsonb(doc),to_jsonb(p),doc);
END $save$;

REVOKE ALL ON FUNCTION custodial_coverall.require_regular_week_batch(uuid,uuid,uuid,date,jsonb,jsonb),
 custodial_coverall.regular_week_dated_fingerprint(),custodial_coverall.save_regular_week_dated_lunch(uuid,jsonb,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;

-- A confirmed absence or return creates an additional immutable projection
-- for an existing original frame. Never erase the original to make it unique.
DO $history$
DECLARE fn regprocedure:='custodial_coverall.assert_regular_week_delivery(uuid,uuid,bigint)'::regprocedure;
 needle text:=$a$BEGIN
 SELECT l.document_json INTO STRICT lunch$a$;
 insertion text:=$b$BEGIN
 IF EXISTS(SELECT FROM public.weekly_schedule_compiled_projections q WHERE q.projection_id=projection
   AND q.projection_envelope#>>'{adapter,schema}'='custodial.regular-week-dated-adapter.v1') THEN
  DECLARE origin_id uuid;origin_rev bigint;
  BEGIN
   SELECT base.projection_id,(base_receipt.response_json->>'revision')::bigint,l.document_json
    INTO STRICT origin_id,origin_rev,lunch
   FROM public.weekly_schedule_compiled_projections q
   JOIN public.weekly_schedule_lunch_documents l ON l.projection_id=q.projection_id
   JOIN custodial_coverall.regular_week_native_frames f ON f.publication_id=q.publication_id AND f.frame_start=q.week_start
   JOIN public.weekly_schedule_compiled_projections base ON base.publication_id=pub AND base.version_id=q.version_id
    AND base.week_start=f.frame_start AND base.projection_envelope#>>'{adapter,schema}'='custodial.regular-week-adapter.v1'
    AND f.envelope_digest=public.static_weekly_digest_jsonb(base.projection_envelope)
   JOIN public.weekly_schedule_command_receipts base_receipt ON base_receipt.command_type='materialize_projection'
    AND base_receipt.response_json#>>'{data,projection_id}'=base.projection_id::text
   JOIN public.static_weekly_staffing_commands c ON c.operation_id::text=q.projection_envelope#>>'{authority,operationId}'
    AND c.accepted_revision=p_revision AND c.confirmed_by_manager_id=q.compiled_by_manager_id AND c.state='ACCEPTED'
   JOIN public.weekly_schedule_command_receipts r ON r.command_type='materialize_projection'
    AND r.response_json#>>'{data,projection_id}'=projection::text AND r.response_json->>'revision'=p_revision::text
    AND r.actor_manager_id=q.compiled_by_manager_id AND r.expected_revision=c.expected_revision
    AND r.idempotency_key='staffing:'||c.operation_id::text||':'||q.week_start::text
   WHERE q.projection_id=projection AND q.publication_id=pub AND q.week_end=q.week_start+6
    AND q.compiled_by_manager_id=l.accepted_by_manager_id
    AND q.projection_envelope#>'{authority,compilerInput}'=base.projection_envelope#>'{authority,compilerInput}';
   IF origin_rev IS NULL OR origin_rev>=p_revision THEN RAISE EXCEPTION 'Dated work does not follow its original week';END IF;
   -- Only the immutable, non-dated original can enter the ordinary branch.
   PERFORM custodial_coverall.assert_regular_week_delivery(pub,origin_id,origin_rev);
   PERFORM custodial_coverall.require_current_staffing_lunch_proof(projection,lunch);
   RETURN;
  END;
 END IF;
 SELECT l.document_json INTO STRICT lunch$b$;
 original text;amended text;metadata jsonb;
BEGIN
 SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT original,metadata
 FROM pg_proc p WHERE p.oid=fn AND p.proowner=current_user::regrole
  AND public.static_weekly_digest_text(p.prosrc)='93054ff22b03d1ee14ff3778b751be2d12be1e4ff66dca680837a203154293ac';
 IF length(original)-length(replace(original,needle,''))<>length(needle)
 THEN RAISE EXCEPTION 'Regular-week delivery check changed';END IF;
 amended:=replace(original,needle,insertion);
 IF replace(amended,insertion,needle)<>original THEN RAISE EXCEPTION 'Dated delivery inverse differs';END IF;
 EXECUTE amended;
 IF pg_get_functiondef(fn) IS DISTINCT FROM amended OR metadata IS DISTINCT FROM
  (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=fn)
 THEN RAISE EXCEPTION 'Regular-week delivery function authority changed';END IF;
END $history$;


-- Match each complete predecessor and require an exact inverse. Do not
-- change ownership, function identity, search paths, privileges or security.
DO $dispatch$
DECLARE x record;fn regprocedure;original text;definition text;metadata jsonb;entry jsonb;
 needle text;replacement text;step integer;
BEGIN
 FOR x IN SELECT * FROM (VALUES
 ('public.static_weekly_read_regular_week_absence_basis(uuid,uuid,uuid,date,bigint)',
  'f8bd02f35f17669804202190085ca1cfe64116f9620ff697dc376da06406330c',
  jsonb_build_array(jsonb_build_array($a$ RETURN result||jsonb_build_object('basisDigest',public.static_weekly_digest_jsonb(result));$a$,
   $b$ -- A complete return has no remaining exceptions. Preserve its exact
 -- accepted identities so that a subsequent callout cannot mistake it
 -- for a never-edited frame or substitute another person's schedule.
 IF dated AND before_facts='[]'::jsonb THEN
  DECLARE restored jsonb;
  BEGIN
   SELECT jsonb_build_object('operationId',c.operation_id,'revision',c.accepted_revision,
     'assignmentsDigest',public.static_weekly_digest_jsonb(env->'assignments'),
     'loanDigest',public.static_weekly_digest_jsonb(prior.document_json->'loans'),
     'responsibilityDigest',public.static_weekly_digest_jsonb(prior.document_json->'responsibilities'),
     'frame',c.accepted_receipt#>ARRAY['projections',p_frame::text]) INTO STRICT restored
    FROM public.static_weekly_staffing_commands c WHERE c.operation_id::text=auth->>'operationId'
     AND c.state='ACCEPTED' AND c.command_kind='cancel_absence' AND bases='[]'::jsonb;
   result:=result||jsonb_build_object('acceptedReturn',restored);
  END;
 END IF;
 RETURN result||jsonb_build_object('basisDigest',public.static_weekly_digest_jsonb(result));$b$))),

 ('public.static_weekly_read_regular_week_continuation(uuid,uuid,uuid,text,text)',
  '7891cd7aa757d8e157f47b655c606912165024e3ea4fe3d9a5a7a25097179a20',
  jsonb_build_array(
   jsonb_build_array($a$GROUP BY q.week_start HAVING count(*)<>1)$a$,
    $b$GROUP BY q.week_start HAVING
    count(*) FILTER(WHERE q.projection_envelope#>>'{adapter,schema}'='custodial.regular-week-adapter.v1')<>1
    OR count(*) FILTER(WHERE q.projection_envelope#>>'{adapter,schema}' IN
      ('custodial.regular-week-adapter.v1','custodial.regular-week-dated-adapter.v1'))<>count(*))$b$),
   jsonb_build_array($a$ basis:=public.static_weekly_read_regular_week_basis(p_manager,d);$a$,
    $b$ -- Every later row requires its own original, approved command and relief proof.
 DECLARE history record;
 BEGIN
  FOR history IN SELECT q.projection_id,c.accepted_revision FROM public.weekly_schedule_compiled_projections q
   LEFT JOIN public.static_weekly_staffing_commands c ON c.operation_id::text=q.projection_envelope#>>'{authority,operationId}'
   WHERE q.publication_id=p_publication AND q.projection_envelope#>>'{adapter,schema}'='custodial.regular-week-dated-adapter.v1'
  LOOP
   PERFORM custodial_coverall.assert_regular_week_delivery(p_publication,history.projection_id,history.accepted_revision);
  END LOOP;
 END;
 basis:=public.static_weekly_read_regular_week_basis(p_manager,d);$b$))),

 ('public.static_weekly_v11_accept_staffing_command(uuid,text,uuid,uuid)',
  '75d87fb8b2215665e81355effd0876b9cedf2ac5595028ccc48ea09d76f12391',
  jsonb_build_array(
   jsonb_build_array($a$ v_prior_refresh:=public.static_weekly_v11_read_current_refresh_targets($a$,
    $b$ -- Rebuild from the PREPARED before-image while the existing owner
 -- holds the authority lock, before advancing the one staffing revision.
 perform custodial_coverall.check_regular_week_stage(command.operation_id,p_manager_id,v_candidates,command.publication_vector);
 v_prior_refresh:=public.static_weekly_v11_read_current_refresh_targets($b$),
   jsonb_build_array($a$  -- BEGIN PRIVATE ORIGINAL-PENDING APPROVED ACCEPT
  IF $a$,$b$  -- BEGIN PRIVATE ORIGINAL-PENDING APPROVED ACCEPT
  IF v_payload#>>'{envelope,adapter,schema}'='custodial.regular-week-dated-adapter.v1' THEN
   v_reused:=false;
   v_projection_response:=custodial_coverall.regular_week_materialize_projection(
    (v_payload->>'publicationId')::uuid,v_projection_candidate.service_date,v_payload->>'exceptionSetDigest',
    v_payload->>'compilerVersion',v_payload->'objective',v_payload->'metrics',v_payload->>'replayDigest',
    v_payload->'envelope',command.expected_revision,p_manager_id,actor->>'manager_name',v_payload->>'idempotencyKey');
   v_projection:=(v_projection_response#>>'{data,projection_id}')::uuid;
   IF NOT EXISTS(SELECT FROM public.weekly_schedule_compiled_projections p WHERE p.projection_id=v_projection
      AND p.projection_envelope=v_payload->'envelope' AND p.compiled_by_manager_id=p_manager_id)
   THEN RAISE EXCEPTION 'Saved regular staffing differs from the Manager preview';END IF;
  ELSIF $b$),
   jsonb_build_array($a$  if (v_payload#>'{envelope,authority}') ? 'datedOperations' then$a$,
    $b$  if v_payload#>>'{envelope,adapter,schema}'='custodial.regular-week-dated-adapter.v1' then
   perform custodial_coverall.save_regular_week_dated_lunch(v_projection,v_lunch,p_manager_id,command.operation_id);
  elsif (v_payload#>'{envelope,authority}') ? 'datedOperations' then$b$),
   jsonb_build_array($a$ return v_receipt||jsonb_build_object('replayed',false);$a$,
    $b$ -- A reader must be able to prove the saved rows from the completed
 -- receipt before this transaction is allowed to commit.
 for v_projection_candidate in select service_date,payload_json from public.static_weekly_staffing_staged_candidates
  where operation_id=command.operation_id and candidate_kind='projection'
   and payload_json#>>'{envelope,adapter,schema}'='custodial.regular-week-dated-adapter.v1' loop
  v_projection:=(v_projection_map#>>array[v_projection_candidate.service_date::text,'projection_id'])::uuid;
  select payload_json into strict v_lunch from public.static_weekly_staffing_staged_candidates
   where operation_id=command.operation_id and candidate_kind='lunch' and service_date=v_projection_candidate.service_date;
  perform custodial_coverall.require_current_staffing_lunch_proof(v_projection,v_lunch);
 end loop;
 return v_receipt||jsonb_build_object('replayed',false);$b$))),
 ('public.static_weekly_v11_staged_projection_digest_matches(uuid,text,uuid)',
  '3453d848ffccd041d10d140b81c3f5fac04d25941f003875c13d5d27a82c697e',
  jsonb_build_array(jsonb_build_array($a$  -- BEGIN PRIVATE ORIGINAL-PENDING BATCH DIGEST$a$,
   $b$  IF candidate.payload_json#>>'{envelope,adapter,schema}'='custodial.regular-week-dated-adapter.v1' THEN
   PERFORM custodial_coverall.require_regular_week_batch(p_operation_id,p_manager_id,
    (candidate.payload_json->>'publicationId')::uuid,(candidate.payload_json->>'serviceDate')::date,
    candidate.payload_json->'envelope',candidate.payload_json#>'{envelope,applied_exceptions}');
   expected_digest:=public.static_weekly_digest_jsonb(jsonb_build_object(
    'publication_id',(candidate.payload_json->>'publicationId')::uuid,'week_start',(candidate.payload_json->>'serviceDate')::date,
    'exception_set_digest',candidate.payload_json->>'exceptionSetDigest','compiler_version',candidate.payload_json->>'compilerVersion',
    'objective',candidate.payload_json->'objective','metrics',candidate.payload_json->'metrics','replay_digest',candidate.payload_json->>'replayDigest',
    'projection_envelope_identity',candidate.payload_json#>>'{envelope,database_projection_identity}','attestation',NULL));
   IF expected_digest=p_content_digest THEN matches:=matches+1;END IF;
   CONTINUE;
  END IF;
  -- BEGIN PRIVATE ORIGINAL-PENDING BATCH DIGEST$b$))),
 ('custodial_coverall.assert_regular_week_native_projection(jsonb,uuid,date,jsonb)',
  'b847ac2bb534ba4de7317c588d865e23142b97108acc3031343539fa06cf36ca',
  jsonb_build_array(jsonb_build_array($a$ IF exceptions IS DISTINCT FROM '[]'::jsonb$a$,
   $b$ IF env#>>'{adapter,schema}'='custodial.regular-week-dated-adapter.v1' THEN
  PERFORM custodial_coverall.require_regular_week_batch((env#>>'{authority,operationId}')::uuid,
   (SELECT prepared_by_manager_id FROM public.static_weekly_staffing_commands
    WHERE operation_id=(env#>>'{authority,operationId}')::uuid),pub,d,env,exceptions);
  RETURN;
 END IF;
 IF exceptions IS DISTINCT FROM '[]'::jsonb$b$))),
 ('custodial_coverall.require_current_staffing_lunch_proof(uuid,jsonb)',
  '417e1f92f8549da2dcd316b93b1a03306449c9310c963c2e7c58b678c698c522',
  jsonb_build_array(jsonb_build_array($a$ if projection.projection_envelope#>>'{adapter,schema}'='custodial.regular-week-adapter.v1' then$a$,
   $b$ if projection.projection_envelope#>>'{adapter,schema}'='custodial.regular-week-dated-adapter.v1' then
  if not exists(
   select from custodial_coverall.manual_lunch_admission_proofs pr
   join public.weekly_schedule_lunch_documents l using(projection_id,document_identity)
   join public.static_weekly_staffing_commands c on c.operation_id::text=projection.projection_envelope#>>'{authority,operationId}'
   join public.static_weekly_staffing_staged_candidates z on z.operation_id=c.operation_id and z.candidate_kind='projection'
    and z.service_date=projection.week_start and z.payload_json->'envelope'=projection.projection_envelope
   join public.static_weekly_staffing_staged_candidates h on h.operation_id=c.operation_id and h.candidate_kind='lunch'
    and h.service_date=projection.week_start and h.payload_json=p_document
   join public.static_weekly_sch022_staffing_witnesses w on w.operation_id=c.operation_id and w.manager_id=c.prepared_by_manager_id
    and w.preview_digest=c.preview_digest
   where pr.projection_id=p_projection and pr.document_identity=p_document->>'document_identity'
    and pr.validator_fingerprint=custodial_coverall.regular_week_dated_fingerprint()
    and pr.full_projection_json=to_jsonb(projection) and pr.full_document_json=p_document and l.document_json=p_document
    and pr.projection_digest=public.static_weekly_digest_jsonb(to_jsonb(projection))
    and pr.document_digest=public.static_weekly_digest_jsonb(p_document)
    and l.accepted_by_manager_id=c.prepared_by_manager_id and projection.compiled_by_manager_id=c.prepared_by_manager_id
    and custodial_coverall.regular_week_accepted_command(c.operation_id,c.employee_id,c.absence_kind,c.start_date,c.end_date,
     c.target_absence_id,c.prepared_by_manager_id,c.accepted_revision)
    and c.accepted_receipt->>'candidate_set_digest'=c.candidate_set_digest and c.accepted_receipt->>'preview_digest'=c.preview_digest
    and c.accepted_receipt#>>array['projections',projection.week_start::text,'projection_id']=p_projection::text
    and c.accepted_receipt#>>array['projections',projection.week_start::text,'publication_id']=projection.publication_id::text
    and c.accepted_receipt#>>array['projections',projection.week_start::text,'projection_identity']=projection.projection_envelope->>'database_projection_identity'
    and c.accepted_receipt#>>array['projections',projection.week_start::text,'lunch_document_identity']=pr.document_identity)
  then raise exception 'Exact accepted regular staffing receipt unavailable' using errcode='55000';end if;
  return;
 end if;
 if projection.projection_envelope#>>'{adapter,schema}'='custodial.regular-week-adapter.v1' then$b$))),
 ('public.static_weekly_v8_read_lunch_document(date)',
  'ba4043c9f545222cecf0d5f9c4e9b2d81b82c27ab7a75535945f0c7ec5c2c3b0',
  jsonb_build_array(jsonb_build_array($a$'custodial.regular-week-adapter.v1')$a$,
   $b$'custodial.regular-week-adapter.v1','custodial.regular-week-dated-adapter.v1')$b$))),
 ('public.static_weekly_v8_read_lunch_segments_dated_base(date)',
  '73a2329be316f68fe0e1aca9bfe3e333e98430a4c85bbb5256edb2f0305026af',
  jsonb_build_array(jsonb_build_array($a$select p.projection_envelope#>>'{adapter,schema}'='custodial.regular-week-adapter.v1'$a$,
   $b$select p.projection_envelope#>>'{adapter,schema}' in ('custodial.regular-week-adapter.v1','custodial.regular-week-dated-adapter.v1')$b$))),
 ('public.static_weekly_v5_read_employee_day_dated_base(date,uuid,timestamptz)',
  'bb1ff53f4f7b450bb9262513a115e985c62687ca43c0f2e3736e8e7ab4172eba',
  jsonb_build_array(jsonb_build_array($a$and p.projection_envelope#>>'{adapter,schema}'='custodial.regular-week-adapter.v1'$a$,
   $b$and p.projection_envelope#>>'{adapter,schema}' in ('custodial.regular-week-adapter.v1','custodial.regular-week-dated-adapter.v1')$b$)))
 ) items(signature,expected,steps) LOOP
  fn:=x.signature::regprocedure;
  SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT original,metadata FROM pg_proc p
   WHERE p.oid=fn AND p.proowner=current_user::regrole;
  IF public.static_weekly_digest_text(original) IS DISTINCT FROM x.expected
  THEN RAISE EXCEPTION 'Regular staffing predecessor changed for %',x.signature;END IF;
  definition:=original;
  FOR entry IN SELECT value FROM jsonb_array_elements(x.steps) LOOP
   needle:=entry->>0;replacement:=entry->>1;
   IF length(definition)-length(replace(definition,needle,''))<>length(needle)
   THEN RAISE EXCEPTION 'Regular staffing change boundary differs for %',x.signature;END IF;
   definition:=replace(definition,needle,replacement);
  END LOOP;
  original:=definition;
  FOR step IN REVERSE jsonb_array_length(x.steps)-1..0 LOOP
   entry:=x.steps->step;
   original:=replace(original,entry->>1,entry->>0);
  END LOOP;
  IF original IS DISTINCT FROM pg_get_functiondef(fn) THEN RAISE EXCEPTION 'Unrelated staffing edit';END IF;
  EXECUTE definition;
  IF pg_get_functiondef(fn) IS DISTINCT FROM definition OR metadata IS DISTINCT FROM
   (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=fn)
  THEN RAISE EXCEPTION 'Staffing reader or writer authority changed';END IF;
 END LOOP;
END $dispatch$;


-- Manager-only frame proof. Never return the command, pending absences or
-- the private candidate set. The normal Manager snapshot supplies duties.
CREATE FUNCTION public.static_weekly_read_regular_week_frame(
 manager uuid,pub uuid,first_day date,expected uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $frame$
DECLARE saved jsonb;s record;q public.weekly_schedule_compiled_projections%rowtype;doc jsonb;proof jsonb;env jsonb;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 PERFORM public.static_weekly_v3_manager_actor(manager);
 saved:=public.static_weekly_read_published_regular_week(manager,pub);
 SELECT * INTO STRICT s FROM public.static_weekly_v6_schedule_authority_state(first_day);
 IF saved IS NULL OR expected IS NULL OR first_day IS NULL OR s.projection_id IS DISTINCT FROM expected
 OR s.projection_status IS DISTINCT FROM 'current' OR s.publication_id IS DISTINCT FROM pub
 OR s.week_start IS DISTINCT FROM first_day OR s.version_id::text IS DISTINCT FROM saved#>>'{receipt,versionId}'
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Regular week projection changed. Reopen the requested dates.'; END IF;
 SELECT * INTO STRICT q FROM public.weekly_schedule_compiled_projections WHERE projection_id=expected
  AND week_start=first_day AND week_end=first_day+6 AND version_id=s.version_id AND publication_id=pub;
 env:=q.projection_envelope;
 PERFORM custodial_coverall.assert_regular_week_delivery(pub,expected,s.projection_authority_revision);
 proof:=jsonb_build_object('schema','custodial.regular-week-frame.v1','publicationId',pub,'versionId',s.version_id,
  'projectionId',expected,'frameStart',first_day,'revision',s.projection_authority_revision,
  'adapter',env#>'{adapter,schema}','replayDigest',q.replay_digest);
 IF env#>>'{adapter,schema}'='custodial.regular-week-dated-adapter.v1' THEN
  SELECT document_json INTO STRICT doc FROM public.weekly_schedule_lunch_documents WHERE projection_id=expected;
  proof:=proof||jsonb_build_object('sourceDigest',env#>'{authority,baselineInputDigest}',
   'reviewedDigest',env#>'{authority,reviewedDigest}','availability',env#>'{authority,projectionAvailability}',
   'authorityDigest',q.authority_digest,'assignmentsDigest',public.static_weekly_digest_jsonb(env->'assignments'),
   'lunchDocument',doc);
 ELSIF env#>>'{adapter,schema}' IS DISTINCT FROM 'custodial.regular-week-adapter.v1' THEN
  RAISE EXCEPTION 'Unrecognized registered projection';
 END IF;
 RETURN saved||jsonb_build_object('frame',proof);
END $frame$;
REVOKE ALL ON FUNCTION public.static_weekly_read_regular_week_frame(uuid,uuid,date,uuid)
 FROM PUBLIC,anon,authenticated,service_role,custodial_application_reader,static_weekly_release_operator;
GRANT EXECUTE ON FUNCTION public.static_weekly_read_regular_week_frame(uuid,uuid,date,uuid) TO static_weekly_control_plane;


DO $access$
DECLARE endpoint regprocedure:='public.static_weekly_read_regular_week_frame(uuid,uuid,date,uuid)'::regprocedure;
 fn regprocedure;
BEGIN
 FOREACH fn IN ARRAY ARRAY[endpoint,
   'custodial_coverall.save_regular_week_dated_lunch(uuid,jsonb,uuid,uuid)'::regprocedure,
   'custodial_coverall.require_regular_week_batch(uuid,uuid,uuid,date,jsonb,jsonb)'::regprocedure,
   'custodial_coverall.regular_week_dated_fingerprint()'::regprocedure] LOOP
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=fn AND p.proowner=current_user::regrole
    AND p.proowner=(SELECT proowner FROM pg_proc WHERE oid='public.static_weekly_v11_accept_staffing_command(uuid,text,uuid,uuid)'::regprocedure)
    AND p.prosecdef=(fn=endpoint) AND p.proconfig=ARRAY['search_path=pg_catalog, public']
    AND NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner
      AND (fn<>endpoint OR a.grantee<>'static_weekly_control_plane'::regrole OR a.privilege_type<>'EXECUTE' OR a.is_grantable)))
   OR has_function_privilege('static_weekly_control_plane',fn,'EXECUTE') IS DISTINCT FROM (fn=endpoint)
  THEN RAISE EXCEPTION 'Unexpected regular staffing access for %',fn;END IF;
 END LOOP;
END $access$;

COMMIT;
