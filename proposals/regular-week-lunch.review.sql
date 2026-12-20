-- Non-installed review only. Requires the 24-step source and immutable regular-week
-- admissions, frames and coverage checks. No public writer, grants or job inserts.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='40s';

-- Rebuild every loan, assigned segment and uninterrupted interval from the exact
-- review. Uncovered minutes never produce a helper or an announcement.
CREATE FUNCTION custodial_coverall.expected_regular_week_lunch(b jsonb,e jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $regular$
DECLARE
 d date:=(e->>'week_start')::date; offset_days int:=d-(b#>>'{request,effectiveStart}')::date;
 capacity_owner jsonb;capacity_helper jsonb;typed boolean:=e#>>'{adapter,schema}'='custodial.regular-week-dated-adapter.v1';
 people jsonb; relief jsonb; expected jsonb; actual jsonb; item jsonb; service_day date;
 beneficiary jsonb; w jsonb; slot jsonb; helper_slot jsonb; segments jsonb;
 loan_id text; responsibility_id text; helper_ids jsonb; planned boolean;
 loans jsonb:='[]'; duties jsonb:='[]'; intents jsonb:='[]'; normalized jsonb; duties_raw jsonb;
 ranges_raw jsonb; t jsonb; pair jsonb; k_start text; k_end text;
 raw_loans jsonb:='[]'; candidate jsonb; result jsonb;
BEGIN
 IF offset_days IS NULL OR offset_days<0 OR offset_days%7<>0 OR d+6>(b#>>'{request,binding,publishedThrough}')::date
   OR jsonb_typeof(b->'lunches') IS DISTINCT FROM 'array' OR jsonb_array_length(b->'lunches')>63
   OR jsonb_typeof(e->'assignments') IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'Invalid regular week lunch horizon'; END IF;
 SELECT jsonb_object_agg(p->>'id',p->'position') INTO people FROM jsonb_array_elements(b->'people') p;
 IF (SELECT count(*) FROM jsonb_object_keys(people)) IS DISTINCT FROM jsonb_array_length(b->'people') OR
    (SELECT count(DISTINCT p->>'position') FROM jsonb_array_elements(b->'people') p) IS DISTINCT FROM jsonb_array_length(b->'people')
 THEN RAISE EXCEPTION 'Ambiguous regular week lunch identities'; END IF;
 SELECT coalesce(jsonb_agg(a ORDER BY n),'[]') INTO relief FROM jsonb_array_elements(e->'assignments') WITH ORDINALITY z(a,n)
 WHERE a#>>'{explanation,kind}'='relief';
 SELECT jsonb_agg(v ORDER BY v) INTO expected FROM (
   SELECT jsonb_build_array((c->>'date')::date+offset_days,c->'weekday',c->'area',c->'start',c->'end',c->'forId',
    CASE WHEN typed AND c->>'forId' IS NULL THEN c->'recipientSlot' ELSE people->(c->>'forId') END,c->'owner',
    CASE WHEN typed AND c->>'owner' IS NULL THEN c->'helperSlot' ELSE people->(c->>'owner') END,'assigned') v FROM jsonb_array_elements(b->'coverage') c WHERE c->>'kind'='relief') q;
 SELECT jsonb_agg(v ORDER BY v) INTO actual FROM (
   SELECT jsonb_build_array(a->'service_date',a->'day_of_week',a#>'{work_snapshot,locationCodeSnapshot}',a#>'{work_snapshot,window,start}',
    a#>'{work_snapshot,window,end}',a->'baseline_owner_person_id',a->'baseline_owner_slot_id',
    a->'owner_person_id',a->'owner_slot_id',a->'status') v FROM jsonb_array_elements(relief) a) q;
 IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Regular lunch relief differs from reviewed coverage'; END IF;

 FOR item IN SELECT value FROM jsonb_array_elements(b->'lunches') LOOP
  service_day:=(item->>'date')::date+offset_days; slot:=people->(item->>'owner'); helper_slot:=people->(item->>'relief');
  capacity_owner:='{}';capacity_helper:='{}';
  IF item?'capacityId' OR item?'covererCapacityId' THEN
   IF typed IS NOT TRUE OR item?'capacityId' AND item?'covererCapacityId'
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(e#>'{authority,projectionAvailability}') c
     WHERE c->>'serviceDate'=service_day::text AND c->>'ownerKind'='CONTRACTOR_CAPACITY' AND c->>'status'='working'
      AND c->'incumbentPersonId'='null' AND c->'capacityId'=coalesce(item->'capacityId',item->'covererCapacityId')
      AND c->'slotId'=c->'capacityId')
   THEN RAISE EXCEPTION 'A loan needs one confirmed nonemployee identity';END IF;
   IF item?'capacityId' THEN
    IF item->'owner' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'Ambiguous lunch recipient';END IF;
    slot:=item->'capacityId';capacity_owner:=jsonb_build_object('normal_owner_capacity_id',slot);
   ELSE
    IF item->'relief' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'Ambiguous relief worker';END IF;
    helper_slot:=item->'covererCapacityId';capacity_helper:=jsonb_build_object('coverer_capacity_id',helper_slot);
   END IF;
  END IF;
  w:=jsonb_build_object('start',item->'start','end',item->'end');
  IF slot IS NULL OR service_day NOT BETWEEN d AND d+6 OR (item->>'end')::time-(item->>'start')::time IS DISTINCT FROM interval '1 hour'
   OR (SELECT count(*) FROM jsonb_array_elements(e#>'{authority,projectionAvailability}') v
    WHERE v->>'serviceDate'=service_day::text AND v->'slotId'=slot AND v->'incumbentPersonId'=item->'owner'
     AND v->>'status'='working' AND v->'lunch'=w)<>1
  THEN RAISE EXCEPTION 'Regular lunch outside its published employee shift'; END IF;
  beneficiary:=jsonb_build_object('normalOwnerSlotId',slot,'normalOwnerPersonId',item->'owner');
  IF item?'capacityId' THEN beneficiary:=beneficiary||jsonb_build_object('normalOwnerCapacityId',slot);END IF;
  loan_id:=public.static_weekly_digest_jsonb(beneficiary||jsonb_build_object('window',w,'serviceDate',service_day));
  SELECT coalesce(jsonb_agg(jsonb_build_object('planWorkId',a->'plan_work_id','workId',a->'work_id',
    'serviceMode',a#>'{work_snapshot,serviceMode}','window',a#>'{work_snapshot,window}',
    'includedLocations',a#>'{work_snapshot,includedLocations}') ORDER BY a#>>'{work_snapshot,window,start}',n),'[]') INTO segments
    FROM jsonb_array_elements(relief) WITH ORDINALITY z(a,n)
    WHERE a->>'service_date'=service_day::text AND a->'baseline_owner_person_id'=item->'owner' AND a->'baseline_owner_slot_id'=slot;
  planned:=jsonb_array_length(segments)>0; helper_ids:='[]';duties_raw:='[]';ranges_raw:='[]';
  normalized:=capacity_owner||jsonb_build_object('loan_id',loan_id,'service_date',service_day,'day_of_week',item->'weekday',
   'normal_owner_slot_id',slot,'normal_owner_person_id',item->'owner','coverage_start',item->'start','coverage_end',item->'end');
  IF planned THEN
   IF helper_slot IS NULL OR helper_slot=slot OR EXISTS (
    SELECT FROM jsonb_array_elements(relief) a WHERE a->>'service_date'=service_day::text AND a->'baseline_owner_person_id'=item->'owner' AND a->'baseline_owner_slot_id'=slot
      AND (a->'owner_slot_id' IS DISTINCT FROM helper_slot OR a->'owner_person_id' IS DISTINCT FROM item->'relief'
       OR a#>>'{work_snapshot,window,start}'<item->>'start' OR a#>>'{work_snapshot,window,end}'>item->>'end'))
   THEN RAISE EXCEPTION 'Unapproved regular lunch helper or interval'; END IF;
   helper_ids:=jsonb_build_array(helper_slot);
   responsibility_id:=public.static_weekly_digest_jsonb(jsonb_build_object('loanId',loan_id,'covererSlotId',helper_slot,'segments',segments));
   duties_raw:=jsonb_build_array(beneficiary||
     CASE WHEN item?'covererCapacityId' THEN jsonb_build_object('covererCapacityId',helper_slot) ELSE '{}'::jsonb END||
     jsonb_build_object('responsibilityId',responsibility_id,
     'covererSlotId',helper_slot,'covererPersonId',item->'relief','coveragePurpose','lunch_coverage',
     'checkDeadlinePolicy','inherit_existing_90_minute_deadline','createsDeepClean',false,'segments',segments));
   duties:=duties||(capacity_owner||capacity_helper||jsonb_build_object('responsibility_id',responsibility_id,'coverer_slot_id',helper_slot,
     'coverer_person_id',item->'relief','coverage_purpose','lunch_coverage',
     'check_deadline_policy','inherit_existing_90_minute_deadline','creates_deep_clean',false,
     'proximity_evidence','[]'::jsonb,'segments',segments,'loan_id',loan_id,'service_date',service_day,
     'day_of_week',item->'weekday','normal_owner_slot_id',slot,'normal_owner_person_id',item->'owner',
     'coverage_start',item->'start','coverage_end',item->'end'));
   -- Union touching and overlapping duties. Do not bridge an uncovered gap.
   FOR t IN
    SELECT jsonb_build_object('startTime',to_char(lower(period),'HH24:MI'),'endTime',to_char(upper(period),'HH24:MI'))
    FROM (SELECT range_agg(tsrange(service_day+(part#>>'{window,start}')::time,service_day+(part#>>'{window,end}')::time,'[)')) intervals
     FROM jsonb_array_elements(segments) part) q CROSS JOIN LATERAL unnest(intervals) period ORDER BY lower(period)
   LOOP
    pair:=t||jsonb_build_object('responsibilityId',responsibility_id);
    k_start:=public.static_weekly_digest_jsonb(pair||jsonb_build_object('event','start'));
    k_end:=public.static_weekly_digest_jsonb(pair||jsonb_build_object('event','end'));
    ranges_raw:=ranges_raw||(t||jsonb_build_object('covererSlotId',helper_slot,'startKey',k_start,'endKey',k_end,'deliveryState','NOT_ENQUEUED'));
    pair:=jsonb_build_object('loan_id',loan_id,'service_date',service_day,'coverer_slot_id',helper_slot,'delivery_state','NOT_ENQUEUED');
    intents:=intents||jsonb_build_array(pair||jsonb_build_object('notification_key',k_start,'event','start','scheduled_time',t->'startTime'),
     pair||jsonb_build_object('notification_key',k_end,'event','end','scheduled_time',t->'endTime'));
   END LOOP;
  END IF;
  raw_loans:=raw_loans||(beneficiary||jsonb_build_object('serviceDate',service_day,'dayOfWeek',item->'weekday','window',w,
   'loanId',loan_id,'helperSlotIds',helper_ids,'responsibilities',duties_raw,'notificationIntents',ranges_raw,
   'status',CASE WHEN planned THEN 'PLANNED' ELSE 'NO_AREAS' END,'reason',NULL));
  loans:=loans||(normalized||jsonb_build_object('status',CASE WHEN planned THEN 'PLANNED' ELSE 'NO_AREAS' END,
   'reason',NULL,'helper_slot_ids',helper_ids,'fallback',NULL,'total_distance_minutes',NULL));
 END LOOP;
 candidate:=jsonb_build_object('weekStart',d,'status','PLANNED','publicationAuthority','NOT_PUBLISHED',
  'sourceInputDigest',e#>'{authority,inputDigest}','lunches',raw_loans);
 IF e->>'replay_digest' IS DISTINCT FROM public.static_weekly_digest_jsonb(jsonb_build_object('assignments',e->'assignments','candidate',candidate))
 THEN RAISE EXCEPTION 'Regular lunch replay differs';END IF;
 result:=jsonb_build_object('schema','memphis-zoo.static-weekly-lunch-authority-document.v1',
  'persistence_authority','NOT_PERSISTED','verification_status','VERIFIED','week_start',d,
  'base_authority_digest',e->'authority_digest','base_replay_digest',e->'replay_digest','source_input_digest',e#>'{authority,inputDigest}',
  'candidate_digest',public.static_weekly_digest_text(public.static_weekly_manual_identity_json(candidate)),
  'loans',loans,'responsibilities',duties,'notification_intents',intents,
  'semantic_snapshot',jsonb_build_object('schema','memphis-zoo.static-weekly-lunch-semantic-snapshot.v1',
   'loans_digest',public.static_weekly_digest_jsonb(loans),'responsibilities_digest',public.static_weekly_digest_jsonb(duties),
   'notification_intents_digest',public.static_weekly_digest_jsonb(intents)));
 RETURN result||jsonb_build_object('document_identity',public.static_weekly_digest_jsonb(result));
END $regular$;

CREATE FUNCTION custodial_coverall.assert_regular_week_lunch(p_projection uuid,p_document jsonb)
RETURNS void LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $regular$
DECLARE
 p public.weekly_schedule_compiled_projections%rowtype;
 a custodial_coverall.regular_week_native_admissions%rowtype;
 f custodial_coverall.regular_week_native_frames%rowtype;
 e jsonb;src jsonb;
BEGIN
 SELECT * INTO STRICT p FROM public.weekly_schedule_compiled_projections WHERE projection_id=p_projection;
 SELECT * INTO STRICT a FROM custodial_coverall.regular_week_native_admissions WHERE publication_id=p.publication_id;
 SELECT * INTO STRICT f FROM custodial_coverall.regular_week_native_frames WHERE publication_id=p.publication_id AND frame_start=p.week_start;
 e:=p.projection_envelope;src:=e#>'{authority,compilerInput}';
 IF p.version_id IS DISTINCT FROM a.version_id OR p.compiled_by_manager_id IS DISTINCT FROM a.manager_id
 OR e->'adapter' IS DISTINCT FROM '{"schema":"custodial.regular-week-adapter.v1","version":"regular-week-v1"}'::jsonb
 OR e#>>'{authority,schema}' IS DISTINCT FROM 'custodial.regular-week-authority.v1' OR e->'authority' ? 'datedOperations'
 OR src#>>'{version,regularWeekRevision,schema}' IS DISTINCT FROM 'custodial.regular-week-revision.v1'
 OR src#>>'{version,regularWeekRevision,reviewedDigest}' IS DISTINCT FROM a.body->>'reviewedDigest'
 OR src#>>'{version,publicationId}' IS DISTINCT FROM a.publication_id::text OR src#>>'{version,id}' IS DISTINCT FROM a.version_id::text
 OR e->>'week_start' IS DISTINCT FROM p.week_start::text OR e->>'week_end' IS DISTINCT FROM p.week_end::text
 OR e->>'authority_digest' IS DISTINCT FROM p.authority_digest OR e->>'replay_digest' IS DISTINCT FROM p.replay_digest
 OR e#>>'{authority,inputDigest}' IS DISTINCT FROM a.source_digest OR public.static_weekly_digest_jsonb(src) IS DISTINCT FROM a.source_digest
 OR public.static_weekly_digest_jsonb(e->'authority') IS DISTINCT FROM p.authority_digest
 OR a.body_digest IS DISTINCT FROM public.static_weekly_digest_jsonb(a.body)
 OR f.envelope_digest IS DISTINCT FROM public.static_weekly_digest_jsonb(e)
 OR f.lunch_digest IS DISTINCT FROM public.static_weekly_digest_jsonb(p_document)
 THEN RAISE EXCEPTION 'Regular lunch admission, frame or authority differs';END IF;
 PERFORM custodial_coverall.assert_regular_week_coverage(a.body);
 IF p_document IS DISTINCT FROM custodial_coverall.expected_regular_week_lunch(a.body,e) THEN
  RAISE EXCEPTION 'Regular lunch, relief duties, intervals or identities differ';
 END IF;
END $regular$;

-- Use a distinct validator fingerprint in the existing immutable proof table.
-- Neither the manual validator closure nor historical rows are rewritten.
CREATE FUNCTION custodial_coverall.regular_week_lunch_fingerprint()
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $regular$
 SELECT public.static_weekly_digest_jsonb(jsonb_build_object(
   'schema','custodial.regular-week-lunch-proof.v1','base',custodial_coverall.lunch_validator_fingerprint(),
   'functions',jsonb_agg(jsonb_build_array(name,pg_get_functiondef(p.oid),p.proowner,p.proacl::text,p.prosecdef) ORDER BY name)))
 FROM unnest(ARRAY[
 'custodial_coverall.assert_regular_week_coverage(jsonb)',
 'custodial_coverall.expected_regular_week_lunch(jsonb,jsonb)',
 'custodial_coverall.assert_regular_week_lunch(uuid,jsonb)',
 'custodial_coverall.materialize_regular_week_lunch(uuid,jsonb,uuid)',
 'custodial_coverall.require_current_staffing_lunch_proof(uuid,jsonb)',
 'custodial_coverall.regular_week_lunch_fingerprint()']) name
 JOIN pg_proc p ON p.oid=name::regprocedure HAVING count(*)=6
$regular$;

CREATE FUNCTION custodial_coverall.materialize_regular_week_lunch(p_projection uuid,p_document jsonb,p_manager uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,public AS $regular$
DECLARE
 p public.weekly_schedule_compiled_projections%rowtype;
 doc public.weekly_schedule_lunch_documents%rowtype;
 a record; fingerprint text; inserted int;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 PERFORM public.static_weekly_v3_manager_actor(p_manager);
 PERFORM public.custodial_begin_application_mutation();
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 SELECT * INTO STRICT p FROM public.weekly_schedule_compiled_projections WHERE projection_id=p_projection;
 SELECT * INTO STRICT a FROM public.static_weekly_v6_schedule_authority_state(p.week_start);
 IF a.governed IS NOT TRUE OR a.projection_status IS DISTINCT FROM 'current'
 OR a.projection_id IS DISTINCT FROM p_projection OR a.publication_id IS DISTINCT FROM p.publication_id
 OR a.version_id IS DISTINCT FROM p.version_id OR NOT EXISTS(
   SELECT FROM custodial_coverall.regular_week_native_admissions x WHERE x.publication_id=p.publication_id
    AND x.owner_xid=pg_current_xact_id() AND x.manager_id=p_manager)
 THEN RAISE EXCEPTION 'Current manager-owned regular projection required'; END IF;
 fingerprint:=custodial_coverall.regular_week_lunch_fingerprint();
 PERFORM custodial_coverall.assert_regular_week_lunch(p_projection,p_document);
 INSERT INTO public.weekly_schedule_lunch_documents(projection_id,document_identity,document_json,accepted_by_manager_id)
 VALUES(p_projection,p_document->>'document_identity',p_document,p_manager) ON CONFLICT(projection_id) DO NOTHING;
 GET DIAGNOSTICS inserted=ROW_COUNT;
 SELECT * INTO STRICT doc FROM public.weekly_schedule_lunch_documents WHERE projection_id=p_projection;
 IF doc.document_json IS DISTINCT FROM p_document OR doc.accepted_by_manager_id IS DISTINCT FROM p_manager
 OR doc.document_identity IS DISTINCT FROM p_document->>'document_identity' OR fingerprint IS NULL
 OR fingerprint IS DISTINCT FROM custodial_coverall.regular_week_lunch_fingerprint()
 THEN RAISE EXCEPTION 'Regular lunch proof, actor or document changed during admission'; END IF;
 INSERT INTO custodial_coverall.manual_lunch_admission_proofs(projection_id,document_identity,validator_fingerprint,
  projection_digest,document_digest,full_projection_json,full_document_json)
 VALUES(p_projection,doc.document_identity,fingerprint,public.static_weekly_digest_jsonb(to_jsonb(p)),
  public.static_weekly_digest_jsonb(p_document),to_jsonb(p),p_document) ON CONFLICT DO NOTHING;
 PERFORM custodial_coverall.require_current_staffing_lunch_proof(p_projection,p_document);
 RETURN jsonb_build_object('ok',true,'persistence_status','PERSISTED','projection_id',p_projection,
  'document_identity',doc.document_identity,'replayed',inserted=0);
END $regular$;

REVOKE ALL ON FUNCTION custodial_coverall.expected_regular_week_lunch(jsonb,jsonb),
 custodial_coverall.assert_regular_week_lunch(uuid,jsonb),custodial_coverall.materialize_regular_week_lunch(uuid,jsonb,uuid),
 custodial_coverall.regular_week_lunch_fingerprint()
 FROM PUBLIC,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;

-- Patch only the exact reviewed post-24 readers. Dated proof continuity still
-- rechecks an older fingerprint using its complete validated dated inputs.
DO $readers$
DECLARE change record; olddef text; newdef text; metadata jsonb; fn regprocedure;
BEGIN
 FOR change IN SELECT * FROM (VALUES
  ('custodial_coverall.require_current_staffing_lunch_proof(uuid,jsonb)',
   '05fcf426c1ecfdc83c67d54d00a8740c6f076599070f7cf63854f0878d861312',
   $old$ if not (projection.projection_envelope->'authority' ? 'datedOperations') then$old$,
   $new$ if projection.projection_envelope#>>'{adapter,schema}'='custodial.regular-week-adapter.v1' then
  if not exists(
   select from custodial_coverall.manual_lunch_admission_proofs pr
   join public.weekly_schedule_lunch_documents l using(projection_id,document_identity)
   join custodial_coverall.regular_week_native_admissions adm on adm.publication_id=projection.publication_id
   join custodial_coverall.regular_week_native_frames f on f.publication_id=adm.publication_id and f.frame_start=projection.week_start
   where pr.projection_id=p_projection and pr.document_identity=p_document->>'document_identity'
    and pr.validator_fingerprint=custodial_coverall.regular_week_lunch_fingerprint()
    and pr.validation_transaction=adm.owner_xid and l.accepted_by_manager_id=adm.manager_id
    and pr.full_projection_json=to_jsonb(projection) and pr.full_document_json=p_document and l.document_json=p_document
    and pr.document_digest=f.lunch_digest and adm.version_id=projection.version_id)
  then raise exception 'Exact immutable regular lunch proof unavailable' using errcode='55000';end if;
  return;
 end if;
 if not (projection.projection_envelope->'authority' ? 'datedOperations') then$new$),
  ('public.static_weekly_v8_read_lunch_document(date)',
   '5ed1c5793d9c4cf1117cc18041f7a7e8b4fcba281246b65c736ae6b0faeeb479',
   $old$and projection.projection_envelope#>>'{adapter,schema}'='custodial.approved-manual-period-database-adapter.v1') then$old$,
   $new$and projection.projection_envelope#>>'{adapter,schema}' in ('custodial.approved-manual-period-database-adapter.v1','custodial.regular-week-adapter.v1')) then$new$),
  ('public.custodial_native_lunch_spoken_body(uuid,text,text,uuid,text)',
   '10f087fa2ec0e550a87385048bbf32bea317de427745d39ffd00c370ba78315a',
   $old$if projection.projection_envelope->'authority' ? 'datedOperations' then$old$,
   $new$if projection.projection_envelope->'authority' ? 'datedOperations'
  or projection.projection_envelope#>>'{adapter,schema}'='custodial.regular-week-adapter.v1' then$new$),
  ('public.custodial_native_lunch_live(uuid,jsonb,timestamp with time zone)',
   'b5dcc40ec89c23a174f813084cc2c7e4d5f45d3e87209533073709c10215b66e',
   $old$and source.projection_envelope->'authority' ? 'datedOperations') then$old$,
   $new$and (source.projection_envelope->'authority' ? 'datedOperations'
   or source.projection_envelope#>>'{adapter,schema}'='custodial.regular-week-adapter.v1')) then$new$)
 ) changes(signature,before_hash,old_text,new_text) LOOP
  fn:=change.signature::regprocedure;
  SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT olddef,metadata FROM pg_proc p WHERE p.oid=fn;
  IF public.static_weekly_digest_text(olddef) IS DISTINCT FROM change.before_hash
     OR length(olddef)-length(replace(olddef,change.old_text,''))<>length(change.old_text)
  THEN RAISE EXCEPTION 'Exact post-24 lunch predecessor differs for %',change.signature; END IF;
  newdef:=replace(olddef,change.old_text,change.new_text);
  IF replace(newdef,change.new_text,change.old_text) IS DISTINCT FROM olddef THEN RAISE EXCEPTION 'Unrelated lunch dispatch edit'; END IF;
  EXECUTE newdef;
  IF pg_get_functiondef(fn) IS DISTINCT FROM newdef OR
   (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=fn) IS DISTINCT FROM metadata
  THEN RAISE EXCEPTION 'Lunch reader privileges, metadata or dispatch changed';END IF;
 END LOOP;
END $readers$;
COMMIT;
