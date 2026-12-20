-- Review only. Select the next dates from the committed publication. No
-- caller-supplied dates or identities, no extension, and no write on read.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,public;
CREATE FUNCTION public.static_weekly_approved_calendar()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $calendar$
DECLARE
 today date;required_end date;rev bigint;generation bigint;approved record;span record;day_state record;
 d date;next_day date;prior date;origin date;week date;lunch jsonb;facts jsonb;result jsonb;team jsonb;actual jsonb;
 admission record;day_facts jsonb;employment jsonb:='[]';availability jsonb;scheduled_lunch jsonb;
 p uuid;v uuid;review_digest text;entry jsonb;date_rows jsonb:='[]';
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 today:=public.sch_service_date(statement_timestamp());
 IF today IS NULL OR NOT isfinite(today) THEN RAISE EXCEPTION 'Memphis service date unavailable';END IF;
 required_end:=today+13;
 SELECT current_revision INTO STRICT rev FROM public.static_weekly_schedule_control WHERE singleton;
 generation:=public.static_weekly_v15_read_recurring_generation();
 IF rev IS NULL OR rev NOT BETWEEN 0 AND 9007199254740990 OR generation IS NULL OR generation<0
 THEN RAISE EXCEPTION 'Schedule revision unavailable';END IF;
 result:=jsonb_build_object('schema','custodial.approved-calendar.v1','serviceDate',today,'requiredThrough',required_end);
 v:=public.static_weekly_effective_version(today);
 BEGIN
  SELECT b.*,s.canonical_source,publication.effective_start,version.draft_document INTO STRICT approved
  FROM public.weekly_schedule_publications publication
  JOIN public.weekly_schedule_versions version USING(version_id)
  JOIN custodial_coverall.manual_application_bindings b USING(publication_id,version_id)
  JOIN public.static_weekly_authority_source_documents s ON s.source_id=b.source_id AND s.source_id=version.authority_source_id
  JOIN public.weekly_schedule_compiled_projections q ON q.projection_id=b.original_projection_id
  JOIN public.weekly_schedule_lunch_documents l ON l.projection_id=q.projection_id
  WHERE publication.version_id=v AND version.lifecycle_state='published'
   AND version.effective_start=publication.effective_start AND publication.effective_start=b.frame_start
   AND q.publication_id=b.publication_id AND q.version_id=v AND q.week_start=b.frame_start AND q.week_end=b.frame_end
   AND b.original_authority_revision<=rev AND b.original_lunch_identity=l.document_json->>'document_identity'
   AND (b.activation_operation_id IS NULL OR
    (b.activation_receipt_digest=public.static_weekly_digest_jsonb(b.activation_receipt_json)
     AND b.activation_receipt_json->>'operationId'=b.activation_operation_id::text
     AND b.activation_receipt_json->>'publicationId'=b.publication_id::text
     AND b.activation_receipt_json->>'sourceId'=b.source_id::text
     AND b.activation_receipt_json->>'projectionId'=q.projection_id::text
     AND b.activation_receipt_json->>'versionId'=v::text
     AND b.activation_receipt_json->>'status'='PERSISTED_CURRENT'))
   AND b.original_lunch_identity=l.document_identity AND b.initial_manager_id=publication.actor_manager_id
   AND b.initial_receipt_digest=public.static_weekly_digest_jsonb(b.initial_receipt_json)
   AND s.active AND s.retired_at IS NULL AND s.source_digest=b.source_digest
   AND s.source_digest=public.static_weekly_digest_jsonb(s.canonical_source);
 EXCEPTION WHEN no_data_found OR too_many_rows THEN
  RETURN result||'{"state":"REVIEW","reason":"APPROVED_PUBLICATION_REQUIRED"}'::jsonb;
 END;
 p:=approved.publication_id;origin:=approved.effective_start;
 IF EXISTS(SELECT FROM public.weekly_schedule_publications WHERE effective_start>=origin AND publication_id<>p)
 THEN RETURN result||'{"state":"REVIEW","reason":"PUBLICATION_CHANGED"}'::jsonb;END IF;
 IF approved.origin='REGULAR_WEEK' THEN
  SELECT c.request_json->>'reviewedDigest',c.request_json->'people' INTO review_digest,team
  FROM custodial_coverall.regular_week_confirmations c
  JOIN custodial_coverall.regular_week_native_admissions n USING(publication_id,manager_id)
  WHERE c.publication_id=p AND n.source_id=approved.source_id AND n.version_id=v
   AND n.manager_id=approved.initial_manager_id AND n.body=c.request_json AND n.body_digest=c.request_digest
   AND n.source_digest=approved.source_digest AND n.document_digest=public.static_weekly_digest_jsonb(approved.draft_document)
   AND approved.initial_receipt_json#>>'{data,publication_id}'=p::text
   AND approved.initial_receipt_json#>>'{data,version_id}'=v::text
   AND approved.canonical_source#>'{version,regularWeekRevision,people}'=(SELECT jsonb_agg(person-'hireId' ORDER BY i)
     FROM jsonb_array_elements(c.request_json->'people') WITH ORDINALITY r(person,i))
   AND c.request_digest=public.static_weekly_digest_jsonb(c.request_json)
   AND c.receipt_digest=public.static_weekly_digest_jsonb(c.receipt_json)
   AND c.receipt_json->>'publicationId'=p::text AND c.receipt_json->>'sourceId'=approved.source_id::text
   AND c.receipt_json->>'versionId'=v::text AND c.receipt_json->>'effectiveStart'=origin::text
   AND c.receipt_json->>'reviewedDigest'=c.request_json->>'reviewedDigest'
   AND approved.canonical_source#>>'{version,regularWeekRevision,schema}'='custodial.regular-week-revision.v1'
   AND approved.canonical_source#>>'{version,regularWeekRevision,reviewedDigest}'=c.request_json->>'reviewedDigest';
 ELSIF approved.origin='MANUAL_INITIAL' AND approved.regular_week_publication_id IS NULL
  AND approved.canonical_source#>>'{version,lunchCoveragePolicy,sourceDigest}'='fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58'
  AND approved.canonical_source#>>'{version,manualGroupRatingAuthority,acceptedManualDataDigest}'='fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58'
  AND approved.canonical_source#>>'{version,manualGroupRatingAuthority,acceptedCandidateSha256}'='22d067bd595e2450bb32cd36903df94628eb6df055a44f992b3aba9f242bbee7'
  AND approved.canonical_source#>'{version,regularWeekRevision}' IS NULL
  AND approved.initial_request_json->>'sourceId'=approved.source_id::text
  AND approved.initial_request_json->>'idempotencyKey'=approved.initial_idempotency_key
  AND EXISTS(SELECT FROM public.static_weekly_approved_initial_baselines a
    JOIN public.static_weekly_approved_template_catalog c USING(template_id)
    WHERE a.source_id=approved.source_id AND a.effective_start=origin AND c.staffing_count=7
     AND c.owner_config->>'approvedManualDataDigest'=approved.canonical_source#>>'{version,lunchCoveragePolicy,sourceDigest}'
     AND a.feasibility#>>'{candidateSource,version,manualGroupRatingAuthority,manifestSha256}'=
      'fe02bbdebc736d95360b55cc7dfe5b73c5a9eaa76f364f1c0f4420a0afb9950f'
     AND c.catalog_entry_digest=public.static_weekly_digest_jsonb(jsonb_build_object('template',c.template_json,
      'binding',c.binding_json,'ownerConfig',c.owner_config,'approvalEvidence',c.approval_evidence))
     AND NOT EXISTS(SELECT FROM public.static_weekly_approved_template_retirements t WHERE t.template_id=c.template_id))
  AND EXISTS(SELECT FROM public.static_weekly_approved_initial_confirmations c
    WHERE c.publication_id=p AND c.manager_id=approved.initial_manager_id
     AND c.idempotency_key=approved.initial_idempotency_key AND c.projection_id=approved.initial_projection_id
     AND c.request_json=approved.initial_request_json AND c.receipt_json=approved.initial_receipt_json)
  AND approved.initial_receipt_json->>'schema'='custodial.approved-static-initial-confirmation.v1'
  AND approved.initial_receipt_json->>'status'='PERSISTED_CURRENT'
  AND approved.initial_receipt_json->'ok'='true'::jsonb AND approved.initial_receipt_json->>'publication_id'=p::text
  AND approved.initial_receipt_json->>'source_id'=approved.source_id::text
  AND approved.initial_receipt_json->>'projection_id'=approved.initial_projection_id::text
 THEN
  SELECT jsonb_agg(jsonb_build_object('position',slot->'id','id',person->'personId','name',person->'displayName')) INTO team
  FROM jsonb_array_elements(approved.canonical_source->'slots') slot
  CROSS JOIN LATERAL jsonb_array_elements(slot->'incumbencies') person
  WHERE approved.canonical_source#>'{version,vacancyCapableSlotIds}' ? (slot->>'id')
   AND (person->>'effectiveStart')::date<=origin AND ((person->>'effectiveEnd') IS NULL OR (person->>'effectiveEnd')::date>origin);
  IF jsonb_array_length(team)=7 THEN review_digest:=approved.initial_receipt_digest;END IF;
 END IF;
 IF review_digest IS NULL OR review_digest!~'^[0-9a-f]{64}$' OR team IS NULL OR jsonb_array_length(team) NOT BETWEEN 7 AND 9
  OR (SELECT count(DISTINCT t->>'id')<>count(*) OR count(DISTINCT t->>'position')<>count(*)
       OR count(nullif(btrim(t->>'name'),''))<>count(*) FROM jsonb_array_elements(team) t)
 THEN RETURN result||'{"state":"REVIEW","reason":"REGULAR_APPROVAL_REQUIRED"}'::jsonb;END IF;
 SELECT min(week_start) AS first_day,max(week_end) AS last_day,count(DISTINCT week_start) AS weeks,
   bool_and(version_id=v AND week_start>=origin AND mod(week_start-origin,7)=0 AND week_end=week_start+6) AS aligned
 INTO span FROM public.weekly_schedule_compiled_projections WHERE publication_id=p;
 prior:=span.last_day;
 IF span.aligned IS NOT TRUE OR span.first_day IS DISTINCT FROM origin OR prior IS NULL OR NOT isfinite(prior)
  OR span.weeks*7<>prior-origin+1
 THEN RETURN result||'{"state":"REVIEW","reason":"DISCONTINUOUS_PUBLICATION"}'::jsonb;END IF;
 result:=result||jsonb_build_object('publishedThrough',prior,'publicationId',p,'versionId',v,'origin',origin,'pattern',approved.origin);
 IF prior<today-1 THEN RETURN result||'{"state":"REVIEW","reason":"UNISSUED_PAST_DATES"}'::jsonb;END IF;
 -- Check the currently effective projection, including any approved dated change.
 -- The original publication can have more than one historical row for a date.
 FOR i IN 0..least(prior,required_end)-today LOOP
  d:=today+i;week:=origin+7*((d-origin)/7);
  SELECT * INTO day_state FROM public.static_weekly_v6_schedule_authority_state(d);
  IF NOT FOUND OR day_state.service_date IS DISTINCT FROM d OR day_state.governed IS NOT TRUE
   OR day_state.projection_status IS DISTINCT FROM 'current' OR day_state.publication_id IS DISTINCT FROM p
   OR day_state.version_id IS DISTINCT FROM v OR day_state.week_start IS DISTINCT FROM week OR day_state.projection_id IS NULL
   OR day_state.projection_authority_revision IS NULL OR day_state.projection_authority_revision>rev
  THEN RETURN result||jsonb_build_object('state','REVIEW','reason','UNVERIFIED_DATE','date',d);END IF;
  lunch:=public.static_weekly_v8_read_lunch_document(d);
  IF lunch->>'persistence_status' IS DISTINCT FROM 'PERSISTED' OR lunch->>'service_date' IS DISTINCT FROM d::text
   OR lunch->>'projection_id' IS DISTINCT FROM day_state.projection_id::text
   OR NOT EXISTS(SELECT FROM public.weekly_schedule_lunch_documents l WHERE l.projection_id=day_state.projection_id
    AND l.document_identity=lunch->>'document_identity')
  THEN RETURN result||jsonb_build_object('state','REVIEW','reason','UNVERIFIED_LUNCH','date',d);END IF;
  date_rows:=date_rows||jsonb_build_array(jsonb_build_array(d,day_state.projection_id,day_state.projection_authority_revision,lunch->'document_identity'));
 END LOOP;
 IF prior>=required_end THEN RETURN result||'{"state":"CURRENT"}'::jsonb;END IF;
 next_day:=prior+1;
 IF public.static_weekly_accepted_exception_set(p,next_day) IS DISTINCT FROM '[]'::jsonb
  OR public.static_weekly_compiler_exception_set(p,next_day) IS DISTINCT FROM '[]'::jsonb
  OR EXISTS(SELECT FROM public.static_weekly_staffing_commands c WHERE c.start_date<=next_day+6 AND c.end_date>=next_day
   AND c.state IN ('PREPARING','PREPARED','ACCEPTED'))
 THEN RETURN result||'{"state":"REVIEW","reason":"DATED_STAFFING"}'::jsonb;END IF;
 SELECT jsonb_agg(jsonb_build_array(t->>'position',t->>'id',t->>'name') ORDER BY t->>'position') INTO team FROM jsonb_array_elements(team) t;
 availability:=approved.canonical_source#>'{version,slotAvailability}';
 IF jsonb_typeof(availability) IS DISTINCT FROM 'array'
 THEN RETURN result||'{"state":"REVIEW","reason":"EMPLOYMENT_UNVERIFIED"}'::jsonb;END IF;
 FOR i IN 0..6 LOOP
  d:=next_day+i;
  IF public.static_weekly_effective_version(d) IS DISTINCT FROM v OR public.static_weekly_projection_window_start(d) IS DISTINCT FROM next_day
  THEN RETURN result||jsonb_build_object('state','REVIEW','reason','PUBLICATION_CHANGED','date',d);END IF;
  SELECT jsonb_agg(jsonb_build_array(r.slot_id,r.person_id,
    CASE WHEN e.active AND e.display_name=r.person_name_snapshot AND coalesce(st.staffing_state,'working')='working'
      THEN r.person_name_snapshot END) ORDER BY r.slot_id::text) INTO actual
  FROM public.v_weekly_roster_slot_incumbency_ranges r
  LEFT JOIN public.employees e ON e.id=r.person_id
  LEFT JOIN LATERAL(SELECT t.staffing_state FROM public.weekly_roster_slot_staffing_states t
   WHERE t.slot_id=r.slot_id AND t.effective_start<=d ORDER BY t.effective_start DESC,t.authority_revision DESC LIMIT 1) st ON true
  WHERE r.effective_start<=d AND (r.effective_end IS NULL OR r.effective_end>d)
   AND approved.canonical_source#>'{version,vacancyCapableSlotIds}' ? r.slot_id::text;
  IF actual IS DISTINCT FROM team THEN RETURN result||jsonb_build_object('state','REVIEW','reason','ROSTER_CHANGED','date',d);END IF;
  -- Use the two effective employment records required by the existing
  -- native and edited-week writers. Only a scheduled day needs a start and
  -- lunch comparison. No personnel facts leave the database.
  day_facts:='[]';
  FOR admission IN
   SELECT DISTINCT ON (a.employee_id) a.employee_id,a.employment_revision,a.request_id,
     a.authority_revision,a.command->'fact' AS fact
   FROM custodial_employment.admissions a WHERE a.effective_from<=d
   ORDER BY a.employee_id,a.employment_revision DESC
  LOOP
   IF admission.authority_revision>rev OR jsonb_typeof(admission.fact) IS DISTINCT FROM 'object'
   THEN RETURN result||jsonb_build_object('state','REVIEW','reason','EMPLOYMENT_UNVERIFIED','date',d);END IF;
   SELECT jsonb_agg(h->'lunch') INTO scheduled_lunch FROM jsonb_array_elements(team) t
    JOIN jsonb_array_elements(availability) h ON h->>'slotId'=t->>0
    WHERE t->>1=admission.employee_id::text AND h->>'status'='working'
     AND (h->>'dayOfWeek')::integer=extract(dow FROM d)::integer;
   IF scheduled_lunch IS NOT NULL AND (jsonb_array_length(scheduled_lunch)<>1
    OR jsonb_typeof(scheduled_lunch->0) IS DISTINCT FROM 'object'
    OR (admission.fact->>'state'='ACTIVE_FOR_APPROVED_SCHEDULE' OR
        (admission.fact->>'state'='START_DATE_CONFIRMED' AND (admission.fact->>'firstServiceDate')::date<=d)) IS NOT TRUE
    OR (admission.fact->'approvedLunch' IS DISTINCT FROM 'null'::jsonb
        AND admission.fact->'approvedLunch' IS DISTINCT FROM scheduled_lunch->0))
   THEN RETURN result||jsonb_build_object('state','REVIEW','reason','EMPLOYMENT_CHANGED','date',d);END IF;
   day_facts:=day_facts||jsonb_build_array(jsonb_build_array(admission.employee_id,admission.employment_revision,
     admission.request_id,admission.fact));
  END LOOP;
  IF jsonb_array_length(day_facts)<>2
  THEN RETURN result||jsonb_build_object('state','REVIEW','reason','EMPLOYMENT_UNVERIFIED','date',d);END IF;
  employment:=employment||jsonb_build_array(jsonb_build_array(d,day_facts));
 END LOOP;
 entry:=result||jsonb_build_object('state','DUE','frameStart',next_day,'frameEnd',next_day+6,
  'authorityRevision',rev,'generation',generation,'bindingId',approved.operation_id,
  'sourceId',approved.source_id,'sourceDigest',approved.source_digest,'reviewDigest',review_digest);
 facts:=jsonb_build_object('calendar',entry,'roster',team,'employment',employment,'dates',date_rows,'initial',approved.initial_receipt_digest,
   'activation',approved.activation_receipt_digest);
 RETURN entry||jsonb_build_object('basisDigest',public.static_weekly_digest_jsonb(facts));
END $calendar$;
REVOKE ALL ON FUNCTION public.static_weekly_approved_calendar()
 FROM PUBLIC,anon,authenticated,service_role,static_weekly_release_operator,custodial_application_reader;
GRANT EXECUTE ON FUNCTION public.static_weekly_approved_calendar() TO static_weekly_control_plane;
COMMIT;
