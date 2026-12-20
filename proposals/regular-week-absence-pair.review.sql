-- Noninstalled. Private comparison of a proposed regular staffing week with
-- its independently read original. This cannot grant acceptance, attest a
-- projection, book CoverAll, change a roster, or enqueue notifications.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,public;

CREATE FUNCTION custodial_coverall.assert_regular_week_absence_pair(b jsonb,c jsonb)
RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $pair$
DECLARE
 e jsonb:=c->'envelope';a jsonb:=e->'authority';s jsonb:=e->'semantic_snapshot';v jsonb:=b#>'{originalSource,version}';
 start_day date:=(b->>'frameStart')::date;day jsonb;d date;wd integer;absent jsonb;ids jsonb;
 part jsonb;parts jsonb:=a->'dayBases';shifts jsonb;duty jsonb;expected jsonb;
 lunches jsonb:='[]';coverage jsonb;review jsonb;loans jsonb;at_date text;
 link jsonb;selected jsonb;original jsonb;retained jsonb;saved jsonb;third jsonb;
 cap jsonb;capacity jsonb;helper jsonb;template jsonb;
 ignored text[]:=ARRAY['workId','window','parentWorkIds','ownerSlotId','originSlotId','manualBaseOwnerSlotId',
  'coveragePurpose','serviceEffortMinutes'];
BEGIN
 IF b->>'schema' IS DISTINCT FROM 'custodial.regular-week-absence-basis.v1'
  OR b->>'basisDigest' IS DISTINCT FROM public.static_weekly_digest_jsonb(b-'basisDigest')
  OR b->>'sourceDigest' IS DISTINCT FROM public.static_weekly_digest_jsonb(b->'originalSource')
  OR e->'adapter' IS DISTINCT FROM '{"schema":"custodial.regular-week-dated-adapter.v1","version":"regular-week-v1"}'::jsonb
  OR e->>'compiler_version' IS DISTINCT FROM 'regular-week-v1'
  OR a->>'schema' IS DISTINCT FROM 'custodial.regular-week-dated-authority.v1'
  OR s->>'schema' IS DISTINCT FROM 'custodial.regular-week-pending-staffing-snapshot.v1'
  OR s->'originalCommand' IS DISTINCT FROM b->'originalCommand'
  OR s->'priorEnvelopeIdentity' IS DISTINCT FROM b#>'{priorProjection,envelopeIdentity}'
  OR s->'priorLunchDocumentIdentity' IS DISTINCT FROM b#>'{priorProjection,lunchDocumentIdentity}'
  OR s->'priorProjectionId' IS DISTINCT FROM b#>'{priorProjection,projectionId}'
  OR s->'nativeBasisDigest' IS DISTINCT FROM b->'basisDigest'
  OR s->'scopeDates' IS DISTINCT FROM (SELECT jsonb_agg(x->'serviceDate' ORDER BY x->>'serviceDate')
   FROM jsonb_array_elements(b->'days') x WHERE x->>'serviceDate' BETWEEN b#>>'{originalCommand,semanticBody,startDate}'
    AND b#>>'{originalCommand,semanticBody,endDate}')
  OR a->'operationId' IS DISTINCT FROM b#>'{originalCommand,operationId}'
  OR a->'inputDigest' IS DISTINCT FROM b->'sourceDigest' OR a->'baselineInputDigest' IS DISTINCT FROM b->'sourceDigest'
  OR a->'compilerInput' IS DISTINCT FROM b->'originalSource' OR a->'effectiveDate' IS DISTINCT FROM b->'frameStart'
  OR EXISTS(SELECT FROM unnest(ARRAY['publicationId','versionId','sourceId','reviewedDigest','basisDigest']) k
    WHERE a->k IS DISTINCT FROM b->k)
  OR e->'week_start' IS DISTINCT FROM b->'frameStart' OR e->'week_end' IS DISTINCT FROM b->'frameEnd'
  OR e->'service_date' IS DISTINCT FROM b->'frameStart' OR e->'applied_exceptions' IS DISTINCT FROM b->'preparedSummary'
  OR e->>'authority_digest' IS DISTINCT FROM public.static_weekly_digest_jsonb(a)
  OR e->>'database_projection_identity' IS DISTINCT FROM public.static_weekly_digest_jsonb(e-'database_projection_identity')
  OR c->'actorManagerId' IS DISTINCT FROM b->'managerId' OR c->'expectedRevision' IS DISTINCT FROM b->'authorityRevision'
  OR c->'publicationId' IS DISTINCT FROM b->'publicationId' OR c->'serviceDate' IS DISTINCT FROM b->'frameStart'
  OR c->'metrics' IS DISTINCT FROM e->'metrics' OR c->'objective' IS DISTINCT FROM e->'objective'
  OR c->'compilerVersion' IS DISTINCT FROM e->'compiler_version' OR c->'replayDigest' IS DISTINCT FROM e->'replay_digest'
  OR c->>'exceptionSetDigest' IS DISTINCT FROM public.static_weekly_digest_jsonb(b->'preparedSummary')
  OR c->>'idempotencyKey' IS DISTINCT FROM 'staffing:'||(a->>'operationId')||':'||start_day::text
  OR jsonb_array_length(b->'days') IS DISTINCT FROM 7 OR jsonb_typeof(parts) IS DISTINCT FROM 'array'
  OR jsonb_typeof(e->'assignments') IS DISTINCT FROM 'array' OR jsonb_array_length(e->'assignments') NOT BETWEEN 1 AND 1024
  OR jsonb_array_length(a->'projectionAvailability') IS DISTINCT FROM jsonb_array_length(v->'slotAvailability')
    +(SELECT count(*) FROM jsonb_array_elements(parts) x WHERE x?'contractor')
 THEN RAISE EXCEPTION 'Mismatched regular staffing pair';END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(e->'assignments') z
    GROUP BY z->>'plan_work_id' HAVING count(*)<>1 OR z->>'plan_work_id' IS NULL)
  OR EXISTS(SELECT FROM jsonb_array_elements(e->'assignments') z
   WHERE (z->>'service_date' BETWEEN start_day::text AND (start_day+6)::text) IS NOT TRUE)
  OR jsonb_array_length(parts)<>(SELECT count(*) FROM jsonb_array_elements(b->'days') z WHERE z->'preparedAbsences'<>'[]'::jsonb)
 THEN RAISE EXCEPTION 'Duplicate, missing or shifted service day';END IF;

 FOR i IN 0..6 LOOP
  day:=b->'days'->i;d:=start_day+i;wd:=extract(dow FROM d)::integer;at_date:=d::text;
  SELECT coalesce(jsonb_agg(DISTINCT x->'employeeId' ORDER BY x->'employeeId'),'[]'),
   coalesce(jsonb_agg(x->'absenceId' ORDER BY x->'absenceId'),'[]') INTO absent,ids FROM jsonb_array_elements(day->'preparedAbsences') x;
  SELECT x INTO part FROM jsonb_array_elements(parts) x WHERE x->>'serviceDate'=at_date;
  SELECT coalesce(jsonb_agg(x ORDER BY n),'[]') INTO duty FROM jsonb_array_elements(e->'assignments') WITH ORDINALITY t(x,n)
   WHERE x->>'service_date'=at_date;
  SELECT coalesce(jsonb_agg(x ORDER BY n),'[]') INTO shifts FROM jsonb_array_elements(a->'projectionAvailability') WITH ORDINALITY t(x,n)
   WHERE x->>'serviceDate'=at_date;
  -- The regular basis is read again under the authority lock. A selected
  -- day keeps every other employee's work, even on a later unrelated edit.
  SELECT t INTO link FROM jsonb_array_elements(b#>'{coverAll,confirmations}') t
    WHERE t#>>'{day,serviceDate}'=at_date;
  IF link IS NOT NULL THEN
   selected:=link->'day';
   original:=b#>ARRAY['coverAll','frames',selected->>'retainedProjectionId'];
   SELECT t INTO STRICT retained FROM jsonb_array_elements(original#>'{frame,envelope,authority,dayBases}') t
    WHERE t->>'serviceDate'=at_date;
   SELECT jsonb_agg(t ORDER BY n) INTO saved FROM jsonb_array_elements(original#>'{frame,envelope,assignments}')
    WITH ORDINALITY u(t,n) WHERE t->>'service_date'=at_date;
   IF retained?'contractor' OR jsonb_array_length(retained->'absentPersonIds') IS DISTINCT FROM 2
    OR retained->'assignmentsDigest' IS DISTINCT FROM selected->'retainedPlanDigest'
    OR public.static_weekly_digest_jsonb(saved) IS DISTINCT FROM selected->>'retainedPlanDigest'
    OR original#>'{frame,envelope,database_projection_identity}' IS DISTINCT FROM selected->'retainedEnvelopeIdentity'
   THEN RAISE EXCEPTION 'The original two-absence date changed';END IF;
   IF link->'operationId'=b#>'{originalCommand,semanticBody,targetAbsenceId}' AND s->'scopeDates'?at_date THEN
    IF part IS DISTINCT FROM retained OR duty IS DISTINCT FROM saved
    THEN RAISE EXCEPTION 'A third return must restore the exact earlier plan';END IF;
   ELSE
    SELECT t->'employeeId' INTO STRICT third FROM jsonb_array_elements(day->'preparedAbsences') t
     WHERE t->'absenceId'=link->'operationId';
    cap:=selected->'capacityId';
    SELECT z INTO STRICT capacity FROM jsonb_array_elements(shifts) z WHERE z->'slotId'=cap;
    SELECT z INTO STRICT helper FROM jsonb_array_elements(retained->'availability') z
     WHERE z->'slotId'=selected->'lunchCovererSlotId' AND z->>'status'='working' AND z->'incumbentPersonId'<>third;
    -- Compare against the database's registered template with actual hours.
    template:=public.static_weekly_coverall_capacity_availability(b->'originalSource',selected);
    IF jsonb_array_length(absent)<>3 OR jsonb_array_length(ids)<>3 OR NOT ids @> (retained->'absenceIds')
     OR NOT absent @> (retained->'absentPersonIds') OR retained->'absentPersonIds' @> jsonb_build_array(third)
     OR part->'assignmentsDigest' IS DISTINCT FROM selected->'overlayDigest'
     OR part->'retainedTwo' IS DISTINCT FROM jsonb_build_object('projectionId',selected->'retainedProjectionId',
      'authorityRevision',original->'authorityRevision','envelopeIdentity',selected->'retainedEnvelopeIdentity',
      'lunchDocumentIdentity',original#>'{frame,lunchDocument,document_identity}','assignmentsDigest',selected->'retainedPlanDigest')
     OR part->'contractor' IS DISTINCT FROM jsonb_build_object('serviceDate',d,'slotId',cap,'capacityId',cap,
      'replacedPersonId',third,'shift',selected->'shift','lunch',selected->'lunch','lunchCovererSlotId',helper->'slotId',
      'confirmationReference',selected->'confirmationReference','managerConfirmed',true,'actualHoursConfirmed',true,
      'kind','CONTRACTOR_CAPACITY')
     OR capacity IS DISTINCT FROM template||jsonb_build_object('serviceDate',d,'lunch',selected->'lunch',
      'ownerKind','CONTRACTOR_CAPACITY','capacityId',cap,'incumbentPersonId',NULL,'incumbentName',NULL)
     OR shifts IS DISTINCT FROM (SELECT jsonb_agg(CASE WHEN t->'incumbentPersonId'=third
       THEN t||'{"status":"absent"}'::jsonb ELSE t END ORDER BY n)||jsonb_build_array(capacity)
       FROM jsonb_array_elements(retained->'availability') WITH ORDINALITY u(t,n))
     OR NOT EXISTS(SELECT FROM jsonb_array_elements(part->'lunches') l WHERE l->'capacityId'=cap AND l->'owner'='null'
       AND l->'relief'=helper->'incumbentPersonId')
     OR EXISTS(SELECT FROM jsonb_array_elements(saved) t WHERE t->'owner_person_id' IS DISTINCT FROM third
       AND t->'baseline_owner_person_id' IS DISTINCT FROM third AND NOT EXISTS(
        SELECT FROM jsonb_array_elements(duty) new_row WHERE new_row=t))
     OR EXISTS(SELECT FROM jsonb_array_elements(duty) z WHERE z->'owner_slot_id'=cap
      AND (z->'owner_person_id' IS DISTINCT FROM 'null'::jsonb OR z->'capacity_id' IS DISTINCT FROM cap
        OR z->>'owner_kind' IS DISTINCT FROM 'CONTRACTOR_CAPACITY'))
     OR (SELECT coalesce(sum((z#>>'{work_snapshot,serviceEffortMinutes}')::numeric),0)
      FROM jsonb_array_elements(duty) z WHERE z->'owner_slot_id'=cap)>(capacity->>'maxServiceEffortMinutes')::numeric
    THEN RAISE EXCEPTION 'Changed CoverAll shift, retained work, relief or original approval';END IF;
   END IF;
  END IF;
  IF (part?'contractor') IS DISTINCT FROM (CASE WHEN part IS NULL THEN NULL ELSE jsonb_array_length(absent)=3 END)
   OR (part?'contractor' AND link IS NULL)
   OR EXISTS(SELECT FROM jsonb_array_elements(duty) z WHERE (z?'capacity_id' OR z?'owner_kind')
      AND (part->'contractor' IS NULL OR z->'owner_slot_id' IS DISTINCT FROM part#>'{contractor,capacityId}'))
  THEN RAISE EXCEPTION 'An unconfirmed substitute cannot own duties';END IF;
  IF day->>'serviceDate' IS DISTINCT FROM at_date OR jsonb_array_length(absent)>3
   OR (part IS NULL) IS DISTINCT FROM (absent='[]'::jsonb)
   OR (part IS NOT NULL AND (part->'absentPersonIds' IS DISTINCT FROM absent OR part->'absenceIds' IS DISTINCT FROM ids
    OR part->>'weekday' IS DISTINCT FROM wd::text OR part->'availability' IS DISTINCT FROM shifts
    OR part->>'assignmentsDigest' IS DISTINCT FROM public.static_weekly_digest_jsonb(duty)))
  THEN RAISE EXCEPTION 'The proposed day differs from the original command';END IF;
  IF jsonb_array_length(shifts)<>jsonb_array_length(day->'shifts')+(CASE WHEN part?'contractor' THEN 1 ELSE 0 END) OR EXISTS(
   SELECT FROM jsonb_array_elements(day->'shifts') p WHERE
    (SELECT count(*) FROM jsonb_array_elements(shifts) x JOIN jsonb_array_elements(v->'slotAvailability') z
     ON z->>'dayOfWeek'=wd::text AND z->'slotId'=p->'slotId'
     JOIN jsonb_array_elements(b#>'{body,people}') who ON who->'position'=p->'slotId' AND who->'id'=p->'employeeId'
     WHERE x=z||jsonb_build_object('serviceDate',d,'incumbentName',who->'name','incumbentPersonId',who->'id',
      'status',CASE WHEN absent?(who->>'id') THEN 'absent' ELSE 'working' END,'lunch',x->'lunch')
     AND (x->'lunch'=z->'lunch' OR part?'contractor' OR (part IS NOT NULL AND x->>'status'='working'
      AND NOT (day->'protectedLunchEmployeeIds'?(who->>'id'))
      AND (x#>>'{lunch,start}')::time>(x#>>'{shift,start}')::time AND (x#>>'{lunch,end}')::time<(x#>>'{shift,end}')::time
      AND abs(extract(epoch FROM ((x#>>'{lunch,start}')::time-(x#>>'{shift,start}')::time))
       -extract(epoch FROM ((x#>>'{shift,end}')::time-(x#>>'{lunch,end}')::time)))<=3600)))<>1)
  THEN RAISE EXCEPTION 'Employee, shift or lunch availability changed';END IF;
  IF part IS NULL THEN
   SELECT coalesce(jsonb_agg(z||jsonb_build_object('date',d) ORDER BY n),'[]') INTO loans
    FROM jsonb_array_elements(b#>'{body,lunches}') WITH ORDINALITY t(z,n) WHERE z->>'weekday'=wd::text;
  ELSE loans:=part->'lunches';END IF;
  IF jsonb_array_length(loans) IS DISTINCT FROM (SELECT count(*) FROM jsonb_array_elements(shifts) z WHERE z->>'status'='working')
   OR EXISTS(SELECT FROM jsonb_array_elements(shifts) z WHERE z->>'status'='working' AND
    (SELECT count(*) FROM jsonb_array_elements(loans) l WHERE l->'owner'=z->'incumbentPersonId'
      AND l->'capacityId' IS NOT DISTINCT FROM z->'capacityId' AND l->>'date'=at_date
      AND l->>'weekday'=wd::text AND l->'start'=z#>'{lunch,start}' AND l->'end'=z#>'{lunch,end}')<>1)
  THEN RAISE EXCEPTION 'Missing or duplicated lunch';END IF;
  lunches:=lunches||loans;
  -- Compare the ordered ranges for every group, including pre-arrival gaps.
  IF EXISTS(
   WITH base AS (SELECT z->>'locationCodeSnapshot' code,min(z#>>'{window,start}') lo,max(z#>>'{window,end}') hi,
     sum((z->>'serviceEffortMinutes')::numeric) effort FROM jsonb_array_elements(v->'assignments') z
     WHERE z->>'dayOfWeek'=wd::text GROUP BY 1),
   segments AS (SELECT x->>'locationCodeSnapshot' code,x#>>'{window,start}' lo,x#>>'{window,end}' hi,
    (x->>'serviceEffortMinutes')::numeric effort,lag(x#>>'{window,end}') OVER(
     PARTITION BY x->>'locationCodeSnapshot' ORDER BY x#>>'{window,start}') prev
    FROM jsonb_array_elements(duty) row_data CROSS JOIN LATERAL (SELECT row_data->'work_snapshot' x) t),
   issued AS (SELECT code,min(lo) lo,max(hi) hi,sum(effort) effort,
    bool_and(lo<hi AND effort>=0 AND (prev IS NULL OR prev=lo)) valid FROM segments GROUP BY 1)
   SELECT FROM base FULL JOIN issued USING(code) WHERE issued.valid IS DISTINCT FROM true OR
    (base.lo,base.hi,base.effort) IS DISTINCT FROM (issued.lo,issued.hi,issued.effort))
  THEN RAISE EXCEPTION 'A required interval or its workload was lost';END IF;
  IF EXISTS(
   SELECT FROM jsonb_array_elements(duty) z CROSS JOIN LATERAL (SELECT z->'work_snapshot' x) t
   WHERE z->>'day_of_week' IS DISTINCT FROM wd::text OR z->'work_id' IS DISTINCT FROM x->'workId'
    OR z->>'plan_work_id' IS DISTINCT FROM wd::text||':'||(x->>'workId')
    OR x->'ownerSlotId' IS DISTINCT FROM z->'owner_slot_id'
    OR (CASE WHEN z->>'status'='open' THEN z->'owner_person_id'='null'::jsonb AND z->'owner_slot_id'='null'::jsonb
      AND z#>>'{explanation,kind}'='uncovered'
     WHEN z->>'status'='assigned' THEN EXISTS(
       SELECT FROM jsonb_array_elements(shifts) sh WHERE sh->'incumbentPersonId'=z->'owner_person_id'
        AND sh->'slotId'=z->'owner_slot_id' AND sh->>'status'='working'
        AND sh#>>'{shift,start}'<=x#>>'{window,start}' AND sh#>>'{shift,end}'>=x#>>'{window,end}'
        AND (sh#>>'{lunch,end}'<=x#>>'{window,start}' OR sh#>>'{lunch,start}'>=x#>>'{window,end}'))
     ELSE false END) IS NOT TRUE)
  THEN RAISE EXCEPTION 'An owner is absent, on lunch or outside the shift';END IF;
  -- Keep source locations, restrictions, effort attribution and reviewed
  -- handoffs. Every obligation has a real parent, even when no one can take it.
  IF EXISTS(
   WITH parents AS MATERIALIZED (SELECT z, z->>'locationCodeSnapshot' code,
     z#>>'{window,start}' lo,z#>>'{window,end}' hi FROM jsonb_array_elements(v->'assignments') z WHERE z->>'dayOfWeek'=wd::text),
    issued AS (SELECT r,r->'work_snapshot' x,r#>>'{work_snapshot,window,start}' lo,r#>>'{work_snapshot,window,end}' hi
     FROM jsonb_array_elements(duty) r)
   SELECT FROM issued i LEFT JOIN LATERAL (
    SELECT jsonb_agg(p.z->'workId' ORDER BY p.lo) links,
     sum(CASE WHEN p.lo>=i.lo THEN (p.z->>'serviceEffortMinutes')::numeric ELSE 0 END) effort,
     bool_and((p.z-ignored)=(i.x-ignored)) fixed
    FROM parents p WHERE p.code=i.x->>'locationCodeSnapshot' AND p.lo<i.hi AND i.lo<p.hi
   ) f ON true WHERE f.fixed IS NOT TRUE OR f.links IS DISTINCT FROM i.x->'parentWorkIds'
    OR abs(f.effort-(i.x->>'serviceEffortMinutes')::numeric)>0.0000001 OR jsonb_typeof(i.x->'serviceEffortMinutes') IS DISTINCT FROM 'number'
    OR i.r->'optimized_owner_slot_id' IS DISTINCT FROM i.r->'owner_slot_id'
    OR i.r->'optimized_owner_person_id' IS DISTINCT FROM i.r->'owner_person_id'
    OR i.x->'originSlotId' IS DISTINCT FROM i.r->'owner_slot_id'
    OR i.r->>'exact_owner_identity' IS DISTINCT FROM public.static_weekly_digest_jsonb(jsonb_build_object(
     'plan_work_id',i.r->'plan_work_id','service_date',d,'optimized_owner_slot_id',i.r->'owner_slot_id',
     'optimized_owner_person_id',i.r->'owner_person_id','baseline_owner_slot_id',i.r->'baseline_owner_slot_id',
     'baseline_owner_person_id',i.r->'baseline_owner_person_id'))
    OR i.r->>'owner_digest' IS DISTINCT FROM CASE WHEN i.r->>'status'='assigned' THEN public.static_weekly_digest_jsonb(
     jsonb_build_object('planWorkId',i.r->'plan_work_id','serviceDate',d,'personId',i.r->'owner_person_id','slotId',i.r->'owner_slot_id')) END
    OR EXISTS(SELECT FROM parents p JOIN jsonb_array_elements(shifts) sh ON sh->'slotId'=p.z->'ownerSlotId'
      WHERE p.code=i.x->>'locationCodeSnapshot' AND p.lo<i.hi AND i.lo<p.hi AND sh->>'status'='working'
       AND (greatest(p.lo,i.lo)<sh#>>'{lunch,start}' OR least(p.hi,i.hi)>sh#>>'{lunch,end}')
       AND i.r->'owner_slot_id' IS DISTINCT FROM p.z->'ownerSlotId')
    OR EXISTS(SELECT FROM jsonb_array_elements(shifts) sh WHERE sh->'slotId'=i.r->'owner_slot_id'
      AND ((sh->'qualifications' @> (i.x->'requiredQualifications')) IS NOT TRUE
       OR sh->'restrictions'?(i.x->>'locationId')
       OR (i.x->'restrictedSlotIds'?(sh->>'slotId') AND (sh->>'incumbentPersonId'<>'77d50e9a-6338-43b1-aed5-9f47d7129466'
        OR i.x->>'locationCodeSnapshot'<>'HERPETARIUM' OR i.r#>>'{explanation,kind}' NOT IN ('relief','handoff'))))))
  THEN RAISE EXCEPTION 'Changed location, parent, workload, eligibility or retained employee';END IF;
 END LOOP;
 -- Rebuild in the reviewed employee order. The ledger order is by date,
 -- but the original publication is Monday through Sunday.
 SELECT coalesce(jsonb_agg(x ORDER BY ((x->>'weekday')::integer+6)%7,n NULLS LAST),'[]') INTO expected
 FROM jsonb_array_elements(lunches) x LEFT JOIN jsonb_array_elements(b#>'{body,lunches}') WITH ORDINALITY t(normal,n)
 ON x->'owner'=normal->'owner' AND x->'weekday'=normal->'weekday'
 WHERE n IS NOT NULL OR x?'capacityId';
 SELECT coalesce(jsonb_agg(jsonb_build_object('date',z->'service_date','weekday',z->'day_of_week','kind','relief',
  'area',z#>'{work_snapshot,locationCodeSnapshot}','start',z#>'{work_snapshot,window,start}','end',z#>'{work_snapshot,window,end}',
  'forId',z->'baseline_owner_person_id','owner',z->'owner_person_id',
  'recipientSlot',z->'baseline_owner_slot_id','helperSlot',z->'owner_slot_id')),'[]') INTO coverage
  FROM jsonb_array_elements(e->'assignments') z WHERE z#>>'{explanation,kind}'='relief';
 IF EXISTS(SELECT FROM jsonb_array_elements(coverage) z WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(expected) x
   WHERE x->'date'=z->'date' AND x->'owner'=z->'forId' AND x->'relief'=z->'owner' AND x->>'start'<=z->>'start' AND x->>'end'>=z->>'end'
    AND (x->>'owner' IS NOT NULL OR x->'capacityId'=z->'recipientSlot')
    AND (x->>'relief' IS NOT NULL OR x->'covererCapacityId'=z->'helperSlot')))
 THEN RAISE EXCEPTION 'Loan does not match the named recipient and helper';END IF;
 review:=jsonb_build_object('request',jsonb_build_object('effectiveStart',start_day,'binding',jsonb_build_object('publishedThrough',start_day+6)),
   'people',b#>'{body,people}','lunches',expected,'coverage',coverage);
 IF custodial_coverall.expected_regular_week_lunch(review,e) IS DISTINCT FROM c->'lunchDocument'
 THEN RAISE EXCEPTION 'The proposed lunch document does not match the duties';END IF;
END $pair$;
REVOKE ALL ON FUNCTION custodial_coverall.assert_regular_week_absence_pair(jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;
COMMIT;
