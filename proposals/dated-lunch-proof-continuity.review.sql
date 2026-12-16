-- Audit 98 review proposal, after the exact Audit 91 validator postimages.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $audit98$
DECLARE
  dependency record;
  routine regprocedure;
  reader regprocedure := to_regprocedure('custodial_coverall.require_current_staffing_lunch_proof(uuid,jsonb)');
  definition text;
  changed text;
  fingerprint_test constant text := $old$ if proof.validator_fingerprint is distinct from custodial_coverall.dated_staffing_lunch_fingerprint()
  or proof.projection_json$old$;
  evidence_test constant text := $new$ if proof.validator_fingerprint !~ '^[0-9a-f]{64}$'
  or proof.projection_json$new$;
  end_test constant text := $old$ then raise exception using errcode='55000',message='Exact admitted dated staffing lunch proof is missing or changed';end if;
end $old$;
  revalidate constant text := $new$ then raise exception using errcode='55000',message='Exact admitted dated staffing lunch proof is missing or changed';end if;
 -- A recognized immutable admission still has to pass the installed validator
 -- when its fingerprint is stale. Replay the same inputs as the dated writer.
 fingerprint := custodial_coverall.dated_staffing_lunch_fingerprint();
 if fingerprint is null or fingerprint !~ '^[0-9a-f]{64}$' then
  raise exception using errcode='55000',message='Exact current dated lunch validator fingerprint is unavailable';
 end if;
 if proof.validator_fingerprint is distinct from fingerprint then
  perform custodial_coverall.assert_dated_staffing_lunch(p_projection,proof.document_json,
   projection.projection_envelope,projection.publication_id,projection.week_start);
  if fingerprint is distinct from custodial_coverall.dated_staffing_lunch_fingerprint() then
   raise exception using errcode='55000',message='Dated lunch validator changed during revalidation';
  end if;
 end if;
end $new$;
BEGIN
  FOR dependency IN SELECT * FROM (VALUES
    ('custodial_coverall.require_current_staffing_lunch_proof(uuid,jsonb)','0357da9376f3b7876819db57f58dbfae8e185663de94a41039cab374567bd7cb'),
    ('custodial_coverall.assert_dated_staffing_lunch(uuid,jsonb,jsonb,uuid,date)','215d461be4b6dfee43ab4e42c81bf7101e00f8dd7d7790c3043b2c6ee28711f3'),
    ('public.static_weekly_manual_assert_native_lunch(uuid,jsonb,jsonb,uuid,date)','24ec32cbba38e097b4bdd4a7d7ec0786c5658cef794024a429bbda41accc4473'),
    ('custodial_coverall.materialize_dated_staffing_lunch(uuid,jsonb,uuid)','80bccf89277c167c842d68068d1cc35cbec15eef68a578b3755ff62dfe514ce4'),
    ('custodial_coverall.dated_staffing_lunch_policy(jsonb)','465e190adfc0726915dbfeb4b49bc442ddec5ef395674eea0e582e42fb5d7610'),
    ('custodial_coverall.dated_staffing_capacity(jsonb,jsonb)','a43964a01fab74e0086200f70371e929b2732fbe8c4ca4807db831f0b10def78'),
    ('custodial_coverall.dated_staffing_lunch_fingerprint()','fca1db8988640c7ab2701c40ba27a0c26d94af743b9943fc49eb3b5691d0fb00'),
    ('custodial_coverall.lunch_validator_fingerprint()','0d34dffb4008be8a82988898d35e85c2f7057ad676f6f0673cea231c1f4a8f8a')
  ) AS expected(signature,sha256) LOOP
    routine := to_regprocedure(dependency.signature);
    IF routine IS NULL OR public.static_weekly_digest_text(pg_get_functiondef(routine)) IS DISTINCT FROM dependency.sha256 THEN
      RAISE EXCEPTION 'Audit 98 requires its exact reviewed predecessor for %', dependency.signature;
    END IF;
  END LOOP;

  definition := pg_get_functiondef(reader);
  changed := replace(definition,'proof custodial_coverall.dated_staffing_lunch_proofs%rowtype;',
    'proof custodial_coverall.dated_staffing_lunch_proofs%rowtype;fingerprint text;');
  changed := replace(replace(changed,fingerprint_test,evidence_test),end_test,revalidate);
  IF changed = definition OR strpos(changed, revalidate) = 0 OR strpos(changed, evidence_test) = 0 THEN
    RAISE EXCEPTION 'Audit 98 could not bind the dated lunch reader to its exact continuation';
  END IF;
  EXECUTE changed;
END $audit98$;

COMMIT;
