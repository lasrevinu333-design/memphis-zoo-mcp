-- Review only, for the first coordinated installation of the regular week.
-- Review, publication and receipt recovery use the same scheduling permission
-- as continuing that week. Personnel administration retains its own controls.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,public;
DO $schedule$
DECLARE
 item record;fn regprocedure;orig text;amended text;meta jsonb;
 needle constant text:=$old$public.custodial_action_actor_v1(p_manager,p_credential,p_device,p_access,'write')$old$;
 replacement constant text:=$new$public.custodial_action_actor_v1(p_manager,p_credential,p_device,p_access,'regenerate_routes')$new$;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 IF NOT custodial_coverall.regular_week_writer_ready()
 OR EXISTS(SELECT FROM custodial_coverall.regular_week_native_admissions)
 OR EXISTS(SELECT FROM custodial_coverall.regular_week_confirmations)
 THEN RAISE EXCEPTION 'Expected the unused regular week writer';END IF;
 FOR item IN SELECT * FROM (VALUES
  ('public.static_weekly_read_regular_week_outcome(uuid,text,uuid,text,text)',1,
   '658a84a35b159ef3dfc4f491ef90e3dbf44da107f4bab4719e6f0e743e9dd124',
   '4999e1721174fbce557c47f52f1d7f5d5e6e8d6bc1f35b4d16f86696975b9e57'),
  ('public.static_weekly_publish_regular_week(uuid,text,jsonb,uuid,text,text,jsonb)',2,
   '8ea5eaca29e04d263695b73a8de7844291e236cd89923a6f3ab2e97b00ee53db',
   '5684e57b80388de43a5aaceb93a94651e898034587fa7727cbd99b4dba8928ef'),
  ('custodial_coverall.publish_regular_week_native(uuid,text,jsonb,jsonb,bigint,uuid,text,text)',1,
   '95fb79b05af5a9abf5bed729e5d932282a9b5cfba829f9d6c6f9720d2efbe2fd',
   '8093904e5c534f48e546d374f5bdad0d5f4fd29d4b265bd6c1f556d3465dac02')
 ) v(sig,calls,prior_hash,new_hash) LOOP
  fn:=item.sig::regprocedure;
  SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT orig,meta FROM pg_proc p
   WHERE p.oid=fn AND p.proowner=current_user::regrole AND p.prosecdef AND p.prorettype='jsonb'::regtype
    AND p.proconfig=ARRAY['search_path=pg_catalog, public'] AND public.static_weekly_digest_text(p.prosrc)=item.prior_hash;
  IF length(orig)-length(replace(orig,needle,''))<>item.calls*length(needle)
  THEN RAISE EXCEPTION 'Unexpected scheduling checks in %',fn;END IF;
  amended:=replace(orig,needle,replacement);
  IF replace(amended,replacement,needle)<>orig THEN RAISE EXCEPTION 'Unexpected changes in %',fn;END IF;
  EXECUTE amended;
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=fn AND (to_jsonb(p)-'prosrc')=meta
   AND public.static_weekly_digest_text(p.prosrc)=item.new_hash)
  THEN RAISE EXCEPTION 'Unexpected function definition or permissions in %',fn;END IF;
 END LOOP;
END $schedule$;
COMMIT;
