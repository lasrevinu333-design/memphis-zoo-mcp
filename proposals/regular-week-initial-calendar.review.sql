-- Noninstalled. Continue the original fixed seven-person publication only.
-- No browser route, Manager credential, new assignment input or login.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,public;

-- One immutable projection command already records the actor, expected
-- revision and resulting projection. Bind its key to BOTH the confirmed
-- baseline and the exact due dates. Never manufacture a Manager request.
CREATE FUNCTION custodial_coverall.initial_calendar_receipt(p_binding uuid,p_projection uuid,p_revision bigint)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $receipt$
 SELECT jsonb_build_object('schema','custodial.approved-calendar-receipt.v1','status','PERSISTED_CURRENT',
   'pattern','MANUAL_INITIAL','executionId',cmd.actor_manager_id,'operationId',cmd.command_id,
   'approvedBy',b.initial_manager_id,'key',cmd.idempotency_key,'basisDigest',right(cmd.idempotency_key,64),
   'publicationId',p.publication_id,'sourceId',b.source_id,'versionId',p.version_id,
   'reviewedDigest',b.initial_receipt_digest,'projectionId',p.projection_id,'authorityRevision',r.authority_revision,
   'frameStart',p.week_start,'frameEnd',p.week_end,'publishedThrough',p.week_end,'lunchDocumentIdentity',l.document_identity)
 FROM custodial_coverall.manual_application_bindings b
 JOIN public.weekly_schedule_compiled_projections p ON p.publication_id=b.publication_id AND p.version_id=b.version_id
 JOIN public.weekly_schedule_lunch_documents l USING(projection_id)
 JOIN public.weekly_schedule_authority_revisions r ON r.authority_revision=p_revision
 JOIN public.weekly_schedule_command_receipts cmd ON cmd.command_id=r.command_id
 JOIN public.static_weekly_approved_initial_confirmations initial ON initial.publication_id=b.publication_id
   AND initial.manager_id=b.initial_manager_id AND initial.idempotency_key=b.initial_idempotency_key
   AND initial.request_json=b.initial_request_json AND initial.receipt_json=b.initial_receipt_json
   AND initial.projection_id=b.initial_projection_id
 JOIN custodial_coverall.manual_lunch_admission_proofs proof ON proof.projection_id=p.projection_id
   AND proof.document_identity=l.document_identity
 WHERE b.operation_id=p_binding AND b.origin='MANUAL_INITIAL' AND b.regular_week_publication_id IS NULL
   AND b.initial_receipt_digest=public.static_weekly_digest_jsonb(initial.receipt_json)
   AND p.projection_id=p_projection AND p.week_start>b.frame_start AND mod(p.week_start-b.frame_start,7)=0
   AND p.week_end=p.week_start+6 AND p.projection_envelope#>>'{adapter,schema}'='custodial.approved-manual-recurring-reference-adapter.v1'
   AND p.projection_envelope#>>'{authority,compilerInput,version,lunchCoveragePolicy,sourceDigest}'=
     'fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58'
   AND cmd.actor_manager_id='2601a2c9-6815-479f-95bc-7ce692ad1f45' AND b.initial_manager_id<>cmd.actor_manager_id
   AND cmd.actor_manager_name_snapshot='Approved schedule calendar'
   AND cmd.command_type='materialize_projection' AND cmd.expected_revision=p_revision-1
   AND cmd.idempotency_key~('^initial-week-calendar-'||b.initial_receipt_digest||'-[0-9a-f]{64}$')
   AND cmd.response_json#>>'{data,projection_id}'=p_projection::text AND cmd.response_json->>'revision'=p_revision::text
   AND p.compiled_by_manager_id=cmd.actor_manager_id AND l.accepted_by_manager_id=cmd.actor_manager_id
   AND proof.full_projection_json=to_jsonb(p) AND proof.full_document_json=l.document_json
$receipt$;
REVOKE ALL ON FUNCTION custodial_coverall.initial_calendar_receipt(uuid,uuid,bigint)
 FROM PUBLIC,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;

-- Employee reads use the same original binding. An interactive confirmation
-- trigger always supplies an operation ID and must retain its original checks.
DO $readers$
DECLARE f regprocedure:='custodial_coverall.manual_recurring_projection_accepted(uuid,uuid,bigint,uuid)'::regprocedure;
 original text:=pg_get_functiondef(f);changed text;previous jsonb;
 anchor text:=' IF p_projection=b.original_projection_id THEN RETURN false;END IF;';
 branch text:=$branch$
 IF p_operation IS NULL AND p.compiled_by_manager_id='2601a2c9-6815-479f-95bc-7ce692ad1f45' THEN
  RETURN custodial_coverall.initial_calendar_receipt(p_binding,p_projection,p_revision) IS NOT NULL;
 END IF;$branch$;
BEGIN
 SELECT to_jsonb(t)-'prosrc' INTO STRICT previous FROM pg_proc t WHERE t.oid=f AND t.prosecdef AND t.proowner=current_user::regrole
  AND public.static_weekly_digest_text(t.prosrc)='7130e1d3da6440f75e19f12ec5dc1c62d343339487f21423d35db152bd4ecd69';
 IF length(original)-length(replace(original,anchor,''))<>length(anchor)
 THEN RAISE EXCEPTION 'Unexpected original approval reader';END IF;
 changed:=replace(original,anchor,anchor||branch);
 IF replace(changed,branch,'')<>original THEN RAISE EXCEPTION 'Original approval reader changed';END IF;
 EXECUTE changed;
 IF (SELECT to_jsonb(t)-'prosrc' FROM pg_proc t WHERE t.oid=f) IS DISTINCT FROM previous
 THEN RAISE EXCEPTION 'Original approval reader metadata changed';END IF;
END $readers$;

-- The admitted seven-person repeat is immutable. An employee day can
-- consult its lunch data several times. Reuse the exact stored proof
-- only for this actor and adapter, with the current validator fingerprint.
DO $proof$
DECLARE f regprocedure:='public.static_weekly_v8_read_lunch_document(date)'::regprocedure;
 original text:=pg_get_functiondef(f);changed text;previous jsonb;
 anchor text:='  perform public.static_weekly_v8_assert_lunch_document(stored.projection_id,stored.document_json);';
 branch text:=$branch$  if exists(select from public.weekly_schedule_compiled_projections issued
   where issued.projection_id=stored.projection_id
    and issued.compiled_by_manager_id='2601a2c9-6815-479f-95bc-7ce692ad1f45'
    and issued.projection_envelope#>>'{adapter,schema}'='custodial.approved-manual-recurring-reference-adapter.v1') then
   perform custodial_coverall.require_lunch_admission_proof(stored.projection_id,stored.document_json);
  else
   perform public.static_weekly_v8_assert_lunch_document(stored.projection_id,stored.document_json);
  end if;$branch$;
BEGIN
 SELECT to_jsonb(t)-'prosrc' INTO STRICT previous FROM pg_proc t WHERE t.oid=f AND t.prosecdef AND t.proowner=current_user::regrole
  AND public.static_weekly_digest_text(original)='8200779587ce3f1c62de25dd1fbd64e545087e38b0db48bc66f4deed51470273';
 IF length(original)-length(replace(original,anchor,''))<>length(anchor)
 THEN RAISE EXCEPTION 'Unexpected original lunch reader';END IF;
 changed:=replace(original,anchor,branch);
 IF replace(changed,branch,anchor)<>original THEN RAISE EXCEPTION 'Unexplained lunch reader change';END IF;
 EXECUTE changed;
 IF (SELECT to_jsonb(t)-'prosrc' FROM pg_proc t WHERE t.oid=f) IS DISTINCT FROM previous
 THEN RAISE EXCEPTION 'Original lunch reader metadata changed';END IF;
END $proof$;

CREATE FUNCTION public.static_weekly_issue_initial_calendar(p_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $issue$
DECLARE executor_id constant uuid:='2601a2c9-6815-479f-95bc-7ce692ad1f45';
 c jsonb;sid uuid;pub uuid;binding uuid;rev bigint;d date;key text;base jsonb;original_lunch jsonb;
 components jsonb;env jsonb;doc jsonb;outcome jsonb;pid uuid;projection public.weekly_schedule_compiled_projections%rowtype;
 fingerprint text;receipt jsonb;state_row record;reopened jsonb;day_at date;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 IF p_digest IS NULL OR p_digest!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Current calendar reference required';END IF;
 PERFORM public.custodial_begin_application_mutation();
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 IF EXISTS(SELECT FROM public.ops_manager_managers WHERE manager_id=executor_id)
  OR EXISTS(SELECT FROM public.employees WHERE id=executor_id)
  OR EXISTS(SELECT FROM public.static_weekly_recurring_dependency_changes WHERE owner_xid=pg_current_xact_id())
 THEN RAISE EXCEPTION 'Separate calendar transaction required';END IF;

 -- Unknown prior commit. Return the original receipt only. A scheduled
 -- check always reopens the current calendar before reporting success.
 SELECT custodial_coverall.initial_calendar_receipt(b.operation_id,p.projection_id,r.authority_revision)
 INTO receipt FROM public.weekly_schedule_command_receipts cmd
 JOIN public.weekly_schedule_authority_revisions r USING(command_id)
 JOIN public.weekly_schedule_compiled_projections p ON p.projection_id=(cmd.response_json#>>'{data,projection_id}')::uuid
 JOIN custodial_coverall.manual_application_bindings b USING(publication_id)
 WHERE cmd.actor_manager_id=executor_id AND cmd.idempotency_key='initial-week-calendar-'||b.initial_receipt_digest||'-'||p_digest;
 IF FOUND THEN
  IF receipt IS NULL THEN RAISE EXCEPTION 'Original approval receipt unavailable';END IF;
  RETURN receipt;
 END IF;
 c:=public.static_weekly_approved_calendar();
 IF c->>'state' IS DISTINCT FROM 'DUE' OR c->>'pattern' IS DISTINCT FROM 'MANUAL_INITIAL'
   OR c->>'basisDigest' IS DISTINCT FROM p_digest
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Reopen the original approved week';END IF;
 d:=(c->>'frameStart')::date;pub:=(c->>'publicationId')::uuid;sid:=(c->>'sourceId')::uuid;
 rev:=(c->>'authorityRevision')::bigint;binding:=(c->>'bindingId')::uuid;
 key:='initial-week-calendar-'||(c->>'reviewDigest')||'-'||p_digest;
 SELECT a.feasibility#>'{initialBaseline,projection}',a.feasibility->'lunchDocument' INTO STRICT base,original_lunch
 FROM public.static_weekly_approved_initial_baselines a
 WHERE a.source_id=sid AND a.effective_start=(c->>'origin')::date AND a.effective_start<d;
 IF base->>'database_projection_identity' IS DISTINCT FROM public.static_weekly_digest_jsonb(base-'database_projection_identity')
  OR original_lunch->>'document_identity' IS DISTINCT FROM public.static_weekly_digest_jsonb(original_lunch-'document_identity')
  OR base#>>'{authority,compilerInput,version,lunchCoveragePolicy,sourceDigest}' IS DISTINCT FROM
    'fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58'
  OR public.static_weekly_digest_text(pg_get_functiondef('public.static_weekly_manual_repeat_components(uuid,date)'::regprocedure))
    IS DISTINCT FROM '073684198bbe4d8e2fd9e8592b75d95ad835deca5f107187abd6d48b07347c12'
  OR public.static_weekly_digest_text(pg_get_functiondef('public.static_weekly_v8_assert_lunch_document(uuid,jsonb)'::regprocedure))
    IS DISTINCT FROM '6cc9a3a32bcc1456402341e99c413320d5b414f5097c34b60265ab2e48190023'
 THEN RAISE EXCEPTION 'Accepted seven-person projection or lunch validation changed';END IF;
 base:=NULL;original_lunch:=NULL;
 components:=public.static_weekly_manual_repeat_components(sid,d);
 env:=components->'projection';doc:=components->'lunchDocument';components:=NULL;
 IF jsonb_array_length(env->'assignments') IS DISTINCT FROM 323 OR jsonb_array_length(doc->'loans') IS DISTINCT FROM 35
 OR env->>'week_start' IS DISTINCT FROM d::text OR env->>'week_end' IS DISTINCT FROM (d+6)::text
 THEN RAISE EXCEPTION 'Original seven-person calendar changed';END IF;
 PERFORM public.static_weekly_manual_assert_lunch_lineage(env,doc,pub,d);
 outcome:=public.static_weekly_manual_repeat_materialize_projection(pub,d,public.static_weekly_digest_jsonb('[]'::jsonb),
  env->>'compiler_version',env->'objective',env->'metrics',env->>'replay_digest',env,rev,executor_id,'Approved schedule calendar',key);
 pid:=(outcome#>>'{data,projection_id}')::uuid;
 SELECT * INTO STRICT projection FROM public.weekly_schedule_compiled_projections
  WHERE projection_id=pid AND publication_id=pub AND version_id=(c->>'versionId')::uuid
  AND projection_envelope=env AND compiled_by_manager_id=executor_id AND outcome->>'revision'=(rev+1)::text;
 PERFORM custodial_coverall.assert_regular_week_work(pid,pub,projection.version_id,env);
 SELECT * INTO STRICT state_row FROM public.static_weekly_v6_schedule_authority_state(d);
 IF state_row.projection_id IS DISTINCT FROM pid OR state_row.projection_status IS DISTINCT FROM 'current'
 THEN RAISE EXCEPTION 'New original period is not current';END IF;
 fingerprint:=custodial_coverall.lunch_validator_fingerprint();
 PERFORM public.static_weekly_v8_assert_lunch_document(pid,doc);
 INSERT INTO public.weekly_schedule_lunch_documents(projection_id,document_identity,document_json,accepted_by_manager_id)
 VALUES(pid,doc->>'document_identity',doc,executor_id);
 INSERT INTO custodial_coverall.manual_lunch_admission_proofs(projection_id,document_identity,validator_fingerprint,
  projection_digest,document_digest,full_projection_json,full_document_json)
 VALUES(pid,doc->>'document_identity',fingerprint,public.static_weekly_digest_jsonb(to_jsonb(projection)),
  public.static_weekly_digest_jsonb(doc),to_jsonb(projection),doc);
 IF fingerprint IS NULL OR fingerprint IS DISTINCT FROM custodial_coverall.lunch_validator_fingerprint()
 THEN RAISE EXCEPTION 'Original lunch validation changed';END IF;
 PERFORM custodial_coverall.require_lunch_admission_proof(pid,doc);
 receipt:=custodial_coverall.initial_calendar_receipt(binding,pid,rev+1);
 IF receipt IS NULL OR receipt->>'key' IS DISTINCT FROM key THEN RAISE EXCEPTION 'Original calendar receipt missing';END IF;
 FOR i IN 0..6 LOOP
  day_at:=d+i;
  SELECT * INTO STRICT state_row FROM public.static_weekly_v6_schedule_authority_state(day_at);
  reopened:=public.static_weekly_v8_read_lunch_document(day_at);
  IF state_row.projection_status IS DISTINCT FROM 'current' OR state_row.projection_id IS DISTINCT FROM pid
   OR state_row.projection_authority_revision IS DISTINCT FROM rev+1
   OR reopened->>'projection_id' IS DISTINCT FROM pid::text
   OR reopened->>'document_identity' IS DISTINCT FROM doc->>'document_identity'
   OR reopened->>'persistence_status' IS DISTINCT FROM 'PERSISTED' OR reopened->>'service_date' IS DISTINCT FROM day_at::text
  THEN RAISE EXCEPTION 'Unverified daily lunch record';END IF;
  PERFORM custodial_coverall.reconcile_manual_application_date(day_at);
  IF EXISTS(SELECT FROM jsonb_array_elements(env#>'{authority,projectionAvailability}') t
   WHERE t->>'serviceDate'=day_at::text AND NOT EXISTS(
    SELECT FROM custodial_coverall.manual_application_intents i WHERE i.publication_id=pub AND i.projection_id=pid
     AND i.service_date=day_at AND i.authority_revision=rev+1 AND i.lunch_document_identity=doc->>'document_identity'
     AND i.employee_id=(t->>'incumbentPersonId')::uuid))
  THEN RAISE EXCEPTION 'Original period is missing a scheduled employee';END IF;
 END LOOP;
 IF (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton) IS DISTINCT FROM rev+1
  OR public.static_weekly_v15_read_recurring_generation() IS DISTINCT FROM (c->>'generation')::bigint
  OR EXISTS(SELECT FROM public.static_weekly_recurring_dependency_changes WHERE owner_xid=pg_current_xact_id())
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Original approval changed';END IF;
 RETURN receipt;
END $issue$;
REVOKE ALL ON FUNCTION public.static_weekly_issue_initial_calendar(text)
 FROM PUBLIC,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;
GRANT EXECUTE ON FUNCTION public.static_weekly_issue_initial_calendar(text) TO static_weekly_control_plane;
COMMIT;
