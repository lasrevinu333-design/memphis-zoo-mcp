-- Noninstalled. The existing Manager and private staffing readers own the
-- request and its permissions. Return one source-registered, unoccupied
-- nonemployee capacity per date. A template never establishes a booking.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,public;
DO $empty$
BEGIN
 IF EXISTS(SELECT FROM custodial_coverall.regular_week_native_admissions)
 THEN RAISE EXCEPTION 'Review the dated reader before the first edited week is issued';END IF;
END $empty$;

CREATE FUNCTION custodial_coverall.regular_week_capacity(source jsonb,d date)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $fn$
 SELECT s->>'id' FROM jsonb_array_elements(source->'slots') s
 WHERE s->>'kind'='CONTRACTOR_CAPACITY' AND s->'contractorCapacity'='true'::jsonb AND s->'incumbencies'='[]'::jsonb
  AND public.static_weekly_capacity_registered(s)
  AND EXISTS(SELECT FROM jsonb_array_elements(s->'contractorAvailability') a
   WHERE a->>'dayOfWeek'=extract(dow FROM d)::integer::text)
  AND NOT EXISTS(SELECT FROM public.v_weekly_roster_slot_incumbency_ranges w
   WHERE w.slot_id::text=s->>'id' AND w.effective_start<=d AND (w.effective_end IS NULL OR w.effective_end>d))
 ORDER BY s->>'label',s->>'id' LIMIT 1
$fn$;
REVOKE ALL ON FUNCTION custodial_coverall.regular_week_capacity(jsonb,date)
 FROM PUBLIC,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;

-- Require each exact predecessor, a unique edit, a complete inverse and
-- unchanged grants, execution mode, identity, owner and search path.
DO $dispatch$
DECLARE x record;fn regprocedure;original text;definition text;metadata jsonb;entry jsonb;
 needle text;replacement text;step integer;
BEGIN
 FOR x IN SELECT * FROM (VALUES
 ('public.static_weekly_v8_read_lunch_segments_dated_base(date)',
  '758e14994e7d0f3a275bd81728e02d47b9ab67571e1c78a651230f04ba30e925',
  jsonb_build_array(jsonb_build_array(
   $a$   o.owner_person_id_snapshot::text=r->>'coverer_person_id' and o.owner_slot_id::text=r->>'coverer_slot_id'
   and o.owner_capacity_id is null and r->>'normal_owner_person_id' is not null$a$,
   $b$   o.owner_person_id_snapshot::text is not distinct from r->>'coverer_person_id'
   and o.owner_slot_id::text=r->>'coverer_slot_id'
   and o.owner_capacity_id::text is not distinct from r->>'coverer_capacity_id'
   and case when r->>'coverer_person_id' is null then
     o.owner_kind='CONTRACTOR_CAPACITY' and r->>'coverer_capacity_id'=r->>'coverer_slot_id'
     and r->>'normal_owner_person_id' is not null
    else o.owner_capacity_id is null and o.owner_kind is null end
   and case when r->>'normal_owner_person_id' is null then
     r->>'normal_owner_capacity_id'=r->>'normal_owner_slot_id' and r->>'coverer_person_id' is not null
     and exists(select from public.static_weekly_contractor_capacity_registrations reg
      where reg.capacity_slot_id::text=r->>'normal_owner_capacity_id')
    else r->>'normal_owner_capacity_id' is null end$b$))),
 ('custodial_coverall.regular_week_materialize_projection(uuid,date,text,text,jsonb,jsonb,text,jsonb,bigint,uuid,text,text)',
  'f56bca70381fd27521acb6055eed12b6d7cd0a7232a054473414609cdc63b903',
  jsonb_build_array(jsonb_build_array(
   $a$perform public.static_weekly_capacity_assert_projection_owner(p_assignments,p_publication_id,v_item);$a$,
   $b$if v_item->>'owner_kind'='CONTRACTOR_CAPACITY'
       and p_assignments#>>'{authority,schema}'='custodial.regular-week-dated-authority.v1' then
     -- The batch guard has already compared the whole envelope with the
     -- locked original stage. Also prove each nonemployee row against its
     -- effective confirmation at the time of the actual occurrence insert.
     if v_item->>'status' is distinct from 'assigned'
      or v_item->'owner_person_id' is distinct from 'null'::jsonb
      or v_item->'owner_slot_id' is distinct from v_item->'capacity_id'
      or current_setting('app.static_weekly_staffing_batch_operation',true) is distinct from p_assignments#>>'{authority,operationId}'
      or not exists(
       select from custodial_coverall.accepted_days ad
       join custodial_coverall.choices ch on ch.operation_id=ad.operation_id
       join public.static_weekly_staffing_absences ab on ab.absence_id=ad.operation_id
        and ab.accepted_revision=ad.accepted_revision and ab.accepted_operation_id=ad.operation_id
       join public.static_weekly_contractor_capacity_registrations reg on reg.capacity_slot_id=ad.capacity_id
       join public.static_weekly_authority_source_documents src on src.source_id=ad.source_id
       where ad.service_date=(v_item->>'service_date')::date and ad.publication_id=p_publication_id
        and ad.capacity_id::text=v_item->>'capacity_id' and ad.source_id::text=p_assignments#>>'{authority,sourceId}'
        and ad.manager_id=ch.manager_id and ad.accepted_revision=ch.expected_revision+1
        and ad.day_json->'capacityId'=v_item->'capacity_id'
        and ad.day_json->'actualHoursConfirmed'='true'::jsonb
        and ad.day_json#>>'{shift,start}'<=v_work#>>'{window,start}'
        and ad.day_json#>>'{shift,end}'>=v_work#>>'{window,end}'
        and (ad.day_json#>>'{lunch,start}'>=v_work#>>'{window,end}'
          or ad.day_json#>>'{lunch,end}'<=v_work#>>'{window,start}')
        and exists(select from jsonb_array_elements(ch.choice_json->'days') dz where dz=ad.day_json)
        and exists(select from jsonb_array_elements(src.canonical_source->'slots') sz where sz=reg.slot_snapshot)
        and exists(select from jsonb_array_elements(p_assignments#>'{authority,dayBases}') dz
          where dz->'serviceDate'=v_item->'service_date' and dz->'assignmentsDigest'=ad.day_json->'overlayDigest'
           and dz#>'{contractor,replacedPersonId}'=to_jsonb(ab.employee_id))
        and not exists(select from custodial_coverall.cancellations ca
         where ca.original_operation_id=ad.operation_id and ca.service_date=ad.service_date))
     then raise exception 'Exact confirmed contractor date and hours required for the issued duty';end if;
    else
     perform public.static_weekly_capacity_assert_projection_owner(p_assignments,p_publication_id,v_item);
    end if;$b$))),
 ('public.static_weekly_read_coverall_manager_basis(uuid,uuid,uuid,text,text)',
  '4d3e1149ff50f866670a30f7adc0dc8ab2d54bb9b42a4601b6345e3596914412',
  jsonb_build_array(jsonb_build_array(
   $a$   basis:=public.static_weekly_manual_period_basis(p_manager,publication,frame,revision,p_operation);$a$,
   $b$   IF EXISTS(SELECT FROM custodial_coverall.regular_week_native_admissions a WHERE a.publication_id=publication) THEN
    basis:=public.static_weekly_read_regular_week_absence_basis(p_manager,p_operation,publication,frame,revision);
   ELSE
    basis:=public.static_weekly_manual_period_basis(p_manager,publication,frame,revision,p_operation);
   END IF;$b$),
  jsonb_build_array(
   $a$  SELECT value INTO day_basis FROM jsonb_array_elements(basis->'priorDayBases')$a$,
   $b$  IF basis->>'schema'='custodial.regular-week-absence-basis.v1' THEN
   -- Restrict the Manager view to the exact date, registered capacity and
   -- accepted assignments. Never offer a substitute for an off-shift employee.
   SELECT value INTO STRICT day_basis FROM jsonb_array_elements(basis->'days') WHERE value->>'serviceDate'=service::text;
   IF jsonb_array_length(day_basis->'acceptedAbsences')<>2
    OR (SELECT count(DISTINCT a->>'employeeId') FROM jsonb_array_elements(day_basis->'preparedAbsences') a)<>3
    THEN CONTINUE;END IF;
   SELECT p.projection_id,p.projection_envelope,d AS accepted_day INTO STRICT r
    FROM public.weekly_schedule_compiled_projections p
    CROSS JOIN LATERAL jsonb_array_elements(p.projection_envelope#>'{authority,dayBases}') d
    WHERE p.projection_id=(basis#>>'{priorProjection,projectionId}')::uuid AND d->>'serviceDate'=service::text
     AND NOT d?'contractor' AND jsonb_array_length(d->'absentPersonIds')=2
     AND EXISTS(SELECT FROM jsonb_array_elements(d->'availability') a
       WHERE a->'incumbentPersonId'=c.semantic_body->'employeeId' AND a->>'status'='working');
   retained:=retained||jsonb_build_array(jsonb_build_object('kind','REGULAR_WEEK','serviceDate',service,
    'sourceId',basis->'sourceId','publicationId',publication,'projectionId',r.projection_id,
    'envelopeIdentity',basis#>'{priorProjection,envelopeIdentity}','sourceDigest',basis->'sourceDigest',
    'capacityId',custodial_coverall.regular_week_capacity(basis->'originalSource',service),
    'dayBasis',r.accepted_day||jsonb_build_object('assignments',(
     SELECT jsonb_agg(z ORDER BY n) FROM jsonb_array_elements(r.projection_envelope->'assignments')
      WITH ORDINALITY t(z,n) WHERE z->>'service_date'=service::text))));
   IF NOT EXISTS(SELECT FROM jsonb_array_elements(sources) s WHERE s->'sourceId'=basis->'sourceId'
    AND s->'publicationId'=basis->'publicationId') THEN
    sources:=sources||jsonb_build_array(jsonb_build_object('sourceId',basis->'sourceId',
      'publicationId',publication,'source',basis->'originalSource'));
   END IF;
   CONTINUE;
  END IF;
  SELECT value INTO day_basis FROM jsonb_array_elements(basis->'priorDayBases')$b$))),
 ('public.static_weekly_coverall_validate_choice_day(uuid,uuid,jsonb)',
  '358eb7bbc9483aa14143d5f889cf68146efd06bd435ded1129acb040925d43c7',
  jsonb_build_array(jsonb_build_array(
   $a$ source:=jsonb_set(source,'{serviceDate}',to_jsonb(prior.week_start::text),true);$a$,
   $b$ IF EXISTS(SELECT FROM custodial_coverall.regular_week_native_admissions a WHERE a.publication_id=prior.publication_id) THEN
  DECLARE b jsonb;seat jsonb;helper jsonb;replaced jsonb:=ctx#>'{originalCommand,semanticBody,employeeId}';
  BEGIN
   b:=public.static_weekly_read_regular_week_absence_basis(p_manager,p_operation,prior.publication_id,
    prior.week_start,(ctx#>>'{originalCommand,expectedRevision}')::bigint);
   SELECT d INTO STRICT day_basis FROM jsonb_array_elements(b#>'{priorProjection,dayBases}') d
    WHERE d->>'serviceDate'=service::text;
   SELECT a INTO STRICT seat FROM jsonb_array_elements(day_basis->'availability') a
    WHERE a->'incumbentPersonId'=replaced AND a->>'status'='working';
   SELECT a INTO STRICT helper FROM jsonb_array_elements(day_basis->'availability') a
    WHERE a->'slotId'=p_day->'lunchCovererSlotId' AND a->>'status'='working' AND a->'incumbentPersonId'<>replaced;
   IF b#>'{priorProjection,projectionId}' IS DISTINCT FROM p_day->'retainedProjectionId'
    OR b#>'{priorProjection,envelopeIdentity}' IS DISTINCT FROM p_day->'retainedEnvelopeIdentity'
    OR b->'originalSource' IS DISTINCT FROM source OR b->'sourceId' IS DISTINCT FROM p_day->'sourceId'
    OR b->'originalCommand' IS DISTINCT FROM ctx->'originalCommand'
    OR jsonb_array_length(day_basis->'absentPersonIds') IS DISTINCT FROM 2 OR day_basis?'contractor'
    OR day_basis->'assignmentsDigest' IS DISTINCT FROM p_day->'retainedPlanDigest'
    OR p_day->>'overlayDigest' !~ '^[a-f0-9]{64}$'
    OR custodial_coverall.regular_week_capacity(source,service) IS DISTINCT FROM p_day->>'capacityId'
    OR jsonb_typeof(p_day->'confirmationReference')<>'string'
    OR btrim(p_day->>'confirmationReference')<>p_day->>'confirmationReference'
    OR p_day#>>'{shift,start}'>=p_day#>>'{lunch,start}' OR p_day#>>'{shift,end}'<=p_day#>>'{lunch,end}'
    OR ((p_day->'shift'<>seat->'shift' OR p_day->'lunch'<>seat->'lunch') AND abs(extract(epoch FROM
     (((p_day#>>'{lunch,start}')::time-(p_day#>>'{shift,start}')::time)
       -((p_day#>>'{shift,end}')::time-(p_day#>>'{lunch,end}')::time))))>3600)
    OR helper#>>'{shift,start}'>p_day#>>'{lunch,start}' OR helper#>>'{shift,end}'<p_day#>>'{lunch,end}'
    OR EXISTS(SELECT FROM jsonb_array_elements(jsonb_build_array(helper->'lunch')||coalesce(helper->'blockedWindows','[]')) w
      WHERE w->>'start'<p_day#>>'{lunch,end}' AND w->>'end'>p_day#>>'{lunch,start}')
   THEN RAISE EXCEPTION 'Regular-week confirmed hours or retained assignment changed';END IF;
   RETURN jsonb_build_object('source',source,'slot',slot,'dayBasis',day_basis,
    'regularWeekStart',prior.week_start,'originalCommand',b->'originalCommand');
  END;
 END IF;
 source:=jsonb_set(source,'{serviceDate}',to_jsonb(prior.week_start::text),true);$b$))),
 ('public.static_weekly_prepare_coverall_choice(jsonb,uuid,text,text)',
  'd30b36db77e51823d3222640478d962ecb3c4535858dbf8925b40018a035f771',
  jsonb_build_array(jsonb_build_array(
   $a$  retained:=validated->'dayBasis';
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
  frame:=(validated#>>'{source,serviceDate}')::date;$a$,
   $b$  IF d->'actualHoursConfirmed' IS DISTINCT FROM 'true'::jsonb
   OR jsonb_typeof(d->'confirmationReference') IS DISTINCT FROM 'string'
   OR d->>'confirmationReference' IS DISTINCT FROM btrim(d->>'confirmationReference')
  THEN RAISE EXCEPTION 'Exact confirmed CoverAll hours required';END IF;
  service:=(d->>'serviceDate')::date;
  IF service+(d#>>'{shift,end}')::time <= clock_timestamp() AT TIME ZONE 'America/Chicago'
  THEN RAISE EXCEPTION 'CoverAll shift already ended';END IF;
  IF retained->>'kind'='REGULAR_WEEK' THEN
   -- This validator already compared the actual hours and lunch helper
   -- with the accepted availability. Use the verified projection's week
   -- for the two existing capacity checks below.
   frame:=(validated->>'regularWeekStart')::date;
   IF frame IS NULL OR service NOT BETWEEN frame AND frame+6
    OR retained->'capacityId' IS DISTINCT FROM d->'capacityId'
    OR validated#>'{dayBasis,assignmentsDigest}' IS DISTINCT FROM d->'retainedPlanDigest'
   THEN RAISE EXCEPTION 'Regular-week retained CoverAll date or capacity changed';END IF;
  ELSE
   IF validated?'regularWeekStart' THEN RAISE EXCEPTION 'Regular-week CoverAll origin changed';END IF;
   retained:=validated->'dayBasis';
   SELECT value INTO STRICT seat FROM jsonb_array_elements(retained#>'{input,roster}')
    WHERE value->'personId'=c.semantic_body->'employeeId';
   SELECT value INTO STRICT appointment FROM jsonb_array_elements(retained#>'{plan,lunchPlans}')
    WHERE value->'recipientSlotId'=seat->'slotId';
   IF d->'shift' IS DISTINCT FROM seat->'shift' OR d->'lunch' IS DISTINCT FROM appointment->'window'
    OR d->'lunchCovererSlotId' IS DISTINCT FROM appointment->'covererSlotId'
    OR appointment->>'covererSlotId' IS NULL
   THEN RAISE EXCEPTION 'CoverAll must keep the retained shift, lunch and helper';END IF;
   frame:=(validated#>>'{source,serviceDate}')::date;
  END IF;$b$))),
 ('public.static_weekly_read_regular_week_absence_basis(uuid,uuid,uuid,date,bigint)',
  'f704905b1a2db7bc1eb8f9531510893df0a6368148d6ed512b438c02894be884',
  jsonb_build_array(jsonb_build_array(
   $a$ RETURN result||jsonb_build_object('basisDigest',public.static_weekly_digest_jsonb(result));$a$,
   $b$ IF EXISTS(SELECT FROM jsonb_array_elements(before_facts||after_facts) z WHERE z?'coverAllOperationId') THEN
  DECLARE item record;frames_by_id jsonb:='{}';confirmed jsonb:='[]';saved record;
  BEGIN
   FOR item IN SELECT DISTINCT z->>'serviceDate' d,(z->>'coverAllOperationId')::uuid op,
    (z->>'coverAllChoiceId')::uuid choice FROM jsonb_array_elements(before_facts||after_facts) z
    WHERE z?'coverAllOperationId' ORDER BY 1,2,3 LOOP
    SELECT x.manager_id,x.expected_revision,day AS selected,q.projection_id,q.projection_envelope,
     m.document_json,c.accepted_revision INTO STRICT saved
     FROM custodial_coverall.choices x
     CROSS JOIN LATERAL jsonb_array_elements(x.choice_json->'days') day
     JOIN public.weekly_schedule_compiled_projections q ON q.projection_id=(day->>'retainedProjectionId')::uuid
     JOIN public.weekly_schedule_lunch_documents m USING(projection_id)
     JOIN public.static_weekly_staffing_commands c ON c.operation_id::text=q.projection_envelope#>>'{authority,operationId}'
     JOIN public.static_weekly_staffing_commands original ON original.operation_id=x.operation_id
     WHERE x.operation_id=item.op AND x.choice_id=item.choice AND day->>'serviceDate'=item.d
      AND day->>'publicationId'=p_publication::text AND day->>'sourceId'=adm.source_id::text
      AND q.week_start=p_frame AND q.publication_id=p_publication AND q.version_id=adm.version_id
      AND q.projection_envelope->'database_projection_identity'=day->'retainedEnvelopeIdentity'
      AND c.state='ACCEPTED' AND c.accepted_revision<=x.expected_revision
      AND x.choice_digest=public.static_weekly_digest_jsonb(x.choice_json-'choiceDigest')
      AND x.choice_digest=x.choice_json->>'choiceDigest' AND x.choice_id::text=x.choice_json->>'choiceId'
      AND x.operation_id::text=x.choice_json->>'operationId' AND x.manager_id=original.prepared_by_manager_id
      AND x.expected_revision=original.expected_revision AND x.semantic_digest=original.semantic_digest
      AND x.choice_json->'canonicalSemanticBody'=original.semantic_body
      AND ((item.op=p_operation AND original.command_kind='absence' AND original.state IN ('PREPARING','PREPARED')
       AND q.projection_id=prior.projection_id) OR (item.op<>p_operation AND original.state='ACCEPTED'
       AND EXISTS(SELECT FROM custodial_coverall.accepted_days ad WHERE ad.operation_id=x.operation_id
        AND ad.service_date=item.d::date AND ad.day_json=day AND ad.accepted_revision=original.accepted_revision)));
    IF NOT frames_by_id?saved.projection_id::text THEN
     PERFORM custodial_coverall.assert_regular_week_delivery(p_publication,saved.projection_id,saved.accepted_revision);
     PERFORM custodial_coverall.require_current_staffing_lunch_proof(saved.projection_id,saved.document_json);
     frames_by_id:=frames_by_id||jsonb_build_object(saved.projection_id::text,
       jsonb_build_object('authorityRevision',saved.accepted_revision,
        'frame',jsonb_build_object('envelope',saved.projection_envelope,'lunchDocument',saved.document_json)));
    END IF;
    confirmed:=confirmed||jsonb_build_array(jsonb_build_object('operationId',item.op,'choiceId',item.choice,
      'managerId',saved.manager_id,'expectedRevision',saved.expected_revision,'day',saved.selected));
   END LOOP;
   result:=result||jsonb_build_object('coverAll',jsonb_build_object('confirmations',confirmed,'frames',frames_by_id));
  END;
 END IF;
 RETURN result||jsonb_build_object('basisDigest',public.static_weekly_digest_jsonb(result));$b$)))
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
COMMIT;
