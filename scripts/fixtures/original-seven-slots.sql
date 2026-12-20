 INSERT INTO public.weekly_schedule_slot_assignments(version_id,work_id,day_of_week,status,
  location_id,location_code_snapshot,location_name_snapshot,coverage_start,coverage_end,owner_slot_id,owner_slot_label_snapshot,
  owner_person_id_snapshot,owner_name_snapshot,required_qualifications_snapshot,restriction_snapshot,workload_points,
  workload_provenance,payload_json,authority_facts_json,content_digest)
 SELECT fixture_id(4),a->>'workId',(a->>'dayOfWeek')::smallint,lower(a->>'status'),(a->>'locationId')::uuid,
  w->>'locationCodeSnapshot',w->>'locationNameSnapshot',(a#>>'{window,start}')::time,(a#>>'{window,end}')::time,
  s.slot_id,s.slot_label,(a->>'personId')::uuid,a->>'displayName',w->'requiredQualifications',w->'restrictions',
  (a->>'serviceEffortMinutes')::numeric,w->'serviceEffortProvenance',w,a,static_weekly_digest_jsonb(a)
 FROM jsonb_array_elements(fixture_feasibility()->'assignments') a
 JOIN public.weekly_roster_slots s ON s.slot_id=(a->>'slotId')::uuid
 JOIN jsonb_array_elements(fixture_source()#>'{version,assignments}') w ON w->>'workId'=a->>'workId' AND w->>'dayOfWeek'=a->>'dayOfWeek';
 ASSERT (SELECT count(*) FROM public.weekly_schedule_slot_assignments WHERE version_id=fixture_id(4))=323;
