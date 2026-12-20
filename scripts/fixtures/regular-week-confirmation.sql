-- A disposable cluster with two issued weeks and one continuation. No
-- service endpoints, device rows or application worker. In this fixture
-- the Manager can confirm the changes and the absent employee can return.
-- Interrupt the second week's lunch write on this private instance. A
-- retry must see the original complete preview and zero partial approvals.
CREATE FUNCTION pg_temp.interrupt_second_lunch()
RETURNS trigger LANGUAGE plpgsql AS $interrupt$
DECLARE p public.weekly_schedule_compiled_projections%rowtype;
BEGIN
 SELECT * INTO STRICT p FROM public.weekly_schedule_compiled_projections WHERE projection_id=NEW.projection_id;
 IF p.week_start=(fixture_continuation()->>'frameStart')::date THEN
  ASSERT EXISTS(SELECT FROM public.weekly_schedule_compiled_projections first
    JOIN public.weekly_schedule_lunch_documents l USING(projection_id)
    WHERE first.week_start=p.week_start-7 AND first.projection_envelope#>'{authority,operationId}'=p.projection_envelope#>'{authority,operationId}');
  RAISE EXCEPTION USING ERRCODE='Z0911',MESSAGE='Synthetic second-week write interrupted';
 END IF;
 RETURN NEW;
END $interrupt$;


CREATE FUNCTION pg_temp.check_confirm(op uuid,approval uuid)
RETURNS void LANGUAGE plpgsql AS $confirm$
DECLARE a jsonb:=pg_temp.args();cmd public.static_weekly_staffing_commands%rowtype;bad int;rev bigint;
BEGIN
 SELECT * INTO STRICT cmd FROM public.static_weekly_staffing_commands WHERE operation_id=op;
 rev:=cmd.expected_revision;
 ASSERT cmd.state='PREPARED';
 ASSERT NOT has_function_privilege('static_weekly_control_plane',
    'custodial_coverall.save_regular_week_dated_lunch(uuid,jsonb,uuid,uuid)'::regprocedure,'EXECUTE');
 ASSERT NOT has_function_privilege('static_weekly_control_plane',
    'custodial_coverall.require_regular_week_batch(uuid,uuid,uuid,date,jsonb,jsonb)'::regprocedure,'EXECUTE');
 FOR bad IN 1..4 LOOP
  BEGIN
   IF bad=3 THEN UPDATE public.static_weekly_schedule_control SET current_revision=rev+1 WHERE singleton;END IF;
   IF bad=4 THEN UPDATE public.employees SET active=false WHERE id=cmd.employee_id;END IF;
   SET LOCAL ROLE static_weekly_control_plane;
   PERFORM public.static_weekly_v11_accept_staffing_command(op,CASE WHEN bad=1 THEN repeat('0',64) ELSE a->>'preview' END,
    approval,CASE WHEN bad=2 THEN fixture_id(2) ELSE fixture_id(1) END);
   RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='Rejected confirmation became current';
  EXCEPTION WHEN OTHERS THEN
   IF SQLSTATE IS DISTINCT FROM (CASE bad WHEN 1 THEN '22023' WHEN 2 THEN '42501' WHEN 3 THEN '40001'
     ELSE CASE WHEN cmd.command_kind='absence' THEN '23514' ELSE '55000' END END) THEN RAISE;END IF;
  END;
  ASSERT (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton)=rev;
  ASSERT (SELECT state FROM public.static_weekly_staffing_commands WHERE operation_id=op)='PREPARED';
  ASSERT NOT EXISTS(SELECT FROM public.weekly_schedule_authority_revisions WHERE command_id=op);
  ASSERT NOT EXISTS(SELECT FROM public.static_weekly_staffing_command_receipts WHERE operation_id=op AND event_kind='ACCEPTED');
 END LOOP;
 IF cmd.command_kind='absence' AND cmd.start_date<>cmd.end_date THEN
  BEGIN
   CREATE TRIGGER interrupt_second BEFORE INSERT ON public.weekly_schedule_lunch_documents
    FOR EACH ROW EXECUTE FUNCTION pg_temp.interrupt_second_lunch();
   SET LOCAL ROLE static_weekly_control_plane;
   PERFORM public.static_weekly_v11_accept_staffing_command(op,a->>'preview',approval,fixture_id(1));
   RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='Interrupted approval was saved';
  EXCEPTION WHEN SQLSTATE 'Z0911' THEN
   IF SQLERRM IS DISTINCT FROM 'Synthetic second-week write interrupted' THEN RAISE;END IF;
  END;
  ASSERT (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton)=rev;
  ASSERT (SELECT to_jsonb(c) FROM public.static_weekly_staffing_commands c WHERE operation_id=op)=to_jsonb(cmd);
  ASSERT NOT EXISTS(SELECT FROM public.weekly_schedule_compiled_projections WHERE projection_envelope#>>'{authority,operationId}'=op::text);
  ASSERT NOT EXISTS(SELECT FROM public.static_weekly_staffing_absences WHERE accepted_operation_id=op);
  ASSERT NOT EXISTS(SELECT FROM public.weekly_schedule_authority_revisions WHERE command_id=op);
  ASSERT NOT EXISTS(SELECT FROM public.static_weekly_staffing_command_receipts WHERE operation_id=op AND event_kind='ACCEPTED');
 END IF;
END $confirm$;

CREATE FUNCTION pg_temp.check_saved(op uuid)
RETURNS jsonb LANGUAGE plpgsql AS $saved$
DECLARE cmd public.static_weekly_staffing_commands%rowtype;f record;recorded jsonb;rev bigint;d date;
 weeks integer:=0;intervals integer:=0;gaps integer:=0;meals integer:=0;id uuid;current_state record;segments integer:=0;
BEGIN
 SELECT * INTO STRICT cmd FROM public.static_weekly_staffing_commands WHERE operation_id=op;
 rev:=cmd.expected_revision+1;
 ASSERT cmd.state='ACCEPTED' AND cmd.accepted_revision=rev;
 ASSERT (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton)=rev;
 ASSERT (SELECT count(*) FROM public.static_weekly_staffing_command_receipts WHERE operation_id=op AND event_kind='ACCEPTED')=1;
 ASSERT (SELECT count(*) FROM public.weekly_schedule_authority_revisions WHERE command_id=op)=1;
 IF op IN(fixture_id(934),fixture_id(935)) THEN
  ASSERT cmd.start_date=cmd.end_date;
 ELSE
  ASSERT cmd.accepted_receipt->>'device_intent_count'='0';
  ASSERT jsonb_array_length(cmd.accepted_receipt->'missing_device_targets')=(
   SELECT count(*) FROM public.static_weekly_staffing_staged_candidates WHERE operation_id=op AND candidate_kind='schedule_refresh');
  ASSERT NOT EXISTS(SELECT FROM public.static_weekly_schedule_application_intents WHERE operation_id=op);
 END IF;
 BEGIN
  SET LOCAL ROLE static_weekly_control_plane;
  PERFORM public.static_weekly_v11_accept_staffing_command(op,cmd.preview_digest,fixture_id(990),fixture_id(1));
  RAISE EXCEPTION 'Changed confirmation replay accepted';
 EXCEPTION WHEN unique_violation THEN
  IF SQLERRM<>'accepted staffing command was replayed with different confirmation identity' THEN RAISE;END IF;
 END;
 FOR f IN SELECT p.service_date AS first,p.payload_json AS payload,l.payload_json AS lunch
   FROM public.static_weekly_staffing_staged_candidates p JOIN public.static_weekly_staffing_staged_candidates l USING(operation_id,service_date)
   WHERE p.operation_id=op AND p.candidate_kind='projection' AND l.candidate_kind='lunch' LOOP
  weeks:=weeks+1;
  id:=(cmd.accepted_receipt#>>ARRAY['projections',f.first::text,'projection_id'])::uuid;
  SELECT projection_envelope INTO STRICT recorded FROM public.weekly_schedule_compiled_projections WHERE projection_id=id;
  ASSERT recorded=f.payload->'envelope' AND recorded#>>'{authority,operationId}'=op::text;
  ASSERT (SELECT document_json FROM public.weekly_schedule_lunch_documents WHERE projection_id=id)=f.lunch;
  PERFORM custodial_coverall.require_current_staffing_lunch_proof(id,f.lunch);
  BEGIN
   PERFORM custodial_coverall.require_current_staffing_lunch_proof(id,jsonb_set(f.lunch,'{loans}','[]'::jsonb));
   RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='Changed relief accepted';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
  FOR offset_day IN 0..6 LOOP
   d:=f.first+offset_day;
   SELECT * INTO STRICT current_state FROM public.static_weekly_v6_schedule_authority_state(d);
   ASSERT current_state.projection_status='current' AND current_state.projection_id=id AND current_state.projection_authority_revision=rev;
   ASSERT public.static_weekly_v8_read_lunch_document(d)->>'document_identity'=f.lunch->>'document_identity';
   segments:=segments+(SELECT count(*) FROM public.static_weekly_v8_read_lunch_segments(d));
  END LOOP;
  intervals:=intervals+(SELECT count(*) FROM public.weekly_schedule_occurrences WHERE projection_id=id);
  gaps:=gaps+(SELECT count(*) FROM public.weekly_schedule_occurrences WHERE projection_id=id AND state='open');
  meals:=meals+jsonb_array_length(f.lunch->'loans');
 END LOOP;
 ASSERT weeks=CASE WHEN cmd.start_date=cmd.end_date THEN 1 ELSE 2 END AND segments>0 AND meals>0 AND gaps>0;
 RETURN jsonb_build_object('weeks',weeks,'intervals',intervals,'gaps',gaps,'lunches',meals,'reliefSegments',segments,'revision',rev);
END $saved$;
