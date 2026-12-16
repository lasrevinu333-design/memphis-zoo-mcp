-- Proposal for Audit 91. Review only. No permission, release inventory or proof rows are written.
BEGIN;
DO $audit91$
DECLARE item record; sig text; definition text; changed text; seam record;
BEGIN
 FOR item IN SELECT * FROM (VALUES
   ('public.static_weekly_coverall_assert_retained_day(uuid,uuid,jsonb,uuid)','773fcb0a6deade30f79e2027e94286c25b33808d892e6b64dbd4f5533523f7bf','d82b48de16ed132d686a5f57b3728c75953224487d9ac17246a950c6d8f44a69'),
   ('public.static_weekly_manual_assert_native_lunch(uuid,jsonb,jsonb,uuid,date)','028bb6256c9ca777f562aca1f3975b340739ffb5e0fbcc069edc05141e69cfcb','24ec32cbba38e097b4bdd4a7d7ec0786c5658cef794024a429bbda41accc4473'),
   ('custodial_coverall.assert_dated_staffing_lunch(uuid,jsonb,jsonb,uuid,date)','4b4428d095817913b62baacae20115252d1ef01714f5b522aecc387e4e626132','215d461be4b6dfee43ab4e42c81bf7101e00f8dd7d7790c3043b2c6ee28711f3'),
   ('custodial_coverall.lunch_validator_fingerprint()','0d34dffb4008be8a82988898d35e85c2f7057ad676f6f0673cea231c1f4a8f8a','0d34dffb4008be8a82988898d35e85c2f7057ad676f6f0673cea231c1f4a8f8a'),
   ('custodial_coverall.dated_staffing_lunch_fingerprint()','fca1db8988640c7ab2701c40ba27a0c26d94af743b9943fc49eb3b5691d0fb00','fca1db8988640c7ab2701c40ba27a0c26d94af743b9943fc49eb3b5691d0fb00'),
   ('public.static_weekly_v8_assert_lunch_document(uuid,jsonb)','6cc9a3a32bcc1456402341e99c413320d5b414f5097c34b60265ab2e48190023','6cc9a3a32bcc1456402341e99c413320d5b414f5097c34b60265ab2e48190023')
 ) signatures(identity,before_sha,after_sha) LOOP
  IF to_regprocedure(item.identity) IS NULL THEN
   RAISE EXCEPTION 'Audit 91 missing predecessor: %',item.identity;
  END IF;
  IF public.static_weekly_digest_text(pg_get_functiondef(item.identity::regprocedure)) IS DISTINCT FROM item.before_sha THEN
   RAISE EXCEPTION 'Audit 91 predecessor fingerprint differs: %',item.identity;
  END IF;
 END LOOP;
 FOREACH sig IN ARRAY ARRAY['public.static_weekly_coverall_assert_retained_day(uuid,uuid,jsonb,uuid)'] LOOP
  definition:=pg_get_functiondef(sig::regprocedure);changed:=definition;
  FOR seam IN SELECT * FROM (VALUES
   ($seam91$BEGIN
 SELECT c.*,x.day$seam91$,
    $seam91$-- Map the anonymous recipient back to the original employee at the one
-- already named appointment. The current candidate cannot supply this map.
proof_choice jsonb;proof_input jsonb;proof_plan jsonb;proof_overlay jsonb;proof_source jsonb;
 proof_employee text;proof_date date;proof_frame date;proof_revision bigint;
 proof_day jsonb;proof_count bigint;
 proof_recipient jsonb;proof_helper jsonb;proof_old_loan jsonb;proof_new_loan jsonb;
 proof_window jsonb;proof_available boolean;
BEGIN
 SELECT c.*,x.day$seam91$),
   ($seam91$    if NOT(input->'reliefEligibility' ? ((least((SELECT ord FROM jsonb_array_elements(phases) WITH ORDINALITY y(v,ord) WHERE v=ph),jsonb_array_length(input->'phases'))-1)::text||':'||(r->>'code')||':'||actual_owner)) then raise exception 'Unqualified original relief helper';end if;$seam91$,
    $seam91$    if NOT(input->'reliefEligibility' ? ((least((SELECT ord FROM jsonb_array_elements(phases) WITH ORDINALITY y(v,ord) WHERE v=ph),jsonb_array_length(input->'phases'))-1)::text||':'||(r->>'code')||':'||actual_owner)) then
     if normal_owner<>capacity_id or r->>'code'<>'HERPETARIUM'
        or not (input->'reliefEligibility' ? ((least((select ord from jsonb_array_elements(phases)
         with ordinality y(v,ord) where v=ph),jsonb_array_length(input->'phases'))-1)::text
         ||':HERPETARIUM:'||actual_owner||':'||replaced_id))
     then raise exception 'Unqualified original relief helper'; end if;
     if proof_available is null then
       proof_input:=input;proof_plan:=plan;proof_overlay:=o;proof_choice:=d;proof_source:=source;
 proof_employee:=replaced->>'personId';proof_date:=(p_day->>'serviceDate')::date;
 proof_frame:=(source->>'serviceDate')::date;proof_revision:=q.expected_revision;
 select value into proof_recipient from jsonb_array_elements(proof_input->'roster')
 where value->>'personId'=proof_employee;
select value into proof_helper from jsonb_array_elements(proof_input->'roster')
 where value->>'slotId'='36829381-70d7-521b-9f14-bad0af16ba87';
select value into proof_old_loan from jsonb_array_elements(proof_plan->'lunchPlans')
 where value->'recipientSlotId'=proof_recipient->'slotId';
select value into proof_new_loan from jsonb_array_elements(proof_overlay->'lunchPlans')
 where value->'recipientSlotId'=proof_choice->'capacityId';
proof_window:=proof_old_loan->'window';
proof_available:=coalesce(
 proof_overlay->>'schema'='custodial.approved-manual-coverall-overlay.v1'
 and proof_overlay->'serviceDate'=proof_choice->'serviceDate'
 and proof_input->'serviceDate'=proof_choice->'serviceDate'
 and proof_input->'weekday'=to_jsonb(extract(dow from proof_date)::integer)
 and proof_source#>'{version,manualGroupRatingAuthority,acceptedSevenOnCallLunch}'=($audit91_named${"schema":"custodial.accepted-seven-on-call-lunch.v1","acceptedCandidateSha256":"22d067bd595e2450bb32cd36903df94628eb6df055a44f992b3aba9f242bbee7","manualDataDigest":"fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58","ownerDecisionSha256":"9bb0477082d46afeadb314eaed46e192729e2ab850c95e0a6294ceea96b462d5","helperSlotId":"36829381-70d7-521b-9f14-bad0af16ba87","helperEmployeeId":"77d50e9a-6338-43b1-aed5-9f47d7129466","locationCode":"HERPETARIUM","locationId":"7a6ef424-142e-4d0b-9202-8007c3283ae7","coverage":"ON_CALL_LUNCH_RELIEF_ONLY","normalAssignmentEligibilityChanged":false,"newMandatoryCleaningRoute":false,"phoneNFCPermissionChanged":false,"windows":[{"dayOfWeek":5,"normalOwnerSlotId":"ae56a131-e2fd-5465-8ab8-6e5dbf543204","start":"10:00","end":"11:00"},{"dayOfWeek":6,"normalOwnerSlotId":"5d2d2a0e-230f-5b03-9867-2e4c2826871f","start":"12:30","end":"13:30"},{"dayOfWeek":0,"normalOwnerSlotId":"5d2d2a0e-230f-5b03-9867-2e4c2826871f","start":"12:30","end":"13:30"}]}$audit91_named$::jsonb)
 and proof_recipient->>'slotId'<>proof_choice->>'capacityId'
 and proof_helper->>'personId'='77d50e9a-6338-43b1-aed5-9f47d7129466'
 and proof_choice->'actualHoursConfirmed'='true'::jsonb
 and nullif(btrim(proof_choice->>'confirmationReference'),'') is not null
 and proof_choice->'shift'=proof_recipient->'shift'
 and proof_choice->'lunch'=proof_recipient->'lunch'
 and proof_choice->'lunch'=proof_window
 and proof_choice->'lunchCovererSlotId'=proof_helper->'slotId'
 and proof_old_loan->'covererSlotId'=proof_helper->'slotId'
 and proof_old_loan->'areas' ? 'HERPETARIUM'
 and proof_new_loan=proof_old_loan||jsonb_build_object('recipientSlotId',proof_choice->'capacityId')
 and (proof_window->>'end')::time-(proof_window->>'start')::time=interval '1 hour'
 and exists(select 1 from jsonb_array_elements(($audit91_named${"schema":"custodial.accepted-seven-on-call-lunch.v1","acceptedCandidateSha256":"22d067bd595e2450bb32cd36903df94628eb6df055a44f992b3aba9f242bbee7","manualDataDigest":"fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58","ownerDecisionSha256":"9bb0477082d46afeadb314eaed46e192729e2ab850c95e0a6294ceea96b462d5","helperSlotId":"36829381-70d7-521b-9f14-bad0af16ba87","helperEmployeeId":"77d50e9a-6338-43b1-aed5-9f47d7129466","locationCode":"HERPETARIUM","locationId":"7a6ef424-142e-4d0b-9202-8007c3283ae7","coverage":"ON_CALL_LUNCH_RELIEF_ONLY","normalAssignmentEligibilityChanged":false,"newMandatoryCleaningRoute":false,"phoneNFCPermissionChanged":false,"windows":[{"dayOfWeek":5,"normalOwnerSlotId":"ae56a131-e2fd-5465-8ab8-6e5dbf543204","start":"10:00","end":"11:00"},{"dayOfWeek":6,"normalOwnerSlotId":"5d2d2a0e-230f-5b03-9867-2e4c2826871f","start":"12:30","end":"13:30"},{"dayOfWeek":0,"normalOwnerSlotId":"5d2d2a0e-230f-5b03-9867-2e4c2826871f","start":"12:30","end":"13:30"}]}$audit91_named$::jsonb)->'windows') w
  where w->'normalOwnerSlotId'=proof_recipient->'slotId' and w->'dayOfWeek'=proof_input->'weekday'
   and w->'start'=proof_window->'start' and w->'end'=proof_window->'end')
 and (select range_agg(tsrange(proof_date+(c#>>'{window,start}')::time,
                                proof_date+(c#>>'{window,end}')::time,'[)'))
      from jsonb_array_elements(proof_plan->'coverage') c
      where c#>'{owners,HERPETARIUM}'=proof_helper->'slotId')
     @> tsrange(proof_date+(proof_window->>'start')::time,proof_date+(proof_window->>'end')::time,'[)')
 and (select range_agg(tsrange(proof_date+(c#>>'{window,start}')::time,
                                proof_date+(c#>>'{window,end}')::time,'[)'))
      from jsonb_array_elements(proof_plan->'phaseOwners') c
      where c#>'{owners,HERPETARIUM}'=proof_recipient->'slotId')
     @> tsrange(proof_date+(proof_window->>'start')::time,proof_date+(proof_window->>'end')::time,'[)')
,false);
       if proof_available then
        proof_available:=q.choice_digest=public.static_weekly_digest_jsonb(q.choice_json-'choiceDigest')
         and q.choice_json->>'choiceDigest'=q.choice_digest
         and exists(select 1 from public.static_weekly_staffing_commands cmd
          where cmd.operation_id=q.operation_id and cmd.command_kind='absence'
           and cmd.employee_id::text=proof_employee and cmd.semantic_body=q.choice_json->'canonicalSemanticBody'
           and cmd.semantic_digest=public.static_weekly_digest_jsonb(cmd.semantic_body)
           and cmd.expected_revision=proof_revision and proof_date between cmd.start_date and cmd.end_date
           and ((cmd.operation_id=p_operation and cmd.state in ('PREPARING','PREPARED'))
            or (cmd.state='ACCEPTED' and exists(select 1 from custodial_coverall.accepted_days a
             where a.operation_id=cmd.operation_id and a.service_date=proof_date and a.day_json=proof_choice
              and a.publication_id=p_publication and a.accepted_revision=cmd.accepted_revision
              and not exists(select 1 from custodial_coverall.cancellations z
               where z.original_operation_id=a.operation_id and z.service_date=a.service_date)))));
       end if;
       if proof_available then
        select count(*)=1 into proof_available from (
         -- Independent retained evidence. The five owner replay inputs are an upper bound.
-- A digest match never substitutes for the stored acceptance and its dated facts.
select p.projection_envelope envelope, original.document_json document
from public.weekly_schedule_compiled_projections p
join public.weekly_schedule_lunch_documents original using(projection_id)
join public.static_weekly_staffing_command_receipts receipt on receipt.event_kind='ACCEPTED'
 and receipt.receipt_json#>>array['projections',p.week_start::text,'projection_id']=p.projection_id::text
join public.static_weekly_staffing_commands accepted on accepted.operation_id=receipt.operation_id
join public.static_weekly_staffing_staged_candidates staged on staged.operation_id=accepted.operation_id
 and staged.service_date=p.week_start and staged.candidate_kind='projection'
cross join lateral jsonb_array_elements(p.projection_envelope#>'{authority,datedDayBases}') stored(day)
where p.projection_id=(proof_choice->>'retainedProjectionId')::uuid
 and p.publication_id=p_publication and p.week_start=proof_frame and p.week_end=proof_frame+6
 and p.version_id::text=proof_source#>>'{version,id}'
 and p.projection_envelope->>'database_projection_identity'=proof_choice->>'retainedEnvelopeIdentity'
 and p.projection_envelope->>'database_projection_identity'
     =public.static_weekly_digest_jsonb(p.projection_envelope-'database_projection_identity')
 and p.projection_envelope#>'{authority,compilerInput}'=proof_source
 and stored.day->>'kind'='ABSENCE' and stored.day->'serviceDate'=proof_choice->'serviceDate'
 and stored.day->'input'=proof_input and stored.day->'plan'=proof_plan
 and proof_input->>'inputDigest'=public.static_weekly_digest_jsonb(proof_input-'inputDigest')
 and proof_plan->>'planDigest'=proof_choice->>'retainedPlanDigest'
 and proof_plan->>'planDigest'=public.static_weekly_digest_jsonb(proof_plan-'planDigest')
 and (proof_date::text,proof_input->>'inputDigest',proof_plan->>'planDigest') in (
 ('2026-12-18','c5af8bb46bf6e813f908c7c63923c00275f748e81fc0d766ce689edadc497a30','eb4c08f2eb1a28536cce326b935ea424c2e0d7303e9fb5fbb3475ef1d7793371'),
 ('2026-12-19','1ac38390a68f27712cd366a69132c101a72be2b62563c99288f5f97815da055c','9399d60468b405638c9d689369c8b7b9b7e8f78ee005190c56b8955663273a09'),
 ('2026-12-19','09ec51031ff97853726c52f221c6dcdf72fd2ef175d6102e16131487bfd1b8cb','42cde5d3754662ff37e89cad12468c1e1f825d68fedad52c1259bc0274f6725e'),
 ('2026-12-19','0e6d502551947b8441b440936c789932e0eb63b324a816efa87c0d15795d2753','896e3e1f7af5ad661255c31c1476c5dfa92f45290d1c8b0ed1b16e2a4f05029d'),
 ('2026-12-20','de79c8b7d8be082551f6be7edb057424f8d4d0412c1cfabfe595acbbd8f44349','b68687a93a8184d85acc69156a04ecd2e562202366fa1b02729fd26f3d246240')
 )
 and accepted.state='ACCEPTED' and accepted.command_kind='absence'
 and accepted.accepted_revision<=proof_revision
 and proof_input->'absentPersonIds' ? accepted.employee_id::text
 and receipt.semantic_digest=accepted.semantic_digest
 and receipt.receipt_json=accepted.accepted_receipt
 and receipt.receipt_digest=public.static_weekly_digest_jsonb(receipt.receipt_json)
 and receipt.receipt_json->>'event'='ACCEPTED'
 and receipt.receipt_json->>'operation_id'=accepted.operation_id::text
 and receipt.receipt_json->>'semantic_digest'=accepted.semantic_digest
 and receipt.receipt_json->>'authority_revision'=accepted.accepted_revision::text
 and receipt.receipt_json#>>array['projections',p.week_start::text,'publication_id']=p_publication::text
 and receipt.receipt_json#>>array['projections',p.week_start::text,'projection_identity']=proof_choice->>'retainedEnvelopeIdentity'
 and receipt.receipt_json#>>array['projections',p.week_start::text,'lunch_document_identity']=original.document_identity
 and original.document_json->>'document_identity'=original.document_identity
 and original.document_json->>'document_identity'=public.static_weekly_digest_jsonb(original.document_json-'document_identity')
 and original.document_json->>'base_authority_digest'=p.projection_envelope->>'authority_digest'
 and original.document_json->>'base_replay_digest'=p.projection_envelope->>'replay_digest'
 and staged.payload_json->'envelope'=p.projection_envelope
 and staged.payload_digest=public.static_weekly_digest_jsonb(staged.payload_json)
 and (select jsonb_agg(a.employee_id::text order by a.employee_id)
      from public.static_weekly_staffing_absences a
      join public.static_weekly_staffing_commands owner on owner.operation_id=a.accepted_operation_id
      where proof_date between a.start_date and a.end_date and a.absence_id=a.accepted_operation_id
       and a.accepted_revision<=proof_revision and owner.state='ACCEPTED' and owner.command_kind='absence'
       and owner.employee_id=a.employee_id and owner.accepted_revision=a.accepted_revision
       and not exists(select 1 from public.static_weekly_staffing_absence_cancellations reversed
        where reversed.absence_id=a.absence_id and proof_date between reversed.remaining_start_date and reversed.remaining_end_date)
 )=proof_input->'absentPersonIds'
        ) original;
       end if;
     end if;
     if proof_available is not true or actual_owner is distinct from proof_helper->>'slotId'
        or last_edge<proof_window->>'start' or edge>proof_window->>'end'
     then raise exception 'Unqualified original relief helper'; end if;
    end if;$seam91$)
  ) edits(old_text,new_text) LOOP
   IF length(changed)-length(replace(changed,seam.old_text,''))<>length(seam.old_text) THEN
    RAISE EXCEPTION 'Audit 91 exact SQL seam differs: %',sig;
   END IF;
   changed:=replace(changed,seam.old_text,seam.new_text);
  END LOOP;
  EXECUTE changed;
 END LOOP;
 FOREACH sig IN ARRAY ARRAY['public.static_weekly_manual_assert_native_lunch(uuid,jsonb,jsonb,uuid,date)', 'custodial_coverall.assert_dated_staffing_lunch(uuid,jsonb,jsonb,uuid,date)'] LOOP
  definition:=pg_get_functiondef(sig::regprocedure);changed:=definition;
  FOR seam IN SELECT * FROM (VALUES
   ($seam91$begin
 perform public.static_weekly_assert_exact_object(p_document,$seam91$,
    $seam91$-- Map the anonymous recipient back to the original employee at the one
-- already named appointment. The current candidate cannot supply this map.
proof_choice jsonb;proof_input jsonb;proof_plan jsonb;proof_overlay jsonb;proof_source jsonb;
 proof_employee text;proof_date date;proof_frame date;proof_revision bigint;
 proof_day jsonb;proof_count bigint;
 proof_recipient jsonb;proof_helper jsonb;proof_old_loan jsonb;proof_new_loan jsonb;
 proof_window jsonb;proof_available boolean;
begin
 perform public.static_weekly_assert_exact_object(p_document,$seam91$),
   ($seam91$   if not ((helper->'qualifications') @> (base_work#>'{work_snapshot,requiredQualifications}'))$seam91$,
    $seam91$   proof_available:=false;
if responsibility->>'service_date' in ('2026-12-18','2026-12-19','2026-12-20')
 and p_envelope#>>'{authority,compilerInput,version,lunchCoveragePolicy,sourceDigest}'
  ='fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58'
 and responsibility ? 'normal_owner_capacity_id'
 and not (responsibility ? 'coverer_capacity_id')
 and responsibility->>'coverer_slot_id'='36829381-70d7-521b-9f14-bad0af16ba87'
 and responsibility->>'coverer_person_id'='77d50e9a-6338-43b1-aed5-9f47d7129466'
 and base_work#>>'{work_snapshot,locationCodeSnapshot}'='HERPETARIUM'
 and base_work#>>'{work_snapshot,locationId}'='7a6ef424-142e-4d0b-9202-8007c3283ae7'
 and jsonb_array_length(segment->'includedLocations')=1
 and segment#>>'{includedLocations,0,locationId}'='7a6ef424-142e-4d0b-9202-8007c3283ae7'
then
 proof_date:=(responsibility->>'service_date')::date;
 proof_frame:=p_week;
 proof_source:=p_envelope#>'{authority,compilerInput}';
 select value into strict proof_day from jsonb_array_elements(p_envelope#>'{authority,datedDayBases}')
  where value->'serviceDate'=responsibility->'service_date';
 if proof_day->>'kind'='COVERALL' then
  proof_input:=proof_day->'input';proof_plan:=proof_day->'plan';proof_overlay:=proof_day->'overlay';
  select c.employee_id::text, q.expected_revision, chosen.day, count(*) over ()
   into proof_employee, proof_revision, proof_choice, proof_count
   from custodial_coverall.choices q
   join public.static_weekly_staffing_commands c using(operation_id)
   cross join lateral jsonb_array_elements(q.choice_json->'days') chosen(day)
   join public.static_weekly_authority_source_documents registered on registered.source_id::text=chosen.day->>'sourceId'
   join public.weekly_schedule_versions version on version.authority_source_id=registered.source_id
   join public.weekly_schedule_publications publication on publication.version_id=version.version_id
   where chosen.day->'serviceDate'=responsibility->'service_date'
    and chosen.day->>'publicationId'=p_publication::text
    and publication.publication_id=p_publication and version.version_id::text=proof_source#>>'{version,id}'
    and jsonb_set(registered.canonical_source,'{serviceDate}',to_jsonb(p_week::text),true)=proof_source
    and registered.active and registered.retired_at is null
    and chosen.day->'capacityId'=responsibility->'normal_owner_capacity_id'
    and chosen.day->'overlayDigest'=proof_overlay->'overlayDigest'
    and q.choice_digest=public.static_weekly_digest_jsonb(q.choice_json-'choiceDigest')
    and q.choice_json->>'choiceDigest'=q.choice_digest
    and c.command_kind='absence' and c.semantic_body=q.choice_json->'canonicalSemanticBody'
    and c.semantic_digest=public.static_weekly_digest_jsonb(c.semantic_body)
    and c.expected_revision=q.expected_revision
    and proof_date between c.start_date and c.end_date
    and proof_overlay->>'replacedPersonId'=c.employee_id::text
    and proof_overlay#>'{substitute,slotId}'=chosen.day->'capacityId'
    and proof_overlay#>'{substitute,shift}'=chosen.day->'shift'
    and proof_overlay#>'{substitute,lunch}'=chosen.day->'lunch'
    and proof_overlay#>'{substitute,confirmationReference}'=chosen.day->'confirmationReference'
    and ((c.state in ('PREPARING','PREPARED')
          and c.operation_id::text=p_envelope#>>'{semantic_snapshot,originalCommand,operationId}')
     or (c.state='ACCEPTED' and exists(select 1 from custodial_coverall.accepted_days a
       where a.operation_id=c.operation_id and a.service_date=proof_date and a.day_json=chosen.day
        and a.publication_id=p_publication and a.accepted_revision=c.accepted_revision
        and not exists(select 1 from custodial_coverall.cancellations z
         where z.original_operation_id=a.operation_id and z.service_date=a.service_date))));
  if proof_count=1 then
   select value into proof_recipient from jsonb_array_elements(proof_input->'roster')
 where value->>'personId'=proof_employee;
select value into proof_helper from jsonb_array_elements(proof_input->'roster')
 where value->>'slotId'='36829381-70d7-521b-9f14-bad0af16ba87';
select value into proof_old_loan from jsonb_array_elements(proof_plan->'lunchPlans')
 where value->'recipientSlotId'=proof_recipient->'slotId';
select value into proof_new_loan from jsonb_array_elements(proof_overlay->'lunchPlans')
 where value->'recipientSlotId'=proof_choice->'capacityId';
proof_window:=proof_old_loan->'window';
proof_available:=coalesce(
 proof_overlay->>'schema'='custodial.approved-manual-coverall-overlay.v1'
 and proof_overlay->'serviceDate'=proof_choice->'serviceDate'
 and proof_input->'serviceDate'=proof_choice->'serviceDate'
 and proof_input->'weekday'=to_jsonb(extract(dow from proof_date)::integer)
 and proof_source#>'{version,manualGroupRatingAuthority,acceptedSevenOnCallLunch}'=($audit91_named${"schema":"custodial.accepted-seven-on-call-lunch.v1","acceptedCandidateSha256":"22d067bd595e2450bb32cd36903df94628eb6df055a44f992b3aba9f242bbee7","manualDataDigest":"fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58","ownerDecisionSha256":"9bb0477082d46afeadb314eaed46e192729e2ab850c95e0a6294ceea96b462d5","helperSlotId":"36829381-70d7-521b-9f14-bad0af16ba87","helperEmployeeId":"77d50e9a-6338-43b1-aed5-9f47d7129466","locationCode":"HERPETARIUM","locationId":"7a6ef424-142e-4d0b-9202-8007c3283ae7","coverage":"ON_CALL_LUNCH_RELIEF_ONLY","normalAssignmentEligibilityChanged":false,"newMandatoryCleaningRoute":false,"phoneNFCPermissionChanged":false,"windows":[{"dayOfWeek":5,"normalOwnerSlotId":"ae56a131-e2fd-5465-8ab8-6e5dbf543204","start":"10:00","end":"11:00"},{"dayOfWeek":6,"normalOwnerSlotId":"5d2d2a0e-230f-5b03-9867-2e4c2826871f","start":"12:30","end":"13:30"},{"dayOfWeek":0,"normalOwnerSlotId":"5d2d2a0e-230f-5b03-9867-2e4c2826871f","start":"12:30","end":"13:30"}]}$audit91_named$::jsonb)
 and proof_recipient->>'slotId'<>proof_choice->>'capacityId'
 and proof_helper->>'personId'='77d50e9a-6338-43b1-aed5-9f47d7129466'
 and proof_choice->'actualHoursConfirmed'='true'::jsonb
 and nullif(btrim(proof_choice->>'confirmationReference'),'') is not null
 and proof_choice->'shift'=proof_recipient->'shift'
 and proof_choice->'lunch'=proof_recipient->'lunch'
 and proof_choice->'lunch'=proof_window
 and proof_choice->'lunchCovererSlotId'=proof_helper->'slotId'
 and proof_old_loan->'covererSlotId'=proof_helper->'slotId'
 and proof_old_loan->'areas' ? 'HERPETARIUM'
 and proof_new_loan=proof_old_loan||jsonb_build_object('recipientSlotId',proof_choice->'capacityId')
 and (proof_window->>'end')::time-(proof_window->>'start')::time=interval '1 hour'
 and exists(select 1 from jsonb_array_elements(($audit91_named${"schema":"custodial.accepted-seven-on-call-lunch.v1","acceptedCandidateSha256":"22d067bd595e2450bb32cd36903df94628eb6df055a44f992b3aba9f242bbee7","manualDataDigest":"fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58","ownerDecisionSha256":"9bb0477082d46afeadb314eaed46e192729e2ab850c95e0a6294ceea96b462d5","helperSlotId":"36829381-70d7-521b-9f14-bad0af16ba87","helperEmployeeId":"77d50e9a-6338-43b1-aed5-9f47d7129466","locationCode":"HERPETARIUM","locationId":"7a6ef424-142e-4d0b-9202-8007c3283ae7","coverage":"ON_CALL_LUNCH_RELIEF_ONLY","normalAssignmentEligibilityChanged":false,"newMandatoryCleaningRoute":false,"phoneNFCPermissionChanged":false,"windows":[{"dayOfWeek":5,"normalOwnerSlotId":"ae56a131-e2fd-5465-8ab8-6e5dbf543204","start":"10:00","end":"11:00"},{"dayOfWeek":6,"normalOwnerSlotId":"5d2d2a0e-230f-5b03-9867-2e4c2826871f","start":"12:30","end":"13:30"},{"dayOfWeek":0,"normalOwnerSlotId":"5d2d2a0e-230f-5b03-9867-2e4c2826871f","start":"12:30","end":"13:30"}]}$audit91_named$::jsonb)->'windows') w
  where w->'normalOwnerSlotId'=proof_recipient->'slotId' and w->'dayOfWeek'=proof_input->'weekday'
   and w->'start'=proof_window->'start' and w->'end'=proof_window->'end')
 and (select range_agg(tsrange(proof_date+(c#>>'{window,start}')::time,
                                proof_date+(c#>>'{window,end}')::time,'[)'))
      from jsonb_array_elements(proof_plan->'coverage') c
      where c#>'{owners,HERPETARIUM}'=proof_helper->'slotId')
     @> tsrange(proof_date+(proof_window->>'start')::time,proof_date+(proof_window->>'end')::time,'[)')
 and (select range_agg(tsrange(proof_date+(c#>>'{window,start}')::time,
                                proof_date+(c#>>'{window,end}')::time,'[)'))
      from jsonb_array_elements(proof_plan->'phaseOwners') c
      where c#>'{owners,HERPETARIUM}'=proof_recipient->'slotId')
     @> tsrange(proof_date+(proof_window->>'start')::time,proof_date+(proof_window->>'end')::time,'[)')
,false);
   if proof_available then
    select count(*)=1 into proof_available from (
      -- Independent retained evidence. The five owner replay inputs are an upper bound.
-- A digest match never substitutes for the stored acceptance and its dated facts.
select p.projection_envelope envelope, original.document_json document
from public.weekly_schedule_compiled_projections p
join public.weekly_schedule_lunch_documents original using(projection_id)
join public.static_weekly_staffing_command_receipts receipt on receipt.event_kind='ACCEPTED'
 and receipt.receipt_json#>>array['projections',p.week_start::text,'projection_id']=p.projection_id::text
join public.static_weekly_staffing_commands accepted on accepted.operation_id=receipt.operation_id
join public.static_weekly_staffing_staged_candidates staged on staged.operation_id=accepted.operation_id
 and staged.service_date=p.week_start and staged.candidate_kind='projection'
cross join lateral jsonb_array_elements(p.projection_envelope#>'{authority,datedDayBases}') stored(day)
where p.projection_id=(proof_choice->>'retainedProjectionId')::uuid
 and p.publication_id=p_publication and p.week_start=proof_frame and p.week_end=proof_frame+6
 and p.version_id::text=proof_source#>>'{version,id}'
 and p.projection_envelope->>'database_projection_identity'=proof_choice->>'retainedEnvelopeIdentity'
 and p.projection_envelope->>'database_projection_identity'
     =public.static_weekly_digest_jsonb(p.projection_envelope-'database_projection_identity')
 and p.projection_envelope#>'{authority,compilerInput}'=proof_source
 and stored.day->>'kind'='ABSENCE' and stored.day->'serviceDate'=proof_choice->'serviceDate'
 and stored.day->'input'=proof_input and stored.day->'plan'=proof_plan
 and proof_input->>'inputDigest'=public.static_weekly_digest_jsonb(proof_input-'inputDigest')
 and proof_plan->>'planDigest'=proof_choice->>'retainedPlanDigest'
 and proof_plan->>'planDigest'=public.static_weekly_digest_jsonb(proof_plan-'planDigest')
 and (proof_date::text,proof_input->>'inputDigest',proof_plan->>'planDigest') in (
 ('2026-12-18','c5af8bb46bf6e813f908c7c63923c00275f748e81fc0d766ce689edadc497a30','eb4c08f2eb1a28536cce326b935ea424c2e0d7303e9fb5fbb3475ef1d7793371'),
 ('2026-12-19','1ac38390a68f27712cd366a69132c101a72be2b62563c99288f5f97815da055c','9399d60468b405638c9d689369c8b7b9b7e8f78ee005190c56b8955663273a09'),
 ('2026-12-19','09ec51031ff97853726c52f221c6dcdf72fd2ef175d6102e16131487bfd1b8cb','42cde5d3754662ff37e89cad12468c1e1f825d68fedad52c1259bc0274f6725e'),
 ('2026-12-19','0e6d502551947b8441b440936c789932e0eb63b324a816efa87c0d15795d2753','896e3e1f7af5ad661255c31c1476c5dfa92f45290d1c8b0ed1b16e2a4f05029d'),
 ('2026-12-20','de79c8b7d8be082551f6be7edb057424f8d4d0412c1cfabfe595acbbd8f44349','b68687a93a8184d85acc69156a04ecd2e562202366fa1b02729fd26f3d246240')
 )
 and accepted.state='ACCEPTED' and accepted.command_kind='absence'
 and accepted.accepted_revision<=proof_revision
 and proof_input->'absentPersonIds' ? accepted.employee_id::text
 and receipt.semantic_digest=accepted.semantic_digest
 and receipt.receipt_json=accepted.accepted_receipt
 and receipt.receipt_digest=public.static_weekly_digest_jsonb(receipt.receipt_json)
 and receipt.receipt_json->>'event'='ACCEPTED'
 and receipt.receipt_json->>'operation_id'=accepted.operation_id::text
 and receipt.receipt_json->>'semantic_digest'=accepted.semantic_digest
 and receipt.receipt_json->>'authority_revision'=accepted.accepted_revision::text
 and receipt.receipt_json#>>array['projections',p.week_start::text,'publication_id']=p_publication::text
 and receipt.receipt_json#>>array['projections',p.week_start::text,'projection_identity']=proof_choice->>'retainedEnvelopeIdentity'
 and receipt.receipt_json#>>array['projections',p.week_start::text,'lunch_document_identity']=original.document_identity
 and original.document_json->>'document_identity'=original.document_identity
 and original.document_json->>'document_identity'=public.static_weekly_digest_jsonb(original.document_json-'document_identity')
 and original.document_json->>'base_authority_digest'=p.projection_envelope->>'authority_digest'
 and original.document_json->>'base_replay_digest'=p.projection_envelope->>'replay_digest'
 and staged.payload_json->'envelope'=p.projection_envelope
 and staged.payload_digest=public.static_weekly_digest_jsonb(staged.payload_json)
 and (select jsonb_agg(a.employee_id::text order by a.employee_id)
      from public.static_weekly_staffing_absences a
      join public.static_weekly_staffing_commands owner on owner.operation_id=a.accepted_operation_id
      where proof_date between a.start_date and a.end_date and a.absence_id=a.accepted_operation_id
       and a.accepted_revision<=proof_revision and owner.state='ACCEPTED' and owner.command_kind='absence'
       and owner.employee_id=a.employee_id and owner.accepted_revision=a.accepted_revision
       and not exists(select 1 from public.static_weekly_staffing_absence_cancellations reversed
        where reversed.absence_id=a.absence_id and proof_date between reversed.remaining_start_date and reversed.remaining_end_date)
 )=proof_input->'absentPersonIds'
    ) original
    cross join lateral jsonb_array_elements(original.document->'loans') old_loan
    cross join lateral jsonb_array_elements(original.document->'responsibilities') old_relief
    cross join lateral jsonb_array_elements(old_relief->'segments') old_segment
    cross join lateral jsonb_array_elements(original.envelope->'assignments') old_work
    where old_loan->'service_date'=responsibility->'service_date'
     and old_loan->'normal_owner_slot_id'=proof_recipient->'slotId'
     and old_loan->'normal_owner_person_id'=proof_recipient->'personId'
     and old_loan->'helper_slot_ids'=loan->'helper_slot_ids'
     and old_loan->>'status'='PLANNED'
     and old_relief->'loan_id'=old_loan->'loan_id'
     and old_relief->'normal_owner_slot_id'=proof_recipient->'slotId'
     and old_relief->'normal_owner_person_id'=proof_recipient->'personId'
     and old_relief-array['loan_id','responsibility_id','normal_owner_slot_id','normal_owner_person_id','segments']
       =responsibility-array['loan_id','responsibility_id','normal_owner_slot_id','normal_owner_person_id','normal_owner_capacity_id','segments']
     and old_segment-array['workId','planWorkId']=segment-array['workId','planWorkId']
     and segment->'window'=proof_window and segment->'normalWindow'=proof_window
     and old_work->'service_date'=responsibility->'service_date'
     and old_work->'plan_work_id'=old_segment->'planWorkId' and old_work->'work_id'=old_segment->'workId'
     and old_work->>'status'='assigned' and old_work->'owner_slot_id'=proof_recipient->'slotId'
     and old_work->'owner_person_id'=proof_recipient->'personId'
     and base_work->'capacity_id'=responsibility->'normal_owner_capacity_id'
     and base_work->>'owner_kind'='CONTRACTOR_CAPACITY'
     and (old_work->'work_snapshot')-array['workId','serviceEffortProvenance']
       =(base_work->'work_snapshot')-array['workId','serviceEffortProvenance']
     and (base_work#>>'{work_snapshot,serviceEffortProvenance}'=old_work#>>'{work_snapshot,serviceEffortProvenance}'
      or (left(base_work#>>'{work_snapshot,serviceEffortProvenance}',
          length(old_work#>>'{work_snapshot,serviceEffortProvenance}'))=old_work#>>'{work_snapshot,serviceEffortProvenance}'
       and substring(base_work#>>'{work_snapshot,serviceEffortProvenance}'
          from length(old_work#>>'{work_snapshot,serviceEffortProvenance}')+1) ~ '^;dated-group-budget:[0-9a-f]{64}$'));
   end if;
  end if;
 end if;
end if;
   if not ((helper->'qualifications') @> (base_work#>'{work_snapshot,requiredQualifications}'))$seam91$),
   ($seam91$WHERE scope->'dayOfWeek'=responsibility->'day_of_week' AND scope->'normalOwnerSlotId'=responsibility->'normal_owner_slot_id'$seam91$,
    $seam91$WHERE scope->'dayOfWeek'=responsibility->'day_of_week'
         AND (scope->'normalOwnerSlotId'=responsibility->'normal_owner_slot_id'
          OR (proof_available AND scope->'normalOwnerSlotId'=proof_recipient->'slotId'))$seam91$)
  ) edits(old_text,new_text) LOOP
   IF length(changed)-length(replace(changed,seam.old_text,''))<>length(seam.old_text) THEN
    RAISE EXCEPTION 'Audit 91 exact SQL seam differs: %',sig;
   END IF;
   changed:=replace(changed,seam.old_text,seam.new_text);
  END LOOP;
  EXECUTE changed;
 END LOOP;
 FOR item IN SELECT * FROM (VALUES
   ('public.static_weekly_coverall_assert_retained_day(uuid,uuid,jsonb,uuid)','773fcb0a6deade30f79e2027e94286c25b33808d892e6b64dbd4f5533523f7bf','d82b48de16ed132d686a5f57b3728c75953224487d9ac17246a950c6d8f44a69'),
   ('public.static_weekly_manual_assert_native_lunch(uuid,jsonb,jsonb,uuid,date)','028bb6256c9ca777f562aca1f3975b340739ffb5e0fbcc069edc05141e69cfcb','24ec32cbba38e097b4bdd4a7d7ec0786c5658cef794024a429bbda41accc4473'),
   ('custodial_coverall.assert_dated_staffing_lunch(uuid,jsonb,jsonb,uuid,date)','4b4428d095817913b62baacae20115252d1ef01714f5b522aecc387e4e626132','215d461be4b6dfee43ab4e42c81bf7101e00f8dd7d7790c3043b2c6ee28711f3'),
   ('custodial_coverall.lunch_validator_fingerprint()','0d34dffb4008be8a82988898d35e85c2f7057ad676f6f0673cea231c1f4a8f8a','0d34dffb4008be8a82988898d35e85c2f7057ad676f6f0673cea231c1f4a8f8a'),
   ('custodial_coverall.dated_staffing_lunch_fingerprint()','fca1db8988640c7ab2701c40ba27a0c26d94af743b9943fc49eb3b5691d0fb00','fca1db8988640c7ab2701c40ba27a0c26d94af743b9943fc49eb3b5691d0fb00'),
   ('public.static_weekly_v8_assert_lunch_document(uuid,jsonb)','6cc9a3a32bcc1456402341e99c413320d5b414f5097c34b60265ab2e48190023','6cc9a3a32bcc1456402341e99c413320d5b414f5097c34b60265ab2e48190023')
 ) signatures(identity,before_sha,after_sha) LOOP
  IF public.static_weekly_digest_text(pg_get_functiondef(item.identity::regprocedure)) IS DISTINCT FROM item.after_sha THEN
   RAISE EXCEPTION 'Audit 91 postimage fingerprint differs: %',item.identity;
  END IF;
 END LOOP;
END $audit91$;
COMMIT;
