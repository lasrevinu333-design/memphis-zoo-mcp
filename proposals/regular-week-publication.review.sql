-- Successor proposal only. Requires the approved native chain, including
-- registered employment, recurring delivery and original regular hire binding.
-- No generic or data-only fallback when the typed native writer is missing.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE TABLE custodial_coverall.regular_week_confirmations(
 publication_id uuid PRIMARY KEY REFERENCES public.weekly_schedule_publications(publication_id),
 manager_id uuid NOT NULL REFERENCES public.ops_manager_managers(manager_id),
 idempotency_key text NOT NULL,credential_id uuid NOT NULL,device_id text NOT NULL,
 claimed_account_id uuid REFERENCES public.ops_manager_managers(manager_id),
 request_json jsonb NOT NULL,request_digest text NOT NULL,receipt_json jsonb NOT NULL,receipt_digest text NOT NULL,
 empty_delivery_dates date[] NOT NULL DEFAULT ARRAY[]::date[],
 recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),UNIQUE(manager_id,idempotency_key),
 CHECK(request_digest=public.static_weekly_digest_jsonb(request_json)),
 CHECK(receipt_digest=public.static_weekly_digest_jsonb(receipt_json)));
ALTER TABLE custodial_coverall.regular_week_confirmations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custodial_coverall.regular_week_confirmations FROM PUBLIC,anon,authenticated,service_role,
 static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;
CREATE TRIGGER custodial_disaster_restore_mutation_fence BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON custodial_coverall.regular_week_confirmations
 FOR EACH STATEMENT EXECUTE FUNCTION custodial_dr.guard_application_mutation();
CREATE TRIGGER regular_week_immutable BEFORE UPDATE OR DELETE ON custodial_coverall.regular_week_confirmations
 FOR EACH ROW EXECUTE FUNCTION public.static_weekly_reject_update_delete();
ALTER TABLE custodial_coverall.regular_week_confirmations ENABLE ALWAYS TRIGGER custodial_disaster_restore_mutation_fence;
ALTER TABLE custodial_coverall.regular_week_confirmations ENABLE ALWAYS TRIGGER regular_week_immutable;

CREATE FUNCTION custodial_coverall.regular_week_writer_ready()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
 SELECT EXISTS(SELECT FROM pg_proc f WHERE f.oid=to_regprocedure(
 'custodial_coverall.publish_regular_week_native(uuid,text,jsonb,jsonb,bigint,uuid,text,text)')
 AND f.proowner=current_user::regrole AND f.prorettype='jsonb'::regtype AND f.prosecdef AND NOT f.proretset
 AND f.proconfig=ARRAY['search_path=pg_catalog, public']
 AND NOT EXISTS(SELECT FROM aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a
                WHERE a.privilege_type='EXECUTE' AND a.grantee<>f.proowner))
$fn$;

CREATE FUNCTION public.static_weekly_read_regular_week_outcome(p_manager uuid,p_key text,p_credential uuid,p_device text,p_access text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE prior custodial_coverall.regular_week_confirmations%rowtype; actor jsonb;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 actor:=public.custodial_action_actor_v1(p_manager,p_credential,p_device,p_access,'write');
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 SELECT * INTO prior FROM custodial_coverall.regular_week_confirmations WHERE manager_id=p_manager AND idempotency_key=p_key;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF prior.credential_id IS DISTINCT FROM p_credential OR prior.device_id IS DISTINCT FROM p_device
    OR prior.claimed_account_id IS DISTINCT FROM (actor->>'claimed_account_id')::uuid
 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='The original authorized publication session is required';END IF;
 IF prior.receipt_digest<>public.static_weekly_digest_jsonb(prior.receipt_json)
   OR prior.request_digest<>public.static_weekly_digest_jsonb(prior.request_json)
 THEN RAISE EXCEPTION 'The original publication cannot be verified';END IF;
 RETURN jsonb_build_object('request',prior.request_json,'receipt',prior.receipt_json);
END $fn$;

CREATE FUNCTION public.static_weekly_read_published_regular_week(p_manager uuid,p_publication uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE result jsonb;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 PERFORM public.static_weekly_v3_manager_actor(p_manager);
 SELECT jsonb_build_object('request',c.request_json,'receipt',c.receipt_json) INTO result
 FROM custodial_coverall.regular_week_confirmations c JOIN public.weekly_schedule_publications p USING(publication_id)
 JOIN public.weekly_schedule_versions v USING(version_id)
 JOIN public.static_weekly_authority_source_documents s ON s.source_id=v.authority_source_id
 WHERE c.publication_id=p_publication AND v.lifecycle_state='published'
  AND c.receipt_json->>'publicationId'=p.publication_id::text AND c.receipt_json->>'versionId'=v.version_id::text
  AND c.receipt_json->>'effectiveStart'=p.effective_start::text AND c.receipt_json->>'sourceId'=s.source_id::text
  AND c.request_digest=public.static_weekly_digest_jsonb(c.request_json)
  AND c.receipt_digest=public.static_weekly_digest_jsonb(c.receipt_json)
  AND s.source_digest=public.static_weekly_digest_jsonb(s.canonical_source);
 IF result IS NULL AND EXISTS(SELECT FROM custodial_coverall.regular_week_confirmations WHERE publication_id=p_publication)
 THEN RAISE EXCEPTION 'Published week no longer matches its original receipt';END IF;
 RETURN result;
END $fn$;

CREATE FUNCTION public.static_weekly_read_regular_week_basis(p_manager uuid,p_effective date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE pub record;rev bigint;today date:=public.sch_service_date(statement_timestamp());
 issued date;target date;intents date;edited jsonb;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 PERFORM public.static_weekly_v3_manager_actor(p_manager);
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 IF p_effective IS NULL OR NOT isfinite(p_effective) OR p_effective<today THEN RAISE EXCEPTION 'Invalid regular week date';END IF;
 SELECT current_revision INTO STRICT rev FROM public.static_weekly_schedule_control WHERE singleton;
 SELECT p.publication_id,p.version_id,v.authority_source_id,s.canonical_source#>>'{version,lunchCoveragePolicy,sourceDigest}' AS policy
 INTO STRICT pub FROM public.weekly_schedule_publications p JOIN public.weekly_schedule_versions v USING(version_id)
 JOIN public.static_weekly_authority_source_documents s ON s.source_id=v.authority_source_id
 WHERE v.version_id=public.static_weekly_effective_version(p_effective) AND v.lifecycle_state='published'
 AND s.active AND s.retired_at IS NULL AND s.source_digest=public.static_weekly_digest_jsonb(s.canonical_source);
 edited:=public.static_weekly_read_published_regular_week(p_manager,pub.publication_id)->'request';
 IF edited IS NULL AND pub.policy IS DISTINCT FROM 'fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58'
 THEN RAISE EXCEPTION 'The approved regular week is required';END IF;
 SELECT max(week_end) INTO issued FROM public.weekly_schedule_compiled_projections WHERE publication_id=pub.publication_id;
 SELECT max(service_date) INTO intents FROM custodial_coverall.manual_application_intents WHERE publication_id=pub.publication_id;
 -- A revised horizon may end on a day with nobody to target. Require
 -- immutable positive proof for each such trailing day, never infer it
 -- merely from a missing intent or a missing projection.
 IF issued IS NULL OR NOT isfinite(issued) OR (issued IS DISTINCT FROM intents AND NOT EXISTS(
  SELECT FROM custodial_coverall.regular_week_confirmations c WHERE c.publication_id=pub.publication_id
    AND c.receipt_json->>'publishedThrough'=issued::text AND (intents IS NULL OR intents<issued)
    AND NOT EXISTS(SELECT FROM generate_series(coalesce(intents+1,(c.receipt_json->>'effectiveStart')::date)::timestamp,
      issued::timestamp,interval '1 day') day WHERE (day::date=ANY(c.empty_delivery_dates)) IS NOT TRUE)))
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Reconcile published dates and employee schedule records';END IF;
 target:=p_effective+6+7*greatest(0,(issued-p_effective)/7);
 RETURN jsonb_build_object('schema','custodial.regular-week-basis.v1','managerId',p_manager,'serviceDate',today,
  'effectiveStart',p_effective,'publicationId',pub.publication_id,'versionId',pub.version_id,'sourceId',pub.authority_source_id,
  'authorityRevision',rev,'previousPublishedThrough',issued,'publishedThrough',target,'edited',edited,
  'nativeWriterReady',custodial_coverall.regular_week_writer_ready());
END $fn$;

-- Admit the final vacancy only from a genuinely accepted successor. Never
-- infer an editable schedule from a digest supplied in the proposed source.
DO $extend$
DECLARE f regprocedure:='public.static_weekly_admit_regular_hire(uuid,text,jsonb)'::regprocedure;
 original text:=pg_get_functiondef(f);
 old_clause text:=$old$s.canonical_source#>>'{version,lunchCoveragePolicy,sourceDigest}'='fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58'$old$;
 new_clause text:=$new$(s.canonical_source#>>'{version,lunchCoveragePolicy,sourceDigest}'='fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58'
   OR EXISTS(SELECT FROM custodial_coverall.regular_week_confirmations c WHERE c.publication_id=p.publication_id
     AND c.receipt_json->>'sourceId'=s.source_id::text AND c.receipt_json->>'versionId'=p.version_id::text
     AND s.source_digest=public.static_weekly_digest_jsonb(s.canonical_source)))$new$;
BEGIN
 IF (SELECT public.static_weekly_digest_text(prosrc) FROM pg_proc WHERE oid=f) IS DISTINCT FROM '8cbcb0023fa11de781f6fae59b9e0ca89177e0e6cd758724750a49395e58c2f5'
    OR position(old_clause IN original)=0 THEN RAISE EXCEPTION 'Regular hire predecessor changed';END IF;
 EXECUTE replace(original,old_clause,new_clause);
END $extend$;

-- Independent proof of every obligation. Starts are the earlier of each
-- accepted area's first shift and the checked window for that day, ordered
-- Monday through Sunday. No manager edit can shorten the required window.
CREATE FUNCTION custodial_coverall.assert_regular_week_coverage(b jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $fn$
DECLARE
 starts constant jsonb:='{"TETON":["05:00","05:00","05:00","05:00","05:00","07:00","07:00"],
 "ZAMBEZI":["05:00","05:00","05:00","07:00","05:00","05:00","07:00"],
 "EXPO":["08:00","08:00","08:00","07:00","07:00","08:00","08:00"],
 "COURTYARD_RESTROOMS":["07:00","06:00","06:00","06:00","06:00","06:00","06:00"],
 "CATHOUSE_CAFE_RESTROOMS":["06:00","06:00","08:00","06:00","06:00","06:00","07:00"],
 "BREEZEWAY_RESTROOMS":["05:00","05:00","05:00","07:00","05:00","05:00","06:00"],
 "EDUCATION":["05:00","07:00","06:00","06:00","05:00","05:00","07:00"],
 "NOCTURNAL":["08:00","06:00","05:00","07:00","05:00","06:00","06:00"],
 "PRIMATE_CANYON":["08:00","06:00","05:00","07:00","06:00","06:00","07:00"],
 "CAT_COUNTRY":["06:00","06:00","06:00","06:00","06:00","06:00","06:00"],
 "PRIMATE_PAVILLION":["05:00","05:00","05:00","07:00","05:00","05:00","07:00"],
 "CHINA":["08:00","07:00","08:00","05:00","06:00","06:00","07:00"],
 "EVENT_CENTER":["08:00","06:00","08:00","07:00","06:00","06:00","08:00"],
 "HERPETARIUM":["06:00","06:00","08:00","07:00","06:00","08:00","08:00"],
 "KOMODOS":["06:00","06:00","08:00","07:00","06:00","08:00","08:00"],
 "TROPICAL_BIRDS":["06:00","05:00","05:00","07:00","07:00","05:00","06:00"],
 "AQUARIUM":["08:00","08:00","08:00","07:00","07:00","08:00","08:00"],
 "MEMMEX_RESTROOMS":["08:00","08:00","08:00","07:00","07:00","08:00","08:00"],
 "NORTH_WEST_PASSAGE":["05:00","05:00","05:00","05:00","05:00","07:00","07:00"],
 "EAST_END_RESTROOMS":["05:00","05:00","05:00","05:00","05:00","07:00","07:00"],
 "WEST_ADMIN":["07:00","06:00","06:00","06:00","06:00","06:00","06:00"],
 "EAST_ADMIN":["07:00","06:00","06:00","06:00","06:00","06:00","06:00"],
 "BONOBOS_RESTROOMS":["08:00","07:00","08:00","07:00","06:00","06:00","07:00"]}';
 windows constant jsonb:='[{"start":"08:00","end":"17:00"},{"start":"08:00","end":"17:00"},{"start":"08:00","end":"17:00"},{"start":"07:00","end":"16:00"},{"start":"07:00","end":"16:00"},{"start":"08:00","end":"17:00"},{"start":"08:00","end":"17:00"}]';
 day jsonb;sh jsonb;helper jsonb;area text;wd int;day_at date;idx int;lo time;hi time;
 d date:=(b#>>'{request,effectiveStart}')::date;at_time time;end_at time;edge time;
 duties jsonb;shifts jsonb;times time[];at_idx int;owner text;actual text;kind text;
 seg jsonb;prev jsonb;pieces jsonb:='[]';lunches jsonb:='[]';openings jsonb:='[]';i int;
BEGIN
 IF b->'windows' IS DISTINCT FROM windows OR jsonb_array_length(b#>'{request,plan,days}') IS DISTINCT FROM 7
 OR b->>'reviewedDigest' IS DISTINCT FROM public.static_weekly_digest_jsonb(jsonb_build_object(
     'request',b->'request','coverage',b->'coverage','lunches',b->'lunches'))
 THEN RAISE EXCEPTION 'The reviewed week or service windows changed';END IF;
 FOR idx IN 0..6 LOOP
  day:=b#>ARRAY['request','plan','days',idx::text];wd:=(idx+1)%7;
  day_at:=d+((wd+7-extract(dow FROM d)::int)%7);hi:=(windows->idx->>'end')::time;
  IF day->'weekday' IS DISTINCT FROM to_jsonb(wd) OR jsonb_typeof(day->'shifts') IS DISTINCT FROM 'array'
    OR jsonb_array_length(day->'shifts')>9 OR (SELECT count(*) FROM jsonb_object_keys(day->'areas'))<>23
  THEN RAISE EXCEPTION 'Seven distinct days and all 23 groups are required';END IF;
  shifts:='{}';
  FOR sh IN SELECT value FROM jsonb_array_elements(day->'shifts') LOOP
   owner:=sh->>'id';
   IF owner IS NULL OR shifts ? owner OR NOT EXISTS(SELECT FROM jsonb_array_elements(b->'people') p WHERE p->>'id'=owner)
   OR NOT (sh ?& ARRAY['start','end','lunch','relief']) OR sh->>'relief'=owner
   OR EXISTS(SELECT FROM unnest(ARRAY[sh->>'start',sh->>'end',sh->>'lunch']) t WHERE t IS NULL OR t!~'^([01][0-9]|2[0-3]):[0-5][0-9]$')
   OR (sh->>'lunch')::time<=(sh->>'start')::time OR (sh->>'end')::time-(sh->>'lunch')::time<=interval '1 hour'
   OR (sh->>'relief' IS NOT NULL AND NOT EXISTS(SELECT FROM jsonb_array_elements(b->'people') p WHERE p->>'id'=sh->>'relief'))
   THEN RAISE EXCEPTION 'Invalid shift or lunch identity';END IF;
   sh:=sh||jsonb_build_object('lunchEnd',to_char((sh->>'lunch')::time+interval '1 hour','HH24:MI'));
   shifts:=shifts||jsonb_build_object(owner,sh);
   lunches:=lunches||jsonb_build_object('date',day_at,'weekday',wd,'owner',owner,'start',sh->>'lunch','end',sh->>'lunchEnd','relief',sh->'relief');
  END LOOP;
  FOR area IN SELECT jsonb_object_keys(starts) LOOP
   duties:=day->'areas'->area;
   IF jsonb_array_length(duties) IS NULL OR jsonb_array_length(duties) NOT BETWEEN 1 AND 32
   OR EXISTS(SELECT FROM jsonb_array_elements(duties) t WHERE NOT (t ? 'owner')
    OR t->>'start' IS NULL OR t->>'start' !~'^([01][0-9]|2[0-3]):[0-5][0-9]$')
   THEN RAISE EXCEPTION 'Missing or malformed area handoff';END IF;
   lo:=least((starts->area->>idx)::time,(duties->0->>'start')::time);
   IF wd=1 AND area IN('CHINA','EVENT_CENTER') AND lo>time '07:00' THEN
    openings:=openings||jsonb_build_object('date',day_at,'weekday',1,'area',area,'start','07:00',
      'end',to_char(lo,'HH24:MI'),'owner',NULL,'kind','uncovered');
   END IF;
   prev:=NULL;
   FOR i IN -1..jsonb_array_length(duties)-1 LOOP
    at_time:=CASE WHEN i=-1 THEN lo ELSE (duties->i->>'start')::time END;
    end_at:=coalesce((duties->(i+1)->>'start')::time,hi);
    IF i=-1 AND at_time=end_at THEN CONTINUE;END IF;
    owner:=CASE WHEN i>=0 THEN duties->i->>'owner' END;
    sh:=shifts->owner; helper:=shifts->(sh->>'relief');
    IF at_time>=end_at OR end_at>hi OR (owner IS NOT NULL AND
      (sh IS NULL OR at_time<(sh->>'start')::time OR end_at>(sh->>'end')::time
       OR (i=0 AND at_time<>(sh->>'start')::time)))
    THEN RAISE EXCEPTION 'Area assignment falls outside shift or checked day';END IF;
    SELECT array_agg(DISTINCT t ORDER BY t) INTO times FROM unnest(ARRAY[at_time,end_at,
      (sh->>'lunch')::time,(sh->>'lunchEnd')::time,(helper->>'start')::time,(helper->>'end')::time,
      (helper->>'lunch')::time,(helper->>'lunchEnd')::time]) t WHERE t BETWEEN at_time AND end_at;
    FOR at_idx IN 1..cardinality(times)-1 LOOP
     edge:=times[at_idx];actual:=owner;kind:=CASE WHEN i>0 THEN 'handoff' ELSE 'regular' END;
     IF edge>=(sh->>'lunch')::time AND edge<(sh->>'lunchEnd')::time THEN
      actual:=CASE WHEN edge>=(helper->>'start')::time AND edge<(helper->>'end')::time
       AND NOT (edge>=(helper->>'lunch')::time AND edge<(helper->>'lunchEnd')::time) THEN helper->>'id' END;
      kind:='relief';
     END IF;
     IF actual IS NULL THEN kind:='uncovered';END IF;
     seg:=jsonb_build_object('date',day_at,'weekday',wd,'area',area,'start',to_char(edge,'HH24:MI'),
      'end',to_char(times[at_idx+1],'HH24:MI'),'owner',actual,'kind',kind);
     IF kind='relief' THEN seg:=seg||jsonb_build_object('forId',owner);END IF;
     IF prev-ARRAY['start','end']=seg-ARRAY['start','end'] AND prev->>'end'=seg->>'start'
      THEN prev:=prev||jsonb_build_object('end',seg->>'end');
     ELSE
      IF prev IS NOT NULL THEN pieces:=pieces||prev;END IF;
      prev:=seg;
     END IF;
    END LOOP;
   END LOOP;
   pieces:=pieces||prev;
  END LOOP;
 END LOOP;
 IF lunches IS DISTINCT FROM b->'lunches'
 OR (SELECT jsonb_agg(x ORDER BY x) FROM jsonb_array_elements(openings)x)
    IS DISTINCT FROM (SELECT jsonb_agg(x ORDER BY x) FROM jsonb_array_elements(b->'openings')x)
 OR jsonb_typeof(b->'openings') IS DISTINCT FROM 'array'
 OR (SELECT jsonb_agg(x ORDER BY x) FROM jsonb_array_elements(pieces)x)
    IS DISTINCT FROM (SELECT jsonb_agg(x ORDER BY x) FROM jsonb_array_elements(b->'coverage')x)
 THEN RAISE EXCEPTION 'Every shift, relief period and uncovered interval must match the reviewed week';END IF;
END $fn$;

-- Match the native deliverable to the approved intervals, down to the
-- individual weekday, area, minute, owner, stable slot and relief type.
CREATE FUNCTION custodial_coverall.assert_regular_week_projection(b jsonb,projection jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $fn$
DECLARE start_date date:=(b#>>'{request,effectiveStart}')::date;last_date date:=(b#>>'{request,binding,publishedThrough}')::date;
 frame jsonb;at_date date:=start_date;source jsonb:=projection->'source';env jsonb;obligations jsonb;reported jsonb;
BEGIN
 IF projection->>'schema' IS DISTINCT FROM 'custodial.regular-week-projection.v1'
 OR jsonb_array_length(projection->'frames') IS DISTINCT FROM (last_date-start_date+1)/7
 OR (projection->>'publicationId')::uuid IS NULL OR (projection->>'versionId')::uuid IS NULL OR (projection->>'sourceId')::uuid IS NULL
 OR source#>>'{version,id}' IS DISTINCT FROM projection->>'versionId'
 OR source#>>'{version,publicationId}' IS DISTINCT FROM projection->>'publicationId'
 OR source#>>'{version,effectiveStart}' IS DISTINCT FROM start_date::text
 THEN RAISE EXCEPTION 'Invalid approved revision source or projection horizon';END IF;
 FOR frame IN SELECT value FROM jsonb_array_elements(projection->'frames') LOOP
  env:=frame->'envelope';
  IF frame->>'frameStart' IS DISTINCT FROM at_date::text OR frame->>'frameEnd' IS DISTINCT FROM (at_date+6)::text
   OR jsonb_typeof(env->'assignments') IS DISTINCT FROM 'array'
   OR jsonb_typeof(frame->'lunchDocument') IS DISTINCT FROM 'object'
   OR coalesce(frame#>>'{lunchDocument,document_identity}','') !~ '^[0-9a-f]{64}$'
   OR coalesce(env->>'authority_digest','') !~ '^[0-9a-f]{64}$' OR coalesce(env->>'replay_digest','') !~ '^[0-9a-f]{64}$'
  THEN RAISE EXCEPTION 'Every issued week must be replaced with its native work and lunch documents';END IF;
  SELECT jsonb_agg(row ORDER BY row) INTO obligations FROM (
   SELECT jsonb_build_array(((c->>'date')::date+(at_date-start_date))::text,c->'weekday',c->'area',c->'start',c->'end',
     c->'owner',p->'position',c->'kind',CASE WHEN c->>'owner' IS NULL THEN 'open' ELSE 'assigned' END,
     CASE WHEN c->>'owner' IS NULL THEN 'regular_week_uncovered' END) row
   FROM jsonb_array_elements((b->'coverage')||(b->'openings')) c
   LEFT JOIN jsonb_array_elements(b->'people') p ON p->>'id'=c->>'owner'
  ) expected;
  SELECT jsonb_agg(row ORDER BY row) INTO reported FROM (
   SELECT jsonb_build_array(a->'service_date',a->'day_of_week',a#>'{work_snapshot,locationCodeSnapshot}',
    a#>'{work_snapshot,window,start}',a#>'{work_snapshot,window,end}',a->'owner_person_id',a->'owner_slot_id',
    a#>'{explanation,kind}',a->'status',a->'reason_code') row FROM jsonb_array_elements(env->'assignments') a
  ) actual;
  IF obligations IS DISTINCT FROM reported OR EXISTS(
    SELECT FROM jsonb_array_elements(env->'assignments') a WHERE
     a#>>'{explanation,contract}' IS DISTINCT FROM 'regular_week'
     OR nullif(a->>'work_id','') IS NULL OR a->'work_id' IS DISTINCT FROM a#>'{work_snapshot,workId}'
     OR a->'day_of_week' IS DISTINCT FROM a#>'{work_snapshot,dayOfWeek}'
     OR a->'owner_person_id' IS DISTINCT FROM a->'optimized_owner_person_id'
     OR a->'owner_slot_id' IS DISTINCT FROM a->'optimized_owner_slot_id'
     OR (a->>'status'='open' AND (a->>'baseline_owner_person_id' IS NOT NULL OR a->>'baseline_owner_slot_id' IS NOT NULL)))
   OR EXISTS(SELECT FROM jsonb_array_elements(env->'assignments') a GROUP BY a->>'service_date',a->>'work_id' HAVING count(*)<>1)
  THEN RAISE EXCEPTION 'Projected area minutes, owners or gaps differ from the reviewed schedule';END IF;
  at_date:=at_date+7;
 END LOOP;
 IF at_date<>last_date+1 THEN RAISE EXCEPTION 'Incomplete revision horizon';END IF;
END $fn$;

-- Read the work records that feed the actual operational readers. An envelope
-- alone cannot establish that every dated assignment or open interval exists.
CREATE FUNCTION custodial_coverall.assert_regular_week_work(p_projection uuid,p_publication uuid,p_version uuid,env jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $fn$
BEGIN
 IF (SELECT count(*) FROM public.weekly_schedule_occurrences WHERE projection_id=p_projection)
    IS DISTINCT FROM jsonb_array_length(env->'assignments')::bigint
 OR (SELECT count(*) FROM public.weekly_schedule_projection_assignments WHERE projection_id=p_projection)
    IS DISTINCT FROM jsonb_array_length(env->'assignments')::bigint
 OR EXISTS(
   SELECT FROM jsonb_array_elements(env->'assignments') a
   LEFT JOIN public.weekly_schedule_occurrences o ON o.projection_id=p_projection
     AND o.service_date=(a->>'service_date')::date AND o.work_id=a->>'work_id'
   LEFT JOIN public.weekly_schedule_projection_assignments t ON t.projection_id=p_projection AND t.occurrence_id=o.occurrence_id
   WHERE o.publication_id IS DISTINCT FROM p_publication OR o.version_id IS DISTINCT FROM p_version
    OR t.work_id IS DISTINCT FROM a->>'work_id' OR o.day_of_week IS DISTINCT FROM (a->>'day_of_week')::smallint
    OR o.location_code_snapshot IS DISTINCT FROM a#>>'{work_snapshot,locationCodeSnapshot}'
    OR o.coverage_start IS DISTINCT FROM (a#>>'{work_snapshot,window,start}')::time
    OR o.coverage_end IS DISTINCT FROM (a#>>'{work_snapshot,window,end}')::time
    OR o.owner_slot_id IS DISTINCT FROM (a->>'owner_slot_id')::uuid
    OR o.owner_person_id_snapshot IS DISTINCT FROM (a->>'owner_person_id')::uuid
    OR o.state IS DISTINCT FROM (CASE WHEN a->>'status'='open' THEN 'open' ELSE 'created' END)
    OR o.state_reason IS DISTINCT FROM a->>'reason_code'
    OR t.status IS DISTINCT FROM a->>'status' OR t.reason_code IS DISTINCT FROM a->>'reason_code'
    OR t.owner_slot_id IS DISTINCT FROM o.owner_slot_id OR t.owner_person_id_snapshot IS DISTINCT FROM o.owner_person_id_snapshot
    OR t.explanation_json IS DISTINCT FROM a->'explanation'
 ) THEN RAISE EXCEPTION 'Stored operational work differs from the approved intervals';END IF;
END $fn$;

CREATE FUNCTION public.static_weekly_publish_regular_week(p_manager uuid,p_key text,p_body jsonb,
 p_credential uuid,p_device text,p_access text,p_projection jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE actor jsonb;prior jsonb;basis jsonb;r jsonb:=p_body->'request';binding jsonb:=r->'binding';
 d date:=(r->>'effectiveStart')::date;through_date date;prev_pub uuid;prev_version uuid;rev bigint;
 published jsonb;receipt jsonb;h jsonb;hires jsonb;person jsonb;people jsonb:=p_body->'people';result jsonb;
 registered jsonb;actual_source jsonb;frame jsonb;first_day date;at_day date;auth record;doc jsonb;
 empty_dates date[]:=ARRAY[]::date[];
 candidate_pub uuid;candidate_version uuid;candidate_source uuid;locked_revision bigint;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 actor:=public.custodial_action_actor_v1(p_manager,p_credential,p_device,p_access,'write');
 PERFORM public.custodial_begin_application_mutation();
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 IF p_key IS NULL OR p_key !~ '^regular-week-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Original regular week publication key required';END IF;
 prior:=public.static_weekly_read_regular_week_outcome(p_manager,p_key,p_credential,p_device,p_access);
 IF prior IS NOT NULL THEN
  IF prior->'request' IS DISTINCT FROM p_body THEN
    RAISE EXCEPTION USING ERRCODE='23505',MESSAGE='Publication key already belongs to a different review';END IF;
  RETURN prior->'receipt';
 END IF;
 basis:=public.static_weekly_read_regular_week_basis(p_manager,d);
 IF basis->'nativeWriterReady' IS DISTINCT FROM 'true'::jsonb THEN
  RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='regular_week_native_writer_unavailable';END IF;
 prev_pub:=(basis->>'publicationId')::uuid;prev_version:=(basis->>'versionId')::uuid;
 rev:=(basis->>'authorityRevision')::bigint;through_date:=(basis->>'publishedThrough')::date;
 hires:=public.static_weekly_read_regular_hires(p_manager,d)->'hires';
 actual_source:=public.static_weekly_v3_read_publication_source(prev_pub,d)->'compiler_input';
 IF p_body->>'schema' IS DISTINCT FROM 'custodial.regular-week-publication.v1'
 OR r->>'schema' IS DISTINCT FROM 'custodial.regular-week-draft.v1'
 OR binding IS DISTINCT FROM (basis-ARRAY['schema','serviceDate','edited','nativeWriterReady'])||
      jsonb_build_object('admissionsDigest',public.static_weekly_digest_jsonb(hires),
       'sourceDigest',public.static_weekly_digest_jsonb(actual_source))
 OR p_body-ARRAY['schema','request','reviewedDigest','coverage','lunches','people','windows','openings','qualifiedHireIds']<>'{}'::jsonb
 OR jsonb_array_length(people) IS NULL OR jsonb_array_length(people) NOT BETWEEN 7 AND 9
 OR r->'people' IS DISTINCT FROM (SELECT jsonb_agg(jsonb_build_object('id',x->'id','name',x->'name') ORDER BY n)
     FROM jsonb_array_elements(people) WITH ORDINALITY a(x,n))
 OR p_body->'qualifiedHireIds' IS DISTINCT FROM (SELECT coalesce(jsonb_agg(x->'hireId' ORDER BY x->>'hireId'),'[]')
     FROM jsonb_array_elements(hires)x)
 OR public.static_weekly_effective_version(public.sch_service_date(statement_timestamp())) IS DISTINCT FROM prev_version
 OR EXISTS(SELECT FROM public.weekly_schedule_versions WHERE lifecycle_state='published' AND effective_start>=d)
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Refresh the review, accepted source, appointments and effective date';END IF;
 SELECT canonical_source INTO STRICT registered FROM public.static_weekly_authority_source_documents
 WHERE source_id=(basis->>'sourceId')::uuid AND active AND retired_at IS NULL;
 IF EXISTS(SELECT FROM generate_series(public.static_weekly_projection_window_start(d)::timestamp,through_date::timestamp,interval '7 days') t
   CROSS JOIN LATERAL jsonb_array_elements(public.static_weekly_compiler_exception_set(prev_pub,t::date)) e
   WHERE (e->>'serviceDate') IS NULL OR (e->>'serviceDate')::date>=d)
  OR EXISTS(SELECT FROM public.static_weekly_staffing_commands WHERE state IN ('PREPARING','PREPARED') AND end_date>=d)
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Reconcile dated staffing changes before replacing this schedule';END IF;
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(people) p WHERE p->>'id' IS NOT NULL)
  OR (SELECT count(DISTINCT p->>'id') FROM jsonb_array_elements(people) p)<>jsonb_array_length(people)
  OR (SELECT count(DISTINCT p->>'position') FROM jsonb_array_elements(people) p)<>jsonb_array_length(people)
  OR EXISTS(SELECT FROM jsonb_array_elements(people) p WHERE NOT (registered#>'{version,vacancyCapableSlotIds}' ? (p->>'position'))
    OR (p ? 'hireId' AND NOT EXISTS(SELECT FROM jsonb_array_elements(hires) a WHERE a->'hireId'=p->'hireId'
     AND a->'employeeId'=p->'id' AND a->'slotId'=p->'position' AND a->'displayName'=p->'name')))
  OR EXISTS(SELECT FROM jsonb_array_elements(hires) a WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(people) p WHERE p->'hireId'=a->'hireId'))
  OR EXISTS(SELECT FROM jsonb_array_elements_text(registered#>'{version,vacancyCapableSlotIds}') slot(s)
    WHERE NOT(registered#>'{version,vacantSlotIds}' ? s)
     AND NOT EXISTS(SELECT FROM jsonb_array_elements(people) p WHERE p->>'position'=s AND NOT p ? 'hireId'))
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='The roster or approved hire identities changed';END IF;
 PERFORM custodial_coverall.assert_regular_week_coverage(p_body);
 PERFORM custodial_coverall.assert_regular_week_projection(p_body,p_projection);
 candidate_pub:=(p_projection->>'publicationId')::uuid;candidate_version:=(p_projection->>'versionId')::uuid;
 candidate_source:=(p_projection->>'sourceId')::uuid;
 IF p_projection#>'{source,version,vacancyCapableSlotIds}' IS DISTINCT FROM registered#>'{version,vacancyCapableSlotIds}'
 OR (SELECT jsonb_agg(x ORDER BY x) FROM jsonb_array_elements_text(p_projection#>'{source,version,vacantSlotIds}') x)
 IS DISTINCT FROM (SELECT jsonb_agg(x ORDER BY x) FROM jsonb_array_elements_text(registered#>'{version,vacancyCapableSlotIds}') x
   WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(people) p WHERE p->>'position'=x))
 THEN RAISE EXCEPTION 'The approved regular positions must be preserved';END IF;
 FOR h IN SELECT value FROM jsonb_array_elements(hires) ORDER BY value->>'slotId' LOOP
  result:=custodial_coverall.place_regular_hire(p_manager,(h->>'hireId')::uuid,(h->>'employeeId')::uuid,
    (h->>'slotId')::uuid,d,rev,prev_pub);
  IF (result->>'authorityRevision')::bigint IS DISTINCT FROM rev+1 OR result->'employeeId' IS DISTINCT FROM h->'employeeId'
    OR result->'slotId' IS DISTINCT FROM h->'slotId' THEN RAISE EXCEPTION 'Appointment did not match';END IF;
  rev:=rev+1;
 END LOOP;
 FOR person IN SELECT value FROM jsonb_array_elements(people) LOOP
  IF NOT EXISTS(SELECT FROM public.employees e JOIN public.v_weekly_roster_slot_incumbency_ranges i ON i.person_id=e.id
   WHERE e.id=(person->>'id')::uuid AND e.active AND e.display_name=person->>'name'
   AND i.slot_id=(person->>'position')::uuid AND i.effective_start<=d AND (i.effective_end IS NULL OR i.effective_end>through_date))
  THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Reconcile employment dates across the entire published schedule';END IF;
 END LOOP;
 -- Mandatory native writer. This proposal never substitutes direct table
 -- inserts for operational projection, native lunch proofs or delivery.
 published:=custodial_coverall.publish_regular_week_native(p_manager,p_key,p_body,p_projection||jsonb_build_object('prior',actual_source),rev,p_credential,p_device,p_access);
 SELECT current_revision INTO STRICT locked_revision FROM public.static_weekly_schedule_control WHERE singleton;
 IF published->>'publicationId' IS DISTINCT FROM candidate_pub::text
 OR published->>'versionId' IS DISTINCT FROM candidate_version::text OR published->>'sourceId' IS DISTINCT FROM candidate_source::text
 OR (published->>'authorityRevision')::bigint IS DISTINCT FROM locked_revision OR locked_revision<=rev
 OR NOT EXISTS(SELECT FROM public.weekly_schedule_publications p JOIN public.weekly_schedule_versions v USING(version_id)
   JOIN public.static_weekly_authority_source_documents s ON s.source_id=v.authority_source_id
   JOIN public.weekly_schedule_effective_range_closures c USING(publication_id)
   WHERE p.publication_id=candidate_pub AND p.version_id=candidate_version AND p.prior_version_id=prev_version
    AND c.closed_version_id=prev_version AND c.closed_at_effective_date=d AND c.superseding_version_id=candidate_version
    AND p.actor_manager_id=p_manager AND p.effective_start=d AND v.lifecycle_state='published' AND v.effective_start=d
    AND s.source_id=candidate_source AND s.canonical_source=p_projection->'source' AND s.active AND s.retired_at IS NULL
    AND s.source_digest=public.static_weekly_digest_jsonb(s.canonical_source))
 THEN RAISE EXCEPTION 'Native publication identity, supersession or authority mismatch';END IF;
 FOR frame IN SELECT value FROM jsonb_array_elements(p_projection->'frames') LOOP
  first_day:=(frame->>'frameStart')::date;
  FOR i IN 0..6 LOOP
   at_day:=first_day+i;
   SELECT * INTO STRICT auth FROM public.static_weekly_v6_schedule_authority_state(at_day);
   doc:=public.static_weekly_v8_read_lunch_document(at_day);
   IF NOT EXISTS(SELECT FROM custodial_coverall.manual_application_intents t WHERE t.publication_id=candidate_pub
      AND t.projection_id=auth.projection_id AND t.service_date=at_day AND t.authority_revision=auth.projection_authority_revision
      AND t.lunch_document_identity=doc->>'document_identity')
   THEN
    IF (published->'emptyDeliveryDates'?at_day::text) IS NOT TRUE
     OR EXISTS(SELECT FROM custodial_coverall.manual_application_intents t WHERE t.publication_id=candidate_pub AND t.service_date=at_day)
     OR EXISTS(SELECT FROM public.weekly_schedule_occurrences o WHERE o.projection_id=auth.projection_id AND o.service_date=at_day
       AND (o.state<>'open' OR o.owner_person_id_snapshot IS NOT NULL OR o.owner_slot_id IS NOT NULL))
    THEN RAISE EXCEPTION 'Current projection, lunch or operational delivery differs on %',at_day;END IF;
    empty_dates:=array_append(empty_dates,at_day);
   END IF;
   IF auth.projection_status IS DISTINCT FROM 'current' OR auth.publication_id IS DISTINCT FROM candidate_pub
    OR auth.version_id IS DISTINCT FROM candidate_version OR auth.week_start IS DISTINCT FROM first_day
    OR auth.projection_authority_revision IS NULL OR auth.projection_authority_revision<=rev
    OR doc->>'persistence_status' IS DISTINCT FROM 'PERSISTED' OR doc->>'service_date' IS DISTINCT FROM at_day::text
    OR doc->>'projection_id' IS DISTINCT FROM auth.projection_id::text
    OR doc->>'document_identity' IS DISTINCT FROM frame#>>'{lunchDocument,document_identity}'
    OR NOT EXISTS(SELECT FROM public.weekly_schedule_compiled_projections q JOIN public.weekly_schedule_lunch_documents l USING(projection_id)
     WHERE q.projection_id=auth.projection_id AND q.publication_id=candidate_pub AND q.version_id=candidate_version
      AND q.week_start=first_day AND q.week_end=first_day+6 AND q.projection_envelope=frame->'envelope'
      AND l.document_json=frame->'lunchDocument' AND l.document_identity=doc->>'document_identity')
    OR EXISTS(SELECT FROM jsonb_array_elements(r#>'{plan,days}') day_row
      CROSS JOIN LATERAL jsonb_array_elements(day_row->'shifts') shift_row
      WHERE (day_row->>'weekday')::int=extract(dow FROM at_day)::int
       AND NOT EXISTS(SELECT FROM custodial_coverall.manual_application_intents t WHERE t.publication_id=candidate_pub
         AND t.projection_id=auth.projection_id AND t.service_date=at_day AND t.authority_revision=auth.projection_authority_revision
         AND t.lunch_document_identity=doc->>'document_identity' AND t.employee_id=(shift_row->>'id')::uuid))
   THEN RAISE EXCEPTION 'Current projection, lunch or operational delivery differs on %',at_day;END IF;
  END LOOP;
  PERFORM custodial_coverall.assert_regular_week_work(auth.projection_id,candidate_pub,candidate_version,frame->'envelope');
 END LOOP;
 PERFORM public.custodial_action_actor_v1(p_manager,p_credential,p_device,p_access,'write');
 receipt:=jsonb_build_object('schema','custodial.regular-week-receipt.v1','managerId',p_manager,'key',p_key,
  'reviewedDigest',p_body->'reviewedDigest','publicationId',candidate_pub,'versionId',candidate_version,'sourceId',candidate_source,
  'authorityRevision',locked_revision,'effectiveStart',d,'publishedThrough',through_date);
 INSERT INTO custodial_coverall.regular_week_confirmations(publication_id,manager_id,idempotency_key,credential_id,device_id,
  claimed_account_id,request_json,request_digest,receipt_json,receipt_digest,empty_delivery_dates)
 VALUES(candidate_pub,p_manager,p_key,p_credential,p_device,(actor->>'claimed_account_id')::uuid,
   p_body,public.static_weekly_digest_jsonb(p_body),receipt,public.static_weekly_digest_jsonb(receipt),empty_dates);
 RETURN receipt;
END $fn$;

REVOKE ALL ON FUNCTION custodial_coverall.assert_regular_week_work(uuid,uuid,uuid,jsonb),
 custodial_coverall.regular_week_writer_ready(),custodial_coverall.assert_regular_week_coverage(jsonb),
 custodial_coverall.assert_regular_week_projection(jsonb,jsonb),
 public.static_weekly_read_regular_week_basis(uuid,date),public.static_weekly_read_published_regular_week(uuid,uuid),
 public.static_weekly_read_regular_week_outcome(uuid,text,uuid,text,text),
 public.static_weekly_publish_regular_week(uuid,text,jsonb,uuid,text,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;
GRANT EXECUTE ON FUNCTION public.static_weekly_read_regular_week_basis(uuid,date),
 public.static_weekly_read_published_regular_week(uuid,uuid),public.static_weekly_read_regular_week_outcome(uuid,text,uuid,text,text),
 public.static_weekly_publish_regular_week(uuid,text,jsonb,uuid,text,text,jsonb) TO static_weekly_control_plane;
COMMIT;
