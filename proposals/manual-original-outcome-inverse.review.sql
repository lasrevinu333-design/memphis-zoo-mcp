-- REVIEW ONLY. Execute only against the exact audited catalog predecessor.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $review$
DECLARE
 identity regprocedure:='public.static_weekly_v26_read_original_delivery_outcome(uuid,text,uuid,uuid,uuid,bigint)'::regprocedure;
 before_seam text:=$before$  -- Read the same immutable origin used by the application-receipt writer.
  -- A collision cannot authorize a receipt from either source.
  if exists(select 1 from custodial_coverall.manual_application_intents where intent_id=p_intent) then
   if exists(select 1 from public.static_weekly_recurring_application_intents where intent_id=p_intent) then
    raise exception using errcode='23514',message='original delivery intent origin is ambiguous';end if;
   select i.intent_id,i.device_id,i.credential_id,i.employee_id,i.assignment_epoch,
    i.authority_revision,i.target_digest,i.view_digest into strict intent
    from custodial_coverall.manual_application_intents i where i.intent_id=p_intent;
   select r.receipt_id,r.rendered_digest,r.applied_at,r.received_at into receipt
    from custodial_coverall.manual_application_receipts r where r.intent_id=p_intent;
  else
   select i.intent_id,i.device_id,i.credential_id,i.employee_id,i.assignment_epoch,
    i.authority_revision,i.target_digest,i.view_digest into intent
    from public.static_weekly_recurring_application_intents i where i.intent_id=p_intent;
   if not found then
    raise exception using errcode='42501',message='exact original delivery principal is required';end if;
   select r.receipt_id,r.rendered_digest,r.applied_at,r.received_at into receipt
    from public.static_weekly_recurring_application_receipts r where r.intent_id=p_intent;
  end if;
  expected_render:=intent.view_digest;$before$;
 after_seam text:=$after$  select i.intent_id,i.device_id,i.credential_id,i.employee_id,i.assignment_epoch,
   i.authority_revision,i.target_digest,i.view_digest into intent
   from public.static_weekly_recurring_application_intents i where i.intent_id=p_intent;
  if not found then
   raise exception using errcode='42501',message='exact original delivery principal is required';end if;
  expected_render:=intent.view_digest;
  select r.receipt_id,r.rendered_digest,r.applied_at,r.received_at into receipt
   from public.static_weekly_recurring_application_receipts r where r.intent_id=p_intent;$after$;
 previous text;
 updated text;
 properties jsonb;
 readback jsonb;
BEGIN
 SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT previous,properties
  FROM pg_proc p WHERE p.oid=identity;
 IF encode(sha256(convert_to(previous,'UTF8')),'hex') IS DISTINCT FROM 'a41bf8933e17d68bdad1e114db52ebcabb2282a05d95a66e4a75d88e33bfa105'
  OR length(previous)-length(replace(previous,before_seam,''))<>length(before_seam)
 THEN RAISE EXCEPTION 'Exact original delivery outcome predecessor differs';END IF;
 updated:=replace(previous,before_seam,after_seam);
 IF replace(updated,after_seam,before_seam) IS DISTINCT FROM previous
 THEN RAISE EXCEPTION 'Original delivery outcome inverse differs';END IF;
 EXECUTE updated;
 SELECT to_jsonb(p)-'prosrc' INTO STRICT readback FROM pg_proc p WHERE p.oid=identity;
 IF encode(sha256(convert_to(pg_get_functiondef(identity),'UTF8')),'hex') IS DISTINCT FROM '923c38bdb4e80d83ab312ac40d8c033c84aeaaf86bb4c9973eb43e6fef6d02a3'
  OR readback IS DISTINCT FROM properties
 THEN RAISE EXCEPTION 'Original delivery outcome readback differs';END IF;
END $review$;
COMMIT;
