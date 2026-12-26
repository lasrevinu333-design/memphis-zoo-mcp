// Unallocated source comparison only. Never change the reviewed 482 plan,
// write a migration, open a client, or grant access here.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const digest=text=>createHash('sha256').update(text).digest('hex');
const sql=readFileSync(new URL('../proposals/regular-week-calendar.review.sql',import.meta.url),'utf8');
const pinned=JSON.parse(readFileSync(new URL('./schedule-manager-functions.json',import.meta.url)));
// Compare the effective projection, never the standing template or all
// revisions for this date. An occurrence ID is the reader's segment ID.
// Count + uniqueness + membership proves equality without imposing an order.
function complete(from){
 return `SELECT count(*)>0 AND bool_and(
    (seg.governed,seg.projection_status,seg.version_id,seg.publication_id,seg.projection_id,seg.service_date)
    IS NOT DISTINCT FROM
    (day_state.governed,day_state.projection_status,day_state.version_id,day_state.publication_id,day_state.projection_id,day_state.service_date)
    AND expected.occurrence_id IS NOT NULL
    AND seg.status IS NOT DISTINCT FROM
      CASE expected.state WHEN 'created' THEN 'ASSIGNED' WHEN 'open' THEN 'OPEN' ELSE 'REVIEW' END
    AND seg.assigned_employee_id IS NOT DISTINCT FROM
      CASE WHEN expected.state='created' THEN expected.owner_person_id_snapshot END)
    AND count(DISTINCT seg.segment_id)=count(*)
    AND count(*)=(SELECT count(*) FROM public.weekly_schedule_occurrences dated
      WHERE dated.projection_id=day_state.projection_id AND dated.service_date=day_state.service_date
        AND dated.state IN ('created','open','review'))
   FROM ${from}
   LEFT JOIN public.weekly_schedule_occurrences expected ON expected.occurrence_id=seg.segment_id
     AND expected.projection_id=day_state.projection_id AND expected.service_date=day_state.service_date
     AND expected.publication_id=day_state.publication_id AND expected.version_id=day_state.version_id
     AND expected.state IN ('created','open','review')`;
}
const reject="RETURN result||jsonb_build_object('state','REVIEW','reason','UNVERIFIED_SEGMENTS','date',d);";
const insertion=`  BEGIN
  IF (${complete('public.static_weekly_v6_read_schedule_segments(d) seg')}) IS NOT TRUE
  THEN ${reject}END IF;
  EXCEPTION WHEN SQLSTATE 'ZWS07' THEN ${reject}
  END;
`;

export function reviewCalendarSegments(){
 const parts=sql.split('$calendar$');
 assert.equal(parts.length,3);
 const original=`CREATE OR REPLACE FUNCTION public.static_weekly_approved_calendar()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$${parts[1]}$function$
`;
 const predecessor=digest(original);
 assert.equal(predecessor,pinned.added['public.static_weekly_approved_calendar']);
 const anchor='  lunch:=public.static_weekly_v8_read_lunch_document(d);';
 assert.equal(original.split(anchor).length,2);
 const proposed=original.replace(anchor,insertion+anchor);
 assert.equal(proposed.replace(insertion,''),original);
 return {predecessor,successor:digest(proposed),proposed,executionAuthorized:false};
}

// Companion for every segment consumer. Keep the protected table read inside
// the existing definer. Compare the exact generated prosrc before considering
// this replacement. No routine installation, change of ACL or new reader role.
export function reviewSegmentReader(){
 const migration=name=>readFileSync(new URL('../supabase/migrations/'+name+'.sql',import.meta.url),'utf8');
 const base=migration('20260824213000_static_weekly_operational_truth_cutover');
 const wrapper=migration('20261001130750_october_bounded_dated_transition');
 const signature=base.match(/function public\.static_weekly_v6_read_schedule_segments\(\s*p_service_date date\s*\) returns table\(([^)]+)\)/);
 assert.ok(signature);
 const columns=signature[1].split(',').map(x=>x.trim());
 assert.equal(columns.length,24);
 const name='static_weekly_v6_read_schedule_segments';
 const fields=columns.join(',');
 const body=wrapper.match(/as \$body\$( declare rows jsonb;begin rows:=public\.custodial_dated_rows[^$]+)\$body\$/);
 assert.ok(body);
 const original=body[1].replace('%L',"'segments'").replace('%I',name+'_dated_base').replace('%s',fields);
 const fallback='return query select * from public.'+name+'_dated_base(p_service_date);';
 const emit='return query select * from jsonb_to_recordset(rows) as r('+fields+');';
 assert.equal(original,` declare rows jsonb;begin rows:=public.custodial_dated_rows('segments',p_service_date);if rows is null then ${fallback}else ${emit}end if;end `);
 // The separate Oct 1–4 record and old daily reads retain their own authority.
 // Ordinary corrections and exceptions use the effective projection on d.
 const guard=complete('jsonb_to_recordset(rows) as seg('+fields+')').replace(
   'AND expected.occurrence_id IS NOT NULL',`AND expected.occurrence_id IS NOT NULL
    AND seg.group_code IS NOT DISTINCT FROM expected.location_code_snapshot
    AND seg.coverage_start IS NOT DISTINCT FROM to_char(expected.coverage_start,'HH24:MI:SS')
    AND seg.coverage_end IS NOT DISTINCT FROM to_char(expected.coverage_end,'HH24:MI:SS')
    AND seg.owner_type IS NOT DISTINCT FROM CASE
      WHEN expected.state='created' AND expected.owner_kind='CONTRACTOR_CAPACITY' THEN 'COVERALL'
      WHEN expected.state='created' AND expected.owner_person_id_snapshot IS NOT NULL THEN 'EMPLOYEE' ELSE 'OPEN' END`);
 const replacement=`
DECLARE rows jsonb; day_state record;
BEGIN
 rows:=public.custodial_dated_rows('segments',p_service_date);
 IF rows IS NULL THEN
  SELECT * INTO STRICT day_state FROM public.static_weekly_v6_schedule_authority_state(p_service_date);
  IF day_state.governed IS NOT TRUE OR day_state.projection_status IS DISTINCT FROM 'current'
     OR p_service_date<public.sch_service_date(now()) THEN
   ${fallback}
   RETURN;
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(s)),'[]'::jsonb) INTO rows
    FROM public.static_weekly_v6_read_schedule_segments_dated_base(p_service_date) s;
  IF day_state.service_date IS DISTINCT FROM p_service_date OR (${guard}) IS NOT TRUE THEN
   RAISE EXCEPTION 'Published schedule intervals could not be verified' USING ERRCODE='ZWS07';
  END IF;
 END IF;
 ${emit}
END `;
 const proposed=`CREATE OR REPLACE FUNCTION public.${name}(p_service_date date)
 RETURNS TABLE(${fields})
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public
 AS $body$${replacement}$body$`;
 return {original,predecessorBody:digest(original),successorBody:digest(replacement),proposed,executionAuthorized:false};
}
