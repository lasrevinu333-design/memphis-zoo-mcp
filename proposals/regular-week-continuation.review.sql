-- Separate noninstalled successor. Only for a coordinated first installation
-- of the regular-week proposals. No proof migration or historical re-signing.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,public;
DO $pre$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 IF NOT custodial_coverall.regular_week_writer_ready()
 OR EXISTS(SELECT FROM custodial_coverall.regular_week_native_admissions)
 OR EXISTS(SELECT FROM custodial_coverall.regular_week_confirmations)
 OR EXISTS(SELECT FROM custodial_coverall.manual_lunch_admission_proofs
    WHERE full_projection_json#>>'{projection_envelope,adapter,schema}'='custodial.regular-week-adapter.v1')
 THEN RAISE EXCEPTION 'Continuation requires the empty, pre-activation regular-week candidate';END IF;
 PERFORM 'custodial_employment.read_admissions(date,bigint,uuid,uuid,text,text)'::regprocedure;
 PERFORM 'public.static_weekly_v15_read_recurring_generation()'::regprocedure;
END $pre$;

CREATE TABLE custodial_coverall.regular_week_continuations(
 operation_id uuid PRIMARY KEY REFERENCES public.weekly_schedule_command_receipts(command_id),
 publication_id uuid NOT NULL,frame_start date NOT NULL,projection_id uuid NOT NULL UNIQUE REFERENCES public.weekly_schedule_compiled_projections(projection_id),
 -- manager_id is the execution actor shared with command receipts. For
 -- interactive requests it must be the same named, FK-checked manager.
 manager_id uuid NOT NULL,approving_manager_id uuid NOT NULL REFERENCES public.ops_manager_managers(manager_id),
 idempotency_key text NOT NULL,
 credential_id uuid,device_id text,claimed_account_id uuid REFERENCES public.ops_manager_managers(manager_id),
 reference_json jsonb NOT NULL,reference_digest text NOT NULL,receipt_json jsonb NOT NULL,receipt_digest text NOT NULL,
 frame_digest text NOT NULL CHECK(frame_digest~'^[a-f0-9]{64}$'),empty_delivery_dates date[] NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 CHECK((manager_id=approving_manager_id AND credential_id IS NOT NULL AND device_id IS NOT NULL
          AND idempotency_key~'^regular-week-next-[a-f0-9]{64}$')
    OR (manager_id='2601a2c9-6815-479f-95bc-7ce692ad1f45' AND approving_manager_id<>manager_id
        AND credential_id IS NULL AND device_id IS NULL AND claimed_account_id IS NULL
        AND idempotency_key~'^regular-week-calendar-[a-f0-9]{64}$'
        AND (reference_json->>'schema'='custodial.approved-calendar.v1'
         AND receipt_json->>'schema'='custodial.approved-calendar-receipt.v1'
         AND receipt_json->>'approvedBy'=approving_manager_id::text
         AND receipt_json->>'executionId'=manager_id::text
         AND idempotency_key='regular-week-calendar-'||(reference_json->>'basisDigest')
         AND receipt_json->>'basisDigest'=reference_json->>'basisDigest') IS TRUE)),
 CHECK(reference_digest=public.static_weekly_digest_jsonb(reference_json)),
 CHECK(receipt_digest=public.static_weekly_digest_jsonb(receipt_json)),
 CHECK(isfinite(frame_start) AND receipt_json->>'frameStart'=frame_start::text AND receipt_json->>'frameEnd'=(frame_start+6)::text),
 FOREIGN KEY(publication_id,frame_start) REFERENCES custodial_coverall.regular_week_native_frames(publication_id,frame_start),
 UNIQUE(publication_id,frame_start),UNIQUE(manager_id,idempotency_key),UNIQUE(publication_id,frame_start,manager_id,idempotency_key));
ALTER TABLE custodial_coverall.regular_week_continuations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custodial_coverall.regular_week_continuations FROM PUBLIC,anon,authenticated,service_role,
 static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;
CREATE TRIGGER regular_week_continuation_immutable BEFORE UPDATE OR DELETE ON custodial_coverall.regular_week_continuations
 FOR EACH ROW EXECUTE FUNCTION public.static_weekly_reject_update_delete();
ALTER TABLE custodial_coverall.regular_week_continuations ENABLE ALWAYS TRIGGER regular_week_continuation_immutable;
CREATE TRIGGER custodial_disaster_restore_mutation_fence BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON custodial_coverall.regular_week_continuations
 FOR EACH STATEMENT EXECUTE FUNCTION custodial_dr.guard_application_mutation();
ALTER TABLE custodial_coverall.regular_week_continuations ENABLE ALWAYS TRIGGER custodial_disaster_restore_mutation_fence;

ALTER TABLE custodial_coverall.regular_week_native_frames
 ADD COLUMN continuation_manager_id uuid,
 ADD COLUMN continuation_key text,
 ADD COLUMN continuation_xid xid8,
 ADD CHECK(num_nonnulls(continuation_manager_id,continuation_key,continuation_xid) IN(0,3)),
 ADD FOREIGN KEY(publication_id,frame_start,continuation_manager_id,continuation_key)
 REFERENCES custodial_coverall.regular_week_continuations(publication_id,frame_start,manager_id,idempotency_key)
 DEFERRABLE INITIALLY DEFERRED;
-- Only the typed frame predicates change. Old and new bodies, the exact
-- inverse transform, owners and permissions must match at each step.
DO $typed$
DECLARE item record;fn regprocedure;orig text;amended text;meta jsonb;
BEGIN
 FOR item IN SELECT * FROM (VALUES
 (0,'custodial_coverall.assert_regular_week_native_projection(jsonb,uuid,date,jsonb)','bba20ac62f9850b96ca789a411854c385b378f3eb09ecd960ef36a04e5be1a30','0260a4a390b3eb67bba6f3eb5f407f9a0afc169e047c99b794b5a5a311375e8c',$old$n.owner_xid=pg_current_xact_id()$old$,$new$coalesce(f.continuation_xid,n.owner_xid)=pg_current_xact_id()$new$),
 (1,'custodial_coverall.assert_regular_week_lunch(uuid,jsonb)','86f8803143824d894986a67fdc16862fe386ce2eb863535b4d9c9fa8e7932e6e','c4599e17a3dedd1124caeb9cbf00d45f4668c0b342b67f18c8fb253da51e34cd',$old$p.compiled_by_manager_id IS DISTINCT FROM a.manager_id$old$,$new$p.compiled_by_manager_id IS DISTINCT FROM coalesce(f.continuation_manager_id,a.manager_id)$new$),
 (2,'custodial_coverall.materialize_regular_week_lunch(uuid,jsonb,uuid)','b6e5469252ddfc14d15a38334fe58681c0c959f9a3cbadf94e3e3e5eea937529','e8828f928a09653e5e5135e29573456cc997d76b5d72bf5ec01464c460924122',$old$SELECT FROM custodial_coverall.regular_week_native_admissions x WHERE x.publication_id=p.publication_id
    AND x.owner_xid=pg_current_xact_id() AND x.manager_id=p_manager$old$,$new$SELECT FROM custodial_coverall.regular_week_native_admissions x
    JOIN custodial_coverall.regular_week_native_frames f USING(publication_id)
    WHERE x.publication_id=p.publication_id AND f.frame_start=p.week_start
     AND coalesce(f.continuation_xid,x.owner_xid)=pg_current_xact_id()
     AND coalesce(f.continuation_manager_id,x.manager_id)=p_manager$new$),
 (3,'custodial_coverall.expected_regular_week_lunch(jsonb,jsonb)','bb30525e88f0f2314e49228efb4c3a44a0d22263877af25c9ac6a88757e0591e','3044301deff4e95334d448602bce6e96917b59740d4a3002b033addfcac7b32f',$old$OR d+6>(b#>>'{request,binding,publishedThrough}')::date$old$,$new$OR (d+6>(b#>>'{request,binding,publishedThrough}')::date AND NOT EXISTS(
    SELECT FROM custodial_coverall.regular_week_native_frames f JOIN custodial_coverall.regular_week_native_admissions n USING(publication_id)
    WHERE f.frame_start=d AND f.continuation_key IS NOT NULL AND n.body=b
     AND n.publication_id::text=e#>>'{authority,compilerInput,version,publicationId}'
     AND f.envelope_digest=public.static_weekly_digest_jsonb(e)))$new$),
 (4,'custodial_coverall.require_current_staffing_lunch_proof(uuid,jsonb)','d5c7aa11e1f9ba1dc3dd2ae02f718dfa4cd78923ac6b49c6aa0c39ceffa95acf','1011da1aa00393fdb0b48c14e9effd030c988a1686467def8507fe9124b5ebc1',$old$pr.validation_transaction=adm.owner_xid and l.accepted_by_manager_id=adm.manager_id$old$,$new$pr.validation_transaction=coalesce(f.continuation_xid,adm.owner_xid)
    and l.accepted_by_manager_id=coalesce(f.continuation_manager_id,adm.manager_id)$new$),
 (5,'custodial_coverall.assert_regular_week_delivery(uuid,uuid,bigint)','153465cc6f5fc402ccd2ecc18acb9208f4e59126b1db7bb89fc0215b0c6d6eb2','3337efd2c354c08d13871212ddc20f300c102a4b226eb28bc44ac2bb199f6100',$old$r.actor_manager_id=n.manager_id$old$,$new$r.actor_manager_id=coalesce(f.continuation_manager_id,n.manager_id)$new$),
 (6,'custodial_coverall.assert_regular_week_delivery(uuid,uuid,bigint)','3337efd2c354c08d13871212ddc20f300c102a4b226eb28bc44ac2bb199f6100','93054ff22b03d1ee14ff3778b751be2d12be1e4ff66dca680837a203154293ac',$old$q.compiled_by_manager_id=n.manager_id AND l.accepted_by_manager_id=n.manager_id$old$,$new$q.compiled_by_manager_id=coalesce(f.continuation_manager_id,n.manager_id)
  AND l.accepted_by_manager_id=coalesce(f.continuation_manager_id,n.manager_id)
  AND (f.continuation_key IS NULL OR (r.idempotency_key=f.continuation_key AND
    (f.continuation_xid=pg_current_xact_id() OR EXISTS(
      SELECT FROM custodial_coverall.regular_week_continuations h WHERE h.publication_id=pub AND h.frame_start=f.frame_start
      AND h.operation_id=r.command_id AND h.projection_id=q.projection_id AND h.manager_id=f.continuation_manager_id
      AND h.idempotency_key=f.continuation_key AND h.receipt_json->>'authorityRevision'=p_revision::text))))$new$),
 (7,'public.static_weekly_read_regular_week_basis(uuid,date)','ce84c7b4f534615e5224e0f1e310c2572d6c50b918c1f55733f834fe638fe54a','16080a4f7deb49550382effdd41ae306c1e663efd0a2a8aab96f4ff1e811fcf6',$old$AND c.receipt_json->>'publishedThrough'=issued::text$old$,$new$AND (c.receipt_json->>'publishedThrough'=issued::text OR EXISTS(
     SELECT FROM custodial_coverall.regular_week_continuations h WHERE h.publication_id=pub.publication_id AND h.frame_start+6=issued))$new$),
 (8,'public.static_weekly_read_regular_week_basis(uuid,date)','16080a4f7deb49550382effdd41ae306c1e663efd0a2a8aab96f4ff1e811fcf6','ddf1c7b047618abc56e0949ebea9ee22c3b1ec4ee4662be4644f574517c4e5b5',$old$WHERE (day::date=ANY(c.empty_delivery_dates)) IS NOT TRUE$old$,$new$WHERE (day::date=ANY(c.empty_delivery_dates)) IS NOT TRUE
       AND NOT EXISTS(SELECT FROM custodial_coverall.regular_week_continuations h WHERE h.publication_id=pub.publication_id
        AND day::date BETWEEN h.frame_start AND h.frame_start+6 AND day::date=ANY(h.empty_delivery_dates))$new$)
 ) v(seq,sig,prior_hash,new_hash,needle,replacement) ORDER BY seq LOOP
  fn:=item.sig::regprocedure;
  SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT orig,meta FROM pg_proc p
   WHERE p.oid=fn AND p.proowner=current_user::regrole AND public.static_weekly_digest_text(p.prosrc)=item.prior_hash;
  IF length(orig)-length(replace(orig,item.needle,''))<>length(item.needle) THEN RAISE EXCEPTION 'Typed continuation seam differs %',fn;END IF;
  amended:=replace(orig,item.needle,item.replacement);
  IF replace(amended,item.replacement,item.needle)<>orig THEN RAISE EXCEPTION 'Unexplained continuation changes';END IF;
  EXECUTE amended;
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=fn AND (to_jsonb(p)-'prosrc')=meta AND public.static_weekly_digest_text(p.prosrc)=item.new_hash)
  THEN RAISE EXCEPTION 'Unexpected continuation definition or permissions %',fn;END IF;
 END LOOP;
END $typed$;

CREATE FUNCTION public.static_weekly_read_regular_week_continuation_outcome(p_manager uuid,p_key text,
 p_credential uuid,p_device text,p_access text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE actor jsonb;x custodial_coverall.regular_week_continuations%rowtype;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 actor:=public.custodial_action_actor_v1(p_manager,p_credential,p_device,p_access,'regenerate_routes');
 IF p_key IS NULL OR p_key!~'^regular-week-next-[a-f0-9]{64}$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Original continuation key required';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 SELECT * INTO x FROM custodial_coverall.regular_week_continuations WHERE manager_id=p_manager AND idempotency_key=p_key;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF x.credential_id IS DISTINCT FROM p_credential OR x.device_id IS DISTINCT FROM p_device
 OR x.claimed_account_id IS DISTINCT FROM (actor->>'claimed_account_id')::uuid
 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Original continuation session required';END IF;
 IF x.reference_digest<>public.static_weekly_digest_jsonb(x.reference_json) OR x.receipt_digest<>public.static_weekly_digest_jsonb(x.receipt_json)
 OR NOT EXISTS(SELECT FROM public.weekly_schedule_command_receipts cmd
   JOIN public.weekly_schedule_compiled_projections q ON q.projection_id=x.projection_id
   JOIN public.weekly_schedule_lunch_documents l USING(projection_id)
   JOIN custodial_coverall.regular_week_native_frames f ON f.publication_id=x.publication_id AND f.frame_start=x.frame_start
   WHERE cmd.command_id=x.operation_id AND cmd.actor_manager_id=p_manager AND cmd.idempotency_key=p_key
    AND cmd.command_type='materialize_projection' AND cmd.response_json#>>'{data,projection_id}'=q.projection_id::text
    AND cmd.response_json->'revision'=x.receipt_json->'authorityRevision' AND f.continuation_key=p_key
    AND q.publication_id=x.publication_id AND q.week_start=x.frame_start AND l.document_identity=x.receipt_json->>'lunchDocumentIdentity'
    AND q.compiled_by_manager_id=p_manager AND l.accepted_by_manager_id=p_manager AND f.continuation_manager_id=p_manager)
 THEN RAISE EXCEPTION 'Original continuation proof differs';END IF;
 -- A later supersession cannot change this point-in-time command outcome.
 RETURN jsonb_build_object('reference',x.reference_json,'receipt',x.receipt_json);
END $fn$;

CREATE FUNCTION public.static_weekly_read_regular_week_continuation(p_manager uuid,p_publication uuid,
 p_credential uuid,p_device text,p_access text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE a record;prev record;prior jsonb;basis jsonb;ref jsonb;day_at date;d date;origin date;rev bigint;
 employees jsonb;facts jsonb:='[]';generation bigint;active jsonb;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 PERFORM public.custodial_action_actor_v1(p_manager,p_credential,p_device,p_access,'regenerate_routes');
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 SELECT n.*,s.canonical_source,p.effective_start,c.request_json,c.receipt_json INTO a
 FROM custodial_coverall.regular_week_native_admissions n
 JOIN custodial_coverall.regular_week_confirmations c USING(publication_id)
 JOIN public.weekly_schedule_publications p USING(publication_id,version_id)
 JOIN public.weekly_schedule_versions v USING(version_id)
 JOIN public.static_weekly_authority_source_documents s ON s.source_id=n.source_id AND s.source_id=v.authority_source_id
 WHERE n.publication_id=p_publication AND n.manager_id=c.manager_id AND n.manager_id=p.actor_manager_id
  AND n.body=c.request_json AND n.body_digest=c.request_digest AND v.lifecycle_state='published'
  AND n.document_digest=public.static_weekly_digest_jsonb(v.draft_document)
  AND s.active AND s.retired_at IS NULL AND s.source_digest=n.source_digest AND s.source_digest=public.static_weekly_digest_jsonb(s.canonical_source)
  AND s.canonical_source#>>'{version,regularWeekRevision,reviewedDigest}'=n.body->>'reviewedDigest'
  AND s.canonical_source->>'serviceDate'=p.effective_start::text;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Active published manager revision required';END IF;
 origin:=a.effective_start;
 SELECT max(frame_start)+7 INTO d FROM custodial_coverall.regular_week_native_frames WHERE publication_id=p_publication;
 IF d IS NULL OR d<=origin OR mod(d-origin,7)<>0 OR d<= (a.receipt_json->>'publishedThrough')::date
  OR public.static_weekly_effective_version(d) IS DISTINCT FROM a.version_id
  OR public.static_weekly_effective_version(d+6) IS DISTINCT FROM a.version_id
  OR public.static_weekly_projection_window_start(d) IS DISTINCT FROM d
  OR EXISTS(SELECT FROM public.weekly_schedule_publications WHERE effective_start>origin)
  OR EXISTS(SELECT FROM generate_series(origin::timestamp,(d-7)::timestamp,interval '7 days') t
    LEFT JOIN custodial_coverall.regular_week_native_frames f ON f.publication_id=p_publication AND f.frame_start=t::date
    LEFT JOIN public.weekly_schedule_compiled_projections q ON q.publication_id=p_publication AND q.week_start=t::date
    LEFT JOIN public.weekly_schedule_lunch_documents l ON l.projection_id=q.projection_id
    WHERE f.frame_start IS NULL OR q.projection_id IS NULL OR q.version_id<>a.version_id OR l.projection_id IS NULL
      OR (t::date>(a.receipt_json->>'publishedThrough')::date AND f.continuation_key IS NULL))
  OR EXISTS(SELECT FROM public.weekly_schedule_compiled_projections q WHERE q.publication_id=p_publication
    AND (q.week_start<origin OR q.week_end>=d OR mod(q.week_start-origin,7)<>0) )
  OR EXISTS(SELECT FROM public.weekly_schedule_compiled_projections q WHERE q.publication_id=p_publication GROUP BY q.week_start HAVING count(*)<>1)
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Reopen the original current publication and its entire contiguous horizon';END IF;
 basis:=public.static_weekly_read_regular_week_basis(p_manager,d);
 IF basis->>'publicationId' IS DISTINCT FROM p_publication::text OR basis->>'previousPublishedThrough' IS DISTINCT FROM (d-1)::text
 OR basis->>'publishedThrough' IS DISTINCT FROM (d+6)::text OR basis->'edited' IS DISTINCT FROM a.body
 OR basis->'nativeWriterReady' IS DISTINCT FROM 'true'::jsonb
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Current native continuation basis unavailable';END IF;
 SELECT * INTO STRICT prev FROM public.static_weekly_v6_schedule_authority_state(d-1);
 IF prev.projection_status IS DISTINCT FROM 'current' OR prev.publication_id IS DISTINCT FROM p_publication
  OR prev.version_id IS DISTINCT FROM a.version_id OR prev.week_start IS DISTINCT FROM d-7
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Latest issued frame is not current';END IF;
 PERFORM custodial_coverall.assert_regular_week_delivery(p_publication,prev.projection_id,prev.projection_authority_revision);
 rev:=(basis->>'authorityRevision')::bigint;
 generation:=public.static_weekly_v15_read_recurring_generation();
 IF generation IS NULL OR public.static_weekly_accepted_exception_set(p_publication,d) IS DISTINCT FROM '[]'::jsonb
  OR public.static_weekly_compiler_exception_set(p_publication,d) IS DISTINCT FROM '[]'::jsonb
  OR EXISTS(SELECT FROM public.static_weekly_staffing_commands c WHERE c.start_date<=d+6 AND c.end_date>=d
    AND c.state IN ('PREPARING','PREPARED','ACCEPTED'))
 THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Reconcile dated changes before continuing the regular week';END IF;
 FOR i IN 0..6 LOOP
  day_at:=d+i;
  SELECT jsonb_agg(jsonb_build_array(r.slot_id,r.person_id,r.person_name_snapshot,r.effective_start,r.effective_end,
     st.staffing_state,st.authority_revision) ORDER BY r.slot_id) INTO active
  FROM public.v_weekly_roster_slot_incumbency_ranges r JOIN public.employees e ON e.id=r.person_id
  JOIN jsonb_array_elements(a.body->'people') who ON who->>'id'=e.id::text AND who->>'position'=r.slot_id::text
  LEFT JOIN LATERAL(SELECT t.staffing_state,t.authority_revision FROM public.weekly_roster_slot_staffing_states t
    WHERE t.slot_id=r.slot_id AND t.effective_start<=day_at ORDER BY t.effective_start DESC,t.authority_revision DESC LIMIT 1) st ON true
  WHERE r.effective_start<=day_at AND (r.effective_end IS NULL OR r.effective_end>day_at)
    AND e.active AND r.person_name_snapshot=who->>'name' AND e.display_name=who->>'name' AND coalesce(st.staffing_state,'working')='working';
  IF jsonb_array_length(active) IS DISTINCT FROM jsonb_array_length(a.body->'people')
   OR EXISTS(SELECT FROM public.v_weekly_roster_slot_incumbency_ranges r
    WHERE r.effective_start<=day_at AND (r.effective_end IS NULL OR r.effective_end>day_at)
     AND a.canonical_source#>'{version,vacancyCapableSlotIds}' ? r.slot_id::text
     AND NOT EXISTS(SELECT FROM jsonb_array_elements(a.body->'people') w WHERE w->>'position'=r.slot_id::text AND w->>'id'=r.person_id::text))
  THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Regular employee assignment or availability changed';END IF;
  employees:=custodial_employment.read_admissions(day_at,rev,p_manager,p_credential,p_device,p_access);
  IF employees->>'serviceDate' IS DISTINCT FROM day_at::text OR jsonb_array_length(employees->'employees') IS DISTINCT FROM 2
    OR EXISTS(SELECT FROM jsonb_array_elements(employees->'employees') emp
      JOIN jsonb_array_elements(a.body->'lunches') l ON l->'owner'=emp->'employeeId' AND (l->>'weekday')::int=extract(dow FROM day_at)::int
      WHERE NOT (coalesce(emp#>>'{command,fact,state}','')='ACTIVE_FOR_APPROVED_SCHEDULE' OR
        (emp#>>'{command,fact,state}'='START_DATE_CONFIRMED' AND coalesce((emp#>>'{command,fact,firstServiceDate}')::date<=day_at,false)))
       OR (emp#>'{command,fact,approvedLunch}' IS DISTINCT FROM 'null'::jsonb
        AND emp#>'{command,fact,approvedLunch}' IS DISTINCT FROM jsonb_build_object('start',l->'start','end',l->'end')))
  THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Approved start date or lunch requires a dated adjustment';END IF;
  facts:=facts||jsonb_build_array(jsonb_build_object('roster',active,'employment',employees));
 END LOOP;
 ref:=jsonb_build_object('schema','custodial.regular-week-continuation.v1','managerId',p_manager,'publicationId',p_publication,
  'sourceId',a.source_id,'versionId',a.version_id,'reviewedDigest',a.body->'reviewedDigest','sourceDigest',a.source_digest,
  'authorityRevision',rev,'previousPublishedThrough',d-1,'frameStart',d,'frameEnd',d+6,
  'availabilityDigest',public.static_weekly_digest_jsonb(jsonb_build_object('generation',generation,'dates',facts,'previousProjection',prev.projection_id)));
 RETURN jsonb_build_object('reference',ref,'body',a.body,'source',a.canonical_source);
END $fn$;

-- All unchanged fields, including every parent and permanent skill restriction,
-- must equal the immutable first projection. Recompute every date-bound digest.
CREATE FUNCTION custodial_coverall.assert_continued_regular_frame(basis jsonb,f jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $fn$
DECLARE ref jsonb:=basis->'reference';origin date:=(basis#>>'{source,serviceDate}')::date;
 d date:=(ref->>'frameStart')::date;offset_days integer:=d-origin;
 first_env jsonb;env jsonb:=f->'envelope';expected jsonb;rows_json jsonb;availability jsonb;auth jsonb;
BEGIN
 SELECT q.projection_envelope INTO STRICT first_env FROM public.weekly_schedule_compiled_projections q
  JOIN custodial_coverall.regular_week_native_frames n ON n.publication_id=q.publication_id AND n.frame_start=q.week_start
  WHERE q.publication_id=(ref->>'publicationId')::uuid AND q.week_start=origin AND n.continuation_key IS NULL
   AND n.envelope_digest=public.static_weekly_digest_jsonb(q.projection_envelope);
 IF offset_days<=0 OR mod(offset_days,7)<>0 OR first_env#>'{authority,compilerInput}' IS DISTINCT FROM basis->'source'
  OR jsonb_typeof(f) IS DISTINCT FROM 'object' OR f-ARRAY['frameStart','frameEnd','envelope','lunchDocument']<>'{}'::jsonb
  OR f->>'frameStart' IS DISTINCT FROM d::text OR f->>'frameEnd' IS DISTINCT FROM (d+6)::text
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Next aligned regular week required';END IF;
 SELECT jsonb_agg(a||jsonb_build_object('serviceDate',(a->>'serviceDate')::date+offset_days) ORDER BY n) INTO availability
 FROM jsonb_array_elements(first_env#>'{authority,projectionAvailability}') WITH ORDINALITY t(a,n);
 auth:=first_env->'authority'||jsonb_build_object('effectiveDate',d,'projectionAvailability',availability);
 SELECT jsonb_agg(a||jsonb_build_object('service_date',dt,'owner_digest',CASE WHEN a->>'owner_person_id' IS NOT NULL
     THEN public.static_weekly_digest_jsonb(jsonb_build_object('planWorkId',a->'plan_work_id','serviceDate',dt,'personId',a->'owner_person_id','slotId',a->'owner_slot_id')) END,
    'exact_owner_identity',public.static_weekly_digest_jsonb(jsonb_build_object(
     'plan_work_id',a->'plan_work_id','service_date',dt,'optimized_owner_slot_id',a->'optimized_owner_slot_id',
     'optimized_owner_person_id',a->'optimized_owner_person_id','baseline_owner_slot_id',a->'baseline_owner_slot_id',
     'baseline_owner_person_id',a->'baseline_owner_person_id'))) ORDER BY n)
 INTO rows_json FROM jsonb_array_elements(first_env->'assignments') WITH ORDINALITY t(a,n)
 CROSS JOIN LATERAL(SELECT (a->>'service_date')::date+offset_days dt) q;
 expected:=(first_env-'database_projection_identity')||jsonb_build_object('week_start',d,'week_end',d+6,'service_date',d,
  'authority',auth,'authority_digest',public.static_weekly_digest_jsonb(auth),'assignments',rows_json,'replay_digest',env->'replay_digest');
 IF env IS DISTINCT FROM expected||jsonb_build_object('database_projection_identity',public.static_weekly_digest_jsonb(expected))
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Continuation cannot change owners, shifts, responsibilities, gaps or source';END IF;
 -- Full lunch reconstruction below also binds the replay digest to the
 -- independently checked assignments and the original reviewed lunches.
END $fn$;

-- Private persistence shared by authenticated Manager requests and the
-- fixed calendar. Each public caller has already locked and verified its
-- own authority. No role receives EXECUTE on this helper.
CREATE FUNCTION custodial_coverall.persist_regular_frame(p_manager uuid,p_approver uuid,p_key text,
 p_reference jsonb,basis jsonb,p_frame jsonb,actor jsonb,p_credential uuid,p_device text,p_access text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,public AS $fn$
DECLARE automatic boolean:=p_reference->>'schema'='custodial.approved-calendar.v1';id uuid;pub uuid;d date;at_day date;rev bigint;env jsonb;
 doc jsonb;materialized jsonb;lunch jsonb;receipt jsonb;op uuid;state_row record;
 empty_dates date[]:=ARRAY[]::date[];targets int;reopened jsonb;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 pub:=(p_reference->>'publicationId')::uuid;
 IF automatic THEN
  IF p_manager IS DISTINCT FROM '2601a2c9-6815-479f-95bc-7ce692ad1f45'::uuid
   OR num_nonnulls(p_credential,p_device,p_access)<>0 OR p_reference IS DISTINCT FROM public.static_weekly_approved_calendar()
   OR p_reference->>'state' IS DISTINCT FROM 'DUE' OR p_reference->>'pattern' IS DISTINCT FROM 'REGULAR_WEEK'
   OR p_key IS DISTINCT FROM 'regular-week-calendar-'||(p_reference->>'basisDigest')
   OR NOT EXISTS(SELECT FROM custodial_coverall.regular_week_native_admissions a
     WHERE a.publication_id=pub AND a.manager_id=p_approver AND a.body=basis->'body'
      AND a.source_digest=public.static_weekly_digest_jsonb(basis->'source'))
  THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Approved calendar changed';END IF;
 ELSIF automatic IS NOT FALSE OR p_approver IS DISTINCT FROM p_manager OR p_reference->>'schema' IS DISTINCT FROM 'custodial.regular-week-continuation.v1'
 THEN RAISE EXCEPTION 'Unknown regular continuation';END IF;
 rev:=(p_reference->>'authorityRevision')::bigint;d:=(p_reference->>'frameStart')::date;
 env:=p_frame->'envelope';doc:=p_frame->'lunchDocument';
 PERFORM custodial_coverall.assert_continued_regular_frame(basis,p_frame);
 INSERT INTO custodial_coverall.regular_week_native_frames(publication_id,frame_start,envelope_digest,lunch_digest,
  continuation_manager_id,continuation_key,continuation_xid)
 VALUES(pub,d,public.static_weekly_digest_jsonb(env),public.static_weekly_digest_jsonb(doc),p_manager,p_key,pg_current_xact_id());
 IF doc IS DISTINCT FROM custodial_coverall.expected_regular_week_lunch(basis->'body',env)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Continuation lunch or released duties differ';END IF;
 materialized:=custodial_coverall.regular_week_materialize_projection(pub,d,public.static_weekly_digest_jsonb('[]'::jsonb),
   env->>'compiler_version',env->'objective',env->'metrics',env->>'replay_digest',env,rev,p_manager,actor->>'manager_name',p_key);
 id:=(materialized#>>'{data,projection_id}')::uuid;
 SELECT cmd.command_id INTO STRICT op FROM public.weekly_schedule_command_receipts cmd
  JOIN public.weekly_schedule_compiled_projections q ON q.projection_id=id
  JOIN public.weekly_schedule_authority_revisions a ON a.command_id=cmd.command_id AND a.authority_revision=rev+1
 WHERE cmd.actor_manager_id=p_manager AND cmd.idempotency_key=p_key AND cmd.command_type='materialize_projection'
  AND cmd.expected_revision=rev AND cmd.response_json=materialized AND materialized->>'revision'=(rev+1)::text
  AND q.publication_id=pub AND q.week_start=d AND q.week_end=d+6 AND q.projection_envelope=env
  AND q.version_id=(p_reference->>'versionId')::uuid AND q.compiled_by_manager_id=p_manager;
 IF automatic THEN
  lunch:=custodial_coverall.persist_calendar_lunch(id,doc,p_manager,op,p_key);
 ELSE
  lunch:=custodial_coverall.materialize_regular_week_lunch(id,doc,p_manager);
 END IF;
 IF lunch->>'persistence_status' IS DISTINCT FROM 'PERSISTED' OR lunch->>'projection_id' IS DISTINCT FROM id::text
 OR lunch->'document_identity' IS DISTINCT FROM doc->'document_identity'
 THEN RAISE EXCEPTION 'Continuation lunch was not persisted';END IF;
 PERFORM custodial_coverall.assert_regular_week_work(id,pub,(p_reference->>'versionId')::uuid,env);
 IF automatic THEN
  -- A repeat never edits a role, employment or a source. Refuse any
  -- transaction with such changes instead of reconciling as a manager.
  IF EXISTS(SELECT FROM public.static_weekly_recurring_dependency_changes WHERE owner_xid=pg_current_xact_id())
  THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Calendar transaction contains roster or source changes';END IF;
 ELSE
  PERFORM public.static_weekly_v21_reconcile_dependency_changes(p_manager);
 END IF;
 FOR i IN 0..6 LOOP
  at_day:=d+i;
  SELECT * INTO STRICT state_row FROM public.static_weekly_v6_schedule_authority_state(at_day);
  reopened:=public.static_weekly_v8_read_lunch_document(at_day);
  IF state_row.projection_status IS DISTINCT FROM 'current' OR state_row.projection_id IS DISTINCT FROM id
   OR state_row.publication_id IS DISTINCT FROM pub OR state_row.version_id IS DISTINCT FROM (p_reference->>'versionId')::uuid
   OR state_row.week_start IS DISTINCT FROM d OR state_row.projection_authority_revision IS DISTINCT FROM rev+1
   OR reopened->>'persistence_status' IS DISTINCT FROM 'PERSISTED' OR reopened->>'projection_id' IS DISTINCT FROM id::text
   OR reopened->>'service_date' IS DISTINCT FROM at_day::text OR reopened->'document_identity' IS DISTINCT FROM doc->'document_identity'
  THEN RAISE EXCEPTION 'Missing current continuation proof on %',at_day;END IF;
  targets:=custodial_coverall.reconcile_manual_application_date(at_day);
  IF EXISTS(SELECT FROM jsonb_array_elements(env#>'{authority,projectionAvailability}') t
    WHERE t->>'serviceDate'=at_day::text AND NOT EXISTS(
      SELECT FROM custodial_coverall.manual_application_intents r WHERE r.publication_id=pub AND r.projection_id=id AND r.service_date=at_day
       AND r.authority_revision=rev+1 AND r.lunch_document_identity=doc->>'document_identity' AND r.employee_id=(t->>'incumbentPersonId')::uuid))
  THEN RAISE EXCEPTION 'An employee is missing the continued week';END IF;
  IF NOT EXISTS(SELECT FROM custodial_coverall.manual_application_intents t WHERE t.publication_id=pub AND t.service_date=at_day) THEN
   IF targets IS DISTINCT FROM 0 OR EXISTS(SELECT FROM public.weekly_schedule_occurrences o WHERE o.projection_id=id AND o.service_date=at_day
     AND (o.state<>'open' OR o.owner_person_id_snapshot IS NOT NULL OR o.owner_slot_id IS NOT NULL))
   THEN RAISE EXCEPTION 'Continuation targets are missing';END IF;
   empty_dates:=array_append(empty_dates,at_day);
  END IF;
 END LOOP;
 IF (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton) IS DISTINCT FROM rev+1
 OR (CASE WHEN automatic THEN public.static_weekly_v15_read_recurring_generation() IS DISTINCT FROM (p_reference->>'generation')::bigint
   ELSE actor IS DISTINCT FROM public.custodial_action_actor_v1(p_manager,p_credential,p_device,p_access,'regenerate_routes') END)
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Authority changed before continuation completed';END IF;
 receipt:=jsonb_build_object('schema','custodial.regular-week-continuation-receipt.v1','status','PERSISTED_CURRENT',
  'operationId',op,'managerId',p_manager,'key',p_key,'publicationId',pub,'sourceId',p_reference->'sourceId','versionId',p_reference->'versionId',
  'reviewedDigest',p_reference->'reviewedDigest','projectionId',id,'authorityRevision',rev+1,'frameStart',d,'frameEnd',d+6,
  'publishedThrough',d+6,'lunchDocumentIdentity',doc->'document_identity');
 IF automatic THEN
  -- A dated change reads the same reviewedDigest field as a Manager repeat.
  p_reference:=p_reference||jsonb_build_object('reviewedDigest',p_reference->'reviewDigest');
  receipt:=(receipt-'managerId')||jsonb_build_object('schema','custodial.approved-calendar-receipt.v1',
   'executionId',p_manager,'approvedBy',p_approver,'basisDigest',p_reference->'basisDigest',
   'reviewedDigest',p_reference->'reviewDigest','pattern',p_reference->'pattern');
 END IF;
 INSERT INTO custodial_coverall.regular_week_continuations(operation_id,publication_id,frame_start,projection_id,manager_id,approving_manager_id,idempotency_key,
  credential_id,device_id,claimed_account_id,reference_json,reference_digest,receipt_json,receipt_digest,frame_digest,empty_delivery_dates)
 VALUES(op,pub,d,id,p_manager,p_approver,p_key,p_credential,p_device,(actor->>'claimed_account_id')::uuid,p_reference,
   public.static_weekly_digest_jsonb(p_reference),receipt,public.static_weekly_digest_jsonb(receipt),public.static_weekly_digest_jsonb(p_frame),empty_dates);
 RETURN receipt;
END $fn$;

CREATE FUNCTION public.static_weekly_continue_regular_week(p_manager uuid,p_key text,p_reference jsonb,
 p_credential uuid,p_device text,p_access text,p_frame jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE actor jsonb;saved jsonb;basis jsonb;pub uuid;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 actor:=public.custodial_action_actor_v1(p_manager,p_credential,p_device,p_access,'regenerate_routes');
 PERFORM public.custodial_begin_application_mutation();
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 saved:=public.static_weekly_read_regular_week_continuation_outcome(p_manager,p_key,p_credential,p_device,p_access);
 IF saved IS NOT NULL THEN
  IF saved->'reference' IS DISTINCT FROM p_reference OR NOT EXISTS(
    SELECT FROM custodial_coverall.regular_week_continuations t WHERE t.manager_id=p_manager AND t.idempotency_key=p_key
     AND t.frame_digest=public.static_weekly_digest_jsonb(p_frame))
  THEN RAISE EXCEPTION USING ERRCODE='23505',MESSAGE='Continuation key already belongs to another frame';END IF;
  RETURN saved->'receipt';
 END IF;
 pub:=(p_reference->>'publicationId')::uuid;
 basis:=public.static_weekly_read_regular_week_continuation(p_manager,pub,p_credential,p_device,p_access);
 IF basis->'reference' IS DISTINCT FROM p_reference THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Refresh the authorized next regular week';END IF;
 RETURN custodial_coverall.persist_regular_frame(p_manager,p_manager,p_key,p_reference,basis,p_frame,actor,p_credential,p_device,p_access);
END $fn$;

REVOKE ALL ON FUNCTION custodial_coverall.persist_regular_frame(uuid,uuid,text,jsonb,jsonb,jsonb,jsonb,uuid,text,text),
 custodial_coverall.assert_continued_regular_frame(jsonb,jsonb),
 public.static_weekly_read_regular_week_continuation(uuid,uuid,uuid,text,text),
 public.static_weekly_read_regular_week_continuation_outcome(uuid,text,uuid,text,text),
 public.static_weekly_continue_regular_week(uuid,text,jsonb,uuid,text,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;
GRANT EXECUTE ON FUNCTION public.static_weekly_read_regular_week_continuation(uuid,uuid,uuid,text,text),
 public.static_weekly_read_regular_week_continuation_outcome(uuid,text,uuid,text,text),
 public.static_weekly_continue_regular_week(uuid,text,jsonb,uuid,text,text,jsonb)
 TO static_weekly_control_plane;
COMMIT;
