-- Local review only. Apply after the current dated lunch and midpoint
-- validations. Retain the approved weekly source, physical qualifications,
-- registered choice, two original absences and the actual accepted receipt.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $appointment$
DECLARE item record; seam record; original text; revised text;
BEGIN
 FOR item IN SELECT * FROM (VALUES
 ('custodial_coverall.assert_dated_staffing_lunch(uuid,jsonb,jsonb,uuid,date)','1d92e71acb4cb2394c574e0a28d88f771667b4e3b28aa099d8ea2c71f00be8d9','cb810832db0872a29847a08ba8b4c1a7dffaf472ba857740d38698502bcb7407'),
 ('public.static_weekly_coverall_assert_retained_day(uuid,uuid,jsonb,uuid)','d82b48de16ed132d686a5f57b3728c75953224487d9ac17246a950c6d8f44a69','5f907fa296e0fdd8cccea0fcff9971ab31a936866d541a4657a6e61c8947556d'),
 ('public.static_weekly_manual_assert_native_lunch(uuid,jsonb,jsonb,uuid,date)','24ec32cbba38e097b4bdd4a7d7ec0786c5658cef794024a429bbda41accc4473','584d33d75790f3dba5bfc1a1947618351dba588e778da4ef332174b5b9f3f98f')
 ) signatures(identity,before_sha,after_sha) LOOP
  original:=pg_get_functiondef(item.identity::regprocedure);
  IF public.static_weekly_digest_text(original) IS DISTINCT FROM item.before_sha THEN
   RAISE EXCEPTION 'Unexpected lunch validation definition %',item.identity;
  END IF;
  revised:=original;
  FOR seam IN SELECT * FROM (VALUES
   ($seam$if responsibility->>'service_date' in ('2026-12-18','2026-12-19','2026-12-20')$seam$,$seam$if (responsibility->>'service_date')::date between p_week and p_week+6$seam$),
   ($seam$       AND EXISTS(SELECT 1 FROM jsonb_array_elements($accepted_seven_on_call${"schema":"custodial.accepted-seven-on-call-lunch.v1","acceptedCandidateSha256":"22d067bd595e2450bb32cd36903df94628eb6df055a44f992b3aba9f242bbee7","manualDataDigest":"fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58","ownerDecisionSha256":"9bb0477082d46afeadb314eaed46e192729e2ab850c95e0a6294ceea96b462d5","helperSlotId":"36829381-70d7-521b-9f14-bad0af16ba87","helperEmployeeId":"77d50e9a-6338-43b1-aed5-9f47d7129466","locationCode":"HERPETARIUM","locationId":"7a6ef424-142e-4d0b-9202-8007c3283ae7","coverage":"ON_CALL_LUNCH_RELIEF_ONLY","normalAssignmentEligibilityChanged":false,"newMandatoryCleaningRoute":false,"phoneNFCPermissionChanged":false,"windows":[{"dayOfWeek":5,"normalOwnerSlotId":"ae56a131-e2fd-5465-8ab8-6e5dbf543204","start":"10:00","end":"11:00"},{"dayOfWeek":6,"normalOwnerSlotId":"5d2d2a0e-230f-5b03-9867-2e4c2826871f","start":"12:30","end":"13:30"},{"dayOfWeek":0,"normalOwnerSlotId":"5d2d2a0e-230f-5b03-9867-2e4c2826871f","start":"12:30","end":"13:30"}]}$accepted_seven_on_call$::jsonb->'windows') scope
        WHERE scope->'dayOfWeek'=responsibility->'day_of_week'
         AND (scope->'normalOwnerSlotId'=responsibility->'normal_owner_slot_id'
          OR (proof_available AND scope->'normalOwnerSlotId'=proof_recipient->'slotId'))
         AND scope->'start'=responsibility->'coverage_start' AND scope->'end'=responsibility->'coverage_end')
$seam$,$seam$       -- Standing appointments retain their original source. A dated
       -- appointment must also match the validated plan, helper and hour.
       AND (
       EXISTS(SELECT 1 FROM jsonb_array_elements($accepted_seven_on_call${"schema":"custodial.accepted-seven-on-call-lunch.v1","acceptedCandidateSha256":"22d067bd595e2450bb32cd36903df94628eb6df055a44f992b3aba9f242bbee7","manualDataDigest":"fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58","ownerDecisionSha256":"9bb0477082d46afeadb314eaed46e192729e2ab850c95e0a6294ceea96b462d5","helperSlotId":"36829381-70d7-521b-9f14-bad0af16ba87","helperEmployeeId":"77d50e9a-6338-43b1-aed5-9f47d7129466","locationCode":"HERPETARIUM","locationId":"7a6ef424-142e-4d0b-9202-8007c3283ae7","coverage":"ON_CALL_LUNCH_RELIEF_ONLY","normalAssignmentEligibilityChanged":false,"newMandatoryCleaningRoute":false,"phoneNFCPermissionChanged":false,"windows":[{"dayOfWeek":5,"normalOwnerSlotId":"ae56a131-e2fd-5465-8ab8-6e5dbf543204","start":"10:00","end":"11:00"},{"dayOfWeek":6,"normalOwnerSlotId":"5d2d2a0e-230f-5b03-9867-2e4c2826871f","start":"12:30","end":"13:30"},{"dayOfWeek":0,"normalOwnerSlotId":"5d2d2a0e-230f-5b03-9867-2e4c2826871f","start":"12:30","end":"13:30"}]}$accepted_seven_on_call$::jsonb->'windows') scope
        WHERE scope->'dayOfWeek'=responsibility->'day_of_week'
         AND (scope->'normalOwnerSlotId'=responsibility->'normal_owner_slot_id'
          OR (proof_available AND scope->'normalOwnerSlotId'=proof_recipient->'slotId'))
         AND scope->'start'=responsibility->'coverage_start' AND scope->'end'=responsibility->'coverage_end')
       OR (
        (responsibility->>'coverage_end')::time-(responsibility->>'coverage_start')::time=interval '1 hour'
        AND (
         (responsibility ? 'normal_owner_capacity_id' AND proof_available IS TRUE
          AND proof_choice->'capacityId'=responsibility->'normal_owner_slot_id'
          AND proof_window=jsonb_build_object('start',responsibility->'coverage_start','end',responsibility->'coverage_end'))
         OR (
          responsibility ? 'normal_owner_person_id' AND NOT (responsibility ? 'normal_owner_capacity_id')
          AND (SELECT count(*)=1
           FROM jsonb_array_elements(p_envelope#>'{authority,datedDayBases}') b(dated)
           CROSS JOIN LATERAL jsonb_array_elements(dated#>'{input,lunches}') z(requested)
           CROSS JOIN LATERAL jsonb_array_elements(dated#>'{plan,lunchPlans}') t(selected)
           WHERE dated->>'kind' IN ('ABSENCE','COVERALL')
            AND dated->'serviceDate'=responsibility->'service_date'
            AND dated#>'{input,serviceDate}'=dated->'serviceDate' AND dated#>'{plan,serviceDate}'=dated->'serviceDate'
            AND dated#>'{input,weekday}'=responsibility->'day_of_week'
            AND dated#>>'{input,manualDataDigest}'='fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58'
            AND jsonb_array_length(dated#>'{input,absentPersonIds}') BETWEEN 1 AND 2
            AND dated#>'{plan,inputDigest}'=dated#>'{input,inputDigest}'
            AND dated#>>'{input,inputDigest}'=public.static_weekly_digest_jsonb((dated->'input')-'inputDigest')
            AND dated#>>'{plan,planDigest}'=public.static_weekly_digest_jsonb((dated->'plan')-'planDigest')
            AND selected->'recipientSlotId'=responsibility->'normal_owner_slot_id'
            AND selected->'covererSlotId'=responsibility->'coverer_slot_id'
            AND selected->'window'=jsonb_build_object('start',responsibility->'coverage_start','end',responsibility->'coverage_end')
            AND selected->'areas' ? 'HERPETARIUM' AND requested->'window'=selected->'window'
            AND requested->'recipientSlotId'=selected->'recipientSlotId'
            AND requested->'candidateSlotIds' ? (responsibility->>'coverer_slot_id')
            AND EXISTS (SELECT FROM jsonb_array_elements(dated#>'{input,roster}') r(member)
              WHERE member->'slotId'=responsibility->'normal_owner_slot_id'
              AND member->'personId'=responsibility->'normal_owner_person_id' AND member->'lunch'=selected->'window')
            AND EXISTS (SELECT FROM jsonb_array_elements(dated#>'{input,roster}') r(member)
              WHERE member->'slotId'=responsibility->'coverer_slot_id'
              AND member->'personId'=responsibility->'coverer_person_id')
          )
         )
        )
       ))
$seam$),
   ($seam$       -- Only the three owner-approved ON-CALL loans, with unchanged normal$seam$,$seam$       -- Named standing or verified dated ON-CALL relief, with unchanged normal$seam$),
   ($seam$     and (base_work#>>'{work_snapshot,serviceEffortProvenance}'=old_work#>>'{work_snapshot,serviceEffortProvenance}'
      or (left(base_work#>>'{work_snapshot,serviceEffortProvenance}',
          length(old_work#>>'{work_snapshot,serviceEffortProvenance}'))=old_work#>>'{work_snapshot,serviceEffortProvenance}'
       and substring(base_work#>>'{work_snapshot,serviceEffortProvenance}'
          from length(old_work#>>'{work_snapshot,serviceEffortProvenance}')+1) ~ '^;dated-group-budget:[0-9a-f]{64}$'));
$seam$,$seam$     -- The original duty may already belong to the accepted two-absence
     -- plan. Replace only that plan's exact suffix with the confirmed
     -- overlay digest. All physical work and effort fields above must match.
     and proof_plan->>'planDigest' ~ '^[0-9a-f]{64}$'
     and proof_overlay->>'overlayDigest' ~ '^[0-9a-f]{64}$'
     and proof_overlay->>'overlayDigest'=public.static_weekly_digest_jsonb(proof_overlay-'overlayDigest')
     and base_work#>>'{work_snapshot,serviceEffortProvenance}'=
       (case when position(';dated-group-budget:' in old_work#>>'{work_snapshot,serviceEffortProvenance}')=0
        then old_work#>>'{work_snapshot,serviceEffortProvenance}'
        when old_work#>>'{work_snapshot,serviceEffortProvenance}'=
          split_part(old_work#>>'{work_snapshot,serviceEffortProvenance}',';dated-group-budget:',1)
          ||';dated-group-budget:'||(proof_plan->>'planDigest')
        then split_part(old_work#>>'{work_snapshot,serviceEffortProvenance}',';dated-group-budget:',1)
       end)||';dated-group-budget:'||(proof_overlay->>'overlayDigest');
$seam$),
   ($seam$ and exists(select 1 from jsonb_array_elements(($audit91_named${"schema":"custodial.accepted-seven-on-call-lunch.v1","acceptedCandidateSha256":"22d067bd595e2450bb32cd36903df94628eb6df055a44f992b3aba9f242bbee7","manualDataDigest":"fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58","ownerDecisionSha256":"9bb0477082d46afeadb314eaed46e192729e2ab850c95e0a6294ceea96b462d5","helperSlotId":"36829381-70d7-521b-9f14-bad0af16ba87","helperEmployeeId":"77d50e9a-6338-43b1-aed5-9f47d7129466","locationCode":"HERPETARIUM","locationId":"7a6ef424-142e-4d0b-9202-8007c3283ae7","coverage":"ON_CALL_LUNCH_RELIEF_ONLY","normalAssignmentEligibilityChanged":false,"newMandatoryCleaningRoute":false,"phoneNFCPermissionChanged":false,"windows":[{"dayOfWeek":5,"normalOwnerSlotId":"ae56a131-e2fd-5465-8ab8-6e5dbf543204","start":"10:00","end":"11:00"},{"dayOfWeek":6,"normalOwnerSlotId":"5d2d2a0e-230f-5b03-9867-2e4c2826871f","start":"12:30","end":"13:30"},{"dayOfWeek":0,"normalOwnerSlotId":"5d2d2a0e-230f-5b03-9867-2e4c2826871f","start":"12:30","end":"13:30"}]}$audit91_named$::jsonb)->'windows') w
  where w->'normalOwnerSlotId'=proof_recipient->'slotId' and w->'dayOfWeek'=proof_input->'weekday'
   and w->'start'=proof_window->'start' and w->'end'=proof_window->'end')
$seam$,$seam$ and proof_input->>'manualDataDigest'='fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58'
 and proof_input->'inputDigest'=proof_plan->'inputDigest'
 and proof_input->'serviceDate'=proof_plan->'serviceDate'
 and jsonb_array_length(proof_input->'absentPersonIds')=2
 and proof_helper->>'slotId'='36829381-70d7-521b-9f14-bad0af16ba87'
 and proof_helper->'slotId'<>proof_recipient->'slotId'
 and proof_helper#>>'{shift,start}'<=proof_window->>'start'
 and proof_helper#>>'{shift,end}'>=proof_window->>'end'
 and (proof_helper#>>'{lunch,end}'<=proof_window->>'start' or proof_helper#>>'{lunch,start}'>=proof_window->>'end')
 and (select count(*)=1 from jsonb_array_elements(proof_input->'lunches') request
      where request->'recipientSlotId'=proof_recipient->'slotId'
       and request->'window'=proof_window and request->'candidateSlotIds' ? (proof_helper->>'slotId'))
$seam$),
   ($seam$ and (proof_date::text,proof_input->>'inputDigest',proof_plan->>'planDigest') in (
 ('2026-12-18','c5af8bb46bf6e813f908c7c63923c00275f748e81fc0d766ce689edadc497a30','eb4c08f2eb1a28536cce326b935ea424c2e0d7303e9fb5fbb3475ef1d7793371'),
 ('2026-12-19','1ac38390a68f27712cd366a69132c101a72be2b62563c99288f5f97815da055c','9399d60468b405638c9d689369c8b7b9b7e8f78ee005190c56b8955663273a09'),
 ('2026-12-19','09ec51031ff97853726c52f221c6dcdf72fd2ef175d6102e16131487bfd1b8cb','42cde5d3754662ff37e89cad12468c1e1f825d68fedad52c1259bc0274f6725e'),
 ('2026-12-19','0e6d502551947b8441b440936c789932e0eb63b324a816efa87c0d15795d2753','896e3e1f7af5ad661255c31c1476c5dfa92f45290d1c8b0ed1b16e2a4f05029d'),
 ('2026-12-20','de79c8b7d8be082551f6be7edb057424f8d4d0412c1cfabfe595acbbd8f44349','b68687a93a8184d85acc69156a04ecd2e562202366fa1b02729fd26f3d246240')
 )
$seam$,$seam$ and proof_plan->'absentPersonIds'=proof_input->'absentPersonIds'
 and proof_input->>'serviceDate'=proof_date::text
 and proof_input->>'sourceDigest'=public.static_weekly_digest_jsonb(proof_source)
$seam$),
   ($seam$The five owner replay inputs are an upper bound.$seam$,$seam$Match the actual accepted pair, roster, day, named loan and receipt.$seam$)
  ) edits(before_text,after_text) LOOP
   IF position(seam.before_text in revised)>0 THEN
    revised:=replace(revised,seam.before_text,seam.after_text);
   END IF;
  END LOOP;
  IF public.static_weekly_digest_text(revised) IS DISTINCT FROM item.after_sha THEN
   RAISE EXCEPTION 'Unexpected result editing %',item.identity;
  END IF;
  EXECUTE revised;
  IF public.static_weekly_digest_text(pg_get_functiondef(item.identity::regprocedure)) IS DISTINCT FROM item.after_sha THEN
   RAISE EXCEPTION 'Unexpected installed definition %',item.identity;
  END IF;
 END LOOP;
END $appointment$;
COMMIT;
