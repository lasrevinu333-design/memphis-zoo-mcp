"""Networkless PG17 contract for the original regular pattern. Synthetic receipts only."""
import json,re

def repeat_writer(block):
 # Apply all lifetime/receipt repairs to the original function, exactly once.
 # Validate the resulting complete PG definition against the sealed repair.
 sql=block('20261031125902',4245,4312)
 patches=json.loads(block('20261031225210',2174,2247).split('$changes$')[1])
 [item]=[p for p in patches if p['name']=='static_weekly_materialize_manual_repeat']
 assert item['beforeSha256']=='27adb55afccf85093df87036e44097efa69e3d9d6c5aa953a89b688f7ba5f4cd'
 assert item['afterSha256']=='eaa30f710b32b9daf94b5f1150d7ce418a36d2b64d785c11221b1047eff00bb0'
 assert len(item['replacements'])==3
 for edit in item['replacements']:
  old,new=edit['old'],edit['new']
  assert sql.count(old)==1 and new not in sql
  sql=sql.replace(old,new)
 return sql

def definitions(block):
 original='20261031125902'
 dated='20261216043848'
 start=block(original,4449,4494)
 patches=block(dated,583,594)
 edits=re.findall(r'\$before\$(.*?)\$before\$,\s*\$after\$(.*?)\$after\$',patches,re.S)
 assert len(edits)==2
 for old,new in edits:
  assert start.count(old)==1
  start=start.replace(old,new)
 return '\n'.join([
  block('202608102000',330,339),block(original,4050,4056),
  block(original,4377,4399),repeat_writer(block),block('202608102200',73,81),
  block('202608102200',104,117),block(dated,32,173),start,
  """DO $verify$
  BEGIN
   ASSERT public.static_weekly_digest_text(pg_get_functiondef('public.static_weekly_materialize_manual_repeat(jsonb,text,uuid,text,text)'::regprocedure))
    ='eaa30f710b32b9daf94b5f1150d7ce418a36d2b64d785c11221b1047eff00bb0';
   ASSERT public.static_weekly_digest_text(pg_get_functiondef('public.static_weekly_begin_manual_recurring(jsonb,uuid,text,text)'::regprocedure))
    ='f0bcd643d41b159890cbe6209a879c1e4925d374d7c5e38bf88002c53da1a493';
   ASSERT public.static_weekly_digest_text(pg_get_functiondef('custodial_coverall.dated_staffing_permission(jsonb)'::regprocedure))
    ='63d3e3d550f8f4122e376f2d7552f9068fac75eb8e1077ed310a3c3f06977fc6';
  END $verify$;""",
  """REVOKE ALL ON FUNCTION public.static_weekly_begin_manual_recurring(jsonb,uuid,text,text),
 public.static_weekly_materialize_manual_repeat(jsonb,text,uuid,text,text) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION public.static_weekly_begin_manual_recurring(jsonb,uuid,text,text),
 public.static_weekly_materialize_manual_repeat(jsonb,text,uuid,text,text) TO static_weekly_control_plane;
 REVOKE ALL ON FUNCTION custodial_coverall.dated_staffing_permission(jsonb) FROM PUBLIC;"""])

test="""BEGIN;
DO $fixture$
DECLARE m uuid:=gen_random_uuid();cred uuid:=gen_random_uuid();op uuid:=gen_random_uuid();pub uuid:=gen_random_uuid();
 dev text:='synthetic-week'; d date:='2027-02-01';document jsonb;reference jsonb;
 result jsonb;original jsonb;digest text;command jsonb;capability text;
BEGIN
 INSERT INTO public.ops_manager_managers(manager_id,display_name,roles)
 VALUES(m,'Synthetic scheduling manager',ARRAY['CUSTODIAL_MANAGER']);
 INSERT INTO public.ops_manager_trusted_devices(credential_id,manager_id,device_id,device_label,token_hash,expires_at)
 VALUES(cred,m,dev,'Fixture','Synthetic',now()+interval '1 day');
 document:=jsonb_build_object('schema','custodial.approved-manual-recurring-request.v1',
  'kind','RECURRING_MANUAL_MATERIALIZATION','operationId',op,'managerId',m,'publicationId',pub,'serviceDate',d,
  'expectedRevision',41,'idempotencyKey','repeat-fixture');
 reference:=jsonb_build_object('schema','custodial.approved-manual-recurring-reference.v1','managerId',m,
  'requestId',op,'sourceId',gen_random_uuid(),'publicationId',pub,'versionId',gen_random_uuid(),'origin',d-7,
  'frameStart',d,'frameEnd',d+6,'expectedRevision',41,'generation',3,'baselineSnapshotDigest',repeat('a',64),
  'catalogEntryDigest',repeat('b',64),'sourceProjectionIdentity',repeat('c',64),'sourceLunchIdentity',repeat('d',64),
  'employmentRevisionVector','[]'::jsonb,'exceptionSetDigest',repeat('e',64));
 original:=jsonb_build_object('fixture',true,'managerId',m,'operationId',op,'publicationId',pub);
 digest:=public.static_weekly_digest_jsonb(reference);
 INSERT INTO custodial_coverall.recurring_materialization_operations VALUES(
  op,m,'repeat-fixture',document,pg_current_xact_id(),pg_backend_pid(),cred,dev,'read_only',
  (reference->>'sourceId')::uuid,pub,(reference->>'versionId')::uuid,d,41,NULL,reference,repeat('a',64),repeat('b',64),3);
 INSERT INTO custodial_coverall.recurring_materialization_receipts VALUES(op,original);
 INSERT INTO public.static_weekly_manual_repeat_confirmations VALUES(m,op,reference,original);
 SET ROLE static_weekly_control_plane;
 result:=public.static_weekly_begin_manual_recurring(document,cred,dev,'read_only');
 ASSERT result->>'state'='ORIGINAL_RECEIPT' AND result->'receipt'=original;
 ASSERT public.static_weekly_materialize_manual_repeat(reference,digest,cred,dev,'read_only')=original;
 BEGIN
  PERFORM public.static_weekly_begin_manual_recurring(document||jsonb_build_object('expectedRevision',42),cred,dev,'read_only');
  RAISE EXCEPTION 'Changed request accepted';
 EXCEPTION WHEN unique_violation THEN NULL;END;
 BEGIN
  PERFORM public.static_weekly_begin_manual_recurring(document||jsonb_build_object('idempotencyKey','new-week',
   'operationId',gen_random_uuid(),'expectedRevision',9007199254740991),cred,dev,'read_only');
  RAISE EXCEPTION 'Stale schedule accepted';
 EXCEPTION WHEN serialization_failure THEN NULL;END;
 command:=jsonb_build_object('action','reassign','projectionId',gen_random_uuid(),'targetSlotId',gen_random_uuid(),
  'serviceDate',d,'links',jsonb_build_array(jsonb_build_object('workId','fixture','ownerSlotId',gen_random_uuid(),
   'window',jsonb_build_object('start','07:00','end','08:00'))));
 BEGIN
  PERFORM public.static_weekly_begin_manual_recurring(document||jsonb_build_object(
   'datedCommand',command,'reviewDigest',NULL,'operationId',gen_random_uuid(),'idempotencyKey','reassign'),cred,dev,'read_only');
  RAISE EXCEPTION 'Scheduling authority allowed an owner-only dated reassignment';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 RESET ROLE;
 -- Only an absent command means carry forward. An explicit JSON null is invalid.
 FOR command,capability IN SELECT * FROM (VALUES
  (NULL::jsonb,'regenerate_routes'),('null'::jsonb,'write'),('{}'::jsonb,'write'),
  ('{"action":"reassign"}'::jsonb,'write'),('{"action":"reverse","originalAction":"reassign"}'::jsonb,'write'),
  ('{"action":"add_coverall"}'::jsonb,'manage_coverall'),
  ('{"action":"reverse","originalAction":"add_coverall"}'::jsonb,'manage_coverall')
 ) AS cases(body,required) LOOP
  ASSERT custodial_coverall.dated_staffing_permission(command)=capability;
  BEGIN
   PERFORM public.custodial_action_actor_v1(m,cred,dev,'read_only',capability);
   ASSERT capability<>'write';
  EXCEPTION WHEN insufficient_privilege THEN ASSERT capability='write';END;
 END LOOP;
 UPDATE public.ops_manager_managers SET active=false WHERE manager_id=m;
 SET ROLE static_weekly_control_plane;
 BEGIN
  PERFORM public.static_weekly_begin_manual_recurring(document,cred,dev,'read_only');
  RAISE EXCEPTION 'Inactive manager accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN
  PERFORM public.static_weekly_materialize_manual_repeat(reference,digest,cred,dev,'read_only');
  RAISE EXCEPTION 'Inactive manager received a repeat';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 RESET ROLE;
 ASSERT (SELECT count(*) FROM custodial_coverall.recurring_materialization_operations)=1;
END $fixture$;
SELECT 'PASS original week scheduling permission, two original receipts, dated actions, stale revision and inactive manager';
ROLLBACK;"""
