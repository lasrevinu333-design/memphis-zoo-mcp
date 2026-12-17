-- Review 77 only. Bind the employee fallback to a native accepted absence.
begin;
do $audit77$
declare
 target constant regprocedure:='public.static_weekly_v5_read_employee_day_single_location_base(date,uuid,timestamp with time zone)'::regprocedure;
 before_text constant text:=$before$    select s.staffing_state into v_staffing_state from public.weekly_roster_slot_staffing_states s where s.slot_id=v_slot and s.effective_start<=p_service_date order by s.effective_start desc,s.authority_revision desc limit 1;
  end if;$before$;
 after_text constant text:=$after$    select s.staffing_state into v_staffing_state from public.weekly_roster_slot_staffing_states s where s.slot_id=v_slot and s.effective_start<=p_service_date order by s.effective_start desc,s.authority_revision desc limit 1;

    -- The current manual period's admitted absence supersedes the standing shift.
    if exists (
      select 1
      from public.weekly_schedule_compiled_projections p
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(p.projection_envelope#>'{authority,projectionAvailability}')='array'
          then p.projection_envelope#>'{authority,projectionAvailability}' else '[]'::jsonb end
      ) availability
      where p.projection_id=v_projection
        and p.compiler_version='approved-manual-period-v1'
        and p.projection_envelope#>>'{adapter,schema}'='custodial.approved-manual-period-database-adapter.v1'
        and availability->>'serviceDate'=p_service_date::text
        and availability->>'slotId'=v_slot::text
        and availability->>'incumbentPersonId'=p_employee_id::text
        and availability->>'status'='absent'
    ) then
      v_staffing_state:='absent';
      v_shift_start:=null;
      v_shift_end:=null;
    end if;
  end if;$after$;
 original text;
 updated text;
 original_owner oid;
 original_acl aclitem[];
begin
 original:=pg_get_functiondef(target);
 select proowner,proacl into strict original_owner,original_acl from pg_proc where oid=target;
 if encode(sha256(convert_to(original,'UTF8')),'hex')<>'242caba9fbe188e9bdc635a4b27475e81efa25d0fc523fa33457c701b694cb87'
   or octet_length(original)-octet_length(replace(original,before_text,''))<>octet_length(before_text)
 then raise exception 'Review 77 requires the exact employee-day predecessor'; end if;
 updated:=replace(original,before_text,after_text);
 if replace(updated,after_text,before_text) is distinct from original
   or encode(sha256(convert_to(updated,'UTF8')),'hex')<>'5c2e7295434497c92659ef1e746e7130c685665761d6ef63d320235a65b2fad2'
 then raise exception 'Review 77 employee-day definition changed outside its admitted scope'; end if;
 execute updated;
 if pg_get_functiondef(target) is distinct from updated
   or not exists(select 1 from pg_proc where oid=target and proowner=original_owner and proacl is not distinct from original_acl)
 then raise exception 'Review 77 employee-day definition, owner or grants differ'; end if;
end
$audit77$;
commit;
