-- Noninstalled read proposal after the regular-week continuation candidate.
-- Only a before-image for PREPARING / PREPARED. No admission or publication.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,public;

-- The compiler resolves slot IDs at read time. Recover employee and operation
-- identity independently. Check cancellation receipts even when the entire
-- remaining window has disappeared from the compiler output.
CREATE FUNCTION custodial_coverall.regular_week_accepted_command(
 p_operation uuid,p_employee uuid,p_kind text,p_from date,p_through date,p_target uuid,
 p_manager uuid,p_revision bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $fn$
 SELECT EXISTS(
  SELECT FROM public.static_weekly_staffing_commands c
  JOIN public.weekly_schedule_authority_revisions v ON v.command_id=c.operation_id
   AND v.authority_revision=c.accepted_revision AND v.operation='apply_staffing_command' AND v.actor_manager_id=p_manager
  JOIN public.static_weekly_staffing_command_receipts r ON r.operation_id=c.operation_id
   AND r.event_kind='ACCEPTED' AND r.actor_manager_id=p_manager AND r.semantic_digest=c.semantic_digest
   AND r.receipt_json=c.accepted_receipt AND r.receipt_digest=public.static_weekly_digest_jsonb(r.receipt_json)
  WHERE c.operation_id=p_operation AND c.state='ACCEPTED' AND c.authority_command_id=p_operation
   AND c.prepared_by_manager_id=p_manager AND c.confirmed_by_manager_id=p_manager
   AND c.expected_revision+1=p_revision AND c.accepted_revision=p_revision
   AND c.employee_id=p_employee AND c.start_date=p_from AND c.end_date=p_through
   AND c.command_kind=CASE WHEN p_target IS NULL THEN 'absence' ELSE 'cancel_absence' END
   AND c.target_absence_id IS NOT DISTINCT FROM p_target AND c.absence_kind IS NOT DISTINCT FROM p_kind
   AND c.semantic_body=jsonb_build_object('commandKind',c.command_kind,'employeeId',p_employee,'startDate',p_from,
    'endDate',p_through,'targetAbsenceId',p_target,'absenceKind',p_kind)
   AND c.semantic_digest=public.static_weekly_digest_jsonb(c.semantic_body)
   AND c.accepted_receipt->>'operation_id'=p_operation::text AND c.accepted_receipt->>'event'='ACCEPTED'
   AND c.accepted_receipt->>'semantic_digest'=c.semantic_digest AND c.accepted_receipt->>'authority_revision'=p_revision::text)
$fn$;

-- Preserve off-shift ledger facts as a separate partition. They still matter
-- to cancellation and the weekly exception digest, never to staffing counts.
CREATE FUNCTION custodial_coverall.regular_week_absence_day(
 p_date date,p_command jsonb,p_people jsonb,p_shifts jsonb,p_before jsonb,p_after jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $fn$
DECLARE
 sem jsonb:=p_command->'semanticBody';rev bigint:=(p_command->>'expectedRevision')::bigint;
 affected boolean:=p_date BETWEEN (sem->>'startDate')::date AND (sem->>'endDate')::date;
 item record;who jsonb;entry jsonb;accepted jsonb:='[]';prepared jsonb:='[]';result jsonb;
BEGIN
 FOR item IN
  SELECT a.*,x.accepted_operation_id AS cancellation,x.remaining_start_date,x.remaining_end_date,
    x.accepted_by_manager_id AS cancelled_by,x.accepted_revision AS cancelled_at_revision
  FROM public.static_weekly_staffing_absences a
  LEFT JOIN public.static_weekly_staffing_absence_cancellations x USING(absence_id)
  WHERE p_date BETWEEN a.start_date AND a.end_date ORDER BY a.employee_id,a.absence_id
 LOOP
  IF item.absence_id<>item.accepted_operation_id OR item.accepted_revision>rev
   OR NOT custodial_coverall.regular_week_accepted_command(item.absence_id,item.employee_id,item.absence_kind,
       item.start_date,item.end_date,NULL,item.accepted_by_manager_id,item.accepted_revision)
  THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Unverifiable accepted absence';END IF;
  IF item.cancellation IS NOT NULL THEN
   IF item.cancelled_at_revision>rev OR item.cancelled_at_revision<=item.accepted_revision
    OR item.remaining_start_date<item.start_date OR item.remaining_end_date<>item.end_date
    OR NOT custodial_coverall.regular_week_accepted_command(item.cancellation,item.employee_id,NULL,
     item.remaining_start_date,item.remaining_end_date,item.absence_id,item.cancelled_by,item.cancelled_at_revision)
   THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Unverifiable absence return';END IF;
   IF p_date BETWEEN item.remaining_start_date AND item.remaining_end_date THEN CONTINUE;END IF;
  END IF;
  SELECT p INTO STRICT who FROM jsonb_array_elements(p_people) p WHERE p->>'id'=item.employee_id::text;
  entry:=jsonb_build_object('absenceId',item.absence_id,'employeeId',item.employee_id,'slotId',who->'position','absenceKind',item.absence_kind);
  accepted:=accepted||jsonb_build_array(entry);
 END LOOP;
 prepared:=accepted;
 IF affected THEN
  SELECT p INTO STRICT who FROM jsonb_array_elements(p_people) p WHERE p->'id'=sem->'employeeId';
  IF sem->>'commandKind'='absence' THEN
   prepared:=prepared||jsonb_build_array(jsonb_build_object('absenceId',p_command->'operationId',
    'employeeId',who->'id','slotId',who->'position','absenceKind',sem->'absenceKind'));
  ELSIF sem->>'commandKind'='cancel_absence' AND p_command#>'{originalCancellationTarget,absenceId}'=sem->'targetAbsenceId'
   AND p_command#>'{originalCancellationTarget,employeeId}'=sem->'employeeId' THEN
   SELECT coalesce(jsonb_agg(a),'[]') INTO prepared FROM jsonb_array_elements(accepted) a
    WHERE NOT (a->'absenceId'=sem->'targetAbsenceId' AND a->'employeeId'=sem->'employeeId');
   IF jsonb_array_length(prepared)+1<>jsonb_array_length(accepted)
   THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Original dated absence not present';END IF;
  ELSE RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Original staffing command required';END IF;
 END IF;

 -- The two views must agree one-to-one, both before and after preparation.
 FOR item IN SELECT * FROM (VALUES(accepted,p_before,false),(prepared,p_after,true)) t(rows_json,facts,pending) LOOP
  IF EXISTS(SELECT FROM jsonb_array_elements(item.rows_json) z GROUP BY z->'absenceId' HAVING count(*)<>1)
   OR EXISTS(
    WITH expected AS (
     SELECT z->>'absenceId' op,z->>'absenceKind' kind,z->>'slotId' slot,
       CASE WHEN item.pending AND z->'absenceId'=p_command->'operationId' THEN NULL ELSE 'accepted' END status
      FROM jsonb_array_elements(item.rows_json) z
    ), actual AS (
     SELECT f->>'staffingAbsenceId' op,f->>'staffingAbsenceKind' kind,f#>>'{payload,slotId}' slot,f->>'status' status
      FROM jsonb_array_elements(item.facts) f WHERE f->>'serviceDate'=p_date::text AND f?'staffingAbsenceId'
    ) (SELECT * FROM expected EXCEPT ALL SELECT * FROM actual)
      UNION ALL (SELECT * FROM actual EXCEPT ALL SELECT * FROM expected))
  THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Dated employee, slot, or operation disagrees with staffing facts';END IF;
 END LOOP;
 WITH changes AS (
  SELECT a,false proposed FROM jsonb_array_elements(accepted) a UNION ALL
  SELECT a,true FROM jsonb_array_elements(prepared) a
 ), classified AS (
  SELECT *,EXISTS(SELECT FROM jsonb_array_elements(p_shifts) sh WHERE sh->'employeeId'=a->'employeeId') working FROM changes
 )
 SELECT jsonb_build_object('serviceDate',p_date,'shifts',p_shifts,
  'acceptedAbsences',coalesce(jsonb_agg(a ORDER BY a->>'employeeId',a->>'absenceId') FILTER(WHERE working AND NOT proposed),'[]'),
  'preparedAbsences',coalesce(jsonb_agg(a ORDER BY a->>'employeeId',a->>'absenceId') FILTER(WHERE working AND proposed),'[]'),
  'offShiftAcceptedAbsences',coalesce(jsonb_agg(a ORDER BY a->>'employeeId',a->>'absenceId') FILTER(WHERE NOT working AND NOT proposed),'[]'),
  'offShiftPreparedAbsences',coalesce(jsonb_agg(a ORDER BY a->>'employeeId',a->>'absenceId') FILTER(WHERE NOT working AND proposed),'[]'))
 INTO result FROM classified;
 RETURN result;
END $fn$;

CREATE FUNCTION public.static_weekly_read_regular_week_absence_basis(
 p_manager uuid,p_operation uuid,p_publication uuid,p_frame date,p_revision bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE
 frames jsonb;cmd jsonb;sem jsonb;adm record;prior record;current_state record;
 before_facts jsonb;after_facts jsonb;summary jsonb;env jsonb;auth jsonb;bases jsonb;
 at_date date;weekday_no integer;dy jsonb;shifts jsonb;roster jsonb;employment jsonb;
 people jsonb;days jsonb:='[]';day_row jsonb;daily_bases jsonb;result jsonb;dated boolean;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 PERFORM public.static_weekly_v3_manager_actor(p_manager);
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 frames:=public.static_weekly_staffing_period_frames(p_operation,p_manager);
 cmd:=frames->'originalCommand';sem:=cmd->'semanticBody';
 IF p_revision IS NULL OR p_revision NOT BETWEEN 0 AND 9007199254740990
  OR p_revision IS DISTINCT FROM (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton)
  OR cmd->>'expectedRevision' IS DISTINCT FROM p_revision::text
  OR cmd->>'preparerId' IS DISTINCT FROM p_manager::text OR cmd->>'operationId' IS DISTINCT FROM p_operation::text
  OR cmd->>'semanticDigest' IS DISTINCT FROM public.static_weekly_digest_jsonb(sem)
  OR cmd->>'currentServiceDate' IS DISTINCT FROM public.sch_service_date(statement_timestamp())::text
  OR frames->>'schema' IS DISTINCT FROM 'custodial.staffing-source-period-frames.v1'
  OR p_frame IS NULL OR NOT isfinite(p_frame) OR NOT EXISTS(SELECT FROM jsonb_array_elements(frames->'frames') d
    WHERE d->>'frameStart'=p_frame::text AND (d->>'serviceDate')::date BETWEEN p_frame AND p_frame+6)
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Reopen the exact original staffing command and service dates';END IF;

 SELECT n.*,s.canonical_source,c.receipt_json,p.effective_start INTO adm
 FROM custodial_coverall.regular_week_native_admissions n
 JOIN custodial_coverall.regular_week_confirmations c USING(publication_id)
 JOIN public.weekly_schedule_publications p USING(publication_id,version_id)
 JOIN public.weekly_schedule_versions v USING(version_id)
 JOIN public.static_weekly_authority_source_documents s ON s.source_id=n.source_id AND s.source_id=v.authority_source_id
 JOIN custodial_coverall.regular_week_native_frames f ON f.publication_id=n.publication_id AND f.frame_start=p_frame
 WHERE n.publication_id=p_publication AND n.manager_id=c.manager_id AND n.manager_id=p.actor_manager_id
  AND n.body=c.request_json AND n.body_digest=c.request_digest AND n.body_digest=public.static_weekly_digest_jsonb(n.body)
  AND c.receipt_digest=public.static_weekly_digest_jsonb(c.receipt_json)
  AND c.receipt_json->>'schema'='custodial.regular-week-receipt.v1'
  AND c.receipt_json->>'publicationId'=p_publication::text AND c.receipt_json->>'versionId'=n.version_id::text
  AND c.receipt_json->>'sourceId'=n.source_id::text AND c.receipt_json->>'managerId'=n.manager_id::text
  AND c.receipt_json->>'key'=c.idempotency_key AND c.receipt_json->>'effectiveStart'=p.effective_start::text
  AND c.receipt_json->'publishedThrough'=n.body#>'{request,binding,publishedThrough}'
  AND (c.receipt_json->>'authorityRevision')::bigint<=p_revision
  AND c.receipt_json->'reviewedDigest'=n.body->'reviewedDigest'
  AND v.lifecycle_state='published' AND n.document_digest=public.static_weekly_digest_jsonb(v.draft_document)
  AND s.active AND s.retired_at IS NULL AND s.source_digest=n.source_digest
  AND s.source_digest=public.static_weekly_digest_jsonb(s.canonical_source)
  AND s.canonical_source=v.draft_document#>'{authority,compilerInput}'
  AND s.canonical_source->>'serviceDate'=p.effective_start::text AND s.canonical_source->'exceptions'='[]'::jsonb
  AND s.canonical_source#>>'{version,regularWeekRevision,schema}'='custodial.regular-week-revision.v1'
  AND s.canonical_source#>'{version,regularWeekRevision,reviewedDigest}'=n.body->'reviewedDigest'
  AND s.canonical_source#>>'{version,id}'=n.version_id::text AND s.canonical_source#>>'{version,publicationId}'=p_publication::text
  AND public.static_weekly_source_window_start(s.canonical_source,p_frame)=p_frame
  AND ((f.continuation_key IS NULL AND p_frame+6<=(c.receipt_json->>'publishedThrough')::date)
    OR (f.continuation_key IS NOT NULL AND p_frame>(c.receipt_json->>'publishedThrough')::date
     AND EXISTS(SELECT FROM custodial_coverall.regular_week_continuations h
      WHERE h.publication_id=n.publication_id AND h.frame_start=p_frame AND h.manager_id=f.continuation_manager_id
       AND h.idempotency_key=f.continuation_key AND h.reference_digest=public.static_weekly_digest_jsonb(h.reference_json)
       AND h.receipt_digest=public.static_weekly_digest_jsonb(h.receipt_json)
       AND h.reference_json->>'sourceDigest'=n.source_digest AND h.reference_json->'reviewedDigest'=n.body->'reviewedDigest'
       AND (h.receipt_json->>'authorityRevision')::bigint<=p_revision)));
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Current issued regular week and its original admission required';END IF;
 people:=adm.body->'people';
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(people) p WHERE p->'id'=sem->'employeeId')
 THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='The employee is not appointed to this regular week';END IF;

 before_facts:=public.static_weekly_pending_original_exception_set(p_publication,p_frame,p_operation);
 after_facts:=public.static_weekly_pending_exception_set(p_operation,p_publication,p_frame,NULL);
 summary:=public.static_weekly_manual_exception_summary(after_facts);
 IF jsonb_typeof(before_facts) IS DISTINCT FROM 'array' OR jsonb_typeof(after_facts) IS DISTINCT FROM 'array'
  OR before_facts IS DISTINCT FROM public.static_weekly_compiler_exception_set(p_publication,p_frame)
  OR public.static_weekly_manual_exception_summary(before_facts) IS DISTINCT FROM public.static_weekly_accepted_exception_set(p_publication,p_frame)
  OR summary IS DISTINCT FROM public.static_weekly_pending_summary(p_operation,p_publication,p_frame,NULL)
  OR EXISTS(SELECT FROM jsonb_array_elements(before_facts||after_facts) f
   WHERE f->>'publicationId' IS DISTINCT FROM p_publication::text OR f->>'baseVersionId' IS DISTINCT FROM adm.version_id::text
    OR f->>'serviceDate' IS NULL OR (f->>'serviceDate')::date NOT BETWEEN p_frame AND p_frame+6
    OR (CASE WHEN f?'staffingAbsenceId' THEN
       f->>'type'=CASE WHEN f->>'staffingAbsenceKind'='pto' THEN 'pto' ELSE 'daily_absence' END
       AND f->>'id'=(f->>'staffingAbsenceId')||':'||(f->>'serviceDate') AND NOT f?'coverAllOperationId'
     ELSE f->>'type' IN ('cover_all','lunch') AND f?'coverAllChoiceId' AND f?'coverAllOperationId' END) IS NOT TRUE)
 THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Unsupported, stale or unbound dated exceptions';END IF;

 SELECT * INTO STRICT current_state FROM public.static_weekly_v6_schedule_authority_state(p_frame);
 IF current_state.projection_status IS DISTINCT FROM 'current' OR current_state.publication_id IS DISTINCT FROM p_publication
  OR current_state.week_start IS DISTINCT FROM p_frame OR current_state.version_id IS DISTINCT FROM adm.version_id
  OR current_state.projection_authority_revision IS NULL OR current_state.projection_authority_revision>p_revision
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Prior regular-week projection is not current';END IF;
 SELECT q.projection_id,q.projection_envelope,l.document_identity,l.document_json INTO prior
 FROM public.weekly_schedule_compiled_projections q JOIN public.weekly_schedule_lunch_documents l USING(projection_id)
 WHERE q.projection_id=current_state.projection_id AND q.version_id=adm.version_id AND q.publication_id=p_publication
  AND q.week_start=p_frame AND q.week_end=p_frame+6 AND q.compiler_version='regular-week-v1'
  AND q.exception_set_json=public.static_weekly_manual_exception_summary(before_facts)
  AND q.exception_set_digest=public.static_weekly_digest_jsonb(q.exception_set_json)
  AND q.projection_envelope->'applied_exceptions'=q.exception_set_json
  AND q.projection_envelope->>'database_projection_identity'=public.static_weekly_digest_jsonb(q.projection_envelope-'database_projection_identity')
  AND q.authority_digest=public.static_weekly_digest_jsonb(q.projection_envelope->'authority')
  AND q.authority_digest=q.projection_envelope->>'authority_digest'
  AND q.replay_digest=q.projection_envelope->>'replay_digest' AND q.projection_envelope->>'compiler_version'=q.compiler_version
  AND q.projection_envelope->>'week_start'=p_frame::text AND q.projection_envelope->>'week_end'=(p_frame+6)::text
  AND l.document_identity=l.document_json->>'document_identity'
  AND l.document_identity=public.static_weekly_digest_jsonb(l.document_json-'document_identity')
  AND l.document_json->>'base_authority_digest'=q.authority_digest AND l.document_json->>'base_replay_digest'=q.replay_digest;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Exact current assignments and lunch document required';END IF;
 env:=prior.projection_envelope;auth:=env->'authority';
 IF auth->'compilerInput' IS DISTINCT FROM adm.canonical_source OR auth->>'inputDigest' IS DISTINCT FROM adm.source_digest
  OR auth->>'baselineInputDigest' IS DISTINCT FROM adm.source_digest OR auth->>'effectiveDate' IS DISTINCT FROM p_frame::text
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Current projection source changed';END IF;
 IF env->'adapter'='{"schema":"custodial.regular-week-adapter.v1","version":"regular-week-v1"}'::jsonb
  AND auth->>'schema'='custodial.regular-week-authority.v1' AND NOT auth?'dayBases' AND before_facts='[]'::jsonb THEN
  PERFORM custodial_coverall.assert_regular_week_delivery(p_publication,prior.projection_id,current_state.projection_authority_revision);
  dated:=false;bases:='[]'::jsonb;
 ELSIF env->'adapter'='{"schema":"custodial.regular-week-dated-adapter.v1","version":"regular-week-v1"}'::jsonb
  AND auth->>'schema'='custodial.regular-week-dated-authority.v1' AND auth->>'publicationId'=p_publication::text
  AND auth->>'versionId'=adm.version_id::text AND auth->>'sourceId'=adm.source_id::text
  AND auth->'reviewedDigest'=adm.body->'reviewedDigest' AND auth->>'basisDigest'~'^[0-9a-f]{64}$'
  AND jsonb_typeof(auth->'dayBases')='array' THEN
  dated:=true;bases:=auth->'dayBases';
  IF NOT EXISTS(
    SELECT FROM public.static_weekly_staffing_commands c
    JOIN public.static_weekly_staffing_staged_candidates q ON q.operation_id=c.operation_id AND q.service_date=p_frame
      AND q.candidate_kind='projection' AND q.payload_json->'envelope'=env
    JOIN public.static_weekly_staffing_staged_candidates l ON l.operation_id=c.operation_id AND l.service_date=p_frame
      AND l.candidate_kind='lunch' AND l.payload_json=prior.document_json
    WHERE c.operation_id::text=auth->>'operationId' AND c.accepted_revision=current_state.projection_authority_revision
     AND custodial_coverall.regular_week_accepted_command(c.operation_id,c.employee_id,c.absence_kind,c.start_date,c.end_date,
      c.target_absence_id,c.prepared_by_manager_id,c.accepted_revision)
     AND c.accepted_receipt#>>ARRAY['projections',p_frame::text,'projection_id']=prior.projection_id::text
     AND c.accepted_receipt#>>ARRAY['projections',p_frame::text,'publication_id']=p_publication::text
     AND c.accepted_receipt#>>ARRAY['projections',p_frame::text,'projection_identity']=env->>'database_projection_identity'
     AND c.accepted_receipt#>>ARRAY['projections',p_frame::text,'lunch_document_identity']=prior.document_identity)
  THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Dated projection is missing its accepted operation';END IF;
  PERFORM custodial_coverall.require_current_staffing_lunch_proof(prior.projection_id,prior.document_json);
 ELSE RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Unrecognized prior regular-week authority';END IF;

 IF EXISTS(SELECT FROM jsonb_array_elements(bases) WITH ORDINALITY t(d,n)
   WHERE d->>'serviceDate' IS NULL OR (d->>'serviceDate')::date NOT BETWEEN p_frame AND p_frame+6
    OR n>1 AND d->>'serviceDate'<=bases->(n::integer-2)->>'serviceDate')
 THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Dated day keys must be complete, unique and ordered';END IF;
 FOR i IN 0..6 LOOP
  at_date:=p_frame+i;weekday_no:=extract(dow FROM at_date)::integer;
  IF public.static_weekly_effective_version(at_date) IS DISTINCT FROM adm.version_id
   OR public.static_weekly_projection_window_start(at_date) IS DISTINCT FROM p_frame
   OR ((at_date BETWEEN (sem->>'startDate')::date AND (sem->>'endDate')::date)
       IS DISTINCT FROM EXISTS(SELECT FROM jsonb_array_elements(frames->'frames') t
          WHERE t->>'serviceDate'=at_date::text AND t->>'frameStart'=p_frame::text))
  THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Command crosses a changed publication or service window';END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.person_id,'name',r.person_name_snapshot,
    'position',r.slot_id) ORDER BY r.person_id),'[]') INTO roster
   FROM public.v_weekly_roster_slot_incumbency_ranges r
   JOIN public.employees e ON e.id=r.person_id AND e.display_name=r.person_name_snapshot AND e.active
   LEFT JOIN LATERAL(SELECT t.staffing_state FROM public.weekly_roster_slot_staffing_states t
    WHERE t.slot_id=r.slot_id AND t.effective_start<=at_date ORDER BY t.effective_start DESC,t.authority_revision DESC LIMIT 1) st ON true
   WHERE r.effective_start<=at_date AND (r.effective_end IS NULL OR r.effective_end>at_date)
    AND adm.canonical_source#>'{version,vacancyCapableSlotIds}' ? r.slot_id::text
    AND coalesce(st.staffing_state,'working')='working';
  IF roster IS DISTINCT FROM (SELECT jsonb_agg(p-'hireId' ORDER BY (p->>'id')::uuid) FROM jsonb_array_elements(people) p)
   OR EXISTS(SELECT FROM jsonb_array_elements(people) p WHERE p?'hireId' AND NOT EXISTS(
    SELECT FROM custodial_coverall.regular_hires h JOIN custodial_coverall.regular_hire_placements z USING(hire_id)
    JOIN public.v_weekly_roster_slot_incumbency_ranges r ON r.incumbency_id=z.incumbency_id
    WHERE h.hire_id::text=p->>'hireId' AND h.employee_id::text=p->>'id' AND h.slot_id::text=p->>'position'
     AND h.display_name=p->>'name' AND h.eligible_from<=at_date AND r.person_id=h.employee_id AND r.slot_id=h.slot_id
     AND r.effective_start<=at_date AND (r.effective_end IS NULL OR r.effective_end>at_date)))
  THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Regular week roster or appointment changed';END IF;

  SELECT d INTO STRICT dy FROM jsonb_array_elements(adm.body#>'{request,plan,days}') d WHERE d->>'weekday'=weekday_no::text;
  SELECT coalesce(jsonb_agg(jsonb_build_object('employeeId',s->'id','slotId',who->'position',
   'start',s->'start','end',s->'end','lunch',z->'lunch') ORDER BY s->>'id'),'[]') INTO shifts
  FROM jsonb_array_elements(dy->'shifts') s JOIN jsonb_array_elements(people) who ON who->'id'=s->'id'
  JOIN jsonb_array_elements(adm.canonical_source#>'{version,slotAvailability}') z ON z->'slotId'=who->'position'
    AND z->>'dayOfWeek'=weekday_no::text AND z->>'status'='working'
    AND z#>'{shift,start}'=s->'start' AND z#>'{shift,end}'=s->'end' AND z#>'{lunch,start}'=s->'lunch'
    AND (z#>>'{lunch,end}')::time=(z#>>'{lunch,start}')::time+interval '1 hour';
  IF jsonb_array_length(shifts) IS DISTINCT FROM jsonb_array_length(dy->'shifts')
   OR jsonb_array_length(shifts)<>(SELECT count(DISTINCT z->>'employeeId') FROM jsonb_array_elements(shifts) z)
   OR jsonb_array_length(shifts)<>(SELECT count(*) FROM jsonb_array_elements(adm.canonical_source#>'{version,slotAvailability}') z
     WHERE z->>'dayOfWeek'=weekday_no::text)
   OR EXISTS(SELECT FROM jsonb_array_elements(env->'assignments') z WHERE z->>'service_date'=at_date::text
    AND z->>'owner_person_id' IS NOT NULL AND NOT EXISTS(SELECT FROM jsonb_array_elements(shifts) sh
     WHERE sh->'employeeId'=z->'owner_person_id' AND sh->'slotId'=z->'owner_slot_id'))
   OR EXISTS(SELECT FROM jsonb_array_elements(prior.document_json->'responsibilities') z WHERE z->>'service_date'=at_date::text
    AND z->>'coverer_person_id' IS NOT NULL AND NOT EXISTS(SELECT FROM jsonb_array_elements(shifts) sh
     WHERE sh->'employeeId'=z->'coverer_person_id'))
  THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Shift, assigned duty or relief no longer matches the dated roster';END IF;
  employment:=custodial_employment.native_read(at_date,p_revision,p_manager);
  IF employment->>'serviceDate' IS DISTINCT FROM at_date::text OR jsonb_array_length(employment->'employees') IS DISTINCT FROM 2
   OR EXISTS(SELECT FROM jsonb_array_elements(employment->'employees') e JOIN jsonb_array_elements(shifts) z
       ON z->'employeeId'=e->'employeeId'
    WHERE (e#>>'{command,fact,state}'='ACTIVE_FOR_APPROVED_SCHEDULE'
       OR (e#>>'{command,fact,state}'='START_DATE_CONFIRMED' AND (e#>>'{command,fact,firstServiceDate}')::date<=at_date)) IS NOT TRUE
     OR (e#>'{command,fact,approvedLunch}' IS DISTINCT FROM 'null'::jsonb AND e#>'{command,fact,approvedLunch}' IS DISTINCT FROM z->'lunch'))
  THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Dated start or protected lunch changed';END IF;
  day_row:=custodial_coverall.regular_week_absence_day(at_date,cmd,people,shifts,before_facts,after_facts);
  IF dated THEN
   SELECT d INTO daily_bases FROM jsonb_array_elements(bases) d WHERE d->>'serviceDate'=at_date::text;
   IF (daily_bases IS NULL) IS DISTINCT FROM (day_row->'acceptedAbsences'='[]'::jsonb)
     OR (daily_bases IS NOT NULL AND (daily_bases->>'weekday' IS DISTINCT FROM weekday_no::text
      OR (SELECT coalesce(jsonb_agg(z ORDER BY z),'[]') FROM jsonb_array_elements(daily_bases->'absentPersonIds') z)
       IS DISTINCT FROM (SELECT coalesce(jsonb_agg(DISTINCT z->'employeeId' ORDER BY z->'employeeId'),'[]') FROM jsonb_array_elements(day_row->'acceptedAbsences') z)
      OR (SELECT coalesce(jsonb_agg(z ORDER BY z),'[]') FROM jsonb_array_elements(daily_bases->'absenceIds') z)
       IS DISTINCT FROM (SELECT coalesce(jsonb_agg(z->'absenceId' ORDER BY z->'absenceId'),'[]') FROM jsonb_array_elements(day_row->'acceptedAbsences') z)
      OR daily_bases->>'assignmentsDigest' IS DISTINCT FROM public.static_weekly_digest_jsonb(
        (SELECT coalesce(jsonb_agg(z ORDER BY idx),'[]') FROM jsonb_array_elements(env->'assignments') WITH ORDINALITY a(z,idx)
         WHERE z->>'service_date'=at_date::text))))
   THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Prior plan does not retain the accepted operations and work';END IF;
  END IF;
  day_row:=day_row||jsonb_build_object('protectedLunchEmployeeIds',(
   SELECT coalesce(jsonb_agg(e->'employeeId' ORDER BY e->>'employeeId'),'[]') FROM jsonb_array_elements(employment->'employees') e
    JOIN jsonb_array_elements(shifts) z ON z->'employeeId'=e->'employeeId'
    WHERE e#>'{command,fact,approvedLunch}' IS DISTINCT FROM 'null'::jsonb));
  days:=days||jsonb_build_array(day_row);
 END LOOP;
 result:=jsonb_build_object('schema','custodial.regular-week-absence-basis.v1','managerId',p_manager,
  'publicationId',p_publication,'versionId',adm.version_id,'sourceId',adm.source_id,'frameStart',p_frame,'frameEnd',p_frame+6,
  'authorityRevision',p_revision,'currentServiceDate',cmd->'currentServiceDate','originalCommand',cmd,
  'reviewedDigest',adm.body->'reviewedDigest','sourceDigest',adm.source_digest,'body',adm.body,'receipt',adm.receipt_json,
  'originalSource',adm.canonical_source,'originalExceptions',before_facts,'preparedExceptions',after_facts,'preparedSummary',summary,
  'priorProjection',jsonb_build_object('projectionId',prior.projection_id,'envelopeIdentity',env->'database_projection_identity',
    'lunchDocumentIdentity',prior.document_identity,'authorityRevision',current_state.projection_authority_revision,'dayBases',bases),
  'days',days);
 RETURN result||jsonb_build_object('basisDigest',public.static_weekly_digest_jsonb(result));
END $fn$;

REVOKE ALL ON FUNCTION custodial_coverall.regular_week_accepted_command(uuid,uuid,text,date,date,uuid,uuid,bigint),
 custodial_coverall.regular_week_absence_day(date,jsonb,jsonb,jsonb,jsonb,jsonb),
 public.static_weekly_read_regular_week_absence_basis(uuid,uuid,uuid,date,bigint)
 FROM PUBLIC,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;
GRANT EXECUTE ON FUNCTION public.static_weekly_read_regular_week_absence_basis(uuid,uuid,uuid,date,bigint)
 TO static_weekly_control_plane;
DO $privileges$
DECLARE fn regprocedure;entry regprocedure:='public.static_weekly_read_regular_week_absence_basis(uuid,uuid,uuid,date,bigint)'::regprocedure;
BEGIN
 FOREACH fn IN ARRAY ARRAY[entry,
  'custodial_coverall.regular_week_accepted_command(uuid,uuid,text,date,date,uuid,uuid,bigint)'::regprocedure,
  'custodial_coverall.regular_week_absence_day(date,jsonb,jsonb,jsonb,jsonb,jsonb)'::regprocedure] LOOP
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=fn AND p.proowner=current_user::regrole
    AND p.proowner=(SELECT proowner FROM pg_proc WHERE oid='public.static_weekly_staffing_period_frames(uuid,uuid)'::regprocedure)
    AND p.prosecdef=(fn=entry) AND p.proconfig=ARRAY['search_path=pg_catalog, public']
    AND NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner
       AND (fn<>entry OR a.grantee<>'static_weekly_control_plane'::regrole OR a.privilege_type<>'EXECUTE' OR a.is_grantable)))
    OR has_function_privilege('static_weekly_control_plane',fn,'EXECUTE') IS DISTINCT FROM (fn=entry)
  THEN RAISE EXCEPTION 'Unexpected regular staffing owner or access for %',fn;END IF;
 END LOOP;
END $privileges$;
COMMIT;
