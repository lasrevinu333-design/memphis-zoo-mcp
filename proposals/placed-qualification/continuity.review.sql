-- Unallocated review only, after the complete Manager and Viewer projections.
-- No new endpoint, table, grant, activation or historical rewrite.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,public;
DO $continuity$
DECLARE
 patch record;target regprocedure;before_meta jsonb;original text;amended text;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 -- Changing the pair validator changes the dated lunch fingerprint. Never
 -- invalidate an existing proof or adopt a preview from a prior validator.
 IF NOT custodial_coverall.regular_week_writer_ready()
 OR EXISTS(SELECT FROM custodial_coverall.manual_lunch_admission_proofs
  WHERE full_projection_json#>>'{projection_envelope,adapter,schema}'='custodial.regular-week-dated-adapter.v1')
 OR EXISTS(SELECT FROM public.static_weekly_staffing_commands WHERE state IN ('PREPARING','PREPARED'))
 THEN RAISE EXCEPTION 'Require separate review for existing dated proofs or pending work';END IF;

 FOR patch IN SELECT * FROM (VALUES
 -- Retain the original appointment reader and enrich only its authenticated
 -- result. No active flag on a historical document is required. It must be
 -- the exact native admission, confirmation and original source.
 (1,'public.static_weekly_read_regular_week_appointments(uuid,uuid,date)',
 'f7e1c4522f6b77949b79c932600c5ddb28d678f6cda07b196a13e15389672256','2c81a52cd135a11d4be0ff96567d83e60bfa4e93a6925fa003491cc4070a091a',
 $old$ RETURN result;$old$,
 $new$ DECLARE
  verified jsonb:='[]';appointment jsonb;proof record;templates jsonb;qualified jsonb;
  cutoff date;issued_to date;provenance text;source_version jsonb;current_version jsonb;
 BEGIN
  SELECT max(week_end) INTO issued_to FROM public.weekly_schedule_compiled_projections WHERE publication_id=p_publication;
  IF issued_to IS NULL OR jsonb_array_length(result) IS DISTINCT FROM jsonb_array_length(original#>'{request,people}')-7
   THEN RAISE EXCEPTION 'Incomplete regular placements';END IF;
  cutoff:=p_effective+6+7*greatest(0,(issued_to-p_effective)/7);
  SELECT doc.canonical_source->'version' INTO STRICT current_version
   FROM public.static_weekly_authority_source_documents doc
   WHERE doc.source_id=(original#>>'{receipt,sourceId}')::uuid AND doc.active AND doc.retired_at IS NULL
    AND doc.source_digest=public.static_weekly_digest_jsonb(doc.canonical_source);
  FOR appointment IN SELECT value FROM jsonb_array_elements(result) LOOP
   SELECT h.hire_id,h.employee_id,h.slot_id,i.incumbency_id,i.effective_start,n.publication_id,n.version_id,
     n.source_id,n.source_digest,n.body,doc.canonical_source INTO STRICT proof
   FROM custodial_coverall.regular_hires h
   JOIN custodial_coverall.regular_hire_placements z USING(hire_id)
   JOIN public.v_weekly_roster_slot_incumbency_ranges i ON i.incumbency_id=z.incumbency_id
    AND i.slot_id=h.slot_id AND i.person_id=h.employee_id AND i.person_name_snapshot=h.display_name
   JOIN public.employees e ON e.id=i.person_id AND e.display_name=h.display_name AND e.active AND e.role='staff'
   JOIN public.weekly_schedule_publications pub ON pub.effective_start=i.effective_start AND pub.actor_manager_id=h.actor_id
   JOIN public.weekly_schedule_versions ver ON ver.version_id=pub.version_id AND ver.lifecycle_state='published'
   JOIN custodial_coverall.regular_week_native_admissions n ON n.publication_id=pub.publication_id
    AND n.manager_id=h.actor_id AND n.version_id=ver.version_id AND n.source_id=ver.authority_source_id
   JOIN custodial_coverall.regular_week_confirmations conf ON conf.publication_id=n.publication_id AND conf.manager_id=n.manager_id
   JOIN public.static_weekly_authority_source_documents doc ON doc.source_id=n.source_id
   WHERE h.employee_id::text=appointment->>'employeeId' AND h.slot_id::text=appointment->>'slotId'
    AND h.display_name=appointment->>'displayName' AND appointment->'active'='true'::jsonb
    AND h.eligible_from<=i.effective_start AND i.effective_start<=p_effective
    AND (i.effective_end IS NULL OR i.effective_end>cutoff)
    AND i.created_by_manager_id=h.actor_id AND i.content_digest=public.static_weekly_digest_jsonb(jsonb_build_object('hireId',h.hire_id,'slotId',h.slot_id,
      'employeeId',h.employee_id,'effectiveStart',i.effective_start,'parentPublicationId',n.body#>'{request,binding,publicationId}'))
    AND conf.request_digest=n.body_digest AND n.body=conf.request_json AND n.body_digest=public.static_weekly_digest_jsonb(n.body)
    AND conf.receipt_digest=public.static_weekly_digest_jsonb(conf.receipt_json)
    AND conf.receipt_json->>'schema'='custodial.regular-week-receipt.v1'
    AND conf.receipt_json->>'managerId'=n.manager_id::text AND conf.receipt_json->>'key'=conf.idempotency_key
    AND conf.receipt_json->>'publicationId'=n.publication_id::text AND conf.receipt_json->>'sourceId'=n.source_id::text
    AND conf.receipt_json->>'versionId'=n.version_id::text AND conf.receipt_json->>'effectiveStart'=i.effective_start::text
    AND conf.receipt_json->>'reviewedDigest'=n.body->>'reviewedDigest'
    AND n.body->>'reviewedDigest'=public.static_weekly_digest_jsonb(jsonb_build_object(
      'request',n.body->'request','coverage',n.body->'coverage','lunches',n.body->'lunches'))
    AND n.body#>>'{request,effectiveStart}'=i.effective_start::text
    AND (SELECT count(*) FROM jsonb_array_elements(n.body->'qualifiedHireIds') q WHERE q=to_jsonb(h.hire_id))=1
    AND (SELECT count(*) FROM jsonb_array_elements(n.body->'people') w WHERE w=jsonb_build_object(
      'id',e.id,'name',e.display_name,'position',h.slot_id,'hireId',h.hire_id))=1
    AND n.document_digest=public.static_weekly_digest_jsonb(ver.draft_document)
    AND doc.canonical_source=ver.draft_document#>'{authority,compilerInput}'
    AND doc.source_digest=n.source_digest AND n.source_digest=public.static_weekly_digest_jsonb(doc.canonical_source)
    AND doc.canonical_source->>'serviceDate'=i.effective_start::text
    AND doc.canonical_source#>>'{version,id}'=n.version_id::text
    AND doc.canonical_source#>>'{version,publicationId}'=n.publication_id::text
    AND doc.canonical_source#>>'{version,regularWeekRevision,reviewedDigest}'=n.body->>'reviewedDigest'
    AND EXISTS(SELECT FROM jsonb_array_elements(doc.canonical_source->'slots') seat WHERE seat->>'id'=h.slot_id::text
      AND seat->'incumbencies'=jsonb_build_array(jsonb_build_object('personId',e.id,'displayName',e.display_name,
       'effectiveStart',i.effective_start,'effectiveEnd',null)))
    AND NOT EXISTS(SELECT FROM generate_series(p_effective::timestamp,cutoff::timestamp,interval '1 day') dt
     WHERE (SELECT st.staffing_state='working' AND st.employee_id=e.id
       FROM public.weekly_roster_slot_staffing_states st WHERE st.slot_id=h.slot_id AND st.effective_start<=dt::date
       ORDER BY st.effective_start DESC,st.authority_revision DESC LIMIT 1) IS NOT TRUE)
   FOR SHARE OF e;
   source_version:=proof.canonical_source->'version';
   provenance:='regular-week:'||(proof.body->>'reviewedDigest');
   SELECT jsonb_agg(jsonb_build_object('dayOfWeek',av->'dayOfWeek','qualifications',av->'qualifications',
     'qualificationProvenance',av->'qualificationProvenance','restrictions',av->'restrictions',
     'restrictionProvenance',av->'restrictionProvenance','maxServiceEffortMinutes',av->'maxServiceEffortMinutes',
     'maxServiceEffortProvenance',av->'maxServiceEffortProvenance') ORDER BY av->'dayOfWeek') INTO templates
    FROM jsonb_array_elements(source_version->'slotAvailability') av WHERE av->>'slotId'=proof.slot_id::text
     AND av->>'status'='working' AND av->'qualifications'='["general"]'::jsonb AND av->'restrictions'='[]'::jsonb
     AND av->>'qualificationProvenance'=provenance AND av->>'restrictionProvenance'=provenance
     AND av->>'maxServiceEffortProvenance'=provenance AND av->'maxServiceEffortMinutes'=av->'maxDutyMinutes'
     AND av->'maxDutyMinutes'=to_jsonb(extract(epoch FROM (av#>>'{shift,end}')::time-(av#>>'{shift,start}')::time)/60-60)
     AND (av->>'maxDutyMinutes')::integer>0
     AND NOT av ?| ARRAY['blockedWindows','acceptedRouteProvenance','acceptedRouteAnchorLocationId']
     AND EXISTS(SELECT FROM jsonb_array_elements(proof.body#>'{request,plan,days}') dy,
       LATERAL jsonb_array_elements(dy->'shifts') sh WHERE sh->>'id'=proof.employee_id::text
        AND dy->'weekday'=av->'dayOfWeek' AND sh->'start'=av#>'{shift,start}' AND sh->'end'=av#>'{shift,end}'
        AND sh->'lunch'=av#>'{lunch,start}');
   IF templates IS NULL OR jsonb_array_length(templates) NOT BETWEEN 1 AND 7
    OR jsonb_array_length(templates)<>(SELECT count(*) FROM jsonb_array_elements(source_version->'slotAvailability') av
       WHERE av->>'slotId'=proof.slot_id::text)
    OR jsonb_array_length(templates)<>(SELECT count(DISTINCT t->'dayOfWeek') FROM jsonb_array_elements(templates) t)
    OR EXISTS(SELECT FROM jsonb_array_elements(current_version->'slotAvailability') av
      LEFT JOIN LATERAL (SELECT t AS selected_template FROM jsonb_array_elements(templates) t
        ORDER BY (t->'dayOfWeek'=av->'dayOfWeek') DESC,t->'maxServiceEffortMinutes',t->'dayOfWeek' LIMIT 1) chosen ON true
      WHERE av->>'slotId'=proof.slot_id::text AND (av->>'status' IS DISTINCT FROM 'working'
       OR av ?| ARRAY['blockedWindows','acceptedRouteProvenance','acceptedRouteAnchorLocationId']
       OR (av @> (selected_template-'dayOfWeek')) IS NOT TRUE OR av->'qualifications' IS DISTINCT FROM selected_template->'qualifications'
       OR av->'restrictions' IS DISTINCT FROM selected_template->'restrictions'))
   THEN RAISE EXCEPTION 'Missing or changed qualification, restriction or original workload';END IF;
   qualified:=appointment||jsonb_build_object('qualification',jsonb_build_object(
    'incumbencyId',proof.incumbency_id,'effectiveStart',proof.effective_start,'publicationId',proof.publication_id,
    'sourceId',proof.source_id,'sourceDigest',proof.source_digest,'reviewedDigest',proof.body->'reviewedDigest','templates',templates));
   verified:=verified||jsonb_build_array(qualified);
  END LOOP;
  IF EXISTS(SELECT FROM jsonb_array_elements(current_version#>'{regularWeekRevision,placedQualifications}') old_row
    WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(verified) current_row WHERE old_row=current_row))
  THEN RAISE EXCEPTION 'Prior placement proof changed';END IF;
  RETURN verified;
 END;$new$),
 -- Public writer already compares the complete binding against this
 -- locked basis. No request can select or supply a historical template.
 (2,'public.static_weekly_read_regular_week_basis(uuid,date)',
 'ddf1c7b047618abc56e0949ebea9ee22c3b1ec4ee4662be4644f574517c4e5b5','6457200db2ae3518796d182ff738fd608efd91a11b32462065855c2ad28aeb63',
 $old$'nativeWriterReady',custodial_coverall.regular_week_writer_ready());$old$,
 $new$'nativeWriterReady',custodial_coverall.regular_week_writer_ready())||
  CASE WHEN jsonb_array_length(edited->'people')>7 THEN jsonb_build_object('qualificationDigest',
   public.static_weekly_digest_jsonb(public.static_weekly_read_regular_week_appointments(p_manager,pub.publication_id,p_effective)))
   ELSE '{}'::jsonb END;$new$),
 (3,'custodial_coverall.assert_regular_week_native_source(jsonb,jsonb,jsonb)',
 'afd7f03b0f7097c1c5ad31259a03078d428477b8b750821ae9eb6d70843d3756','e2edc602931320b51e31b9671a42bbf29abe80725972b92ad0eeb4a409d20094',
 $old$ ref:=(rev->'qualificationReference')||(base->'slotAvailability');$old$,
 $new$ ref:=rev->'qualificationReference';
 DECLARE evidence jsonb;binding jsonb:=b#>'{request,binding}';
 BEGIN
  -- Preserve the original seven's reference-first, same-day fallback.
  -- Neither an extra position nor a new hire can use this branch.
  IF EXISTS(SELECT FROM jsonb_array_elements(b->'people') WITH ORDINALITY t(who,ordinal)
   WHERE (ordinal<=7) IS DISTINCT FROM EXISTS(
    SELECT FROM jsonb_array_elements(ref) frozen WHERE frozen->'slotId'=who->'position'))
  THEN RAISE EXCEPTION 'The original seven positions must stay separate';END IF;
  ref:=ref||coalesce((SELECT jsonb_agg(av ORDER BY n)
    FROM jsonb_array_elements(base->'slotAvailability') WITH ORDINALITY t(av,n)
    WHERE EXISTS(SELECT FROM jsonb_array_elements(ref) frozen WHERE frozen->'slotId'=av->'slotId')),'[]'::jsonb);
  IF jsonb_array_length(base#>'{regularWeekRevision,people}')>7 THEN
   evidence:=public.static_weekly_read_regular_week_appointments((binding->>'managerId')::uuid,
    (binding->>'publicationId')::uuid,d);
   IF rev->'placedQualifications' IS DISTINCT FROM evidence
    OR binding->>'qualificationDigest' IS DISTINCT FROM public.static_weekly_digest_jsonb(evidence)
    OR EXISTS(SELECT FROM jsonb_array_elements(evidence) q WHERE NOT EXISTS(
     SELECT FROM jsonb_array_elements(b->'people') who WHERE who=jsonb_build_object(
      'position',q->'slotId','id',q->'employeeId','name',q->'displayName')))
   THEN RAISE EXCEPTION 'The confirmed placement or reviewed scope changed';END IF;
   -- The original weekday takes precedence, then the smallest confirmed
   -- budget. Only qualification metadata enters this lookup array.
   ref:=ref||(SELECT jsonb_agg(t||jsonb_build_object('slotId',q->'slotId')
     ORDER BY q->'slotId',t->'maxServiceEffortMinutes',t->'dayOfWeek')
    FROM jsonb_array_elements(evidence) q CROSS JOIN LATERAL jsonb_array_elements(q#>'{qualification,templates}') t);
  ELSIF rev?'placedQualifications' OR binding?'qualificationDigest' THEN
   RAISE EXCEPTION 'Unexpected placement evidence';
  END IF;
  IF EXISTS(SELECT FROM jsonb_array_elements(b->'people') who WHERE who?'hireId' AND NOT EXISTS(
    SELECT FROM jsonb_array_elements(b->'lunches') ln WHERE ln->'owner'=who->'id'))
   OR EXISTS(SELECT FROM jsonb_array_elements(v->'slotAvailability') av
    JOIN jsonb_array_elements(b->'people') who ON who->'position'=av->'slotId'
    WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(rev->'qualificationReference') initial WHERE initial->'slotId'=av->'slotId')
     AND (av ?| ARRAY['blockedWindows','acceptedRouteProvenance','acceptedRouteAnchorLocationId']
      OR (who?'hireId' AND (av->>'qualificationProvenance' IS DISTINCT FROM 'regular-week:'||(b->>'reviewedDigest')
       OR av->>'restrictionProvenance' IS DISTINCT FROM av->>'qualificationProvenance'
       OR av->>'maxServiceEffortProvenance' IS DISTINCT FROM av->>'qualificationProvenance'))
      OR EXISTS(SELECT FROM jsonb_array_elements(p->'frames') fr
       WHERE (SELECT coalesce(sum((work#>>'{work_snapshot,serviceEffortMinutes}')::numeric),0)
        FROM jsonb_array_elements(fr#>'{envelope,assignments}') work
        WHERE work->'owner_slot_id'=av->'slotId' AND work->'day_of_week'=av->'dayOfWeek')>least((av->>'maxServiceEffortMinutes')::numeric,(av->>'maxDutyMinutes')::numeric)
       OR EXISTS(SELECT FROM jsonb_array_elements(fr#>'{envelope,assignments}') work
        WHERE work->'owner_slot_id'=av->'slotId' AND work->'day_of_week'=av->'dayOfWeek'
        AND (work->'owner_person_id' IS DISTINCT FROM who->'id'
         OR (work#>'{work_snapshot,restrictedSlotIds}' ? (av->>'slotId')) IS DISTINCT FROM false
         OR (av->'restrictions' ? (work#>>'{work_snapshot,locationId}')) IS DISTINCT FROM false)))))
  THEN RAISE EXCEPTION 'Invalid hire, restricted area or excessive assigned effort';END IF;
 END;$new$),
 -- Manager repeat already calls the locked basis above. Machine repeat has
 -- no human principal. Validate its own immutable evidence and live range.
 (4,'public.static_weekly_calendar_inputs(text)',
 '5325a1ba3ca5e3ac832bdcad8a684fd3f29807fc192740468f2be435e8dff412','e859d111882c50d892a4a1e24c9521299fdb70d717366b9fa9eca2968ae2205e',
 $old$ RETURN jsonb_build_object('calendar',c,'body',a.body,'source',a.canonical_source);$old$,
 $new$ IF EXISTS(
  SELECT FROM jsonb_array_elements(a.body->'people') WITH ORDINALITY t(who,ordinal)
  WHERE ordinal>7 AND NOT EXISTS(
   SELECT FROM custodial_coverall.regular_hires hire
   JOIN custodial_coverall.regular_hire_placements placement USING(hire_id)
   JOIN public.v_weekly_roster_slot_incumbency_ranges inc ON inc.incumbency_id=placement.incumbency_id
    AND inc.person_id=hire.employee_id AND inc.slot_id=hire.slot_id
   JOIN public.employees emp ON emp.id=hire.employee_id AND emp.active AND emp.role='staff'
   WHERE hire.employee_id::text=who->>'id' AND hire.slot_id::text=who->>'position'
    AND hire.display_name=who->>'name' AND emp.display_name=hire.display_name AND inc.person_name_snapshot=hire.display_name
    AND hire.eligible_from<=inc.effective_start AND inc.effective_start<=(a.body#>>'{request,effectiveStart}')::date
    AND (inc.effective_end IS NULL OR inc.effective_end>next_day+6)
    AND NOT EXISTS(SELECT FROM generate_series(next_day::timestamp,(next_day+6)::timestamp,interval '1 day') dt
     WHERE (SELECT st.staffing_state='working' AND st.employee_id=emp.id FROM public.weekly_roster_slot_staffing_states st
      WHERE st.slot_id=inc.slot_id AND st.effective_start<=dt::date ORDER BY st.effective_start DESC,st.authority_revision DESC LIMIT 1) IS NOT TRUE)
    AND (NOT (a.body#>'{request,binding}'?'qualificationDigest') OR who->>'hireId'=hire.hire_id::text
     OR EXISTS(SELECT FROM jsonb_array_elements(a.canonical_source#>'{version,regularWeekRevision,placedQualifications}') row_proof
       WHERE row_proof->'employeeId'=who->'id' AND row_proof->'slotId'=who->'position'
        AND row_proof#>>'{qualification,incumbencyId}'=placement.incumbency_id::text
        AND row_proof#>>'{qualification,effectiveStart}'=inc.effective_start::text))))
 THEN RAISE EXCEPTION 'Calendar placement changed';END IF;
 RETURN jsonb_build_object('calendar',c,'body',a.body,'source',a.canonical_source);$new$),
 -- The dated basis calls this for each day, including days with no shift.
 -- Absences remain a dated partition and do not revoke a qualification.
 (5,'custodial_coverall.regular_week_absence_day(date,jsonb,jsonb,jsonb,jsonb,jsonb)',
 '6172c5a2c15a2ba2b1422082a025b09dd82b052252e644084b519351b3ce3561','28e3f78a9e32cc0e56fe64ad5540f7a130f80f2be82841733702957073a049fd',
 $old$ FOR item IN
  SELECT a.*,x.accepted_operation_id AS cancellation$old$,
 $new$ IF EXISTS(SELECT FROM jsonb_array_elements(p_people) WITH ORDINALITY t(worker,ordinal)
   WHERE ordinal>7 AND NOT EXISTS(
    SELECT FROM custodial_coverall.regular_hires hire
    JOIN custodial_coverall.regular_hire_placements placement USING(hire_id)
    JOIN public.v_weekly_roster_slot_incumbency_ranges inc ON inc.incumbency_id=placement.incumbency_id
     AND inc.slot_id=hire.slot_id AND inc.person_id=hire.employee_id
    JOIN public.employees emp ON emp.id=hire.employee_id AND emp.active AND emp.role='staff'
    WHERE hire.employee_id::text=worker->>'id' AND hire.slot_id::text=worker->>'position'
     AND hire.display_name=worker->>'name' AND emp.display_name=hire.display_name AND inc.person_name_snapshot=hire.display_name
     AND hire.eligible_from<=inc.effective_start AND inc.effective_start<=p_date
     AND (inc.effective_end IS NULL OR inc.effective_end>p_date)
     AND (SELECT st.staffing_state='working' AND st.employee_id=emp.id FROM public.weekly_roster_slot_staffing_states st
      WHERE st.slot_id=inc.slot_id AND st.effective_start<=p_date ORDER BY st.effective_start DESC,st.authority_revision DESC LIMIT 1)))
 THEN RAISE EXCEPTION 'Dated placement changed';END IF;
 FOR item IN
  SELECT a.*,x.accepted_operation_id AS cancellation$new$),
 (6,'custodial_coverall.assert_regular_week_absence_pair(jsonb,jsonb)',
 '75a49700cdff0c2bb46bdbf009d236e00b5c4087871c5dd46ffe345f6be2d74c','3d97a06c20580a1cc89ca77901aca543ab852d4fc150de986439f02ba5ef8ffd',
 $old$  IF part IS NULL THEN$old$,
 $new$  IF EXISTS(SELECT FROM jsonb_array_elements(v#>'{regularWeekRevision,people}') WITH ORDINALITY t(person,ordinal)
    JOIN jsonb_array_elements(shifts) actual ON actual->'slotId'=person->'position'
    WHERE ordinal>7 AND (actual->'incumbentPersonId' IS DISTINCT FROM person->'id'
     OR (SELECT coalesce(sum((work#>>'{work_snapshot,serviceEffortMinutes}')::numeric),0)
      FROM jsonb_array_elements(duty) work WHERE work->'owner_slot_id'=actual->'slotId')
       >least((actual->>'maxServiceEffortMinutes')::numeric,(actual->>'maxDutyMinutes')::numeric)))
  THEN RAISE EXCEPTION 'Dated assignment exceeds original placement authority';END IF;
  IF part IS NULL THEN$new$)
 ) choices(seq,signature,pre_hash,post_hash,needle,replacement) ORDER BY seq LOOP
  target:=patch.signature::regprocedure;
  SELECT pg_get_functiondef(f.oid),to_jsonb(f)-'prosrc' INTO STRICT original,before_meta
   FROM pg_proc f WHERE f.oid=target AND f.proowner=current_user::regrole
    AND f.proconfig=ARRAY['search_path=pg_catalog, public']
    AND f.prosecdef=(patch.seq IN (1,2,4)) AND public.static_weekly_digest_text(f.prosrc)=patch.pre_hash;
  IF length(original)-length(replace(original,patch.needle,''))<>length(patch.needle)
  THEN RAISE EXCEPTION 'Unexpected placement predecessor %',target;END IF;
  amended:=replace(original,patch.needle,patch.replacement);
  IF replace(amended,patch.replacement,patch.needle) IS DISTINCT FROM original
  THEN RAISE EXCEPTION 'Cannot verify exact placement inverse %',target;END IF;
  EXECUTE amended;
  IF NOT EXISTS(SELECT FROM pg_proc f WHERE f.oid=target AND (to_jsonb(f)-'prosrc')=before_meta
    AND public.static_weekly_digest_text(f.prosrc)=patch.post_hash AND pg_get_functiondef(f.oid)=amended)
  THEN RAISE EXCEPTION 'Changed placement identity or permissions %',target;END IF;
 END LOOP;
END $continuity$;
COMMIT;
