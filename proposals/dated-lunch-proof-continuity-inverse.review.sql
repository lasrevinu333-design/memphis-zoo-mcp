-- Audit 98 review inverse. Restores the exact Audit 91-era reader.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $audit98_inverse$
BEGIN
 IF public.static_weekly_digest_text(pg_get_functiondef(
   to_regprocedure('custodial_coverall.require_current_staffing_lunch_proof(uuid,jsonb)')))
  IS DISTINCT FROM '05fcf426c1ecfdc83c67d54d00a8740c6f076599070f7cf63854f0878d861312' THEN
  RAISE EXCEPTION 'Audit 98 inverse requires the exact reviewed reader postimage';
 END IF;
END $audit98_inverse$;

create or replace function custodial_coverall.require_current_staffing_lunch_proof(p_projection uuid,p_document jsonb)
returns void language plpgsql stable set search_path=pg_catalog,public as $fn$
declare projection public.weekly_schedule_compiled_projections%rowtype;proof custodial_coverall.dated_staffing_lunch_proofs%rowtype;
begin
 select * into strict projection from public.weekly_schedule_compiled_projections where projection_id=p_projection;
 if not (projection.projection_envelope->'authority' ? 'datedOperations') then
  perform custodial_coverall.require_lunch_admission_proof(p_projection,p_document);
  return;
 end if;
 select * into strict proof from custodial_coverall.dated_staffing_lunch_proofs where projection_id=p_projection;
 if proof.validator_fingerprint is distinct from custodial_coverall.dated_staffing_lunch_fingerprint()
  or proof.projection_json is distinct from to_jsonb(projection) or proof.document_json is distinct from p_document
  or proof.document_identity is distinct from p_document->>'document_identity'
  or not exists(select 1 from public.weekly_schedule_lunch_documents l
   where l.projection_id=p_projection and l.document_identity=proof.document_identity and l.document_json=p_document)
 then raise exception using errcode='55000',message='Exact admitted dated staffing lunch proof is missing or changed';end if;
end $fn$;

COMMIT;
