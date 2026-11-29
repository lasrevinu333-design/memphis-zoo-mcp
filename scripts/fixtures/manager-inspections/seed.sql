insert into public.ops_manager_managers values
 (fixture_inspection_id(1),'Quinn Inspector',true,null,false,array['OPS_MANAGER'],null),
 (fixture_inspection_id(2),'Morgan Inspector',true,null,false,array['DIRECTOR'],null),
 (fixture_inspection_id(3),'Fixture Cohort',true,null,true,array['OPS_MANAGER'],null),
 (fixture_inspection_id(4),'Inactive manager',false,null,false,array['OPS_MANAGER'],null);
insert into public.ops_manager_trusted_devices values
 (fixture_inspection_id(11),fixture_inspection_id(1),'fixture-manager-browser',null,now()-interval '1 day',now()+interval '7 days','read_only');
insert into custodial_leadership_private.policy values(fixture_inspection_id(3));
insert into public.locations values
 (fixture_inspection_id(21),'Fixture Restrooms','restroom','restroom',true),
 (fixture_inspection_id(22),'Fixture Exhibit','exhibit','exhibit',true),
 (fixture_inspection_id(23),'Unvisited Restroom','restroom','restroom',true),
 (fixture_inspection_id(24),'Archived Restroom','restroom','restroom',false);
insert into public.employees values(fixture_inspection_id(31),'Cleaner A',true),(fixture_inspection_id(32),'Checker B',true);
insert into public.sessions select fixture_inspection_id(n),case n when 41 then 'restroom/native:opaque v1' when 42 then 'check/fixture' else 'exhibit/fixture' end,
 fixture_inspection_id(case n when 43 then 22 else 21 end),fixture_inspection_id(case n when 42 then 32 else 31 end),
 case n when 42 then 'Checker B' else 'Cleaner A' end,fixture_inspection_id(61),'closed',
 date_trunc('milliseconds',now())-interval '3 hours',date_trunc('milliseconds',now())-(case n when 42 then interval '1 hour' else interval '2 hours' end),
 'client-start-'||n from generate_series(41,43) g(n);
insert into public.completion_responses
select fixture_inspection_id(n+10),s.id,s.location_id,s.employee_id,s.device_id,s.ended_at,
 jsonb_build_object('form_type',case n when 43 then 'exhibit' else 'restroom' end,'work_result',case n when 42 then 'checked_no_cleaning_needed' when 43 then 'full' else 'details' end,
 'services_performed',case n when 41 then '["Empty trash","Clean mirrors and sinks","Hand-cleaned the display edge"]'::jsonb when 43 then '["Full cleaning services"]'::jsonb else '[]'::jsonb end,
 'maintenance_issues_found','[]'::jsonb,'attention_needed',false,'note','Original fixture note',
 'taxonomy',jsonb_build_object('version',c.version,'digest',c.catalog_sha256,'issues','[]'::jsonb,'services',
 case n when 41 then '[{"id":"restroom.service.03","label":"Empty trash"},{"id":"restroom.service.06","label":"Clean mirrors and sinks"},{"id":"OTHER","label":"Hand-cleaned the display edge"}]'::jsonb
 when 43 then '[{"id":"exhibit.service.01","label":"Full cleaning services"}]'::jsonb else '[]'::jsonb end)),'client-end-'||n
from generate_series(41,43) g(n) join public.sessions s on s.id=fixture_inspection_id(n) cross join public.custodial_completion_taxonomy_versions c;
insert into public.custodial_offline_actor_contexts select fixture_inspection_id(n+100),fixture_inspection_id(n+200),repeat('a',64),fixture_inspection_id(69),s.location_id,s.client_session_id,s.employee_id,s.device_id,
 'committed','custodial-native-start.v1',fixture_inspection_id(n+300),'custodial-native-completion.v2',repeat('b',64),fixture_inspection_id(n+400),s.started_at,s.ended_at
 from generate_series(41,43) g(n) join public.sessions s on s.id=fixture_inspection_id(n);
insert into public.custodial_offline_reconciliation_records select fixture_inspection_id(n+500),x.context_id,cr.id,s.id,'committed',x.occurrence_id,x.occurrence_fingerprint,x.credential_id,s.location_id,
 s.client_session_id,cr.client_completion_id,s.employee_id,s.device_id,jsonb_build_object('response_json',cr.response_json)
 from generate_series(41,43) g(n) join public.sessions s on s.id=fixture_inspection_id(n) join public.completion_responses cr on cr.session_id=s.id
 join public.custodial_offline_actor_contexts x on x.context_id=fixture_inspection_id(n+100);
insert into public.custodial_offline_scan_event_evidence select x.context_id,r.reconciliation_id,r.session_id,x.native_finish_scan_entry_id::text,
 jsonb_build_object('event_type','scan_finish','result','ok','payload_json',jsonb_build_object('entry_source','native-nfc'),'scanned_at',public.custodial_canonical_utc_millis(x.native_completed_at))
 from public.custodial_offline_actor_contexts x join public.custodial_offline_reconciliation_records r using(context_id);
insert into public.cleaning_inspections values(fixture_inspection_id(91),now()-interval '14 days',92,'Retired inspector','Historical cleaner',now()-interval '14 days',
 fixture_inspection_id(21),fixture_inspection_id(31),fixture_inspection_id(41),'Historical location','custodial-v1','Original observation',false,true);
