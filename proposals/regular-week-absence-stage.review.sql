-- Noninstalled addition to the reviewed regular-week and preview readers.
-- Keep the existing role, transaction, seasonal witness and staging receipt.
-- This proposal does not implement acceptance or publish any staffing change.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,public;

-- Called only after the owner stage has checked command identity, date
-- coverage, one projection and lunch per frame, ordering and size bounds.
CREATE FUNCTION custodial_coverall.check_regular_week_stage(
 op uuid,manager uuid,candidates jsonb,publication_vector jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $check$
DECLARE
 r record;start_day date;pub uuid;ver uuid;item jsonb;lunch jsonb;basis jsonb;registered boolean;
 actor jsonb;vector jsonb;planned jsonb;submitted jsonb;targets jsonb;
BEGIN
 FOR r IN SELECT value AS row FROM jsonb_array_elements(candidates) WHERE value->>'candidateKind'='projection' LOOP
  start_day:=(r.row->>'serviceDate')::date;
  item:=r.row->'payload';
  ver:=public.static_weekly_effective_version(start_day);
  SELECT p.publication_id,v.draft_document#>'{authority,compilerInput,version}' ? 'regularWeekRevision'
   INTO STRICT pub,registered FROM public.weekly_schedule_publications p
   JOIN public.weekly_schedule_versions v USING(version_id) WHERE p.version_id=ver;
  IF NOT coalesce(registered,false) THEN
   IF item->>'compilerVersion'='regular-week-v1' OR item#>>'{envelope,compiler_version}'='regular-week-v1'
     OR item#>>'{envelope,semantic_snapshot,schema}'='custodial.regular-week-pending-staffing-snapshot.v1'
     OR item#>'{envelope,authority,compilerInput,version}' ? 'regularWeekRevision' THEN
    RAISE EXCEPTION 'Regular staffing requires an issued regular week';
   END IF;
   CONTINUE;
  END IF;
  basis:=public.static_weekly_read_regular_week_absence_basis(manager,op,pub,start_day,
    (publication_vector->>'expectedRevision')::bigint);
  actor:=public.static_weekly_v3_manager_actor(manager);
  SELECT w INTO STRICT vector FROM jsonb_array_elements(publication_vector->'weeks') w
    WHERE w->>'weekStart'=start_day::text;
  IF vector IS DISTINCT FROM jsonb_build_object('publicationId',pub,'versionId',ver,'weekStart',start_day,
      'authorityRevision',basis->'authorityRevision')
    OR publication_vector->'expectedRevision' IS DISTINCT FROM basis->'authorityRevision'
    OR r.row->>'candidateKey' IS DISTINCT FROM 'week:'||start_day::text
    OR item->>'actorManagerName' IS DISTINCT FROM actor->>'manager_name'
    OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(item) key) IS DISTINCT FROM
      ARRAY['actorManagerId','actorManagerName','compilerVersion','envelope','exceptionSetDigest','expectedRevision',
       'idempotencyKey','metrics','objective','publicationId','replayDigest','serviceDate']
  THEN RAISE EXCEPTION 'Regular staffing manager or publication changed';END IF;
  SELECT z->'payload' INTO STRICT lunch FROM jsonb_array_elements(candidates) z
   WHERE z->>'candidateKind'='lunch' AND z->>'serviceDate'=start_day::text AND z->>'candidateKey'='week:'||start_day::text;
  PERFORM custodial_coverall.assert_regular_week_absence_pair(basis,item||jsonb_build_object('lunchDocument',lunch));

  -- Prior owners may lose all their work. They still need a refresh.
  targets:=public.static_weekly_v11_read_current_refresh_targets(start_day,start_day+6,manager);
  WITH dates AS (SELECT jsonb_array_elements_text(item#>'{envelope,semantic_snapshot,scopeDates}') d),
   affected AS (
    SELECT z->>'serviceDate' d,z->>'employeeId' person FROM jsonb_array_elements(targets) z
    UNION SELECT z->>'service_date',z->>'owner_person_id' FROM jsonb_array_elements(item#>'{envelope,assignments}') z
      WHERE z->>'status'='assigned'
    UNION SELECT z->>'service_date',z->>'normal_owner_person_id' FROM jsonb_array_elements(lunch->'responsibilities') z
    UNION SELECT z->>'service_date',z->>'coverer_person_id' FROM jsonb_array_elements(lunch->'responsibilities') z
    UNION SELECT d,basis#>>'{originalCommand,semanticBody,employeeId}' FROM dates
      WHERE basis#>>'{originalCommand,semanticBody,commandKind}'='absence'
   )
  SELECT coalesce(jsonb_agg(jsonb_build_object('serviceDate',d,'candidateKind','schedule_refresh',
    'candidateKey','date:'||d||':employee:'||person,'payload',jsonb_build_object('employeeId',person,
     'weekStart',start_day,'publicationId',pub,'projectionIdentity',item#>'{envelope,database_projection_identity}',
     'lunchDocumentIdentity',lunch->'document_identity')) ORDER BY d COLLATE "C",person COLLATE "C"),'[]') INTO planned
   FROM affected JOIN dates USING(d) WHERE person IS NOT NULL;
  SELECT coalesce(jsonb_agg(z ORDER BY z->>'candidateKey' COLLATE "C"),'[]') INTO submitted
    FROM jsonb_array_elements(candidates) z WHERE z->>'candidateKind'='schedule_refresh'
      AND (z->>'serviceDate')::date BETWEEN start_day AND start_day+6;
  IF submitted IS DISTINCT FROM planned THEN RAISE EXCEPTION 'Regular staffing refresh recipients differ';END IF;
 END LOOP;
END $check$;
REVOKE ALL ON FUNCTION custodial_coverall.check_regular_week_stage(uuid,uuid,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;

DO $hooks$
DECLARE x record;pre text;post text;before_metadata jsonb;
BEGIN
 FOR x IN SELECT * FROM (VALUES
 ('public.static_weekly_v10_stage_staffing_command(uuid,jsonb,text,text,jsonb,uuid)'::regprocedure,
 '889455a6388f4365d87d04e238fef2169beb0417985916b42626eee976ac9b1c',
 ' -- BEGIN PRIVATE ORIGINAL-PENDING APPROVED STAGE',
 E' PERFORM custodial_coverall.check_regular_week_stage(p_operation_id,p_manager_id,p_candidates,p_publication_vector);\n'),
 ('public.static_weekly_v10_read_staffing_command(uuid,uuid)'::regprocedure,
 'd6a89513c6049b728fc19dbe916dfa2f270c02c03e058684bf6f1492f28db2bb',
 '   if octet_length(prepared_week::text)>4194304 then',
 $insert$   if envelope->>'compiler_version'='regular-week-v1' then
    if envelope#>>'{semantic_snapshot,schema}' is distinct from 'custodial.regular-week-pending-staffing-snapshot.v1'
     or envelope->>'week_start' is distinct from projection.service_date::text
     or envelope->>'week_end' is distinct from (projection.service_date+6)::text
     or envelope->>'database_projection_identity' is distinct from public.static_weekly_digest_jsonb(envelope-'database_projection_identity')
     or projection.lunch_payload->>'document_identity' is distinct from public.static_weekly_digest_jsonb(projection.lunch_payload-'document_identity')
     or projection.lunch_payload->>'base_authority_digest' is distinct from envelope->>'authority_digest'
     or projection.lunch_payload->>'base_replay_digest' is distinct from envelope->>'replay_digest'
    then raise exception 'Original prepared work and lunch dates changed';end if;
    prepared_week:=prepared_week||jsonb_build_object('week_end',envelope->'week_end');
   end if;
$insert$)
 ) t(id,sha,needle,addition) LOOP
  SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT pre,before_metadata FROM pg_proc p WHERE p.oid=x.id;
  IF encode(sha256(convert_to(pre,'UTF8')),'hex') IS DISTINCT FROM x.sha
    OR length(pre)-length(replace(pre,x.needle,''))<>length(x.needle)
  THEN RAISE EXCEPTION 'Regular staffing requires the exact reviewed predecessor';END IF;
  post:=replace(pre,x.needle,x.addition||x.needle);
  IF replace(post,x.addition||x.needle,x.needle) IS DISTINCT FROM pre THEN RAISE EXCEPTION 'Staffing inverse changed';END IF;
  EXECUTE post;
  IF pg_get_functiondef(x.id) IS DISTINCT FROM post OR before_metadata IS DISTINCT FROM
    (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=x.id)
  THEN RAISE EXCEPTION 'Staffing reader or staging authority changed';END IF;
 END LOOP;
END $hooks$;
COMMIT;
