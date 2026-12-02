-- Local SQL assertions. The fixture functions below do not enter release code.
create function public.fixture_named(action text,input jsonb) returns jsonb language sql as $$
 select public.custodial_manager_inspection_v1(fixture_inspection_id(1),fixture_inspection_id(11),
 'fixture-manager-browser','read_only','fixture-inspection-secret',action,input) $$;
create function public.fixture_context(loc int) returns jsonb language sql as $$
 select public.fixture_named('context',jsonb_build_object('location_id',fixture_inspection_id(loc))) $$;
create function public.fixture_reject(action text,arg jsonb,expected text) returns void language plpgsql as $$
begin
 begin perform public.fixture_named(action,arg);
 exception when others then if sqlstate=expected then return;end if;raise;end;
 raise exception 'Unexpected acceptance for %',action;
end $$;
begin;
do $$ declare
 ctx jsonb; opts jsonb; op uuid:=fixture_inspection_id(71); obs jsonb; body jsonb; preview jsonb; saved jsonb; hist jsonb; answer jsonb; invalid_score jsonb; location_draft jsonb;
begin
 opts:=fixture_named('options','{}'); assert jsonb_array_length(opts->'managers')=2 and jsonb_array_length(opts->'locations')=3;
 assert opts->>'current_manager_id'=fixture_inspection_id(1)::text;
 assert custodial_leadership_private.manager_inspection_claims_v1('{"form_type":"restroom","services_performed":["secretly inferred"]}','restroom',null) is null;
 assert custodial_leadership_private.manager_inspection_claims_v1(jsonb_build_object('form_type','restroom','work_result','details','services_performed',jsonb_build_array(chr(160))),'restroom',null) is null;
 ctx:=fixture_context(21); assert ctx->'eligible'='true'::jsonb and length(ctx->>'binding')=64;
 assert ctx#>>'{cleaning,employee_name}'='Cleaner A' and ctx#>>'{latest_check,employee_name}'='Checker B';
 update public.custodial_offline_reconciliation_records set state='pending' where session_id=fixture_inspection_id(42);
 answer:=fixture_context(21);
 assert answer->>'reason'='completion_unverified' and answer->>'binding' is null and answer->>'latest_check' is null;
 update public.custodial_offline_reconciliation_records set state='committed' where session_id=fixture_inspection_id(42);
 assert (fixture_context(21)->>'eligible')::boolean;
 assert ctx#>>'{cleaning,session_uuid}'='restroom/native:opaque v1' and ctx#>>'{cleaning,claims,2,id}'='OTHER';
 assert ctx#>>'{cleaning,claims,2,label}'='Hand-cleaned the display edge' and ctx#>>'{history,0,rubric_version}'='custodial-v1';
 assert jsonb_array_length(fixture_context(22)#>'{cleaning,claims}')=1 and fixture_context(22)#>>'{cleaning,mode}'='full';
 assert fixture_context(23)->>'reason'='no_cleaning';
 begin perform fixture_context(24);raise exception 'inactive location admitted';exception when sqlstate 'P0002' then null;end;
 obs:='[{"claim_id":"restroom.service.03","outcome":"met"},{"claim_id":"restroom.service.06","outcome":"needs_attention","note":"Streaks present.","improvement":"Dry the mirror."},{"claim_id":"OTHER","outcome":"met"}]';
 body:=jsonb_build_object('operation_id',op,'manager_id',fixture_inspection_id(1),'location_id',fixture_inspection_id(21),
  'binding',ctx->>'binding','location_score',8,'ratings',obs,'location_note','Unrelated private observation');
 preview:=fixture_named('preview',body);
 -- Effective names may change after a manager has reviewed the message.
 begin
  insert into public.custodial_place_operational_previews values(fixture_inspection_id(701),current_date-1,
    jsonb_build_array(jsonb_build_object('legacy_kind','physical_location','legacy_id',fixture_inspection_id(21),
    'effective_snapshot',jsonb_build_object('display_name','New approved restroom label'))));
  insert into public.custodial_place_operational_commands values(fixture_inspection_id(702),fixture_inspection_id(701));
  insert into public.custodial_place_operational_receipts values(fixture_inspection_id(702),now());
  assert exists(select 1 from jsonb_array_elements(fixture_named('options','{}')->'locations') x
    where x->>'id'=fixture_inspection_id(21)::text and x->>'name'='New approved restroom label');
  assert fixture_context(21)#>>'{location,name}'='New approved restroom label';
  perform fixture_reject('submit',body,'40001');
  assert fixture_named('preview',body||jsonb_build_object('binding',fixture_context(21)->>'binding'))->>'message' like '%New approved restroom label%';
  location_draft:=jsonb_build_object('operation_id',fixture_inspection_id(703),'manager_id',fixture_inspection_id(1),
    'location_id',fixture_inspection_id(23),'mode','location_only','binding',fixture_context(23)->>'location_binding','ratings','[]'::jsonb,'location_score',6);
  perform fixture_named('preview',location_draft);
  update public.locations set location_name='Updated observation label' where id=fixture_inspection_id(23);
  perform fixture_reject('submit',location_draft,'40001');
  raise exception using errcode='ZX001',message='Roll back fixture place changes';
 exception when sqlstate 'ZX001' then null;
 end;

 assert preview->>'score'='8' and preview->>'location_score'='8' and not (preview ? 'employee_score')
   and preview->>'score_scale'='10' and preview->>'rubric_version'='manager-location-10.v1'
   and preview->>'met'='2' and preview->>'needs_attention'='1' and preview->>'unverified'='0'
   and position('8/10' in preview->>'message')>0 and not(preview?'scored') and preview->>'recipient_name'='Cleaner A' and preview->>'delivery_status'='preview';
 assert position('Dry the mirror.' in preview->>'message')>0 and position('Unrelated' in preview->>'message')=0;
 assert not exists(select 1 from custodial_leadership_private.manager_inspection_results) and not exists(select 1 from public.operational_notification_jobs);
 perform fixture_reject('submit',body-'location_score','22023');
 for invalid_score in select value from jsonb_array_elements('[null,0,11,-1,8.6,"8",true,[],{}]') loop
  perform fixture_reject('preview',body||jsonb_build_object('location_score',invalid_score),'22023');
 end loop;
 assert fixture_named('preview',body||'{"location_score":1}')->>'score'='1';
 assert fixture_named('preview',body||'{"location_score":10}')->>'score'='10';
 perform fixture_reject('submit',body||jsonb_build_object('manager_id',fixture_inspection_id(2)),'40001');
 perform fixture_reject('submit',jsonb_set(body,'{ratings,0,claim_id}','"waxing"'),'22023');
 perform fixture_reject('submit',jsonb_set(body,'{ratings,0,claim_id}','"OTHER"'),'22023');
 perform fixture_reject('submit',jsonb_set(body,'{ratings,1,improvement}','""'),'22023');
 begin
  perform fixture_named('preview',jsonb_set(jsonb_set(body,'{ratings,1,improvement}',to_jsonb(repeat('i',1000))),'{ratings,1,note}',to_jsonb(repeat('f',1000))));
  raise exception 'oversized private feedback admitted';
 exception when sqlstate '22023' then assert sqlerrm='inspection_feedback_too_long';end;
 perform fixture_reject('submit',jsonb_set(body,'{ratings,0,outcome}','"unverified"'),'22023');
 perform fixture_reject('submit',body||'{"employee_id":"forged"}','22023');
 perform fixture_reject('submit',body||'{"binding":"superseded"}','40001');
 saved:=fixture_named('submit',body);
 assert saved->>'delivery_status'='queued' and saved->>'message'=preview->>'message' and saved->>'created_at' is not null;
 assert saved->>'location_id'=fixture_inspection_id(21)::text and saved->>'location_name'=ctx#>>'{location,name}';
 assert fixture_named('submit',body)=saved;
 assert (select count(*)=1 from public.operational_notification_jobs where job_type='manager_inspection_feedback_v1' and payload_json=jsonb_build_object('inspection_id',op));
 assert fixture_named('lookup',jsonb_build_object('operation_id',op))->'receipt'=saved;
 assert fixture_named('lookup',jsonb_build_object('operation_id',fixture_inspection_id(99)))='{"found":false}';
 perform fixture_reject('submit',body||'{"location_note":"changed"}','40001');
 perform fixture_reject('submit',body||'{"location_score":3}','40001');
 hist:=fixture_named('history',jsonb_build_object('location_id',fixture_inspection_id(21),'employee_id',fixture_inspection_id(31)));
 assert hist#>>'{history,0,id}'=op::text and hist#>>'{history,0,score_scale}'='10'
  and hist#>>'{history,0,overall_score}'='8' and hist#>>'{history,1,legacy}'='true'
  and hist#>>'{history,1,score}'='92' and hist#>>'{history,1,score_scale}'='100'
  and hist#>>'{history,1,rubric_version}'='custodial-v1';
 assert jsonb_array_length(fixture_named('history',jsonb_build_object('location_id',fixture_inspection_id(22)))->'history')=0;
 obs:=jsonb_set(jsonb_set(obs,'{1,outcome}','"unverified"'),'{1,improvement}','""');
 answer:=fixture_named('preview',body||jsonb_build_object('ratings',obs));
 assert answer->>'score'='8' and answer->>'met'='2' and answer->>'needs_attention'='0' and answer->>'unverified'='1';
 select jsonb_agg(value||'{"outcome":"unverified","note":"Access blocked."}') into obs from jsonb_array_elements(obs);
 answer:=fixture_named('preview',body||jsonb_build_object('ratings',obs));
 assert answer->>'score'='8' and answer->>'met'='0' and answer->>'needs_attention'='0' and answer->>'unverified'='3';
 answer:=fixture_named('submit',jsonb_build_object('operation_id',fixture_inspection_id(72),'manager_id',fixture_inspection_id(1),
  'location_id',fixture_inspection_id(23),'mode','location_only','binding',fixture_context(23)->>'location_binding','location_score',3,'location_note','','ratings','[]'::jsonb));
 assert answer->>'delivery_status'='not_applicable' and answer->>'score'='3' and answer->>'location_score'='3'
  and answer->>'score_scale'='10' and not (answer ? 'employee_score') and answer->'message'='null'::jsonb;
 assert fixture_named('history',jsonb_build_object('location_id',fixture_inspection_id(23)))#>>'{history,0,score}'='3';
 assert (select count(*)=1 from public.operational_notification_jobs);
 answer:=fixture_named('submit',body||jsonb_build_object('operation_id',fixture_inspection_id(74),'location_score',4,'ratings',obs));
 assert answer->>'score'='4' and not (answer ? 'employee_score') and answer->>'unverified'='3' and position('4/10' in answer->>'message')>0;
 assert fixture_named('summary','{}')='{"rubric_version":"manager-location-10.v1","score_scale":10,"attributed_inspections":2,"inspected_sessions":1,"total_inspections":3,"average_score":null,"location_observations":1}';
 assert fixture_named('summary',jsonb_build_object('location_id',fixture_inspection_id(21)))->'average_score'='6'::jsonb;
 assert fixture_named('summary',jsonb_build_object('location_id',fixture_inspection_id(23)))->'average_score'='3'::jsonb;
 assert fixture_named('summary',jsonb_build_object('employee_id',fixture_inspection_id(31)))->'average_score'='null'::jsonb;
 assert fixture_named('summary',jsonb_build_object('employee_id',fixture_inspection_id(32)))->'average_score'='null'::jsonb;
 assert fixture_named('summary',jsonb_build_object('location_id',fixture_inspection_id(23)))->>'location_observations'='1';
 assert fixture_named('summary',jsonb_build_object('session_id',fixture_inspection_id(41)))->>'attributed_inspections'='2';
 perform set_config('fixture.inspection_paused','yes',true);perform fixture_reject('submit',body||jsonb_build_object('operation_id',fixture_inspection_id(79)),'55000');
 perform set_config('fixture.inspection_paused','no',true);
 update public.operational_notification_jobs set status='leased',attempts=max_attempts,leased_until=now()+interval '1 minute' where source_id=op;
 assert fixture_named('lookup',jsonb_build_object('operation_id',op))#>>'{receipt,delivery_status}'='queued';
 update public.operational_notification_jobs set leased_until=now()-interval '1 minute' where source_id=op;
 assert fixture_named('lookup',jsonb_build_object('operation_id',op))#>>'{receipt,delivery_status}'='needs_attention';
 update public.operational_notification_jobs set attempts=max_attempts-1 where source_id=op;
 assert fixture_named('lookup',jsonb_build_object('operation_id',op))#>>'{receipt,delivery_status}'='queued';
 update public.operational_notification_jobs set status='completed';assert fixture_named('lookup',jsonb_build_object('operation_id',op))#>>'{receipt,delivery_status}'='needs_attention';
 update public.operational_notification_jobs set status='dead';assert fixture_named('lookup',jsonb_build_object('operation_id',op))#>>'{receipt,delivery_status}'='needs_attention';
 insert into custodial_leadership_private.manager_inspection_messenger_receipts(inspection_id,message_id,recipient_user_id)
 values(op,fixture_inspection_id(81),fixture_inspection_id(82));
 assert fixture_named('lookup',jsonb_build_object('operation_id',op))#>>'{receipt,delivery_status}'='sent_to_messenger';
 delete from public.operational_notification_jobs where source_id=op;
 assert fixture_named('lookup',jsonb_build_object('operation_id',op))#>>'{receipt,delivery_status}'='sent_to_messenger';
 insert into public.custodial_session_corrections(session_id,employee_id,location_id) values(fixture_inspection_id(41),fixture_inspection_id(32),fixture_inspection_id(23));
 assert fixture_context(21)->>'reason'='corrected_completion' and fixture_context(23)->>'reason'='corrected_completion';
 delete from public.custodial_session_corrections;
 insert into archive.removed_operational_test_rows values('public.sessions',fixture_inspection_id(41)::text);
 assert fixture_context(21)->>'reason'='no_cleaning'; delete from archive.removed_operational_test_rows;
 insert into public.foundation_removal_archive values('public.completion_responses',fixture_inspection_id(51)::text);
 assert fixture_context(21)->>'reason'='no_cleaning';delete from public.foundation_removal_archive;
 update public.sessions set ended_at=(select ended_at from public.sessions where id=fixture_inspection_id(41)),location_id=fixture_inspection_id(21) where id=fixture_inspection_id(43);
 answer:=fixture_context(21);
 assert answer->>'reason'='ambiguous_cleaning' and jsonb_array_length(answer->'latest_visits')=2 and answer->>'binding' is null;
 update public.sessions set location_id=fixture_inspection_id(22) where id=fixture_inspection_id(43);
 update public.custodial_offline_reconciliation_records set original_employee_id=fixture_inspection_id(32) where session_id=fixture_inspection_id(41);
 assert fixture_context(21)->>'reason'='completion_unverified'; update public.custodial_offline_reconciliation_records set original_employee_id=fixture_inspection_id(31) where session_id=fixture_inspection_id(41);
 location_draft:=jsonb_build_object('operation_id',fixture_inspection_id(83),'manager_id',fixture_inspection_id(1),'location_id',fixture_inspection_id(21),
  'mode','location_only','binding',fixture_context(21)->>'location_binding','ratings','[]'::jsonb,'location_score',5);
 update public.custodial_offline_reconciliation_records set state='pending' where session_id=fixture_inspection_id(41);
 assert fixture_named('preview',location_draft)->>'delivery_status'='preview';
 update public.custodial_offline_reconciliation_records set state='committed' where session_id=fixture_inspection_id(41);
 assert (fixture_context(21)->>'eligible')::boolean;
 perform fixture_reject('submit',location_draft,'40001');
 assert fixture_named('lookup',jsonb_build_object('operation_id',fixture_inspection_id(83)))='{"found":false}';
 -- A newer closed visit may still acquire its original response. No score or
 -- feedback may be tied to the older employee while that visit is unresolved.
 insert into public.sessions select fixture_inspection_id(45),'missing-completion',fixture_inspection_id(21),fixture_inspection_id(32),
   'Checker B',fixture_inspection_id(61),'closed',now()-interval '30 minutes',now()-interval '10 minutes','missing-client';
 answer:=fixture_context(21);
 assert answer->>'reason'='completion_missing' and answer->>'binding' is null
   and answer#>>'{latest_visits,0,employee_name}'='Checker B' and answer#>>'{latest_visits,0,at_this_location}'='true'
   and answer#>>'{earlier_reports,0,employee_name}'='Cleaner A';
 perform fixture_reject('submit',body||jsonb_build_object('operation_id',fixture_inspection_id(84)),'40001');
 answer:=fixture_named('submit',location_draft);
 assert answer->>'delivery_status'='not_applicable' and answer->>'message' is null;
 assert not exists(select 1 from public.operational_notification_jobs where source_id in(fixture_inspection_id(83),fixture_inspection_id(84)));
 delete from public.sessions where id=fixture_inspection_id(45);
 update public.sessions set started_at=started_at-interval '2 days',ended_at=ended_at-interval '2 days' where id=fixture_inspection_id(41);
 update public.custodial_offline_actor_contexts set started_at=started_at-interval '2 days',native_completed_at=native_completed_at-interval '2 days' where context_id=fixture_inspection_id(141);
 update public.custodial_offline_scan_event_evidence set event_payload=jsonb_set(event_payload,'{scanned_at}',to_jsonb(public.custodial_canonical_utc_millis((select ended_at from public.sessions where id=fixture_inspection_id(41))))) where session_id=fixture_inspection_id(41);
 assert fixture_context(21)->>'reason'='attribution_expired';
 assert fixture_named('submit',body)->>'id'=op::text;
declare packet jsonb; cursor_value text; seen text[]:='{}'; entry jsonb; identity text; pages int:=0; stamp timestamptz:='2026-01-01 00:00:00.123456+00'; expected int;
begin
 insert into public.cleaning_inspections(id,inspected_at,location_id,notes)
 select md5('paging'||i)::uuid,stamp,fixture_inspection_id(21),repeat('long original note ',100)
 from generate_series(1,601) i;
 insert into public.cleaning_inspections(id,inspected_at,location_id) select n.id,n.inspected_at,n.location_id
 from custodial_leadership_private.manager_inspection_results n where n.location_id=fixture_inspection_id(21) limit 1;
 assert found, 'Cross-generation tie requires a current inspection';
 select count(*) into expected from (
 select id from public.cleaning_inspections where location_id=fixture_inspection_id(21) union all
 select id from custodial_leadership_private.manager_inspection_results where location_id=fixture_inspection_id(21)) all_rows;
 loop
  packet:=fixture_named('page',jsonb_strip_nulls(jsonb_build_object('location_id',fixture_inspection_id(21),'cursor',cursor_value,'limit',25)));
  assert octet_length(packet::text)<100000 and jsonb_array_length(packet->'history')<=25;
  for entry in select * from jsonb_array_elements(packet->'history') loop
   identity:=(entry->>'id')||':'||(entry->>'legacy');
   assert not(identity=any(seen)) and not (entry ? 'notes') and entry->>'summary_only'='true';
   seen:=array_append(seen,identity);
  end loop;
  pages:=pages+1;cursor_value:=packet->>'next_cursor';exit when cursor_value is null;assert pages<100;
 end loop;
 assert cardinality(seen)=expected and cardinality(seen)>600;
 packet:=fixture_named('detail',jsonb_build_object('id',md5('paging1')::uuid,'legacy','true'));
 assert packet#>>'{record,notes}'=repeat('long original note ',100);
end;
declare
 packet jsonb; entry jsonb; after_cursor text; seen uuid[]:='{}'; loops int:=0;
begin
 insert into public.custodial_session_corrections(session_id,correction_id,created_at,reason,changed_fields)
 select fixture_inspection_id(41),md5('inspection-correction'||i)::uuid,statement_timestamp(),repeat('𝄞',1000),array['ended_at']
 from generate_series(1,303) i;
 packet:=fixture_named('lookup',jsonb_build_object('operation_id',op))->'receipt';
 assert jsonb_array_length(packet->'amendments')=20 and packet->>'next_amendment_cursor' is not null;
 assert octet_length(packet::text)<120000 and packet->>'delivery_status'='sent_to_messenger';
 loop
  packet:=fixture_named('detail',jsonb_strip_nulls(jsonb_build_object('id',op,'legacy','false','amendment_cursor',after_cursor)))->'record';
  assert octet_length(packet::text)<120000 and jsonb_array_length(packet->'amendments') between 1 and 20;
  for entry in select * from jsonb_array_elements(packet->'amendments') loop
   assert not ((entry->>'correction_id')::uuid=any(seen)) and entry->>'reason'=repeat('𝄞',1000);
   seen:=array_append(seen,(entry->>'correction_id')::uuid);
  end loop;
  loops:=loops+1; after_cursor:=packet->>'next_amendment_cursor'; exit when after_cursor is null; assert loops<20;
 end loop;
 assert cardinality(seen)=303;
end;
 update public.ops_manager_trusted_devices set expires_at=now()-interval '1 hour';
 perform fixture_reject('lookup',jsonb_build_object('operation_id',op),'42501');
 assert not has_function_privilege('anon','public.custodial_manager_inspection_v1(uuid,uuid,text,text,text,text,jsonb)','execute');
 assert not has_table_privilege('service_role','custodial_leadership_private.manager_inspection_results','insert');
end $$;
set local role static_weekly_control_plane;
set local fixture.inspection_bound='yes';
do $$ declare result jsonb;
begin
 result:=public.custodial_leadership_inspection_v1(public.fixture_inspection_id(3),public.fixture_inspection_id(12),public.fixture_inspection_id(13)::text,'options','{}');
 assert result->>'current_manager_id'=public.fixture_inspection_id(2)::text;
 result:=public.custodial_leadership_inspection_v1(public.fixture_inspection_id(3),public.fixture_inspection_id(12),public.fixture_inspection_id(13)::text,'lookup',jsonb_build_object('operation_id',public.fixture_inspection_id(71)));
 assert result='{"found":false}';
end $$;
rollback;
