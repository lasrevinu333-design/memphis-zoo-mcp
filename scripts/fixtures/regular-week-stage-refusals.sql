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
   PERFORM public.static_weekly_v10_stage_staffing_command(fixture_id(930),proposal,a->>'preview',a->>'input',v,fixture_id(1));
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
