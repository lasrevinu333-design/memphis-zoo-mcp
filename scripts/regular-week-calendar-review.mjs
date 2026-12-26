// Unallocated source comparison only. Never change the reviewed 482 plan,
// write a migration, open a client, or grant access here.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const digest=text=>createHash('sha256').update(text).digest('hex');
const sql=readFileSync(new URL('../proposals/regular-week-calendar.review.sql',import.meta.url),'utf8');
const pinned=JSON.parse(readFileSync(new URL('./schedule-manager-functions.json',import.meta.url)));
const insertion=`  IF (SELECT count(*)>0 AND bool_and(
    (seg.governed,seg.projection_status,seg.version_id,seg.publication_id,seg.projection_id,seg.service_date)
    IS NOT DISTINCT FROM
    (day_state.governed,day_state.projection_status,day_state.version_id,day_state.publication_id,day_state.projection_id,day_state.service_date))
   FROM public.static_weekly_v6_read_schedule_segments(d) seg) IS NOT TRUE
  THEN RETURN result||jsonb_build_object('state','REVIEW','reason','UNVERIFIED_SEGMENTS','date',d);END IF;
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
