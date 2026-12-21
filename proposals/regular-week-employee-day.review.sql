-- Read a personal shift from the same dated employee roster as the Manager.
-- Review only, after the regular-week roster unit. The original manual week
-- keeps its own reader. No new grants, records or schedule publications.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
set local search_path=pg_catalog,public;

do $review$
declare
  target constant regprocedure:='public.static_weekly_v5_read_employee_day_single_location_base(date,uuid,timestamptz)'::regprocedure;
  roster constant regprocedure:='public.static_weekly_v6_read_roster_dated_base(date)'::regprocedure;
  original constant text:=pg_get_functiondef(target);
  marker constant text:=$marker$  v_local_date:=(p_now at time zone 'America/Chicago')::date;$marker$;
  metadata jsonb;
  addition constant text:=$reader$  -- A call-out changes the accepted day, not the recurring slot.
  if exists (select from public.weekly_schedule_compiled_projections p
             where p.projection_id=v_projection and p.compiler_version='regular-week-v1') then
    declare
      person record;
    begin
      select r.* into person from public.static_weekly_v6_read_roster_dated_base(p_service_date) r
        where r.employee_id=p_employee_id;
      if found then
        if person.slot_id is distinct from v_slot or person.version_id is distinct from v_version
           or person.publication_id is distinct from v_publication or person.projection_id is distinct from v_projection
           or person.governed is not true or person.projection_status is distinct from 'current'
           or person.active is null or (person.staffing_state in ('working','absent')) is not true then
          raise exception using errcode='55000',message='Employee day does not match the published roster';
        end if;
        if person.active then
          if coalesce(v_staffing_state,'working')<>'working' or person.staffing_state<>'working'
             or person.shift_start is null or person.shift_end is null then
            raise exception using errcode='55000',message='Published shift conflicts with effective staffing';
          end if;
          v_shift_start:=person.shift_start::time;
          v_shift_end:=person.shift_end::time;
        else
          v_staffing_state:=person.staffing_state;
          v_shift_start:=null;
          v_shift_end:=null;
        end if;
      elsif v_shift_start is not null or v_shift_end is not null or not exists (
        select from public.static_weekly_v6_schedule_authority_state(p_service_date) s
        where s.governed and s.projection_status='current' and s.version_id=v_version
          and s.publication_id=v_publication and s.projection_id=v_projection
      ) then
        raise exception using errcode='55000',message='Current employee roster unavailable';
      end if;
      if v_shift_start is null and jsonb_array_length(v_items)>0 then
        raise exception using errcode='55000',message='Published assignments conflict with employee availability';
      end if;
    end;
  end if;
$reader$;
begin
  if public.static_weekly_digest_text(original) is distinct from
       '5c2e7295434497c92659ef1e746e7130c685665761d6ef63d320235a65b2fad2'
     or public.static_weekly_digest_text(pg_get_functiondef(roster)) is distinct from
       '6cfc52de5b4ab51c490fffc8f4699f5cb0103df6c5cf0d96f2d4d7980c9d78e9' then
    raise exception 'Unexpected employee day or roster reader';
  end if;
  select to_jsonb(p)-'prosrc' into strict metadata from pg_proc p
    where p.oid=target and p.proowner=current_user::regrole
      and has_function_privilege(p.proowner,roster,'EXECUTE');
  execute replace(original,marker,addition||marker);
  if public.static_weekly_digest_text(pg_get_functiondef(target)) is distinct from
       '8783519d96762218fd43c2ff7a4ab8c87532ac7d9900500fad4eb71c42b1efe1' then
    raise exception 'Unexpected regular employee day reader';
  end if;
  if (select to_jsonb(p)-'prosrc' from pg_proc p where p.oid=target) is distinct from metadata then
    raise exception 'Employee day identity or permissions changed';
  end if;
end $review$;
commit;
