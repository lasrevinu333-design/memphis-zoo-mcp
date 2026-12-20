-- Noninstalled first-release review. Keep the original seven-person pattern
-- on the same scheduling permission as the Manager-edited pattern.
-- A missing datedCommand reads as SQL NULL when reusing accepted staffing.
-- Explicit commands, including reversals, retain their existing permissions.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,public;
DO $repeat$
DECLARE
 item record;fn regprocedure;orig text;amended text;meta jsonb;needle text;replacement text;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 FOR item IN SELECT * FROM (VALUES
  ('public.static_weekly_begin_manual_recurring(jsonb,uuid,text,text)',true,
   '0165330aafdfd715b1870779b5e824bb9627dda3feded1a8879d7bbdf05f5b4b',
   '2ac3bea65b19f127dd975648541600cd0322a0d38f1a1e41d53d2622fc0eb565'),
  ('public.static_weekly_materialize_manual_repeat(jsonb,text,uuid,text,text)',true,
   '75706a385e10910e91b309fd7b273b516f0d2d4f91c72d335e0cc49ef134ee84',
   'b38354cd109adb8c1d79838fc642305a35e65f9ea6fe665e74021bd4a91b4afa'),
  ('custodial_coverall.dated_staffing_permission(jsonb)',false,
   'e61345986c9b7274fddb6f2c73b37c665588513ec288d3abec31f2ae46a99025',
   '93dd4d53b6bec38f786a9f840d89d847b757d79915f921c2cf43605faf2ad95e')
 ) v(sig,is_writer,prior_hash,new_hash) LOOP
  fn:=item.sig::regprocedure;
  SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO orig,meta FROM pg_proc p
   WHERE p.oid=fn AND p.proowner=current_user::regrole AND p.prosecdef=item.is_writer
    AND p.prorettype=CASE WHEN item.is_writer THEN 'jsonb'::regtype ELSE 'text'::regtype END
    AND public.static_weekly_digest_text(p.prosrc)=item.prior_hash;
  IF NOT FOUND THEN RAISE EXCEPTION 'Expected approved repeat predecessor for %',fn;END IF;
  IF item.is_writer THEN
   needle:=$old$public.custodial_action_actor_v1(manager,p_credential,p_device,p_access,'write')$old$;
   replacement:=$new$public.custodial_action_actor_v1(manager,p_credential,p_device,p_access,'regenerate_routes')$new$;
  ELSE
   needle:=$old$select case when (case when p_command->>'action'='reverse'$old$;
   replacement:=$new$select case when p_command is null then 'regenerate_routes'
  when (case when p_command->>'action'='reverse'$new$;
  END IF;
  IF length(orig)-length(replace(orig,needle,''))<>length(needle)
  THEN RAISE EXCEPTION 'Unexpected repeat permission check in %',fn;END IF;
  amended:=replace(orig,needle,replacement);
  IF replace(amended,replacement,needle)<>orig THEN RAISE EXCEPTION 'Unexpected repeat changes in %',fn;END IF;
  EXECUTE amended;
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=fn AND (to_jsonb(p)-'prosrc')=meta
   AND public.static_weekly_digest_text(p.prosrc)=item.new_hash)
  THEN RAISE EXCEPTION 'Unexpected repeat definition or permissions in %',fn;END IF;
 END LOOP;
END $repeat$;
COMMIT;
