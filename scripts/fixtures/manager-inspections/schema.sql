-- Disposable SQL fixture. The launcher supplies the packaged production functions
-- after these dependencies are installed. Never use this file on an existing DB.
do $$ begin
 if current_database() not like 'inspection_fixture%' then raise exception 'Isolated inspection_fixture database required';end if;
end $$;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema custodial_leadership_private;
do $$ declare name text; begin
 foreach name in array array['anon','authenticated','service_role','static_weekly_control_plane','static_weekly_release_operator','custodial_application_reader'] loop
  if not exists(select 1 from pg_roles where rolname=name) then execute format('create role %I',name);end if;
 end loop;
end $$;
create table public.ops_manager_managers(manager_id uuid primary key,display_name text,active boolean,revoked_at timestamptz,is_system_principal boolean,roles text[],system_key text);
create table public.ops_manager_trusted_devices(credential_id uuid primary key,manager_id uuid,device_id text,revoked_at timestamptz,created_at timestamptz,expires_at timestamptz,max_access_level text);
create table public.custodial_place_operational_receipts(operation_id uuid primary key,created_at timestamptz not null);
create table public.custodial_place_operational_commands(operation_id uuid primary key,preview_id uuid not null);
create table public.custodial_place_operational_previews(preview_id uuid primary key,effective_start date not null,selection jsonb not null);
create table public.locations(id uuid primary key,location_name text,form_type text,location_type text,active boolean);
create table public.employees(id uuid primary key,display_name text,active boolean);
create table public.sessions(id uuid primary key,session_uuid text unique,location_id uuid references public.locations,employee_id uuid references public.employees,
 employee_name_snapshot text,device_id uuid,status text,started_at timestamptz,ended_at timestamptz,client_session_id text);
create table public.completion_responses(id uuid primary key,session_id uuid unique references public.sessions, location_id uuid, submitted_by_employee_id uuid,
 device_id uuid,submitted_at timestamptz,response_json jsonb,client_completion_id text);
create table public.cleaning_inspections(id uuid primary key,inspected_at timestamptz,overall_score int,inspector_name_snapshot text,
 employee_name_snapshot text,session_ended_at timestamptz,location_id uuid,employee_id uuid,session_id uuid,location_name_snapshot text,
 rubric_version text,notes text,follow_up_required boolean,passed boolean);
create table public.operational_notification_jobs(job_id uuid primary key default gen_random_uuid(),source_id uuid not null,job_type text not null,
 job_key text unique,payload_json jsonb,status text default 'pending',lease_token uuid,leased_until timestamptz,attempts integer default 0,max_attempts integer not null default 12);
create table public.custodial_completion_taxonomy_versions(version text primary key,catalog_sha256 text,catalog_json jsonb);
create table public.custodial_offline_reconciliation_records(reconciliation_id uuid,context_id uuid,completion_response_id uuid,session_id uuid,state text,
 occurrence_id uuid,occurrence_fingerprint text,credential_id uuid,location_id uuid,client_session_id text,client_completion_id text,
 original_employee_id uuid,device_id uuid,payload_json jsonb);
create table public.custodial_offline_actor_contexts(context_id uuid,occurrence_id uuid,occurrence_fingerprint text,credential_id uuid,location_id uuid,
 client_session_id text,employee_id uuid,device_id uuid,status text,native_start_attestation_version text,native_scan_entry_id uuid,
 native_completion_attestation_version text,native_completion_attestation_sha256 text,native_finish_scan_entry_id uuid,started_at timestamptz,native_completed_at timestamptz);
create table public.custodial_offline_scan_event_evidence(context_id uuid,reconciliation_id uuid,session_id uuid,client_event_id text,event_payload jsonb);
create table public.maintenance_tickets(id uuid,completion_response_id uuid,issue_source text,status text,resolution_outcome text,external_work_order_reference text,
 resolution_actor_manager_id uuid,closed_at timestamptz,issue_summary text,reported_at timestamptz);
create table custodial_leadership_private.policy(cohort_principal_id uuid);
create function public.fixture_inspection_id(n integer) returns uuid language sql immutable as $$
 select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;
create function public.custodial_require_backend_execution_secret(secret text) returns void language plpgsql as $$
 begin if secret is distinct from 'fixture-inspection-secret' then raise insufficient_privilege;end if;end $$;
create function public.static_weekly_v3_assert_control_plane() returns void language plpgsql as $$
 begin if current_setting('role')<>'static_weekly_control_plane' then raise insufficient_privilege;end if;end $$;
create function custodial_leadership_private.require_context(principal uuid,permission text) returns jsonb language plpgsql as $$
 begin
 if principal<>public.fixture_inspection_id(3) or permission<>'custodialManagementAdmin' or current_setting('fixture.inspection_bound',true) is distinct from 'yes' then raise insufficient_privilege;end if;
 return jsonb_build_object('actor_kind','CUSTODIAL_LEADERSHIP_COHORT','manager_id',principal,'credential_id',public.fixture_inspection_id(12),
  'device_id','00000000-0000-4000-8000-000000000013','claimed_account_id',public.fixture_inspection_id(2),'request_id',public.fixture_inspection_id(89),
  'policy_version',1,'owner',false,'identity_assurance','SELF_ASSERTED_NAME','individual_identity_verified',false,'custodialManagementAdmin',true);
 end $$;
create function public.custodial_canonical_utc_millis(stamp timestamptz) returns text language sql stable as $$
 select to_char(stamp at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$;

create table public.foundation_removal_archive(source_table text,source_id text);
create schema archive;
create table archive.removed_operational_test_rows(source_table text,source_id text);
create table public.custodial_session_corrections(session_id uuid references public.sessions,employee_id uuid,location_id uuid,device_id uuid,started_at timestamptz,ended_at timestamptz,
 correction_id uuid primary key default gen_random_uuid(),operation_id uuid unique default gen_random_uuid(),created_at timestamptz not null default clock_timestamp(),
 corrected_by_manager_id uuid,corrected_by_manager_name_snapshot text,reason text,changed_fields text[]);
create view public.v_custodial_cleaning_session_truth as select s.id session_id,c.correction_id,
 coalesce((select e.display_name from public.employees e where e.id=c.employee_id),s.employee_name_snapshot) current_employee_name,
 coalesce(c.employee_id,s.employee_id) current_employee_id,coalesce(c.location_id,s.location_id) current_location_id,
 coalesce(c.device_id,s.device_id) current_device_id,coalesce(c.started_at,s.started_at) current_started_at,
 coalesce(c.ended_at,s.ended_at) current_ended_at from public.sessions s left join lateral
 (select * from public.custodial_session_corrections where session_id=s.id order by created_at desc,correction_id desc limit 1) c on true;

create schema custodial_dr;
create function public.custodial_begin_application_mutation() returns void language plpgsql as $$
 begin if current_setting('fixture.inspection_paused',true)='yes' then raise exception using errcode='55000',message='Synthetic restore pause';end if;end $$;
create function custodial_dr.guard_application_mutation() returns trigger language plpgsql as $$
 begin perform public.custodial_begin_application_mutation();return null;end $$;
