-- REVIEW ONLY. Source311 predecessor or its exact audited inverse.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $repair$
DECLARE change record; signature regprocedure; original text; patched text;
BEGIN
 FOR change IN SELECT * FROM (VALUES
  ('public.custodial_native_lunch_spoken_body(uuid,text,text,uuid,text)',$old$ -- Dated projections use their admitted companion and full dated validator.
 if projection.projection_envelope->'authority' ? 'datedOperations' then
  perform custodial_coverall.require_current_staffing_lunch_proof(p_projection,doc.document_json);
 else
  perform public.static_weekly_v8_assert_lunch_document(p_projection,doc.document_json);
 end if;$old$,$new$ perform public.static_weekly_v8_assert_lunch_document(p_projection,doc.document_json);$new$,'10f087fa2ec0e550a87385048bbf32bea317de427745d39ffd00c370ba78315a','088f2a4923d156288fe0b37a8444d2b3d282fac7251dc9f52f44ede66944f46d'),
  ('public.custodial_native_lunch_live(uuid,jsonb,timestamptz)',$old$ -- Dated projections use their admitted companion and full dated validator.
 if exists(select 1 from public.weekly_schedule_compiled_projections source
  where source.projection_id=doc.projection_id and source.projection_envelope->'authority' ? 'datedOperations') then
  perform custodial_coverall.require_current_staffing_lunch_proof(doc.projection_id,doc.document_json);
 else
  perform public.static_weekly_v8_assert_lunch_document(doc.projection_id,doc.document_json);
 end if;$old$,$new$ perform public.static_weekly_v8_assert_lunch_document(doc.projection_id,doc.document_json);$new$,'b5dcc40ec89c23a174f813084cc2c7e4d5f45d3e87209533073709c10215b66e','da3acd9c5f3d16be6f1d91879718554a8dd81d534aeecf0813d2f83a1ab0535e')
 ) changes(identity,old_text,new_text,previous_digest,target_digest)
 LOOP
  signature:=change.identity::regprocedure;
  original:=pg_get_functiondef(signature);
  IF encode(sha256(convert_to(original,'UTF8')),'hex') IS DISTINCT FROM change.previous_digest
   OR length(original)-length(replace(original,change.old_text,''))<>length(change.old_text) THEN
   RAISE EXCEPTION 'Exact native dated lunch predecessor differs for %',signature;
  END IF;
  patched:=replace(original,change.old_text,change.new_text);
  IF replace(patched,change.new_text,change.old_text) IS DISTINCT FROM original THEN
   RAISE EXCEPTION 'Native dated lunch inverse differs for %',signature;
  END IF;
  EXECUTE patched;
  IF encode(sha256(convert_to(pg_get_functiondef(signature),'UTF8')),'hex') IS DISTINCT FROM change.target_digest THEN
   RAISE EXCEPTION 'Exact native dated lunch result differs for %',signature;
  END IF;
 END LOOP;
END $repair$;
COMMIT;
