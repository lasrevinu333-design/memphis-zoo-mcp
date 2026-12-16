-- Local proposal for the dated lunch notification reader. No cross-call caching.
begin;
set local lock_timeout='5s';
do $review$
declare
 target regprocedure:='public.static_weekly_manual_lunch_current_basis(uuid,text,text,date)'::regprocedure;
 original text:=pg_get_functiondef(target);
 updated text;
begin
 if public.static_weekly_digest_text(original) is distinct from 'be5eb787ed13cb2f54f8d4245ef5e1525fef5356b93fc83e6d0ee12aa28304d3' then
  raise exception 'Unexpected lunch notification reader' using errcode='55000';
 end if;
 updated:=replace(original,$pre$  -- The origin was validated above in this same stable read. Check
  -- every different link, even when the lunch identity is retained.
  IF current_projection.projection_id IS DISTINCT FROM origin.projection_id
   OR current_doc.document_identity IS DISTINCT FROM original_doc.document_identity
   OR current_doc.document_json IS DISTINCT FROM original_doc.document_json THEN
   PERFORM custodial_coverall.require_current_staffing_lunch_proof(current_projection.projection_id,current_doc.document_json);
  END IF;$pre$,$post$  PERFORM custodial_coverall.require_current_staffing_lunch_proof(current_projection.projection_id,current_doc.document_json);$post$);
 if updated=original or public.static_weekly_digest_text(updated) is distinct from '98264c4a452f2debffa26e8a7c6ad83ac92256be16e8361ae7c42fc5e3a1c58e' then
  raise exception 'Unexpected replacement in lunch notification reader' using errcode='55000';
 end if;
 execute updated;
 if pg_get_functiondef(target) is distinct from updated then
  raise exception 'Lunch reader readback differs' using errcode='55000';
 end if;
end $review$;
commit;
