-- Noninstalled successor to regular-week-publication. The original transition
-- roster intentionally names only its protected cohort. Resolve later hires
-- through their confirmed, effective placement without changing that cohort.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE FUNCTION public.static_weekly_read_regular_week_appointments(p_manager uuid,p_publication uuid,p_effective date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE original jsonb;result jsonb;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 PERFORM public.static_weekly_v3_manager_actor(p_manager);
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 IF p_effective IS NULL OR NOT isfinite(p_effective) OR p_effective<public.sch_service_date(statement_timestamp())
   OR NOT EXISTS(SELECT FROM public.weekly_schedule_publications p WHERE p.publication_id=p_publication
     AND p.version_id=public.static_weekly_effective_version(p_effective))
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Reopen the current schedule before checking appointments';END IF;
 original:=public.static_weekly_read_published_regular_week(p_manager,p_publication);
 IF original IS NULL OR jsonb_typeof(original#>'{request,people}') IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='The regular week appointment record is unavailable';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('slotId',h.slot_id,'employeeId',e.id,'displayName',e.display_name,
   'active',e.active) ORDER BY h.slot_id),'[]'::jsonb) INTO result
 FROM custodial_coverall.regular_hire_placements z
 JOIN custodial_coverall.regular_hires h USING(hire_id)
 JOIN public.employees e ON e.id=h.employee_id
 JOIN public.v_weekly_roster_slot_incumbency_ranges i ON i.incumbency_id=z.incumbency_id
  AND i.slot_id=h.slot_id AND i.person_id=e.id AND i.effective_start<=p_effective
  AND (i.effective_end IS NULL OR p_effective<i.effective_end)
 WHERE EXISTS(SELECT FROM jsonb_array_elements(original#>'{request,people}') p
    WHERE p->>'position'=h.slot_id::text AND p->>'id'=e.id::text);
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.static_weekly_read_regular_week_appointments(uuid,uuid,date)
 FROM PUBLIC,anon,authenticated,service_role,static_weekly_release_operator,custodial_application_reader;
GRANT EXECUTE ON FUNCTION public.static_weekly_read_regular_week_appointments(uuid,uuid,date) TO static_weekly_control_plane;
COMMIT;
