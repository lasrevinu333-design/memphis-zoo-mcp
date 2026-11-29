begin;
set local lock_timeout='5s';

-- The legacy producer, prepare and finalizer agree on a single preview. Only a
-- genuine inspection message uses the private preview. Each ordinary message
-- keeps the exact original normalization, recipient checks and sender title.
create function custodial_leadership_private.manager_inspection_message_preview_v1(p_message_id uuid,p_body text)
returns text language sql stable security definer set search_path=pg_catalog as $fn$
 select case when exists(select 1 from custodial_leadership_private.manager_inspection_messenger_receipts where message_id=p_message_id)
  then 'You have a new message from Memphis.'
  else left(coalesce(nullif(regexp_replace(p_body,'[[:space:]]+',' ','g'),''),'New message'),1000) end
$fn$;
revoke all on function custodial_leadership_private.manager_inspection_message_preview_v1(uuid,text)
 from public, anon, authenticated, service_role, custodial_application_reader, static_weekly_control_plane, static_weekly_release_operator;

create function public.custodial_inspection_feedback_job_v1(p_job_id uuid,p_lease_token uuid,p_backend_execution_secret text)
returns jsonb language plpgsql volatile security definer set search_path=pg_catalog as $fn$
declare
  job public.operational_notification_jobs%rowtype;
  result custodial_leadership_private.manager_inspection_results%rowtype;
  message public.msg_messages%rowtype;
  thread public.msg_threads%rowtype;
  bot uuid; recipient uuid; sent_id uuid;
begin
  perform public.custodial_require_backend_execution_secret(p_backend_execution_secret);
  perform public.custodial_begin_application_mutation();
  select * into job from public.operational_notification_jobs where job_id=p_job_id for update;
  if job.job_id is null or job.status is distinct from 'leased' or p_lease_token is null
     or job.lease_token is distinct from p_lease_token or job.leased_until is null or job.leased_until<=clock_timestamp()
     or job.job_type is distinct from 'manager_inspection_feedback_v1' or job.source_id is null
     or job.job_key is distinct from 'manager-inspection-feedback:'||job.source_id::text
     or job.payload_json is distinct from jsonb_build_object('inspection_id',job.source_id) then
    raise exception 'Inspection feedback lease unavailable' using errcode='42501';
  end if;
  select * into result from custodial_leadership_private.manager_inspection_results where id=job.source_id for share;
  if result.employee_id is null or result.message is null or btrim(result.message)=''
     or result.client_message_id is distinct from 'manager-inspection:'||job.source_id::text||':'||result.employee_id::text then
    raise exception 'Inspection feedback source unavailable' using errcode='22023';
  end if;
  select message_id into sent_id from custodial_leadership_private.manager_inspection_messenger_receipts where inspection_id=result.id;
  if sent_id is null then
    -- Resolve exactly the original employee. No fallback to their old device, a
    -- same-name employee, a manager inbox, or the new occupant of a kiosk.
    select u.id into strict recipient from public.msg_users u join public.employees e on e.id=u.employee_id
    where u.employee_id=result.employee_id and u.role='employee' and u.is_active and e.active
      and public.msg_is_runtime_user(u.id) for share of u,e;
    select u.id into strict bot from public.msg_users u where u.id=public.msg_get_memphis_user_id()
      and u.is_active and u.role='bot' for share;
    select * into strict thread from public.msg_get_or_create_memphis_thread(recipient);
    perform 1 from public.msg_threads where id=thread.id and thread_type='bot' and is_active
      and system_key is distinct from 'ops_manager_shared_chat_v1' for update;
    if not found then raise exception 'Inspection private conversation unavailable'; end if;
    perform 1 from public.msg_thread_participants where thread_id=thread.id and left_at is null for share;
    if (select count(*) from public.msg_thread_participants where thread_id=thread.id and left_at is null)<>2
      or (select count(*) from public.msg_thread_participants where thread_id=thread.id and left_at is null and user_id in (bot,recipient))<>2 then
      raise exception 'Inspection private audience changed';
    end if;
    if exists(select 1 from public.msg_messages where client_message_id=result.client_message_id) then
      raise exception 'Inspection message key already exists without its delivery receipt';
    end if;
    select * into strict message from public.msg_send_message(thread.id,bot,result.message,'bot_response',
      jsonb_build_object('channel','memphis','source','manager_inspection_feedback_v1','client_message_id',result.client_message_id),
      result.client_message_id);
    if message.id is null or message.sender_user_id is distinct from bot or message.thread_id is distinct from thread.id
      or message.client_message_id is distinct from result.client_message_id or message.body is distinct from result.message
      or message.message_type is distinct from 'bot_response' or message.is_deleted is not false
      or (select count(*) from public.msg_receipts where message_id=message.id)<>1
      or not exists(select 1 from public.msg_receipts where message_id=message.id and user_id=recipient) then
      raise exception 'Inspection message could not be confirmed';
    end if;
    insert into custodial_leadership_private.manager_inspection_messenger_receipts(inspection_id,message_id,recipient_user_id)
      values(result.id,message.id,recipient);
    -- The ordinary after-insert trigger already selected eligible registrations.
    -- The rows are private to this transaction until their preview is safe.
    update public.operational_notification_jobs set payload_json=jsonb_set(payload_json,'{body}',
      to_jsonb(custodial_leadership_private.manager_inspection_message_preview_v1(message.id,message.body)))
    where source_id=message.id and job_type='employee_native_push' and payload_json#>>'{data_json,kind}'='employee_message';
    sent_id:=message.id;
  end if;
  if job.leased_until<=clock_timestamp() then raise exception 'Inspection feedback lease expired' using errcode='42501'; end if;
  return jsonb_build_object('inspection_id',result.id,'employee_id',result.employee_id,
    'message_id',sent_id,'client_message_id',result.client_message_id);
end $fn$;
revoke all on function public.custodial_inspection_feedback_job_v1(uuid,uuid,text) from public,anon,authenticated,service_role,custodial_application_reader,static_weekly_control_plane,static_weekly_release_operator;
grant execute on function public.custodial_inspection_feedback_job_v1(uuid,uuid,text) to service_role;

-- Both owning SQL checks independently derive the same preview. Rebind only
-- these two existing function definitions in the protected restore inventory.
lock table public.custodial_release_authority_restore_inventory in share row exclusive mode;
do $bind$
declare
  item record; prior text; revised text; n integer;
  saved public.custodial_release_authority_restore_inventory%rowtype; owner_name name;
begin
  if not exists(select 1 from pg_trigger where tgrelid='public.custodial_release_authority_restore_inventory'::regclass
     and tgname='trg_custodial_release_authority_restore_inventory_immutable' and tgenabled='O') then
    raise exception 'Native recovery inventory guard unavailable';
  end if;
  for item in select * from (values
    ('public.mz_prepare_employee_native_push_delivery(uuid,uuid,uuid,bigint,uuid,text,timestamptz)'::regprocedure,
      $p$left(coalesce(nullif(regexp_replace(v_message.body,'[[:space:]]+',' ','g'),''),'New message'),1000)$p$,
      'custodial_leadership_private.manager_inspection_message_preview_v1(v_message.id,v_message.body)'),
    ('public.custodial_native_alert_message_current(uuid,jsonb,timestamptz)'::regprocedure,
      $p$left(coalesce(nullif(regexp_replace(m.body,'[[:space:]]+',' ','g'),''),'New message'),1000)$p$,
      'custodial_leadership_private.manager_inspection_message_preview_v1(m.id,m.body)')
  ) as owners(signature,old_expression,new_expression) loop
    select pg_get_userbyid(proowner) into strict owner_name from pg_proc where oid=item.signature;
    if not has_schema_privilege(owner_name,'custodial_leadership_private','usage') then
      raise exception 'Native source owner cannot use private inspection schema';
    end if;
    if not has_function_privilege(owner_name,'custodial_leadership_private.manager_inspection_message_preview_v1(uuid,text)','execute') then
      execute format('grant execute on function custodial_leadership_private.manager_inspection_message_preview_v1(uuid,text) to %I',owner_name);
    end if;
    prior:=pg_get_functiondef(item.signature);
    select * into strict saved from public.custodial_release_authority_restore_inventory i
      where i.object_kind='function' and case when position('(' in i.object_identity)>0
        then to_regprocedure(i.object_identity) end=item.signature;
    if saved.definition_sql is distinct from prior or saved.definition_sha256 is distinct from public.static_weekly_digest_text(prior)
       or length(prior)-length(replace(prior,item.old_expression,''))<>length(item.old_expression) then
      raise exception 'Native message preview owner or recovery definition changed';
    end if;
    revised:=replace(prior,item.old_expression,item.new_expression);
    execute revised;
    if pg_get_functiondef(item.signature) is distinct from revised then raise exception 'Native preview readback changed'; end if;
    alter table public.custodial_release_authority_restore_inventory disable trigger trg_custodial_release_authority_restore_inventory_immutable;
    update public.custodial_release_authority_restore_inventory set definition_sql=revised,
      definition_sha256=public.static_weekly_digest_text(revised),captured_at=statement_timestamp()
      where inventory_id=saved.inventory_id and definition_sql=prior and definition_sha256=saved.definition_sha256;
    get diagnostics n=row_count;
    if n<>1 then raise exception 'Native preview recovery tuple unavailable'; end if;
    alter table public.custodial_release_authority_restore_inventory enable trigger trg_custodial_release_authority_restore_inventory_immutable;
  end loop;
end $bind$;
commit;
