-- Noninstalled, additive successor after authority and typed lunch proofs.
-- Requires separate release, recovery inventory and end-to-end acceptance.
BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
-- This gate follows the independent area proof. Issued rows can split or
-- bridge nominal assignments, but cannot change their obligations or budget.
CREATE FUNCTION custodial_coverall.assert_regular_week_native_source(b jsonb,p jsonb,prior jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $fn$
DECLARE
 s jsonb:=p->'source';v jsonb:=s->'version';base jsonb:=prior->'version';doc jsonb:=p->'document';
 rev jsonb:=v->'regularWeekRevision';d date:=(b#>>'{request,effectiveStart}')::date;
 expected jsonb;reported jsonb;env jsonb;frame jsonb;at_date date;ref jsonb;
 mutable constant text[]:=ARRAY['ownerSlotId','originSlotId','manualBaseOwnerSlotId','workId','window',
  'coveragePurpose','serviceEffortMinutes','parentWorkIds'];
 digest text:=public.static_weekly_digest_jsonb(s);
BEGIN
 IF s->>'serviceDate' IS DISTINCT FROM d::text OR s->'exceptions' IS DISTINCT FROM '[]'::jsonb
 OR v->>'status' IS DISTINCT FROM 'published' OR v->'effectiveEnd' IS DISTINCT FROM 'null'::jsonb
 OR rev->>'schema' IS DISTINCT FROM 'custodial.regular-week-revision.v1'
 OR rev->'reviewedDigest' IS DISTINCT FROM b->'reviewedDigest'
 OR rev->'people' IS DISTINCT FROM (SELECT jsonb_agg(z-'hireId' ORDER BY n) FROM jsonb_array_elements(b->'people') WITH ORDINALITY t(z,n))
 OR s->'proximity' IS DISTINCT FROM prior->'proximity'
 OR rev->'referenceRatings' IS DISTINCT FROM coalesce(base#>'{regularWeekRevision,referenceRatings}',base->'manualGroupRatingAuthority')
 OR rev->'qualificationReference' IS DISTINCT FROM coalesce(base#>'{regularWeekRevision,qualificationReference}',base->'slotAvailability')
 OR jsonb_typeof(rev->'qualificationReference') IS DISTINCT FROM 'array'
 OR EXISTS(SELECT FROM unnest(ARRAY['objective','namedAbsentSlotIds','vacancyCapableSlotIds','manualPolicyDeltaSha256',
  'manualAreaScopeDefinitions','manualNormalRestrictionAuthority']) k WHERE v->k IS DISTINCT FROM base->k)
 OR (SELECT jsonb_agg(z-'incumbencies' ORDER BY z->>'id') FROM jsonb_array_elements(s->'slots') z)
    IS DISTINCT FROM (SELECT jsonb_agg(z-'incumbencies' ORDER BY z->>'id') FROM jsonb_array_elements(prior->'slots') z)
 OR EXISTS(SELECT FROM jsonb_array_elements(s->'slots') z JOIN jsonb_array_elements(prior->'slots') o ON z->'id'=o->'id'
  LEFT JOIN jsonb_array_elements(b->'people') who ON who->'position'=z->'id'
  WHERE CASE WHEN who?'hireId' THEN o->'incumbencies' IS DISTINCT FROM '[]'::jsonb
   OR z->'incumbencies' IS DISTINCT FROM jsonb_build_array(jsonb_build_object('personId',who->'id','displayName',who->'name','effectiveStart',d,'effectiveEnd',null))
   ELSE z->'incumbencies' IS DISTINCT FROM o->'incumbencies' END)
 THEN RAISE EXCEPTION 'Regular revision changed its fixed authority or roster';END IF;

 ref:=(rev->'qualificationReference')||(base->'slotAvailability');
 SELECT jsonb_agg(jsonb_build_array(who->'position',dy->'weekday',sh->'start',sh->'end',sh->'lunch') ORDER BY who->'position',dy->'weekday')
 INTO expected FROM jsonb_array_elements(b#>'{request,plan,days}') dy CROSS JOIN LATERAL jsonb_array_elements(dy->'shifts') sh
 JOIN jsonb_array_elements(b->'people') who ON who->'id'=sh->'id';
 SELECT jsonb_agg(jsonb_build_array(z->'slotId',z->'dayOfWeek',z#>'{shift,start}',z#>'{shift,end}',z#>'{lunch,start}') ORDER BY z->'slotId',z->'dayOfWeek')
 INTO reported FROM jsonb_array_elements(v->'slotAvailability') z;
 IF expected IS DISTINCT FROM reported OR EXISTS(
  SELECT FROM jsonb_array_elements(v->'slotAvailability') z
  LEFT JOIN jsonb_array_elements(b->'people') who ON who->'position'=z->'slotId'
  LEFT JOIN LATERAL (SELECT r FROM jsonb_array_elements(ref) WITH ORDINALITY t(r,n) WHERE r->'slotId'=z->'slotId'
    ORDER BY (r->'dayOfWeek'=z->'dayOfWeek') DESC,n LIMIT 1) a ON true
  WHERE z->>'status' IS DISTINCT FROM 'working' OR who IS NULL
   OR (z#>>'{lunch,end}')::time IS DISTINCT FROM (z#>>'{lunch,start}')::time+interval '1 hour'
   OR (z->>'maxDutyMinutes')::numeric IS DISTINCT FROM extract(epoch FROM (z#>>'{shift,end}')::time-(z#>>'{shift,start}')::time)/60-60
   OR CASE WHEN r IS NULL THEN NOT (who?'hireId') OR (b->'qualifiedHireIds'?(who->>'hireId')) IS NOT TRUE
    OR z->'qualifications' IS DISTINCT FROM '["general"]'::jsonb OR z->'restrictions' IS DISTINCT FROM '[]'::jsonb
    OR z->'maxServiceEffortMinutes' IS DISTINCT FROM z->'maxDutyMinutes'
    ELSE EXISTS(SELECT FROM unnest(ARRAY['qualifications','qualificationProvenance','restrictions','restrictionProvenance',
     'maxServiceEffortMinutes','maxServiceEffortProvenance','acceptedRouteAnchorLocationId','acceptedRouteProvenance']) k
     WHERE z->k IS DISTINCT FROM r->k) END)
 THEN RAISE EXCEPTION 'A regular shift, lunch or qualification differs';END IF;

 -- The nominal rows preserve the plan before lunches and explicit start gaps.
 WITH pieces AS (
  SELECT dy->'weekday' wd,area,part->>'start' lo,
    coalesce(lead(part->>'start') OVER(PARTITION BY dy->'weekday',area ORDER BY n),b->'windows'->(idx::int-1)->>'end') hi,
    who->>'position' owner
  FROM jsonb_array_elements(b#>'{request,plan,days}') WITH ORDINALITY days(dy,idx)
  CROSS JOIN LATERAL jsonb_each(dy->'areas') a(area,parts)
  CROSS JOIN LATERAL jsonb_array_elements(parts) WITH ORDINALITY t(part,n)
  LEFT JOIN jsonb_array_elements(b->'people') who ON who->'id'=part->'owner'
 ), firsts AS (
  SELECT c->'weekday' wd,c->>'area' area,min(c->>'start') lo FROM jsonb_array_elements((b->'coverage')||(b->'openings')) c GROUP BY 1,2
 ), full_plan AS (
  SELECT * FROM pieces UNION ALL SELECT wd,area,f.lo,min(q.lo),NULL FROM pieces q JOIN firsts f USING(wd,area)
   GROUP BY wd,area,f.lo HAVING f.lo<min(q.lo)
 ) SELECT jsonb_agg(jsonb_build_array(wd,area,lo,hi,owner) ORDER BY wd,area,lo) INTO expected FROM full_plan;
 SELECT jsonb_agg(jsonb_build_array(z->'dayOfWeek',z->'locationCodeSnapshot',z#>'{window,start}',z#>'{window,end}',nullif(z->>'ownerSlotId',''))
   ORDER BY z->'dayOfWeek',z->>'locationCodeSnapshot',z#>>'{window,start}') INTO reported FROM jsonb_array_elements(v->'assignments') z;
 IF expected IS DISTINCT FROM reported OR EXISTS(
  SELECT FROM jsonb_array_elements(b#>'{request,plan,days}') dy CROSS JOIN LATERAL jsonb_each(dy->'areas') a(area,parts)
  JOIN jsonb_array_elements(b->'people') who ON who->'id'=parts#>'{0,owner}'
  JOIN jsonb_array_elements(v->'assignments') duty ON duty->'dayOfWeek'=dy->'weekday' AND duty->>'locationCodeSnapshot'=area
  WHERE duty->'restrictedSlotIds'?(who->>'position'))
 OR EXISTS(
  WITH prior_duties AS MATERIALIZED (
   SELECT a->'dayOfWeek' wd,a->'locationCodeSnapshot' area,sum((a->>'serviceEffortMinutes')::numeric) budget,
    (jsonb_agg(a ORDER BY (a->>'coveragePurpose'='NORMAL_AREA_OWNERSHIP') DESC,n)->0)-mutable metadata
   FROM jsonb_array_elements(base->'assignments') WITH ORDINALITY t(a,n) GROUP BY 1,2),
   current_duties AS (
   SELECT a->'dayOfWeek' wd,a->'locationCodeSnapshot' area,sum((a->>'serviceEffortMinutes')::numeric) budget,
    a-mutable metadata FROM jsonb_array_elements(v->'assignments') a GROUP BY 1,2,4)
  SELECT FROM prior_duties p0 FULL JOIN current_duties c USING(wd,area)
   WHERE p0.budget IS DISTINCT FROM c.budget OR p0.metadata IS DISTINCT FROM c.metadata)
 THEN RAISE EXCEPTION 'Plan duties, location scope or preserved workload budget differ';END IF;

 IF doc->'adapter' IS DISTINCT FROM '{"schema":"custodial.regular-week-adapter.v1","version":"regular-week-v1"}'::jsonb
 OR doc->'objective' IS DISTINCT FROM '{"contract":"MANAGER_REVIEWED_REGULAR_WEEK_WITH_EXPLICIT_GAPS"}'::jsonb
 OR doc->'authority' IS DISTINCT FROM p#>'{frames,0,envelope,authority}' OR doc->'receipt' IS DISTINCT FROM p#>'{frames,0,envelope,receipt}'
 OR doc#>>'{validation,database_document_identity}' IS DISTINCT FROM public.static_weekly_digest_jsonb(doc#-'{validation,database_document_identity}')
 OR doc#>>'{validation,authority_digest}' IS DISTINCT FROM p#>>'{frames,0,envelope,authority_digest}'
 OR doc#>>'{validation,replay_digest}' IS DISTINCT FROM p#>>'{frames,0,envelope,replay_digest}'
 OR doc#>>'{validation,input_digest}' IS DISTINCT FROM digest OR doc#>>'{validation,baseline_input_digest}' IS DISTINCT FROM digest
 OR doc#>>'{validation,publication_authority}' IS DISTINCT FROM 'REGULAR_WEEK'
 OR doc#>>'{validation,status}' IS DISTINCT FROM 'REVIEWED'
 OR doc#>>'{validation,compiler_version}' IS DISTINCT FROM 'regular-week-v1'
 THEN RAISE EXCEPTION 'Draft authority or identity changed';END IF;

 IF EXISTS(
  SELECT FROM jsonb_array_elements(v->'assignments') z FULL JOIN jsonb_array_elements(doc->'assignments') a ON z->'workId'=a->'work_id'
  LEFT JOIN jsonb_array_elements(b->'people') who ON who->'position'=z->'ownerSlotId'
  WHERE z IS NULL OR a IS NULL OR z->'dayOfWeek' IS DISTINCT FROM a->'day_of_week'
  OR z->'locationId' IS DISTINCT FROM a->'location_id' OR z->'locationCodeSnapshot' IS DISTINCT FROM a->'location_code_snapshot'
  OR z->'locationNameSnapshot' IS DISTINCT FROM a->'location_name_snapshot'
  OR z#>'{window,start}' IS DISTINCT FROM a->'coverage_start' OR z#>'{window,end}' IS DISTINCT FROM a->'coverage_end'
  OR nullif(z->>'ownerSlotId','') IS DISTINCT FROM a->>'owner_slot_id'
  OR a->>'status' IS DISTINCT FROM CASE WHEN who IS NULL THEN 'open' ELSE 'assigned' END
  OR a->>'owner_person_id_snapshot' IS DISTINCT FROM who->>'id' OR a->>'owner_name_snapshot' IS DISTINCT FROM who->>'name'
  OR a->'workload_points' IS DISTINCT FROM z->'serviceEffortMinutes' OR a->'restriction_snapshot' IS DISTINCT FROM z->'restrictions'
  OR a->'required_qualifications_snapshot' IS DISTINCT FROM z->'requiredQualifications'
  OR a#>'{payload_json,authority_facts,included_locations}' IS DISTINCT FROM z->'includedLocations'
  OR a#>'{payload_json,authority_facts,service_mode}' IS DISTINCT FROM z->'serviceMode')
 OR EXISTS(
  SELECT FROM jsonb_array_elements(p#>'{frames,0,envelope,authority,projectionAvailability}') z
   FULL JOIN jsonb_array_elements(doc->'slot_availability') a ON z->'slotId'=a->'slot_id' AND z->'dayOfWeek'=a->'day_of_week'
  WHERE z IS NULL OR a IS NULL OR z->'status' IS DISTINCT FROM a->'availability_state'
   OR z#>'{shift,start}' IS DISTINCT FROM a->'shift_start' OR z#>'{shift,end}' IS DISTINCT FROM a->'shift_end'
   OR z#>'{lunch,start}' IS DISTINCT FROM a->'lunch_start' OR z#>'{lunch,end}' IS DISTINCT FROM a->'lunch_end'
   OR z->'incumbentPersonId' IS DISTINCT FROM a->'incumbent_person_id_snapshot' OR z->'incumbentName' IS DISTINCT FROM a->'incumbent_name_snapshot'
   OR z->'maxDutyMinutes' IS DISTINCT FROM a->'capacity_units' OR z->'maxServiceEffortMinutes' IS DISTINCT FROM a->'max_load_points'
   OR z->'qualifications' IS DISTINCT FROM a->'qualification_snapshot' OR z->'restrictions' IS DISTINCT FROM a->'restriction_snapshot')
 THEN RAISE EXCEPTION 'Relational draft differs from admitted shifts or assignments';END IF;
 FOR frame IN SELECT value FROM jsonb_array_elements(p->'frames') LOOP
  at_date:=(frame->>'frameStart')::date;env:=frame->'envelope';
  SELECT jsonb_agg(a||jsonb_build_object('serviceDate',at_date+mod((a->>'dayOfWeek')::int-extract(dow FROM at_date)::int+7,7),
    'incumbentName',who->'name','incumbentPersonId',who->'id') ORDER BY n) INTO expected
  FROM jsonb_array_elements(v->'slotAvailability') WITH ORDINALITY t(a,n) JOIN jsonb_array_elements(b->'people') who ON who->'position'=a->'slotId';
  IF env->'adapter' IS DISTINCT FROM doc->'adapter' OR env->'objective' IS DISTINCT FROM doc->'objective'
   OR env->>'compiler_version' IS DISTINCT FROM 'regular-week-v1' OR env->'applied_exceptions' IS DISTINCT FROM '[]'::jsonb
   OR env->>'service_date' IS DISTINCT FROM at_date::text OR env->>'week_start' IS DISTINCT FROM at_date::text
   OR env->>'week_end' IS DISTINCT FROM (at_date+6)::text
   OR env->'receipt' IS DISTINCT FROM jsonb_build_object('schema','custodial.regular-week-review-receipt.v1','reviewedDigest',b->'reviewedDigest','sourceDigest',digest)
   OR env->'authority' IS DISTINCT FROM jsonb_build_object('schema','custodial.regular-week-authority.v1','effectiveDate',at_date,
     'compilerInput',s,'inputDigest',digest,'baselineInputDigest',digest,'projectionAvailability',expected)
   OR env->>'authority_digest' IS DISTINCT FROM public.static_weekly_digest_jsonb(env->'authority')
   OR env->>'database_projection_identity' IS DISTINCT FROM public.static_weekly_digest_jsonb(env-'database_projection_identity')
  THEN RAISE EXCEPTION 'Projection identity or dated availability differs';END IF;
  IF EXISTS(
   WITH nominal AS MATERIALIZED (SELECT z,z->'dayOfWeek' wd,z->'locationCodeSnapshot' area,
     z#>>'{window,start}' lo,z#>>'{window,end}' hi FROM jsonb_array_elements(v->'assignments') z),
   active AS MATERIALIZED (SELECT a,x,x->'dayOfWeek' wd,x->'locationCodeSnapshot' area,x#>>'{window,start}' lo,x#>>'{window,end}' hi
    FROM jsonb_array_elements(env->'assignments') a CROSS JOIN LATERAL (SELECT a->'work_snapshot' x) w),
   matches AS (SELECT ac.a,ac.x,ac.wd,ac.lo,ac.hi,jsonb_agg(n.z->'workId' ORDER BY n.lo) parents,
     (jsonb_agg(n.z ORDER BY n.lo)->0)-mutable metadata,sum(CASE WHEN n.lo>=ac.lo THEN (n.z->>'serviceEffortMinutes')::numeric ELSE 0 END) budget
    FROM active ac LEFT JOIN nominal n ON n.wd=ac.wd AND n.area=ac.area AND n.lo<ac.hi AND n.hi>ac.lo GROUP BY ac.a,ac.x,ac.wd,ac.lo,ac.hi)
   SELECT FROM matches m LEFT JOIN jsonb_array_elements(v->'slotAvailability') z ON z->'slotId'=m.a->'owner_slot_id' AND z->'dayOfWeek'=m.wd
   WHERE x->'parentWorkIds' IS DISTINCT FROM parents OR x-mutable IS DISTINCT FROM metadata
    OR x->'serviceEffortMinutes' IS DISTINCT FROM to_jsonb(budget)
    OR x->'ownerSlotId' IS DISTINCT FROM a->'owner_slot_id' OR x->'originSlotId' IS DISTINCT FROM a->'owner_slot_id'
    OR a->>'plan_work_id' IS DISTINCT FROM (a->>'day_of_week')||':'||(a->>'work_id')
    OR (a->>'status'='assigned' AND (z IS NULL OR ((z->'qualifications') @> (x->'requiredQualifications')) IS NOT TRUE
     )))
  THEN RAISE EXCEPTION 'Dated segment lost original duty, workload, location or qualification authority';END IF;
 END LOOP;
END $fn$;
CREATE FUNCTION custodial_coverall.assert_regular_week_native_document(doc jsonb,d date,require_publishable boolean)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $fn$
BEGIN
 IF require_publishable IS NOT TRUE OR NOT EXISTS(
  SELECT FROM custodial_coverall.regular_week_native_admissions n
  JOIN public.static_weekly_authority_source_documents s USING(source_id)
  WHERE n.owner_xid=pg_current_xact_id() AND n.document_digest=public.static_weekly_digest_jsonb(doc)
   AND n.version_id::text=doc#>>'{authority,compilerInput,version,id}'
   AND n.publication_id::text=doc#>>'{authority,compilerInput,version,publicationId}'
   AND n.body#>>'{request,effectiveStart}'=d::text AND s.active AND s.retired_at IS NULL
   AND s.canonical_source=doc#>'{authority,compilerInput}' AND s.source_digest=n.source_digest)
 THEN RAISE EXCEPTION 'Unadmitted regular week draft';END IF;
END $fn$;

CREATE FUNCTION custodial_coverall.assert_regular_week_native_projection(env jsonb,pub uuid,d date,exceptions jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $fn$
BEGIN
 IF exceptions IS DISTINCT FROM '[]'::jsonb OR NOT EXISTS(
  SELECT FROM custodial_coverall.regular_week_native_admissions n JOIN custodial_coverall.regular_week_native_frames f USING(publication_id)
  JOIN public.weekly_schedule_publications p USING(publication_id,version_id) JOIN public.weekly_schedule_versions v USING(version_id)
  WHERE n.owner_xid=pg_current_xact_id() AND n.publication_id=pub AND f.frame_start=d
   AND p.actor_manager_id=n.manager_id AND v.authority_source_id=n.source_id AND v.lifecycle_state='published'
   AND n.document_digest=public.static_weekly_digest_jsonb(v.draft_document)
   AND f.envelope_digest=public.static_weekly_digest_jsonb(env))
 THEN RAISE EXCEPTION 'Unadmitted regular week frame';END IF;
END $fn$;

-- Copy the installed writers, retaining all native receipt, revision,
-- supersession, owner, date and work-link checks. A merged gap links to the
-- first overlapping parent, retaining every parent in the immutable snapshot.
DO $writers$
DECLARE
 name text;args text;old_name text;new_name text;predicate text;guard text;
 original text;modified text;inverse text;old_terms text[];new_terms text[];i int;f regprocedure;
BEGIN
 FOR name,args,predicate,guard IN SELECT * FROM (VALUES
  ('create_draft','date,text,jsonb,jsonb,jsonb,bigint,uuid,text,text',
    'document(p_document,p_effective_start,true)','document(p_document,p_effective_start,true)'),
  ('publish_draft','uuid,bigint,bigint,uuid,text,text,text,uuid',
    'document(v_draft.draft_document,v_draft.effective_start,true)','document(v_draft.draft_document,v_draft.effective_start,true)'),
  ('materialize_projection','uuid,date,text,text,jsonb,jsonb,text,jsonb,bigint,uuid,text,text',
    'projection(p_assignments,p_publication_id,p_service_date,v_exception_set)','projection(p_assignments,p_publication_id,p_service_date,v_exception_set)')
 ) t LOOP
  old_name:='public.static_weekly_approved_initial_'||name;
  new_name:='custodial_coverall.regular_week_'||name;
  f:=(old_name||'('||args||')')::regprocedure;
  IF to_regprocedure(new_name||'('||args||')') IS NOT NULL
   OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=f AND prosecdef AND proowner=current_user::regrole)
   THEN RAISE EXCEPTION 'Private successor exists or native writer owner differs';END IF;
  original:=pg_get_functiondef(f);
  old_terms:=ARRAY['FUNCTION '||old_name||'(','public.static_weekly_assert_approved_initial_'||predicate];
  new_terms:=ARRAY['FUNCTION '||new_name||'(','custodial_coverall.assert_regular_week_native_'||guard];
  IF name='materialize_projection' THEN
   old_terms:=array_append(old_terms,$old$select * into v_assignment from public.weekly_schedule_slot_assignments
   where version_id=v_publication.version_id and day_of_week=(v_item->>'day_of_week')::smallint and work_id=v_item->>'work_id';$old$);
   new_terms:=array_append(new_terms,$new$select * into strict v_assignment from public.weekly_schedule_slot_assignments
   where version_id=v_publication.version_id and day_of_week=(v_item->>'day_of_week')::smallint
    and work_id=v_work#>>'{parentWorkIds,0}' and location_code_snapshot=v_work->>'locationCodeSnapshot'
    and coverage_start<=(v_work#>>'{window,start}')::time and coverage_end>(v_work#>>'{window,start}')::time;$new$);
  END IF;
  modified:=original;
  FOR i IN 1..cardinality(old_terms) LOOP
   IF length(modified)-length(replace(modified,old_terms[i],''))<>length(old_terms[i]) THEN RAISE EXCEPTION 'Native writer seam differs %, %',name,i;END IF;
   modified:=replace(modified,old_terms[i],new_terms[i]);
  END LOOP;
  inverse:=modified;
  FOR i IN REVERSE cardinality(old_terms)..1 LOOP inverse:=replace(inverse,new_terms[i],old_terms[i]);END LOOP;
  IF inverse<>original THEN RAISE EXCEPTION 'Unexplained native writer change';END IF;
  EXECUTE modified;
  EXECUTE 'REVOKE ALL ON FUNCTION '||new_name||'('||args||') FROM PUBLIC,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader';
  IF EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
    WHERE p.oid=to_regprocedure(new_name||'('||args||')') AND acl.grantee<>p.proowner AND acl.privilege_type='EXECUTE')
  THEN RAISE EXCEPTION 'Native writer cannot have direct callers';END IF;
 END LOOP;
END $writers$;
-- The native supersede command, not a fabricated initial confirmation,
-- backs this new origin. The other origin retains its historical proofs.
DO $origin$
BEGIN
 IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='custodial_coverall.manual_application_bindings'::regclass
  AND conname='manual_application_bindings_origin_check' AND convalidated
  AND pg_get_constraintdef(oid)=$definition$CHECK ((origin = 'MANUAL_INITIAL'::text))$definition$)
 THEN RAISE EXCEPTION 'Manual delivery binding predecessor differs';END IF;
END $origin$;
ALTER TABLE custodial_coverall.manual_application_bindings
 ADD COLUMN regular_week_publication_id uuid REFERENCES custodial_coverall.regular_week_native_admissions(publication_id),
 DROP CONSTRAINT manual_application_bindings_origin_check,
 ADD CONSTRAINT manual_application_bindings_origin_check CHECK(
  (origin='MANUAL_INITIAL' AND regular_week_publication_id IS NULL)
  OR (origin='REGULAR_WEEK' AND regular_week_publication_id IS NOT NULL AND regular_week_publication_id=publication_id
   AND predecessor_publication_id IS NOT NULL AND initial_projection_id=original_projection_id
   AND activation_operation_id IS NULL AND activation_receipt_json IS NULL AND activation_receipt_digest IS NULL));

CREATE FUNCTION custodial_coverall.assert_regular_week_delivery(pub uuid,projection uuid,p_revision bigint)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $fn$
DECLARE lunch jsonb;
BEGIN
 SELECT l.document_json INTO STRICT lunch
 FROM custodial_coverall.manual_application_bindings b
 JOIN custodial_coverall.regular_week_native_admissions n ON n.publication_id=b.publication_id AND n.version_id=b.version_id AND n.source_id=b.source_id
 JOIN public.static_weekly_authority_source_documents s ON s.source_id=n.source_id AND s.active AND s.source_digest=n.source_digest
 JOIN public.weekly_schedule_versions v ON v.version_id=n.version_id AND v.authority_source_id=n.source_id
 JOIN public.weekly_schedule_publications p ON p.publication_id=n.publication_id AND p.version_id=v.version_id
 JOIN public.weekly_schedule_compiled_projections q ON q.publication_id=p.publication_id AND q.version_id=p.version_id
 JOIN custodial_coverall.regular_week_native_frames f ON f.publication_id=p.publication_id AND f.frame_start=q.week_start
 JOIN public.weekly_schedule_lunch_documents l ON l.projection_id=q.projection_id
 JOIN public.weekly_schedule_command_receipts c ON c.actor_manager_id=n.manager_id AND c.idempotency_key=b.initial_idempotency_key
 JOIN public.weekly_schedule_command_receipts r ON r.actor_manager_id=n.manager_id AND r.command_type='materialize_projection'
  AND r.response_json#>>'{data,projection_id}'=projection::text AND r.response_json->>'revision'=p_revision::text
 WHERE b.publication_id=pub AND b.origin='REGULAR_WEEK' AND b.regular_week_publication_id=pub AND q.projection_id=projection
  AND b.initial_manager_id=n.manager_id AND b.source_digest=n.source_digest AND p.actor_manager_id=n.manager_id
  AND q.compiled_by_manager_id=n.manager_id AND l.accepted_by_manager_id=n.manager_id
  AND p.publication_kind='supersede' AND p.idempotency_key=b.initial_idempotency_key
  AND c.command_type='supersede' AND c.request_canonical_json=b.initial_request_json AND c.response_json=b.initial_receipt_json
  AND c.response_json#>>'{data,publication_id}'=pub::text AND c.response_json#>>'{data,version_id}'=n.version_id::text
  AND c.request_digest=p.request_digest AND c.response_digest=p.output_digest
  AND b.initial_receipt_digest=public.static_weekly_digest_jsonb(c.response_json)
  AND n.document_digest=public.static_weekly_digest_jsonb(v.draft_document)
  AND n.source_digest=public.static_weekly_digest_jsonb(s.canonical_source)
  AND f.envelope_digest=public.static_weekly_digest_jsonb(q.projection_envelope)
  AND f.lunch_digest=public.static_weekly_digest_jsonb(l.document_json)
  AND (n.owner_xid=pg_current_xact_id() OR EXISTS(SELECT FROM custodial_coverall.regular_week_confirmations x
   WHERE x.publication_id=n.publication_id AND x.manager_id=n.manager_id AND x.request_digest=n.body_digest AND x.request_json=n.body));
 PERFORM custodial_coverall.require_current_staffing_lunch_proof(projection,lunch);
END $fn$;

DO $delivery$
DECLARE target regprocedure:='custodial_coverall.reconcile_manual_application_date(date)'::regprocedure;
 original text:=pg_get_functiondef(target);changed text;before_attributes jsonb;
 first_clause text:=' if current_projection.publication_id is distinct from b.publication_id or current_projection.version_id is distinct from b.version_id';
 last_clause text:=' for person in with dated_people as materialized (';
 start_branch text:=$new$ if b.origin='REGULAR_WEEK' then
  perform custodial_coverall.assert_regular_week_delivery(b.publication_id,current_projection.projection_id,a.projection_authority_revision);
  select * into strict l from public.weekly_schedule_lunch_documents where projection_id=a.projection_id;
 else
$new$;
 end_branch text:=E' end if;\n';
BEGIN
 SELECT to_jsonb(p)-'prosrc' INTO STRICT before_attributes FROM pg_proc p WHERE p.oid=target AND p.prosecdef AND p.proowner=current_user::regrole
  AND public.static_weekly_digest_text(p.prosrc)='e030c4817847098a91165609a504e6744e31a8605ab3681b3b4d57d08caca6ad';
 IF length(original)-length(replace(original,first_clause,''))<>length(first_clause)
  OR length(original)-length(replace(original,last_clause,''))<>length(last_clause)
 THEN RAISE EXCEPTION 'Dated delivery proof boundary changed';END IF;
 changed:=replace(replace(original,first_clause,start_branch||first_clause),last_clause,end_branch||last_clause);
 IF replace(replace(changed,start_branch||first_clause,first_clause),end_branch||last_clause,last_clause)<>original
 THEN RAISE EXCEPTION 'Unexplained delivery change';END IF;
 EXECUTE changed;
 IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM before_attributes
 THEN RAISE EXCEPTION 'Dated delivery metadata changed';END IF;
END $delivery$;
CREATE FUNCTION custodial_coverall.publish_regular_week_native(p_manager uuid,p_key text,p_body jsonb,p_projection jsonb,
 p_post_hire_revision bigint,p_credential uuid,p_device text,p_access text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE
 empty_dates date[]:=ARRAY[]::date[];generated int;
 binding jsonb:=p_body#>'{request,binding}';d date:=(p_body#>>'{request,effectiveStart}')::date;
 sid uuid:=(p_projection->>'sourceId')::uuid;vid uuid:=(p_projection->>'versionId')::uuid;
 pub uuid:=(p_projection->>'publicationId')::uuid;src jsonb:=p_projection->'source';doc jsonb:=p_projection->'document';
 src_digest text:=public.static_weekly_digest_jsonb(src);who text;revision bigint;draft jsonb;published jsonb;
 provenance jsonb;frame jsonb;at_date date;env jsonb;result jsonb;proj uuid;lunch jsonb;cmd public.weekly_schedule_command_receipts%rowtype;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 PERFORM public.custodial_action_actor_v1(p_manager,p_credential,p_device,p_access,'write');
 PERFORM public.custodial_begin_application_mutation();
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 who:=public.static_weekly_v3_manager_actor(p_manager)->>'manager_name';
 SELECT current_revision INTO STRICT revision FROM public.static_weekly_schedule_control WHERE singleton FOR UPDATE;
 IF revision IS DISTINCT FROM p_post_hire_revision OR binding->>'managerId' IS DISTINCT FROM p_manager::text
 OR binding->>'sourceDigest' IS DISTINCT FROM public.static_weekly_digest_jsonb(p_projection->'prior')
 OR NOT EXISTS(SELECT FROM public.weekly_schedule_publications p JOIN public.weekly_schedule_versions v USING(version_id)
   WHERE p.publication_id=(binding->>'publicationId')::uuid AND p.version_id=(binding->>'versionId')::uuid
    AND p.version_id=public.static_weekly_effective_version(d) AND p.effective_start<d
    AND v.authority_source_id=(binding->>'sourceId')::uuid)
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Regular week source or manager changed before native publication';END IF;
 PERFORM public.static_weekly_v3_source_identity(src);
 PERFORM custodial_coverall.assert_regular_week_native_source(p_body,p_projection,p_projection->'prior');
 INSERT INTO public.static_weekly_authority_source_documents(source_id,canonical_source,source_digest,configured_by)
 VALUES(sid,src,src_digest,who);
 INSERT INTO custodial_coverall.regular_week_native_admissions(publication_id,version_id,source_id,manager_id,source_digest,document_digest,body,body_digest)
 VALUES(pub,vid,sid,p_manager,src_digest,public.static_weekly_digest_jsonb(doc),p_body,public.static_weekly_digest_jsonb(p_body));
 INSERT INTO custodial_coverall.regular_week_native_frames(publication_id,frame_start,envelope_digest,lunch_digest)
 SELECT pub,(z->>'frameStart')::date,public.static_weekly_digest_jsonb(z->'envelope'),public.static_weekly_digest_jsonb(z->'lunchDocument')
 FROM jsonb_array_elements(p_projection->'frames') z;

 provenance:=jsonb_build_object('adapter_schema',doc#>>'{adapter,schema}','compiler_version',doc#>>'{validation,compiler_version}',
  'input_digest',doc#>>'{validation,input_digest}','baseline_input_digest',doc#>>'{validation,baseline_input_digest}',
  'authority_digest',doc#>>'{validation,authority_digest}','replay_digest',doc#>>'{validation,replay_digest}');
 draft:=custodial_coverall.regular_week_create_draft(d,doc#>>'{validation,compiler_version}',doc->'objective',provenance,doc,
   revision,p_manager,who,p_key||':draft');
 IF draft#>>'{data,version_id}' IS DISTINCT FROM vid::text OR (draft->>'revision')::bigint IS DISTINCT FROM revision+1
 THEN RAISE EXCEPTION 'Native draft identity differs';END IF;
 revision:=revision+1;
 PERFORM set_config('app.static_weekly_source_bind','on',true);
 UPDATE public.weekly_schedule_versions SET authority_source_id=sid WHERE version_id=vid AND authority_source_id IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Native draft source was not bound';END IF;
 PERFORM public.static_weekly_v3_assert_draft_incumbency(vid);
 published:=custodial_coverall.regular_week_publish_draft(vid,(draft#>>'{data,draft_revision}')::bigint,revision,p_manager,who,
  p_key||':publish','supersede',null);
 IF published#>>'{data,publication_id}' IS DISTINCT FROM pub::text OR (published->>'revision')::bigint IS DISTINCT FROM revision+1
 THEN RAISE EXCEPTION 'Native publication identity differs';END IF;
 revision:=revision+1;
 SELECT * INTO STRICT cmd FROM public.weekly_schedule_command_receipts
 WHERE actor_manager_id=p_manager AND idempotency_key=p_key||':publish' AND command_type='supersede' AND response_json=published;

 FOR frame IN SELECT value FROM jsonb_array_elements(p_projection->'frames') LOOP
  at_date:=(frame->>'frameStart')::date;env:=frame->'envelope';
  result:=custodial_coverall.regular_week_materialize_projection(pub,at_date,public.static_weekly_digest_jsonb('[]'::jsonb),
    env->>'compiler_version',env->'objective',env->'metrics',env->>'replay_digest',env,revision,p_manager,who,p_key||':frame:'||at_date::text);
  proj:=(result#>>'{data,projection_id}')::uuid;
  IF proj IS NULL OR result#>>'{data,publication_id}' IS DISTINCT FROM pub::text OR (result->>'revision')::bigint IS DISTINCT FROM revision+1
  THEN RAISE EXCEPTION 'Native dated projection differs';END IF;
  revision:=revision+1;
  lunch:=custodial_coverall.materialize_regular_week_lunch(proj,frame->'lunchDocument',p_manager);
  IF lunch->>'persistence_status' IS DISTINCT FROM 'PERSISTED' OR lunch->>'projection_id' IS DISTINCT FROM proj::text
   OR lunch->>'document_identity' IS DISTINCT FROM frame#>>'{lunchDocument,document_identity}'
  THEN RAISE EXCEPTION 'Native lunch document not persisted';END IF;
  PERFORM custodial_coverall.require_current_staffing_lunch_proof(proj,frame->'lunchDocument');
  IF at_date=d THEN
   INSERT INTO custodial_coverall.manual_application_bindings(origin,publication_id,source_id,source_digest,version_id,predecessor_publication_id,
    initial_manager_id,initial_idempotency_key,initial_request_json,initial_receipt_json,initial_receipt_digest,
    initial_projection_id,original_projection_id,original_lunch_identity,original_authority_revision,frame_start,frame_end,regular_week_publication_id)
   VALUES('REGULAR_WEEK',pub,sid,src_digest,vid,(binding->>'publicationId')::uuid,p_manager,cmd.idempotency_key,cmd.request_canonical_json,
    published,public.static_weekly_digest_jsonb(published),proj,proj,lunch->>'document_identity',revision,d,d+6,pub);
  END IF;
 END LOOP;
 PERFORM public.static_weekly_v21_reconcile_dependency_changes(p_manager);
 FOR at_date IN SELECT generate_series(d::timestamp,(binding->>'publishedThrough')::timestamp,interval '1 day')::date LOOP
  generated:=custodial_coverall.reconcile_manual_application_date(at_date);
  IF generated=0 AND NOT EXISTS(SELECT FROM custodial_coverall.manual_application_intents t
     WHERE t.publication_id=pub AND t.service_date=at_date) THEN
   -- A legitimately unstaffed day can have no reachable phone, prior
   -- assignment or relief owed an OFF view. Never invent a recipient.
   IF EXISTS(SELECT FROM jsonb_array_elements(p_body#>'{request,plan,days}') dy
     WHERE (dy->>'weekday')::int=extract(dow FROM at_date)::int AND dy->'shifts'<>'[]'::jsonb)
   THEN RAISE EXCEPTION 'A staffed day is missing native application targets';END IF;
   empty_dates:=array_append(empty_dates,at_date);
  END IF;
 END LOOP;
 RETURN jsonb_build_object('publicationId',pub,'versionId',vid,'sourceId',sid,'authorityRevision',revision,'emptyDeliveryDates',empty_dates);
END $fn$;

REVOKE ALL ON FUNCTION custodial_coverall.assert_regular_week_native_source(jsonb,jsonb,jsonb),
 custodial_coverall.assert_regular_week_native_document(jsonb,date,boolean),
 custodial_coverall.assert_regular_week_native_projection(jsonb,uuid,date,jsonb),
 custodial_coverall.assert_regular_week_delivery(uuid,uuid,bigint),
 custodial_coverall.publish_regular_week_native(uuid,text,jsonb,jsonb,bigint,uuid,text,text)
 FROM PUBLIC,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;

DO $installed$
DECLARE f regprocedure;
BEGIN
 -- Without the typed segment/day readers, relief occurrences would be
 -- rejected as wrong-owner or shown twice in employee views.
 IF public.static_weekly_digest_text(pg_get_functiondef(
  'public.static_weekly_v8_read_lunch_segments_dated_base(date)'::regprocedure))
   IS DISTINCT FROM '73a2329be316f68fe0e1aca9bfe3e333e98430a4c85bbb5256edb2f0305026af'
 OR public.static_weekly_digest_text(pg_get_functiondef(
  'public.static_weekly_v5_read_employee_day_dated_base(date,uuid,timestamptz)'::regprocedure))
   IS DISTINCT FROM 'bb1ff53f4f7b450bb9262513a115e985c62687ca43c0f2e3736e8e7ab4172eba'
 OR public.static_weekly_digest_text(pg_get_functiondef(
  'public.static_weekly_v5_read_employee_day_single_location_base(date,uuid,timestamptz)'::regprocedure))
   IS DISTINCT FROM '5c2e7295434497c92659ef1e746e7130c685665761d6ef63d320235a65b2fad2'
 THEN RAISE EXCEPTION 'Verified regular employee and lunch segment readers required';END IF;
 FOREACH f IN ARRAY ARRAY[
  'custodial_coverall.materialize_regular_week_lunch(uuid,jsonb,uuid)'::regprocedure,
  'custodial_coverall.assert_regular_week_lunch(uuid,jsonb)'::regprocedure,
  'custodial_coverall.require_current_staffing_lunch_proof(uuid,jsonb)'::regprocedure,
  'custodial_coverall.assert_regular_week_native_source(jsonb,jsonb,jsonb)'::regprocedure,
  'custodial_coverall.assert_regular_week_native_document(jsonb,date,boolean)'::regprocedure,
  'custodial_coverall.assert_regular_week_native_projection(jsonb,uuid,date,jsonb)'::regprocedure,
  'custodial_coverall.assert_regular_week_delivery(uuid,uuid,bigint)'::regprocedure,
  'custodial_coverall.reconcile_manual_application_date(date)'::regprocedure] LOOP
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=f AND p.proowner=current_user::regrole AND NOT EXISTS(
   SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl WHERE acl.grantee<>p.proowner AND acl.privilege_type='EXECUTE'))
  THEN RAISE EXCEPTION 'Native writer predecessor owner or grants differ %',f;END IF;
 END LOOP;
 IF NOT custodial_coverall.regular_week_writer_ready() THEN RAISE EXCEPTION 'Private regular week writer unavailable';END IF;
END $installed$;
COMMIT;
