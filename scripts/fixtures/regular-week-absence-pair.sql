BEGIN;
DO $test$
DECLARE b jsonb:=pg_temp.before_image();c jsonb:=pg_temp.proposed_week();q jsonb;env jsonb;
BEGIN
 PERFORM custodial_coverall.assert_regular_week_absence_pair(b,c);
 FOR q IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
  jsonb_set(c,'{lunchDocument,loans}','[]'),
  jsonb_set(c,'{envelope,assignments,0,owner_slot_id}','null'),
  jsonb_set(c,'{envelope,authority,dayBases,0,absenceIds}','[]'),
  jsonb_set(c,'{envelope,authority,projectionAvailability,0,shift,start}','"00:00"'),
  jsonb_set(c,'{envelope,semantic_snapshot,scopeDates}','[]'),
  jsonb_set(c,'{expectedRevision}','0'),
  jsonb_set(c,'{envelope,assignments,0,work_snapshot,parentWorkIds}','[]'),
  jsonb_set(c,'{envelope,assignments,0,work_snapshot,requiredQualifications}','["fixture"]'),
  jsonb_set(c,'{envelope,assignments,0,exact_owner_identity}','null'),
  jsonb_set(c,'{envelope,assignments,0,work_snapshot,window,end}','"23:59"'))) LOOP
  env:=q->'envelope';
  env:=jsonb_set(env,'{authority_digest}',to_jsonb(public.static_weekly_digest_jsonb(env->'authority')));
  env:=jsonb_set(env,'{database_projection_identity}',to_jsonb(public.static_weekly_digest_jsonb(env-'database_projection_identity')));
  BEGIN
   PERFORM custodial_coverall.assert_regular_week_absence_pair(b,jsonb_set(q,'{envelope}',env));
   RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='Altered preview accepted';
  EXCEPTION WHEN raise_exception THEN NULL;END;
 END LOOP;
END $test$;
SELECT 'PASS PostgreSQL compared the proposed dated duties and lunches and refused ten altered pairs';
ROLLBACK;
