-- Local proposal only. Requires the accepted seven-person transition and its
-- owner-approved successor publisher. Qualify restore inventory and grants
-- with that publisher before selecting any release version.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- This immutable admission is the new employee's first record. No operational
-- identity, Messenger principal, schedule ownership or device exists yet.
CREATE TABLE custodial_coverall.regular_hires(
 hire_id uuid PRIMARY KEY, employee_id uuid NOT NULL UNIQUE, slot_id uuid NOT NULL REFERENCES public.weekly_roster_slots(slot_id),
 actor_id uuid NOT NULL REFERENCES public.ops_manager_managers(manager_id), idempotency_key text NOT NULL,
 -- Match the existing leadership staffing binding. The cohort's manager UUID
 -- is shared. The verified registration and account identify the original actor.
 registration_id uuid REFERENCES custodial_leadership_private.registrations(registration_id),
 claimed_account_id uuid REFERENCES public.ops_manager_managers(manager_id),
 original_request_id uuid,
 CHECK(num_nonnulls(registration_id,claimed_account_id,original_request_id) IN (0,3)),
 eligible_from date NOT NULL,display_name text NOT NULL,original_outcome jsonb NOT NULL,
 accepted_at timestamptz NOT NULL DEFAULT statement_timestamp(),UNIQUE(actor_id,idempotency_key)
);
CREATE TABLE custodial_coverall.regular_hire_placements(
 hire_id uuid PRIMARY KEY REFERENCES custodial_coverall.regular_hires(hire_id),
 incumbency_id uuid NOT NULL UNIQUE REFERENCES public.weekly_roster_slot_incumbencies(incumbency_id),
 placed_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
REVOKE ALL ON custodial_coverall.regular_hires,custodial_coverall.regular_hire_placements
 FROM public,anon,authenticated,service_role,static_weekly_control_plane,
 static_weekly_release_operator,custodial_application_reader;
ALTER TABLE custodial_coverall.regular_hires ENABLE ROW LEVEL SECURITY;
ALTER TABLE custodial_coverall.regular_hire_placements ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER regular_hire_immutable BEFORE UPDATE OR DELETE ON custodial_coverall.regular_hires
 FOR EACH ROW EXECUTE FUNCTION public.static_weekly_reject_update_delete();
CREATE TRIGGER regular_placement_immutable BEFORE UPDATE OR DELETE ON custodial_coverall.regular_hire_placements
 FOR EACH ROW EXECUTE FUNCTION public.static_weekly_reject_update_delete();
CREATE TRIGGER custodial_disaster_restore_mutation_fence BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON custodial_coverall.regular_hires
 FOR EACH STATEMENT EXECUTE FUNCTION custodial_dr.guard_application_mutation();
ALTER TABLE custodial_coverall.regular_hires ENABLE ALWAYS TRIGGER custodial_disaster_restore_mutation_fence;
ALTER TABLE custodial_coverall.regular_hires ENABLE ALWAYS TRIGGER regular_hire_immutable;
CREATE TRIGGER custodial_disaster_restore_mutation_fence BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON custodial_coverall.regular_hire_placements
 FOR EACH STATEMENT EXECUTE FUNCTION custodial_dr.guard_application_mutation();
ALTER TABLE custodial_coverall.regular_hire_placements ENABLE ALWAYS TRIGGER custodial_disaster_restore_mutation_fence;
ALTER TABLE custodial_coverall.regular_hire_placements ENABLE ALWAYS TRIGGER regular_placement_immutable;

CREATE FUNCTION public.static_weekly_read_regular_hire_outcome(p_manager uuid,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE receipt jsonb; actor jsonb;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 actor:=public.static_weekly_v3_manager_actor(p_manager);
 SELECT original_outcome INTO receipt FROM custodial_coverall.regular_hires
  WHERE actor_id=p_manager AND idempotency_key=p_key
  AND registration_id IS NOT DISTINCT FROM (actor->>'credential_id')::uuid
  AND claimed_account_id IS NOT DISTINCT FROM (actor->>'claimed_account_id')::uuid;
 RETURN receipt;
END $fn$;

CREATE FUNCTION public.static_weekly_read_regular_hires(p_manager uuid,p_effective date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE pub record; rev bigint; people jsonb; actor jsonb;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 actor:=public.static_weekly_v3_manager_actor(p_manager);
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 IF p_effective IS NULL OR NOT isfinite(p_effective) THEN RAISE EXCEPTION 'An effective date is required'; END IF;
 SELECT current_revision INTO STRICT rev FROM public.static_weekly_schedule_control WHERE singleton;
 SELECT p.publication_id,p.version_id,v.authority_source_id INTO STRICT pub
 FROM public.weekly_schedule_publications p JOIN public.weekly_schedule_versions v USING(version_id)
 WHERE p.version_id=public.static_weekly_effective_version(p_effective);
 SELECT coalesce(jsonb_agg(jsonb_build_object('hireId',h.hire_id,'employeeId',h.employee_id,
  'displayName',h.display_name,'slotId',h.slot_id,'effectiveStart',h.eligible_from) ORDER BY h.slot_id),'[]'::jsonb)
 INTO people FROM custodial_coverall.regular_hires h
 WHERE h.actor_id=p_manager AND h.eligible_from<=p_effective
  AND h.registration_id IS NOT DISTINCT FROM (actor->>'credential_id')::uuid
  AND h.claimed_account_id IS NOT DISTINCT FROM (actor->>'claimed_account_id')::uuid
  AND NOT EXISTS(
  SELECT 1 FROM custodial_coverall.regular_hire_placements z WHERE z.hire_id=h.hire_id);
 RETURN jsonb_build_object('schema','custodial.regular-hires.v1','managerId',p_manager,
  'serviceDate',public.sch_service_date(statement_timestamp()),'effectiveStart',p_effective,
  'publicationId',pub.publication_id,'versionId',pub.version_id,'sourceId',pub.authority_source_id,
  'authorityRevision',rev,'hires',people);
END $fn$;

-- The staffing form also needs commitments with later eligibility dates.
-- Expose positions only. Employee identity remains with the admitting manager.
CREATE FUNCTION public.static_weekly_regular_hire_reservations(p_manager uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 PERFORM public.static_weekly_v3_manager_actor(p_manager);
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 RETURN (SELECT coalesce(jsonb_agg(h.slot_id ORDER BY h.slot_id),'[]'::jsonb)
  FROM custodial_coverall.regular_hires h WHERE NOT EXISTS(
   SELECT 1 FROM custodial_coverall.regular_hire_placements z WHERE z.hire_id=h.hire_id));
END $fn$;

-- Effective ranges are half-open. A future incumbent makes an open-ended
-- appointment unsafe even if the first week happens to be empty.
CREATE FUNCTION custodial_coverall.require_regular_opening(p_slot uuid,p_effective date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN
 IF p_slot IS NULL OR p_slot NOT IN ('40aaa043-6ff3-52c6-9c88-79da314f8b49'::uuid,'7044faec-4bbd-57ca-a898-ddd719503113'::uuid)
 OR p_effective IS NULL OR NOT isfinite(p_effective) OR p_effective<public.sch_service_date(statement_timestamp())
 OR EXISTS(SELECT 1 FROM public.v_weekly_roster_slot_incumbency_ranges r WHERE r.slot_id=p_slot
    AND (r.effective_end IS NULL OR r.effective_end>p_effective))
 OR EXISTS(SELECT 1 FROM public.weekly_roster_slot_staffing_states s WHERE s.slot_id=p_slot AND s.effective_start>p_effective)
 OR (EXISTS(SELECT 1 FROM public.weekly_roster_slot_incumbencies i WHERE i.slot_id=p_slot)
  AND (SELECT s.staffing_state FROM public.weekly_roster_slot_staffing_states s WHERE s.slot_id=p_slot AND s.effective_start<=p_effective
   ORDER BY s.effective_start DESC,s.authority_revision DESC LIMIT 1) IS DISTINCT FROM 'vacant_unfilled')
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='The regular position is no longer available'; END IF;
END $fn$;

CREATE FUNCTION public.static_weekly_admit_regular_hire(p_manager uuid,p_key text,p_request jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE slot uuid:=(p_request->>'slot_id')::uuid; source uuid:=(p_request->>'source_id')::uuid;
 at_date date:=(p_request->>'effective_start')::date; expected bigint:=(p_request->>'expected_revision')::bigint;
 employee_name text:=p_request->>'new_employee_name'; reason text:=p_request->>'reason';
 employee uuid:=gen_random_uuid(); hire uuid:=gen_random_uuid(); result jsonb; data jsonb;
 request_hash text; pub record; actor jsonb;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 actor:=public.static_weekly_v3_manager_actor(p_manager);
 PERFORM public.custodial_begin_application_mutation();
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 IF p_manager IS NULL OR p_key IS NULL OR p_key !~ '^staffing-hire-[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
 OR p_request IS DISTINCT FROM jsonb_build_object('operation','admit_regular_hire','actor_manager_id',p_manager,
  'source_id',source,'slot_id',slot,'expected_revision',expected,'effective_start',at_date,
  'new_employee_name',employee_name,'reason',reason)
 OR employee_name IS NULL OR length(employee_name) NOT BETWEEN 2 AND 160
 OR employee_name<>regexp_replace(btrim(employee_name),'[[:space:]]+',' ','g') OR employee_name~'[[:cntrl:]]'
 OR reason IS NULL OR reason<>btrim(reason) OR length(reason) NOT BETWEEN 1 AND 500 OR reason~'[[:cntrl:]]'
 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Exact named hiring request required'; END IF;
 result:=public.static_weekly_read_regular_hire_outcome(p_manager,p_key);
 IF result IS NOT NULL THEN
  IF result->'original_request' IS DISTINCT FROM p_request THEN RAISE EXCEPTION USING ERRCODE='23505',MESSAGE='Changed original hire request';END IF;
  RETURN result;
 END IF;
 PERFORM custodial_coverall.require_regular_opening(slot,at_date);
 SELECT p.publication_id,s.source_digest INTO STRICT pub FROM public.weekly_schedule_publications p
 JOIN public.weekly_schedule_versions v USING(version_id)
 JOIN public.static_weekly_authority_source_documents s ON s.source_id=v.authority_source_id
 WHERE s.source_id=source AND s.active AND s.retired_at IS NULL
 AND p.version_id=public.static_weekly_effective_version(at_date)
 AND p.version_id=public.static_weekly_effective_version(public.sch_service_date(statement_timestamp()))
 AND s.canonical_source#>>'{version,lunchCoveragePolicy,sourceDigest}'='fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58'
 AND s.canonical_source#>'{version,vacantSlotIds}' ? slot::text
 AND s.canonical_source#>'{version,vacancyCapableSlotIds}' ? slot::text
 AND EXISTS(SELECT 1 FROM jsonb_array_elements(s.canonical_source->'slots') x
    WHERE x->>'id'=slot::text AND coalesce(x->'contractorCapacity','false'::jsonb)='false'::jsonb AND x->>'kind' IS NULL)
 AND EXISTS(SELECT 1 FROM public.static_weekly_schedule_control WHERE singleton AND current_revision=expected);
 IF EXISTS(SELECT 1 FROM custodial_coverall.regular_hires h WHERE (h.slot_id=slot OR lower(h.display_name)=lower(employee_name))
  AND NOT EXISTS(SELECT 1 FROM custodial_coverall.regular_hire_placements z WHERE z.hire_id=h.hire_id))
 OR EXISTS(SELECT 1 FROM public.employees e WHERE lower(btrim(e.display_name))=lower(employee_name))
 OR EXISTS(SELECT 1 FROM public.msg_users m WHERE lower(btrim(m.display_name))=lower(employee_name))
 THEN RAISE EXCEPTION USING ERRCODE='23505',MESSAGE='Existing employee identity or reserved position requires reconciliation';END IF;
 request_hash:=public.static_weekly_digest_jsonb(p_request);
 data:=jsonb_build_object('slot_id',slot,'source_id',source,'source_digest',pub.source_digest,'effective_start',at_date,
  'new_employee_id',employee,'new_employee_name',employee_name,'phone_assignment',null,
  'original_publication_id',pub.publication_id,'completion_mode','awaiting_publication','schedule_changed',false);
 result:=jsonb_build_object('schema','custodial.original-staffing-outcome.v1','state','ACCEPTED_ORIGINAL',
  'manager_id',p_manager,'operation','admit_regular_hire','idempotency_key',p_key,'command_id',hire,
  'original_request',p_request,'original_request_digest',request_hash,'retry_safe',false,'phone_released',false,
  'receipt',jsonb_build_object('operation','admit_regular_hire','revision',expected,'request_digest',request_hash,
   'content_digest',public.static_weekly_digest_jsonb(data),'output_digest',public.static_weekly_digest_jsonb(data),'data',data));
 INSERT INTO custodial_coverall.regular_hires(hire_id,employee_id,slot_id,actor_id,idempotency_key,eligible_from,display_name,original_outcome,
  registration_id,claimed_account_id,original_request_id)
 VALUES(hire,employee,slot,p_manager,p_key,at_date,employee_name,result,
  (actor->>'credential_id')::uuid,(actor->>'claimed_account_id')::uuid,(actor->>'request_id')::uuid);
 RETURN result;
END $fn$;

-- Only the effective-version publisher may invoke this private helper, before
-- it replaces the parent and validates the entire revised projection. A failed
-- publication must roll back this entire transaction, including both identities.
CREATE FUNCTION custodial_coverall.place_regular_hire(p_manager uuid,p_hire uuid,p_employee uuid,p_slot uuid,
 p_effective date,p_revision bigint,p_publication uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE h custodial_coverall.regular_hires%rowtype; actor jsonb; employee_code_value text;
 message_user uuid; incumbent uuid:=gen_random_uuid(); content text; revision bigint;
BEGIN
 PERFORM public.static_weekly_v3_assert_control_plane();
 actor:=public.static_weekly_v3_manager_actor(p_manager);
 PERFORM public.custodial_begin_application_mutation();
 PERFORM pg_advisory_xact_lock(hashtextextended('memphis-static-weekly-authority',0));
 SELECT * INTO STRICT h FROM custodial_coverall.regular_hires
  WHERE hire_id=p_hire AND actor_id=p_manager AND slot_id=p_slot AND employee_id=p_employee AND eligible_from<=p_effective
  AND registration_id IS NOT DISTINCT FROM (actor->>'credential_id')::uuid
  AND claimed_account_id IS NOT DISTINCT FROM (actor->>'claimed_account_id')::uuid FOR UPDATE;
 PERFORM custodial_coverall.require_regular_opening(p_slot,p_effective);
 IF EXISTS(SELECT 1 FROM custodial_coverall.regular_hire_placements WHERE hire_id=p_hire)
 OR NOT EXISTS(SELECT 1 FROM public.weekly_schedule_publications p JOIN public.weekly_schedule_versions v USING(version_id)
   JOIN public.static_weekly_authority_source_documents s ON s.source_id=v.authority_source_id
   WHERE p.publication_id=p_publication AND p.version_id=public.static_weekly_effective_version(p_effective)
   AND s.active AND s.retired_at IS NULL AND s.canonical_source#>'{version,vacantSlotIds}' ? p_slot::text
   AND s.canonical_source#>'{version,vacancyCapableSlotIds}' ? p_slot::text)
 OR EXISTS(SELECT 1 FROM public.employees WHERE id=p_employee OR lower(btrim(display_name))=lower(h.display_name))
 OR EXISTS(SELECT 1 FROM public.msg_users WHERE employee_id=p_employee OR lower(btrim(display_name))=lower(h.display_name))
 OR EXISTS(SELECT 1 FROM public.weekly_roster_slot_incumbencies WHERE person_id=p_employee)
 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='The employee or parent publication has changed';END IF;
 employee_code_value:=public.custodial_next_employee_code();
 IF employee_code_value IS NULL OR employee_code_value !~ '^EMP[0-9]{3,6}$' THEN RAISE EXCEPTION 'No available employee code';END IF;
 content:=public.static_weekly_digest_jsonb(jsonb_build_object('hireId',p_hire,'slotId',p_slot,
  'employeeId',p_employee,'effectiveStart',p_effective,'parentPublicationId',p_publication));
 revision:=public.static_weekly_advance_authority(p_revision,'activate_approved_manual_roster',p_manager,actor->>'manager_name',p_hire,content);
 INSERT INTO public.employees(id,employee_code,display_name,active,role,notes)
 VALUES(p_employee,employee_code_value,h.display_name,true,'staff','Confirmed regular hire placed by approved weekly publication');
 INSERT INTO public.msg_users(employee_id,display_name,role,is_active)
 VALUES(p_employee,h.display_name,'employee',true) RETURNING id INTO message_user;
 INSERT INTO public.custodial_employee_status_history(employee_id,employee_name,previous_active,new_active,changed_by_manager_id,change_reason,source,metadata_json)
 VALUES(p_employee,h.display_name,null,true,p_manager,'employee_created','static_weekly_regular_hire',
   jsonb_build_object('hire_id',p_hire,'employee_code',employee_code_value,'msg_user_id',message_user));
 INSERT INTO public.weekly_roster_slot_incumbencies(incumbency_id,slot_id,person_id,person_name_snapshot,effective_start,created_by_manager_id,created_by_manager_name_snapshot,content_digest)
 VALUES(incumbent,p_slot,p_employee,h.display_name,p_effective,p_manager,actor->>'manager_name',content);
 INSERT INTO public.weekly_roster_slot_staffing_states(slot_id,employee_id,staffing_state,effective_start,authority_revision,actor_manager_id,actor_manager_name_snapshot,reason,content_digest)
 VALUES(p_slot,p_employee,'working',p_effective,revision,p_manager,actor->>'manager_name',h.original_outcome#>>'{original_request,reason}',content);
 INSERT INTO custodial_coverall.regular_hire_placements(hire_id,incumbency_id) VALUES(p_hire,incumbent);
 RETURN jsonb_build_object('hireId',p_hire,'slotId',p_slot,'employeeId',p_employee,'displayName',h.display_name,
   'effectiveStart',p_effective,'incumbencyId',incumbent,'authorityRevision',revision);
END $fn$;

REVOKE ALL ON FUNCTION custodial_coverall.require_regular_opening(uuid,date),
 custodial_coverall.place_regular_hire(uuid,uuid,uuid,uuid,date,bigint,uuid),
 public.static_weekly_regular_hire_reservations(uuid),public.static_weekly_read_regular_hire_outcome(uuid,text),public.static_weekly_read_regular_hires(uuid,date),
 public.static_weekly_admit_regular_hire(uuid,text,jsonb)
 FROM public,anon,authenticated,service_role,static_weekly_control_plane;
GRANT EXECUTE ON FUNCTION public.static_weekly_regular_hire_reservations(uuid),public.static_weekly_read_regular_hire_outcome(uuid,text),
 public.static_weekly_read_regular_hires(uuid,date),public.static_weekly_admit_regular_hire(uuid,text,jsonb)
 TO static_weekly_control_plane;
COMMIT;
