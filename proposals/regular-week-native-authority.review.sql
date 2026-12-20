-- Separate, uninstalled successor. No grant of publication through this file.
-- Apply only with approved preflight, inventory and recovery coverage for all
-- new definitions. The final confirmation is mandatory even on early commit.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE TABLE custodial_coverall.regular_week_native_admissions(
 publication_id uuid PRIMARY KEY REFERENCES custodial_coverall.regular_week_confirmations(publication_id)
   DEFERRABLE INITIALLY DEFERRED,
 version_id uuid NOT NULL UNIQUE REFERENCES public.weekly_schedule_versions(version_id) DEFERRABLE INITIALLY DEFERRED,
 source_id uuid NOT NULL UNIQUE REFERENCES public.static_weekly_authority_source_documents(source_id),
 manager_id uuid NOT NULL REFERENCES public.ops_manager_managers(manager_id),
 owner_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
 source_digest text NOT NULL CHECK(source_digest~'^[a-f0-9]{64}$'),
 document_digest text NOT NULL CHECK(document_digest~'^[a-f0-9]{64}$'),
 body jsonb NOT NULL,body_digest text NOT NULL CHECK(body_digest=public.static_weekly_digest_jsonb(body)),
 CHECK(body->>'schema'='custodial.regular-week-publication.v1')
);
CREATE TABLE custodial_coverall.regular_week_native_frames(
 publication_id uuid NOT NULL REFERENCES custodial_coverall.regular_week_native_admissions(publication_id),
 frame_start date NOT NULL CHECK(isfinite(frame_start)),envelope_digest text NOT NULL CHECK(envelope_digest~'^[a-f0-9]{64}$'),
 lunch_digest text NOT NULL CHECK(lunch_digest~'^[a-f0-9]{64}$'),PRIMARY KEY(publication_id,frame_start));
DO $private$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['regular_week_native_admissions','regular_week_native_frames'] LOOP
  EXECUTE format('ALTER TABLE custodial_coverall.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON custodial_coverall.%I FROM PUBLIC,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader',t);
  EXECUTE format('CREATE TRIGGER regular_week_native_immutable BEFORE UPDATE OR DELETE ON custodial_coverall.%I FOR EACH ROW EXECUTE FUNCTION public.static_weekly_reject_update_delete()',t);
  EXECUTE format('CREATE TRIGGER custodial_disaster_restore_mutation_fence BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON custodial_coverall.%I FOR EACH STATEMENT EXECUTE FUNCTION custodial_dr.guard_application_mutation()',t);
  EXECUTE format('ALTER TABLE custodial_coverall.%I ENABLE ALWAYS TRIGGER regular_week_native_immutable',t);
  EXECUTE format('ALTER TABLE custodial_coverall.%I ENABLE ALWAYS TRIGGER custodial_disaster_restore_mutation_fence',t);
 END LOOP;
END $private$;

-- These are the original manual service-date helpers with a single typed
-- branch. Existing sealed manifests and historical Mondays remain intact.
DO $windows$
DECLARE original text;changed text;needle text;replacement text;f regprocedure;
BEGIN
 f:='public.static_weekly_source_window_start(jsonb,date)'::regprocedure;
 SELECT pg_get_functiondef(f) INTO original;
 IF (SELECT public.static_weekly_digest_text(prosrc) FROM pg_proc WHERE oid=f)<>'b2666e9be04e3b373ed9a1cf41d3e7ea4b7f5b24f7985c9f3ab28307f12d8596' THEN RAISE EXCEPTION 'Manual source window predecessor changed';END IF;
 needle:=$old$if version#>>'{manualGroupRatingAuthority,manifestSha256}'=$old$;
 replacement:=$new$if version#>>'{regularWeekRevision,schema}'='custodial.regular-week-revision.v1' or version#>>'{manualGroupRatingAuthority,manifestSha256}'=$new$;
 changed:=replace(original,needle,replacement);
 IF original=changed OR replace(changed,replacement,needle)<>original THEN RAISE EXCEPTION 'Cannot preserve source date logic';END IF;
 EXECUTE changed;
 f:='public.static_weekly_projection_window_start(date)'::regprocedure;
 SELECT pg_get_functiondef(f) INTO original;
 IF (SELECT public.static_weekly_digest_text(prosrc) FROM pg_proc WHERE oid=f)<>'46b731fe429bb6b04ab3d1b3646c23b72d695a0e73794a45bba21ff9db2444c0' THEN RAISE EXCEPTION 'Manual projection window predecessor changed';END IF;
 needle:=$old$if manifest='fe02bbdebc736d95360b55cc7dfe5b73c5a9eaa76f364f1c0f4420a0afb9950f' then$old$;
 replacement:=$new$if manifest='fe02bbdebc736d95360b55cc7dfe5b73c5a9eaa76f364f1c0f4420a0afb9950f'
  or exists(select from custodial_coverall.regular_week_native_admissions admission
    join public.weekly_schedule_versions v on v.version_id=admission.version_id and v.authority_source_id=admission.source_id
    where v.version_id=public.static_weekly_effective_version(p_date)) then$new$;
 changed:=replace(original,needle,replacement);
 IF original=changed OR replace(changed,replacement,needle)<>original THEN RAISE EXCEPTION 'Cannot preserve dated projection logic';END IF;
 EXECUTE changed;
END $windows$;
COMMIT;
