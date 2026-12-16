-- Audit 102, after the exact owner95 single-read proposal.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $audit102$
DECLARE
  target constant regprocedure := 'public.static_weekly_manual_lunch_current_basis(uuid,text,text,date)'::regprocedure;
  replacement constant text := $audit102_definition$CREATE OR REPLACE FUNCTION public.static_weekly_manual_lunch_current_basis(p_source uuid, p_source_document text, p_notification_key text, p_service_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
 authority record;origin public.weekly_schedule_compiled_projections%rowtype;
 current_projection public.weekly_schedule_compiled_projections%rowtype;
 prior_projection public.weekly_schedule_compiled_projections%rowtype;
 original_doc public.weekly_schedule_lunch_documents%rowtype;
 current_doc public.weekly_schedule_lunch_documents%rowtype;
 prior_doc public.weekly_schedule_lunch_documents%rowtype;
 original_intent jsonb;intent jsonb;original_loan jsonb;loan jsonb;retention jsonb;
 origin_responsibilities jsonb;origin_notifications jsonb;origin_availability jsonb;
 actual jsonb;matches integer;visited uuid[]:='{}';hop integer:=0;
 current_id uuid;current_identity text;
BEGIN
 IF p_source IS NULL OR p_service_date IS NULL OR NOT isfinite(p_service_date)
  OR coalesce(p_source_document,'') !~ '^[0-9a-f]{64}$'
  OR coalesce(p_notification_key,'') !~ '^[0-9a-f]{64}$' THEN RETURN NULL;END IF;
 SELECT * INTO authority FROM public.static_weekly_v6_schedule_authority_state(p_service_date);
 IF authority.governed IS NOT TRUE OR authority.projection_status IS DISTINCT FROM 'current'
  OR authority.projection_id IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO origin FROM public.weekly_schedule_compiled_projections WHERE projection_id=p_source;
 SELECT * INTO original_doc FROM public.weekly_schedule_lunch_documents WHERE projection_id=p_source;
 SELECT * INTO current_projection FROM public.weekly_schedule_compiled_projections WHERE projection_id=authority.projection_id;
 SELECT * INTO current_doc FROM public.weekly_schedule_lunch_documents WHERE projection_id=authority.projection_id;
 IF origin.projection_id IS NULL OR original_doc.projection_id IS NULL
  OR current_projection.projection_id IS NULL OR current_doc.projection_id IS NULL
  OR original_doc.document_identity IS DISTINCT FROM p_source_document
  OR origin.publication_id IS DISTINCT FROM authority.publication_id
  OR origin.version_id IS DISTINCT FROM authority.version_id
  OR origin.week_start IS DISTINCT FROM current_projection.week_start
  OR origin.week_end IS DISTINCT FROM current_projection.week_end
  OR p_service_date NOT BETWEEN origin.week_start AND origin.week_end THEN RETURN NULL;END IF;
 PERFORM custodial_coverall.require_current_staffing_lunch_proof(origin.projection_id,original_doc.document_json);
 SELECT count(*) INTO matches FROM jsonb_array_elements(original_doc.document_json->'notification_intents') n
  WHERE n->>'notification_key'=p_notification_key AND n->>'service_date'=p_service_date::text;
 IF matches<>1 THEN RETURN NULL;END IF;
 SELECT n INTO original_intent FROM jsonb_array_elements(original_doc.document_json->'notification_intents') n
  WHERE n->>'notification_key'=p_notification_key AND n->>'service_date'=p_service_date::text;
 SELECT count(*) INTO matches FROM jsonb_array_elements(original_doc.document_json->'loans') l
  WHERE l->>'loan_id'=original_intent->>'loan_id' AND l->>'service_date'=p_service_date::text AND l->>'status'='PLANNED';
 IF matches<>1 THEN RETURN NULL;END IF;
 SELECT l INTO original_loan FROM jsonb_array_elements(original_doc.document_json->'loans') l
  WHERE l->>'loan_id'=original_intent->>'loan_id' AND l->>'service_date'=p_service_date::text AND l->>'status'='PLANNED';
 current_id:=current_projection.projection_id;current_identity:=current_doc.document_identity;
 LOOP
  -- Fail closed after 128 immutable links or a cycle; never repair/reset a job.
  hop:=hop+1;
  IF hop>128 OR current_projection.projection_id=ANY(visited)
   OR current_projection.publication_id IS DISTINCT FROM origin.publication_id
   OR current_projection.version_id IS DISTINCT FROM origin.version_id
   OR current_projection.week_start IS DISTINCT FROM origin.week_start
   OR current_projection.week_end IS DISTINCT FROM origin.week_end
   OR current_doc.projection_id IS DISTINCT FROM current_projection.projection_id
   OR current_doc.document_identity IS DISTINCT FROM current_doc.document_json->>'document_identity'
   THEN RETURN NULL;END IF;
  visited:=array_append(visited,current_projection.projection_id);
  -- The origin was validated above in this same stable read. Check
  -- every different link, even when the lunch identity is retained.
  IF current_projection.projection_id IS DISTINCT FROM origin.projection_id
   OR current_doc.document_identity IS DISTINCT FROM original_doc.document_identity
   OR current_doc.document_json IS DISTINCT FROM original_doc.document_json THEN
   PERFORM custodial_coverall.require_current_staffing_lunch_proof(current_projection.projection_id,current_doc.document_json);
  END IF;
  SELECT count(*) INTO matches FROM jsonb_array_elements(current_doc.document_json->'notification_intents') n
   WHERE n->>'notification_key'=p_notification_key AND n->>'service_date'=p_service_date::text;
  IF matches<>1 THEN RETURN NULL;END IF;
  SELECT n INTO intent FROM jsonb_array_elements(current_doc.document_json->'notification_intents') n
   WHERE n->>'notification_key'=p_notification_key AND n->>'service_date'=p_service_date::text;
  IF intent IS DISTINCT FROM original_intent THEN RETURN NULL;END IF;
  SELECT count(*) INTO matches FROM jsonb_array_elements(current_doc.document_json->'loans') l
   WHERE l->>'loan_id'=intent->>'loan_id' AND l->>'service_date'=p_service_date::text AND l->>'status'='PLANNED';
  IF matches<>1 THEN RETURN NULL;END IF;
  SELECT l INTO loan FROM jsonb_array_elements(current_doc.document_json->'loans') l
   WHERE l->>'loan_id'=intent->>'loan_id' AND l->>'service_date'=p_service_date::text AND l->>'status'='PLANNED';
  IF loan-'total_distance_minutes' IS DISTINCT FROM original_loan-'total_distance_minutes' THEN RETURN NULL;END IF;
  -- Fix the origin side once within this stable read. Each link still
  -- supplies its own values and passes every proof and comparison.
  IF hop=1 THEN
   SELECT coalesce(jsonb_agg(r-'proximity_evidence' ORDER BY (r-'proximity_evidence')::text),'[]') INTO origin_responsibilities
    FROM jsonb_array_elements(original_doc.document_json->'responsibilities') r WHERE r->'loan_id'=original_loan->'loan_id';
  END IF;
  SELECT coalesce(jsonb_agg(r-'proximity_evidence' ORDER BY (r-'proximity_evidence')::text),'[]') INTO actual
   FROM jsonb_array_elements(current_doc.document_json->'responsibilities') r WHERE r->'loan_id'=loan->'loan_id';
  IF origin_responsibilities='[]'::jsonb OR actual IS DISTINCT FROM origin_responsibilities THEN RETURN NULL;END IF;
  IF hop=1 THEN
   SELECT coalesce(jsonb_agg(n ORDER BY n::text),'[]') INTO origin_notifications
    FROM jsonb_array_elements(original_doc.document_json->'notification_intents') n WHERE n->'loan_id'=original_loan->'loan_id';
  END IF;
  SELECT coalesce(jsonb_agg(n ORDER BY n::text),'[]') INTO actual
   FROM jsonb_array_elements(current_doc.document_json->'notification_intents') n WHERE n->'loan_id'=loan->'loan_id';
  IF actual IS DISTINCT FROM origin_notifications THEN RETURN NULL;END IF;
  -- Original spoken owner/principal and original shift-end validity remain exact.
  IF hop=1 THEN
   SELECT coalesce(jsonb_agg(a-ARRAY['incumbentSlotId','incumbentSlotLabel'] ORDER BY (a-ARRAY['incumbentSlotId','incumbentSlotLabel'])::text),'[]') INTO origin_availability
    FROM jsonb_array_elements(origin.projection_envelope#>'{authority,projectionAvailability}') a
    WHERE a->>'serviceDate'=p_service_date::text
     AND (a->>'slotId'=original_loan->>'normal_owner_slot_id' OR original_loan->'helper_slot_ids' ? (a->>'slotId'));
  END IF;
  SELECT coalesce(jsonb_agg(a-ARRAY['incumbentSlotId','incumbentSlotLabel'] ORDER BY (a-ARRAY['incumbentSlotId','incumbentSlotLabel'])::text),'[]') INTO actual
   FROM jsonb_array_elements(current_projection.projection_envelope#>'{authority,projectionAvailability}') a
   WHERE a->>'serviceDate'=p_service_date::text
    AND (a->>'slotId'=loan->>'normal_owner_slot_id' OR loan->'helper_slot_ids' ? (a->>'slotId'));
  IF origin_availability='[]'::jsonb OR actual IS DISTINCT FROM origin_availability THEN RETURN NULL;END IF;
  IF current_projection.projection_id=p_source THEN
   IF current_doc.document_identity IS DISTINCT FROM p_source_document THEN RETURN NULL;END IF;
   RETURN jsonb_build_object('source_projection_id',p_source,'source_document_identity',p_source_document,
    'current_projection_id',current_id,'current_document_identity',current_identity,'notification_key',p_notification_key);
  END IF;
  IF current_projection.projection_envelope#>>'{authority,schema}' IS DISTINCT FROM 'custodial.approved-manual-period-projection-authority.v1'
   OR current_projection.projection_envelope->'adapter' IS DISTINCT FROM
    '{"schema":"custodial.approved-manual-period-database-adapter.v1","version":"approved-manual-period-v1"}'::jsonb
   THEN RETURN NULL;END IF;
  retention:=current_projection.projection_envelope#>'{authority,lunchIdentityRetention}';
  IF retention IS NULL THEN RETURN NULL;END IF;
  PERFORM public.static_weekly_assert_exact_object(retention,
   ARRAY['schema','priorProjectionId','priorDocumentIdentity','loans','requiresSqlOwnerCurrentnessCheck'],
   ARRAY['schema','priorProjectionId','priorDocumentIdentity','loans','requiresSqlOwnerCurrentnessCheck'],'notification immutable lunch lineage');
  IF retention->>'schema' IS DISTINCT FROM 'custodial.approved-manual-lunch-identity-retention.v1'
   OR retention->'requiresSqlOwnerCurrentnessCheck' IS DISTINCT FROM 'true'::jsonb
   OR jsonb_typeof(retention->'loans') IS DISTINCT FROM 'array'
   OR coalesce(retention->>'priorDocumentIdentity','') !~ '^[0-9a-f]{64}$'
   OR (SELECT count(*) FROM jsonb_array_elements(retention->'loans') r
    WHERE r=jsonb_build_object('serviceDate',p_service_date::text,'normalOwnerSlotId',loan->'normal_owner_slot_id','loanId',loan->'loan_id'))<>1
   THEN RETURN NULL;END IF;
  SELECT * INTO prior_projection FROM public.weekly_schedule_compiled_projections WHERE projection_id=(retention->>'priorProjectionId')::uuid;
  SELECT * INTO prior_doc FROM public.weekly_schedule_lunch_documents WHERE projection_id=prior_projection.projection_id;
  IF prior_projection.projection_id IS NULL OR prior_doc.projection_id IS NULL
   OR prior_doc.document_identity IS DISTINCT FROM retention->>'priorDocumentIdentity' THEN RETURN NULL;END IF;
  current_projection:=prior_projection;current_doc:=prior_doc;
 END LOOP;
EXCEPTION WHEN data_exception OR check_violation OR cardinality_violation THEN RETURN NULL;
END $function$
$audit102_definition$;
BEGIN
  IF public.static_weekly_digest_text(pg_get_functiondef(target)) IS DISTINCT FROM 'be5eb787ed13cb2f54f8d4245ef5e1525fef5356b93fc83e6d0ee12aa28304d3'
    OR public.static_weekly_digest_text(replacement) IS DISTINCT FROM '8e9e3220ddf790d13702d7d8fe1d4196d69cd92506cb27f39e5dd950425f3b26' THEN
    RAISE EXCEPTION 'Audit 102 requires its exact retained lunch reader predecessor' USING ERRCODE='55000';
  END IF;
  EXECUTE replacement;
  IF pg_get_functiondef(target) IS DISTINCT FROM replacement THEN
    RAISE EXCEPTION 'Audit 102 retained lunch reader readback differs' USING ERRCODE='55000';
  END IF;
END $audit102$;
COMMIT;
