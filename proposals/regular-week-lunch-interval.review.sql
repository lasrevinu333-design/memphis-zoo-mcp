-- Non-installed, rollback-only successor to regular-week-lunch and the
-- recurring-current-roster review postimage. Neither proposal is release
-- authority. A combined candidate requires new inventory and acceptance.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,public;

-- Only the caller's admitted document can supply the key. One loan may have
-- several separate appointments. Touching duties remain one appointment.
CREATE FUNCTION custodial_coverall.regular_week_lunch_interval(doc jsonb,intent jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $interval$
DECLARE duty jsonb; result jsonb; d date:=(intent->>'service_date')::date;
BEGIN
 IF d IS NULL OR coalesce(intent->>'event','') NOT IN ('start','end')
  OR intent->>'delivery_state' IS DISTINCT FROM 'NOT_ENQUEUED'
  OR (SELECT count(*) FROM jsonb_array_elements(doc->'notification_intents') n
      WHERE n->>'notification_key'=intent->>'notification_key')<>1
  OR NOT EXISTS(SELECT FROM jsonb_array_elements(doc->'notification_intents') n WHERE n=intent)
 THEN RAISE EXCEPTION 'Exact helper intent required' USING errcode='22023'; END IF;
 SELECT r INTO STRICT duty FROM jsonb_array_elements(doc->'responsibilities') r
 WHERE r->>'loan_id'=intent->>'loan_id' AND r->>'coverer_slot_id'=intent->>'coverer_slot_id'
  AND r->>'service_date'=intent->>'service_date';
 IF duty->>'responsibility_id' IS DISTINCT FROM public.static_weekly_digest_jsonb(jsonb_build_object(
    'loanId',duty->'loan_id','covererSlotId',duty->'coverer_slot_id','segments',duty->'segments'))
 THEN RAISE EXCEPTION 'Exact helper duties required' USING errcode='22023'; END IF;
 WITH parts AS (
  SELECT range_agg(tsrange(d+(s#>>'{window,start}')::time,d+(s#>>'{window,end}')::time,'[)')) intervals
  FROM jsonb_array_elements(duty->'segments') s
 ), windows AS (
  SELECT to_char(lower(w),'HH24:MI') starts,to_char(upper(w),'HH24:MI') ends,
   lead(to_char(lower(w),'HH24:MI')) OVER(ORDER BY lower(w)) next_start
  FROM parts CROSS JOIN LATERAL unnest(intervals) w
 )
 SELECT jsonb_build_object('start',starts,'end',ends,'nextStart',next_start) INTO STRICT result
 FROM windows WHERE intent->>'scheduled_time'=CASE intent->>'event' WHEN 'start' THEN starts ELSE ends END
  AND intent->>'notification_key'=public.static_weekly_digest_jsonb(jsonb_build_object(
    'responsibilityId',duty->'responsibility_id','startTime',starts,'endTime',ends,'event',intent->'event'));
 RETURN result;
EXCEPTION WHEN no_data_found OR too_many_rows THEN
 RAISE EXCEPTION 'Unique admitted helper interval required' USING errcode='22023';
END $interval$;

CREATE FUNCTION custodial_coverall.regular_week_lunch_until(projection uuid,doc jsonb,intent jsonb,prior_limit text)
RETURNS text LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $until$
DECLARE typed boolean; w jsonb;
BEGIN
 SELECT p.projection_envelope#>>'{adapter,schema}'='custodial.regular-week-adapter.v1'
 INTO STRICT typed FROM public.weekly_schedule_compiled_projections p WHERE p.projection_id=projection;
 IF typed IS NOT TRUE THEN RETURN prior_limit; END IF;
 w:=custodial_coverall.regular_week_lunch_interval(doc,intent);
 IF prior_limit IS NULL OR (intent->>'event'='start' AND (w->>'end')::time>prior_limit::time)
 THEN RAISE EXCEPTION 'Invalid helper interval bound' USING errcode='22023';END IF;
 IF intent->>'event'='start' THEN RETURN w->>'end'; END IF;
 IF (w->>'nextStart')::time<prior_limit::time THEN RETURN w->>'nextStart'; END IF;
 RETURN prior_limit;
END $until$;

-- Exact prior definitions, replacement counts, expected postimages and original
-- metadata are checked before and after each change. No new public entry point.
DO $update$
DECLARE olddef text;newdef text;metadata jsonb;fn regprocedure;change record;step jsonb;
BEGIN
 FOR change IN SELECT * FROM (VALUES
  ('public.custodial_native_lunch_spoken_body(uuid,text,text,uuid,text)',
   '4177b1100cadefbb8e0f6d28d9d5ce3ee68286681ff650c900a4fecc3a3be89e','3ec5da62ecfbd01acf6ce5aa476fd90bb39454e0a6a6a173e93608e64ecd2876',true,
   jsonb_build_array(jsonb_build_array($old$CREATE OR REPLACE FUNCTION public.custodial_native_lunch_spoken_body(p_projection uuid, p_document_identity text, p_loan_id text, p_coverer uuid, p_event text)$old$,$new$CREATE FUNCTION custodial_coverall.lunch_spoken_for_intent(p_projection uuid, p_document_identity text, p_loan_id text, p_coverer uuid, p_event text, p_notification_key text)$new$),
    jsonb_build_array($old$ loan jsonb;owner_name text;$old$,$new$ exact_intent jsonb;appointment jsonb;loan jsonb;owner_name text;$new$),
    jsonb_build_array($old$ duration_minutes:=extract(epoch from$old$,$new$ if projection.projection_envelope#>>'{adapter,schema}'='custodial.regular-week-adapter.v1' then
  select i into strict exact_intent from jsonb_array_elements(doc.document_json->'notification_intents') i
   where i->>'notification_key'=p_notification_key and i->>'loan_id'=p_loan_id
    and i->>'event'=p_event and i->>'coverer_slot_id'=coverer_slot and i->>'service_date'=loan->>'service_date';
  appointment:=custodial_coverall.regular_week_lunch_interval(doc.document_json,exact_intent);
  loan:=loan||jsonb_build_object('coverage_start',appointment->'start','coverage_end',appointment->'end');
 end if;
 duration_minutes:=extract(epoch from$new$))),
  ('public.custodial_native_lunch_spoken_body(uuid,text,text,uuid,text)',
   '4177b1100cadefbb8e0f6d28d9d5ce3ee68286681ff650c900a4fecc3a3be89e','e96e3fd4a7df1029e4e7391a0bc2c48d95055a70229277136ddc59372fc764c7',false,
   jsonb_build_array(jsonb_build_array($old$ duration_minutes:=extract(epoch from$old$,$new$ if projection.projection_envelope#>>'{adapter,schema}'='custodial.regular-week-adapter.v1' then
  raise exception 'Exact helper notification key required' using errcode='22023';
 end if;
 duration_minutes:=extract(epoch from$new$))),
  ('public.custodial_native_lunch_live(uuid,jsonb,timestamp with time zone)',
   'e034e7cbc1645770203321165e6c9f641d40e546ebb05f1e6e74e0f072650c41','b2c715cf89348792077e73cccf6f86558f1a45de5d2f842ebd5056cb4a6d693e',false,
   jsonb_build_array(jsonb_build_array($old$case when intent->>'event'='start' then loan->>'coverage_end'
  else available#>>'{shift,end}' end$old$,$new$custodial_coverall.regular_week_lunch_until(doc.projection_id,doc.document_json,intent,case when intent->>'event'='start' then loan->>'coverage_end'
  else available#>>'{shift,end}' end)$new$))),
  ('public.custodial_native_target_source_at(text,uuid,uuid,uuid,timestamp with time zone)',
   'ac4bc66d15853266048759faf9c5258b3fc63d03cbeac47526b245abd268a2b9','b2d0a12c0d1808697f8e4ac627d717d3996c731600c1e822749db4d8a63da04c',false,
   jsonb_build_array(jsonb_build_array($old$case when v_intent->>'event'='start'
       then v_loan->>'coverage_end' else v_availability#>>'{shift,end}' end$old$,$new$custodial_coverall.regular_week_lunch_until(v_document.projection_id,v_document.document_json,v_intent,case when v_intent->>'event'='start'
       then v_loan->>'coverage_end' else v_availability#>>'{shift,end}' end)$new$))),
  ('public.custodial_native_lunch_reserve_at(uuid,uuid,jsonb,timestamp with time zone)',
   '43246f359607a35b115bd8169c5639a0cb03a6ea76f1e4a2dcc67485e7d4acb8','b964bae1c00aad522d925e3760305518c840be9bb8cef7a5da6f5d4ab0c6eafc',false,
   jsonb_build_array(jsonb_build_array($old$public.custodial_native_lunch_spoken_body(j.source_id,source#>>'{source,source_digest}',
   source#>>'{source,loan_id}',(p_expected->>'employee_id')::uuid,source#>>'{source,event}')$old$,$new$custodial_coverall.lunch_spoken_for_intent(j.source_id,source#>>'{source,source_digest}',
   source#>>'{source,loan_id}',(p_expected->>'employee_id')::uuid,source#>>'{source,event}',source#>>'{source,notification_key}')$new$))),
  ('public.static_weekly_v27_notification_plan_at(date,uuid,uuid,uuid,bigint,uuid,text,timestamp with time zone)',
   '79aba4c9c6d05a036f32ba542c73619dacda36aeae58c1d72099dd1b37ed05d7','bc4b1302771e4dfb7e8ecd4d8970fc152d14451bade4b76dca0cf265596587e3',false,
   jsonb_build_array(jsonb_build_array($old$case when n->>'event'='start' then loan->>'coverage_end' else availability#>>'{shift,end}' end$old$,$new$custodial_coverall.regular_week_lunch_until(a.projection_id,doc.document_json,n,case when n->>'event'='start' then loan->>'coverage_end' else availability#>>'{shift,end}' end)$new$),
    jsonb_build_array($old$if ends_at is null or ends_at<=scheduled or n->>'event' not in ('start','end') then$old$,$new$-- When relief ends at shift end retain the accepted end intent with
   -- zero eligible delivery time. Do not suppress unrelated active notices.
   if ends_at is null or ends_at<scheduled or n->>'event' not in ('start','end')
    or (ends_at=scheduled and not coalesce(n->>'event'='end'
     and projection.projection_envelope#>>'{adapter,schema}'='custodial.regular-week-adapter.v1'
     and (n->>'scheduled_time')::time=(availability#>>'{shift,end}')::time,false)) then$new$),
    jsonb_build_array($old$public.custodial_native_lunch_spoken_body(a.projection_id,doc.document_identity,n->>'loan_id',p_employee,n->>'event')$old$,$new$custodial_coverall.lunch_spoken_for_intent(a.projection_id,doc.document_identity,n->>'loan_id',p_employee,n->>'event',n->>'notification_key')$new$)))
 ) changes(signature,prior_hash,expected_hash,make_private,steps) ORDER BY make_private DESC,signature LOOP
  fn:=change.signature::regprocedure;
  SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT olddef,metadata
   FROM pg_proc p WHERE p.oid=fn AND p.proowner=current_user::regrole;
  IF public.static_weekly_digest_text(olddef) IS DISTINCT FROM change.prior_hash
   THEN RAISE EXCEPTION 'Unexpected lunch predecessor %',change.signature; END IF;
  newdef:=olddef;
  FOR step IN SELECT value FROM jsonb_array_elements(change.steps) LOOP
   IF length(newdef)-length(replace(newdef,step->>0,''))<>length(step->>0)
    THEN RAISE EXCEPTION 'Invalid interval replacement count for %',change.signature;END IF;
   newdef:=replace(newdef,step->>0,step->>1);
  END LOOP;
  IF public.static_weekly_digest_text(newdef) IS DISTINCT FROM change.expected_hash
   THEN RAISE EXCEPTION 'Unexpected interval edit %',change.signature; END IF;
  EXECUTE newdef;
  IF change.make_private THEN
   fn:='custodial_coverall.lunch_spoken_for_intent(uuid,text,text,uuid,text,text)'::regprocedure;
   newdef:=replace(newdef,'CREATE FUNCTION custodial_coverall.','CREATE OR REPLACE FUNCTION custodial_coverall.');
  ELSIF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=fn) IS DISTINCT FROM metadata THEN
   RAISE EXCEPTION 'Original lunch permissions or metadata changed for %',change.signature;
  END IF;
  IF pg_get_functiondef(fn) IS DISTINCT FROM newdef
   THEN RAISE EXCEPTION 'Unexpected interval result %',change.signature; END IF;
 END LOOP;
END $update$;

REVOKE ALL ON FUNCTION custodial_coverall.regular_week_lunch_interval(jsonb,jsonb),
 custodial_coverall.regular_week_lunch_until(uuid,jsonb,jsonb,text),
 custodial_coverall.lunch_spoken_for_intent(uuid,text,text,uuid,text,text)
 FROM PUBLIC,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;
-- Isolated, data-free regression. No reads of employee records or delivery calls.
DO $verify$
DECLARE
 duty jsonb:='{"loan_id":"synthetic","service_date":"2027-02-01","coverer_slot_id":"test",
  "segments":[{"window":{"start":"10:00","end":"10:10"}},{"window":{"start":"10:10","end":"10:15"}},
              {"window":{"start":"10:30","end":"10:45"}},{"window":{"start":"10:35","end":"11:00"}}]}';
 intent jsonb; doc jsonb; w jsonb; ev text;
BEGIN
 duty:=duty||jsonb_build_object('responsibility_id',public.static_weekly_digest_jsonb(jsonb_build_object(
  'loanId',duty->'loan_id','covererSlotId',duty->'coverer_slot_id','segments',duty->'segments')));
 FOR w IN SELECT value FROM jsonb_array_elements(
  '[{"start":"10:00","end":"10:15","nextStart":"10:30"},{"start":"10:30","end":"11:00","nextStart":null}]')
 LOOP
  FOREACH ev IN ARRAY ARRAY['start','end'] LOOP
   intent:=(duty-'segments'-'responsibility_id')||jsonb_build_object('event',ev,'delivery_state','NOT_ENQUEUED',
    'scheduled_time',w->ev,'notification_key',public.static_weekly_digest_jsonb(jsonb_build_object(
     'responsibilityId',duty->'responsibility_id','startTime',w->'start','endTime',w->'end','event',ev)));
   doc:=jsonb_build_object('responsibilities',jsonb_build_array(duty),'notification_intents',jsonb_build_array(intent));
   IF custodial_coverall.regular_week_lunch_interval(doc,intent) IS DISTINCT FROM w THEN
    RAISE EXCEPTION 'Split interval changed';END IF;
   BEGIN
    PERFORM custodial_coverall.regular_week_lunch_interval(doc,intent-'notification_key');
    RAISE EXCEPTION 'Missing notification key was accepted';
   EXCEPTION WHEN sqlstate '22023' THEN NULL; END;
  END LOOP;
 END LOOP;
END $verify$;
ROLLBACK;
