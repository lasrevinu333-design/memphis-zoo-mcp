-- After the Manager discarded the private request twice, one seasonal
-- witness and one receipt for each transition must remain. No absence,
-- publication revision or replacement may have been created.
DO $discard$
BEGIN
 ASSERT (SELECT state FROM public.static_weekly_staffing_commands WHERE operation_id=fixture_id(930))='CANCELLED';
 ASSERT (SELECT count(*) FROM public.static_weekly_staffing_command_receipts
  WHERE operation_id=fixture_id(930) AND event_kind='CANCELLED')=1;
 ASSERT (SELECT count(*) FROM public.static_weekly_staffing_command_receipts
  WHERE operation_id=fixture_id(930) AND event_kind='PREPARED')=1;
 ASSERT (SELECT count(*) FROM public.static_weekly_sch022_staffing_witnesses
  WHERE operation_id=fixture_id(930) AND manager_id=fixture_id(1) AND preview_digest=pg_temp.args()->>'preview'
  AND target_week_count=0 AND witness_digest=pg_temp.args()->>'witness')=1;
 ASSERT NOT EXISTS(SELECT FROM public.static_weekly_staffing_absences WHERE accepted_operation_id=fixture_id(930));
 ASSERT (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton)=
  (pg_temp.args()#>>'{vector,expectedRevision}')::bigint;
 ASSERT NOT has_table_privilege('static_weekly_control_plane','public.static_weekly_sch022_staffing_witnesses','UPDATE');
END $discard$;
SELECT 'PASS one seasonal witness, one preview, one discard receipt and no published change';
ROLLBACK TO SAVEPOINT original_request;
-- Same private command and authority. A failed attempt must leave neither
-- candidates nor a receipt that could be mistaken for a successful stage.
DO $mutations$
DECLARE a jsonb:=pg_temp.args();c jsonb:=a->'candidates';proposal jsonb;v jsonb;
 idx integer;lost integer;bad integer;
BEGIN
 ASSERT NOT has_function_privilege('static_weekly_control_plane',
   'custodial_coverall.check_regular_week_stage(uuid,uuid,jsonb,jsonb)'::regprocedure,'EXECUTE');
 SELECT min(n)-1 INTO STRICT idx FROM jsonb_array_elements(c) WITH ORDINALITY t(item,n) WHERE item->>'candidateKind'='projection';
 SELECT min(n)-1 INTO STRICT lost FROM jsonb_array_elements(c) WITH ORDINALITY t(item,n) WHERE item->>'candidateKind'='schedule_refresh';
 FOR bad IN 1..5 LOOP
  v:=a->'vector';
  proposal:=CASE bad
   WHEN 1 THEN jsonb_set(c,ARRAY[idx::text,'payload','actorManagerName'],'"Other manager"')
   WHEN 2 THEN jsonb_set(c,ARRAY[idx::text,'payload','envelope','semantic_snapshot','schema'],'"other"')
   WHEN 3 THEN c-lost
   WHEN 4 THEN jsonb_set(c,ARRAY[lost::text,'payload','lunchDocumentIdentity'],to_jsonb(repeat('0',64)))
   ELSE c END;
  IF bad=5 THEN v:=jsonb_set(v,'{weeks,0,versionId}',to_jsonb(fixture_id(2)));END IF;
  BEGIN
   SET LOCAL ROLE static_weekly_control_plane;
   PERFORM public.static_weekly_sch022_stage_staffing_command(fixture_id(930),proposal,a->>'preview',a->>'input',v,fixture_id(1),a->>'witness');
   RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='Altered weekly stage accepted';
  EXCEPTION WHEN raise_exception THEN
   IF SQLERRM IS DISTINCT FROM (CASE WHEN bad IN(1,5) THEN 'Regular staffing manager or publication changed'
     WHEN bad=2 THEN 'Mismatched regular staffing pair' ELSE 'Regular staffing refresh recipients differ' END)
    THEN RAISE;END IF;
  END;
  ASSERT NOT EXISTS(SELECT FROM public.static_weekly_staffing_staged_candidates WHERE operation_id=fixture_id(930));
  ASSERT NOT EXISTS(SELECT FROM public.static_weekly_staffing_command_receipts WHERE operation_id=fixture_id(930) AND event_kind='PREPARED');
  ASSERT (SELECT state FROM public.static_weekly_staffing_commands WHERE operation_id=fixture_id(930))='PREPARING';
 END LOOP;
END $mutations$;
SELECT 'PASS refused five altered database stages without saving a candidate or receipt';

DO $stale$
DECLARE a jsonb:=pg_temp.args(); c jsonb:=a->'candidates'; idx integer; bad jsonb;
BEGIN
 SELECT min(n)-1 INTO STRICT idx FROM jsonb_array_elements(c) WITH ORDINALITY t(item,n) WHERE item->>'candidateKind'='projection';
 bad:=jsonb_set(c,ARRAY[idx::text,'payload','envelope','assignments','0','work_snapshot','locationCodeSnapshot'],
  '"SPLASH_PAD_RESTROOMS"');
 BEGIN
  SET LOCAL ROLE static_weekly_control_plane;
  PERFORM public.static_weekly_sch022_preview_staffing_witness(bad,fixture_id(1));
  RAISE EXCEPTION 'Unbound seasonal location accepted';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM IS DISTINCT FROM 'Splash Pad Restrooms duty requires the exact active custodial group' THEN RAISE;END IF;
 END;
 BEGIN
  SET LOCAL ROLE static_weekly_control_plane;
  PERFORM public.static_weekly_sch022_stage_staffing_command(fixture_id(930),c,a->>'preview',a->>'input',a->'vector',
   fixture_id(1),repeat('0',64));
  RAISE EXCEPTION 'Changed seasonal witness accepted';
 EXCEPTION WHEN SQLSTATE '40001' THEN
  IF SQLERRM IS DISTINCT FROM 'SCH022 staffing catalog changed since manager preview' THEN RAISE;END IF;
 END;
 ASSERT NOT EXISTS(SELECT FROM public.static_weekly_sch022_staffing_witnesses WHERE operation_id=fixture_id(930));
 ASSERT NOT EXISTS(SELECT FROM public.static_weekly_staffing_staged_candidates WHERE operation_id=fixture_id(930));
 ASSERT NOT EXISTS(SELECT FROM public.static_weekly_staffing_command_receipts WHERE operation_id=fixture_id(930) AND event_kind='PREPARED');
 ASSERT (SELECT state FROM public.static_weekly_staffing_commands WHERE operation_id=fixture_id(930))='PREPARING';
END $stale$;
SELECT 'PASS refused changed seasonal witness and unbound Splash Pad work with clean rollback';
