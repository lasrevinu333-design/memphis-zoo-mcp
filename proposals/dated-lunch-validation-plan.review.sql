-- Scheduler 107 dated lunch validation review. Apply after the exact Audit 98 reader.
-- The existing dated fingerprint incorporates the changed validator definition.
-- Existing admission evidence stays immutable and older rows still replay every check.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $audit107$
DECLARE
 validator regprocedure := to_regprocedure('custodial_coverall.assert_dated_staffing_lunch(uuid,jsonb,jsonb,uuid,date)');
 definition text;
 predecessor constant text := $before$ perform public.static_weekly_manual_assert_lunch_lineage(p_envelope,p_document,p_publication,p_week);$before$;
 successor constant text := $after$ <<dated_lunch_lineage>>
declare retention jsonb:=p_envelope#>'{authority,lunchIdentityRetention}';prior jsonb;loan jsonb;old_loan jsonb;r jsonb;intent jsonb;
 record jsonb;fresh text;area_id text;expected jsonb;actual jsonb;expected_evidence jsonb;target text;edge jsonb;
 cost integer;total_cost integer;source jsonb:=p_envelope#>'{authority,compilerInput}';
 projection_assignments jsonb:=p_envelope->'assignments';
 projection_availability jsonb:=p_envelope#>'{authority,projectionAvailability}';
 overlay_input_digest jsonb:=p_envelope#>'{authority,overlayInputDigest}';
 proximity_edges jsonb:=source->'proximity';
 loans jsonb:=p_document->'loans';
 responsibilities jsonb:=p_document->'responsibilities';
 notification_intents jsonb:=p_document->'notification_intents';
 verified_by_pair jsonb; proximity_examined boolean:=false;

begin
 if p_envelope->>'replay_digest' is distinct from public.static_weekly_digest_jsonb(jsonb_build_object(
  'projectionAssignments',projection_assignments,'lunchDocument',p_document-array['base_authority_digest','base_replay_digest','document_identity']))
 then raise exception 'Manual native complete lunch replay differs';end if;
 if retention is not null then
  perform public.static_weekly_assert_exact_object(retention,array['schema','priorProjectionId','priorDocumentIdentity','loans','requiresSqlOwnerCurrentnessCheck'],array['schema','priorProjectionId','priorDocumentIdentity','loans','requiresSqlOwnerCurrentnessCheck'],'manual native retained lunch lineage');
  if retention->>'schema' is distinct from 'custodial.approved-manual-lunch-identity-retention.v1'
   or retention->'requiresSqlOwnerCurrentnessCheck' is distinct from 'true'::jsonb or jsonb_typeof(retention->'loans') is distinct from 'array'
   or (select count(*)<>count(distinct v->>'loanId') from jsonb_array_elements(retention->'loans') v)
  then raise exception 'Manual native retained lunch lineage malformed';end if;
  select l.document_json into strict prior from public.weekly_schedule_compiled_projections p join public.weekly_schedule_lunch_documents l using(projection_id)
   where p.projection_id=(retention->>'priorProjectionId')::uuid and p.publication_id=p_publication and p.week_start=p_week and p.week_end=p_week+6
    and p.version_id::text=p_envelope#>>'{authority,sourceVersionId}' and l.document_identity=retention->>'priorDocumentIdentity';
 end if;
 for loan in select value from jsonb_array_elements(loans) loop
  fresh:=public.static_weekly_digest_text(public.static_weekly_manual_identity_json(jsonb_build_object(
   'policy','owner-20260921-two-nearby-full-hour-v1','input',overlay_input_digest,
   'serviceDate',loan->'service_date','ownerSlotId',loan->'normal_owner_slot_id','start',loan->'coverage_start','end',loan->'coverage_end')));
  select v into record from jsonb_array_elements(coalesce(retention->'loans','[]')) v where v->'loanId'=loan->'loan_id';
  if record is not null then
   if record is distinct from jsonb_build_object('serviceDate',loan->'service_date','normalOwnerSlotId',loan->'normal_owner_slot_id','loanId',loan->'loan_id') then raise exception 'Manual native retained loan scope changed';end if;
   select v into strict old_loan from jsonb_array_elements(prior->'loans') v where v->'loan_id'=loan->'loan_id';
   if loan-array['loan_id','total_distance_minutes'] is distinct from old_loan-array['loan_id','total_distance_minutes'] then raise exception 'Manual native retained loan changed its helper or actual hour';end if;
   select coalesce(jsonb_agg(v-array['loan_id','responsibility_id','proximity_evidence'] order by (v-array['loan_id','responsibility_id','proximity_evidence'])::text),'[]') into expected from jsonb_array_elements(prior->'responsibilities') v where v->'loan_id'=loan->'loan_id';
   select coalesce(jsonb_agg(v-array['loan_id','responsibility_id','proximity_evidence'] order by (v-array['loan_id','responsibility_id','proximity_evidence'])::text),'[]') into actual from jsonb_array_elements(responsibilities) v where v->'loan_id'=loan->'loan_id';
   if actual is distinct from expected then raise exception 'Manual native retained physical lunch duties changed';end if;
   select coalesce(jsonb_agg(v-array['loan_id','notification_key'] order by (v-array['loan_id','notification_key'])::text),'[]') into expected from jsonb_array_elements(prior->'notification_intents') v where v->'loan_id'=loan->'loan_id';
   select coalesce(jsonb_agg(v-array['loan_id','notification_key'] order by (v-array['loan_id','notification_key'])::text),'[]') into actual from jsonb_array_elements(notification_intents) v where v->'loan_id'=loan->'loan_id';
   if actual is distinct from expected then raise exception 'Manual native retained delivery identities changed';end if;
  elsif loan->>'loan_id' is distinct from fresh then raise exception 'Manual native fresh loan key or retained immutable lineage differs';end if;
  total_cost:=0;
  for r in select value from jsonb_array_elements(responsibilities) where value->'loan_id'=loan->'loan_id' loop
   select public.static_weekly_digest_text(public.static_weekly_manual_identity_json(jsonb_agg(jsonb_build_object(
    'work',s->'planWorkId','start',extract(epoch from (s#>>'{normalWindow,start}')::time)::integer/60,
    'end',extract(epoch from (s#>>'{normalWindow,end}')::time)::integer/60) order by s->>'planWorkId' collate "C"))) into area_id from jsonb_array_elements(r->'segments') s;
   fresh:=public.static_weekly_digest_text(public.static_weekly_manual_identity_json(jsonb_build_object('loanId',r->'loan_id','areaId',area_id,'covererSlotId',r->'coverer_slot_id')));
   if r->>'responsibility_id' is distinct from fresh then raise exception 'Manual native canonical physical responsibility key differs';end if;
   expected_evidence:='[]';cost:=0;
   for target in select distinct w#>>'{work_snapshot,locationId}' from jsonb_array_elements(r->'segments') s
    join lateral jsonb_array_elements(
      case when duty_positions is null then projection_assignments
           else jsonb_build_array(projection_assignments->((duty_positions->>(s->>'planWorkId'))::integer)) end) w
      on w->'plan_work_id'=s->'planWorkId' and w->'service_date'=r->'service_date'
    order by 1 loop
    if not proximity_examined then
     proximity_examined:=true;
     -- Index this input's verified edges once. Preserve the original scan for
     -- non-array input or non-string provenance, where values can sort alike
     -- without producing identical evidence.
     if jsonb_typeof(proximity_edges)='array' then
      select case when coalesce(bool_and(string_provenance),true)
       then coalesce(jsonb_object_agg(pair,edges),'{}') end into verified_by_pair
      from (
       select jsonb_build_array(e->>'fromLocationId',e->>'toLocationId')::text pair,
        jsonb_agg(jsonb_build_array(e->'minutes',e->'provenance')) edges,
        bool_and(jsonb_typeof(e->'provenance')='string') string_provenance
       from jsonb_array_elements(proximity_edges) e
       where e->'verified'='true'::jsonb and jsonb_typeof(e->'minutes')='number'
        and coalesce(e->>'provenance','')<>'' and e->>'fromLocationId' is not null
        and e->>'toLocationId' is not null
       group by 1
      ) by_pair;
     end if;
    end if;
    with current_anchors as (
     select distinct w#>>'{work_snapshot,locationId}' id from jsonb_array_elements(
      case when duties_by_slot is null then projection_assignments
           else duties_by_slot->(jsonb_build_array(r->'service_date',r->'coverer_slot_id')::text) end) w
      where w->'service_date'=r->'service_date' and w->'owner_slot_id'=r->'coverer_slot_id'
       and w#>>'{work_snapshot,window,start}'<loan->>'coverage_end' and loan->>'coverage_start'<w#>>'{work_snapshot,window,end}'
    ), anchors as (
     select id from current_anchors
     union all
     select a->>'acceptedRouteAnchorLocationId' from jsonb_array_elements(projection_availability) a
      where a->'serviceDate'=r->'service_date' and a->'slotId'=r->'coverer_slot_id'
       and jsonb_typeof(a->'acceptedRouteAnchorLocationId')='string'
       and coalesce(btrim(a->>'acceptedRouteProvenance'),'')<>'' and not exists(select 1 from current_anchors)
       and exists(select 1 from (
        select v as availability from jsonb_array_elements(source#>'{version,slotAvailability}') v
        union all
        select v||jsonb_build_object('slotId',s->'id') from jsonb_array_elements(source->'slots') s
         cross join lateral jsonb_array_elements(case when jsonb_typeof(s->'contractorAvailability')='array' then s->'contractorAvailability' else '[]'::jsonb end) v
       ) approved where approved.availability->'slotId'=a->'slotId' and approved.availability->'dayOfWeek'=a->'dayOfWeek'
        and approved.availability->'acceptedRouteAnchorLocationId'=a->'acceptedRouteAnchorLocationId'
        and approved.availability->'acceptedRouteProvenance'=a->'acceptedRouteProvenance')
    ), choices as (
     select jsonb_build_object('fromLocationId',id,'toLocationId',target,'minutes',0,'provenance','same_normal_assigned_area') value from anchors where id=target
     union all
     select jsonb_build_object('fromLocationId',id,'toLocationId',target,'minutes',e->'minutes','provenance',e->'provenance')
      from anchors join jsonb_array_elements(case when verified_by_pair is null then proximity_edges end) e on
       (e->>'fromLocationId'=id and e->>'toLocationId'=target or e->>'toLocationId'=id and e->>'fromLocationId'=target)
      where verified_by_pair is null and e->'verified'='true'::jsonb
       and jsonb_typeof(e->'minutes')='number' and coalesce(e->>'provenance','')<>''
     union all
     select jsonb_build_object('fromLocationId',id,'toLocationId',target,'minutes',e->0,'provenance',e->1)
      from anchors cross join lateral (
       select edge_value e from jsonb_array_elements(verified_by_pair->(jsonb_build_array(id,target)::text)) edge_value
       union all
       select edge_value from jsonb_array_elements(verified_by_pair->(jsonb_build_array(target,id)::text)) edge_value
       where id is distinct from target
      ) candidate
      where verified_by_pair is not null
    ) select value into edge from choices order by (value->>'minutes')::integer,value->>'fromLocationId' collate "C",value->>'provenance' collate "C" limit 1;
    if edge is null then raise exception 'Manual native full-hour helper lacks verified proximity evidence';end if;
    expected_evidence:=expected_evidence||jsonb_build_array(edge);cost:=greatest(cost,(edge->>'minutes')::integer);
   end loop;
   if r->'proximity_evidence' is distinct from expected_evidence then raise exception 'Manual native full-hour proximity differs from actual source edges and current helper areas';end if;
   total_cost:=total_cost+cost;
  end loop;
  if loan->'total_distance_minutes' is distinct from to_jsonb(total_cost) then raise exception 'Manual native lunch proximity total differs';end if;
 end loop;
 if exists(select 1 from jsonb_array_elements(coalesce(retention->'loans','[]')) retained_item where not exists(select 1 from jsonb_array_elements(loans) l where l->'loan_id'=retained_item->'loanId')) then raise exception 'Manual native unused retained lunch key';end if;
 for intent in select value from jsonb_array_elements(notification_intents) loop
  fresh:=public.static_weekly_digest_text(public.static_weekly_manual_identity_json(jsonb_build_object('loanId',intent->'loan_id','slot',intent->'coverer_slot_id','event',intent->'event')));
  if intent->>'notification_key' is distinct from fresh then raise exception 'Manual native canonical lunch notification key differs';end if;
 end loop;
 end dated_lunch_lineage;$after$;
BEGIN
 IF public.static_weekly_digest_text(pg_get_functiondef(validator)) IS DISTINCT FROM '215d461be4b6dfee43ab4e42c81bf7101e00f8dd7d7790c3043b2c6ee28711f3'
  OR public.static_weekly_digest_text(pg_get_functiondef(to_regprocedure('public.static_weekly_manual_assert_lunch_lineage(jsonb,jsonb,uuid,date)')))
     IS DISTINCT FROM 'fac6e58c83148ad0824991ac59327275b2c8c47cd0c11e3867e9367d5b012a7b'
  OR public.static_weekly_digest_text(pg_get_functiondef(to_regprocedure('custodial_coverall.require_current_staffing_lunch_proof(uuid,jsonb)')))
     IS DISTINCT FROM '05fcf426c1ecfdc83c67d54d00a8740c6f076599070f7cf63854f0878d861312'
  OR public.static_weekly_digest_text(pg_get_functiondef(to_regprocedure('custodial_coverall.dated_staffing_lunch_fingerprint()')))
     IS DISTINCT FROM 'fca1db8988640c7ab2701c40ba27a0c26d94af743b9943fc49eb3b5691d0fb00'
 THEN RAISE EXCEPTION 'Scheduler 107 requires the exact reviewed dated lunch validator and continuity reader' USING ERRCODE='55000'; END IF;

 definition:=pg_get_functiondef(validator);
 IF length(definition)-length(replace(definition,predecessor,''))<>length(predecessor)
 THEN RAISE EXCEPTION 'Scheduler 107 dated lunch validation seam differs' USING ERRCODE='55000'; END IF;
 definition:=replace(definition,$lhs0$begin
 perform public.static_weekly_assert_exact_object(p_document,$lhs0$,$rhs0$begin
 -- Detach the complete JSONB roots for the duration of this validation.
 p_envelope:=p_envelope#>'{}';p_document:=p_document#>'{}';
 perform public.static_weekly_assert_exact_object(p_document,$rhs0$);
 definition:=replace(definition,$lhs1$ proof_window jsonb;proof_available boolean;$lhs1$,$rhs1$ proof_window jsonb;proof_available boolean;
 duty_positions jsonb;duties_by_slot jsonb;checked_loans jsonb;$rhs1$);
 definition:=replace(definition,$lhs2$ for responsibility in select value from jsonb_array_elements(p_document->'responsibilities') loop$lhs2$,$rhs2$ -- Reuse lookups only within this validator call. Keep the original scan
 -- for missing, non-string or duplicate identifiers. The original predicates
 -- still check the complete assignment, service date, owner and overlap.
 select case when count(*)=count(distinct a->>'plan_work_id')
               and bool_and(jsonb_typeof(a->'plan_work_id')='string')
             then jsonb_object_agg(a->>'plan_work_id',ord-1) filter(where a->>'plan_work_id' is not null) end
   into duty_positions
   from jsonb_array_elements(projection_assignments) with ordinality as w(a,ord);
 select case when bool_and(keys_valid) then jsonb_object_agg(group_key,work_rows) end
   into duties_by_slot from (
    select jsonb_build_array(a->'service_date',a->'owner_slot_id')::text group_key,
      bool_and((jsonb_typeof(a->'service_date')='string' and jsonb_typeof(a->'owner_slot_id')='string') is true) keys_valid,
      jsonb_agg(jsonb_build_object('service_date',a->'service_date','owner_slot_id',a->'owner_slot_id',
        'work_snapshot',jsonb_build_object('locationId',a#>'{work_snapshot,locationId}',
          'window',a#>'{work_snapshot,window}'))) work_rows
    from jsonb_array_elements(projection_assignments) a group by 1
   ) grouped;
 checked_loans:=p_document->'loans';
 for responsibility in select value from jsonb_array_elements(p_document->'responsibilities') loop$rhs2$);
 definition:=replace(definition,$lhs3$  select value into loan from jsonb_array_elements(p_document->'loans') where$lhs3$,$rhs3$  select value into loan from jsonb_array_elements(checked_loans) where$rhs3$);
 definition:=replace(definition,$lhs4$   select value into base_work from jsonb_array_elements(projection_assignments)$lhs4$,$rhs4$   select value into base_work from jsonb_array_elements(
    case when duty_positions is null then projection_assignments
         else jsonb_build_array(projection_assignments->((duty_positions->>(segment->>'planWorkId'))::integer)) end)$rhs4$);
 EXECUTE replace(definition,predecessor,successor);

 IF public.static_weekly_digest_text(pg_get_functiondef(validator)) IS DISTINCT FROM '1d92e71acb4cb2394c574e0a28d88f771667b4e3b28aa099d8ea2c71f00be8d9'
 THEN RAISE EXCEPTION 'Scheduler 107 dated lunch validator postimage differs' USING ERRCODE='55000'; END IF;
END $audit107$;

COMMIT;
