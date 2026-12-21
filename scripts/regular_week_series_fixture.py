"""Small synthetic publication history for the networkless PG17 fixture only."""
from datetime import date, timedelta
import json
from pathlib import Path
import subprocess


def series(first, case_file, test):
    """Build two later frames with the same compiler as the matching Scheduler."""
    base = json.loads(Path(case_file).read_text())
    end = date.fromisoformat(first['frameEnd'])
    starts = [(end + timedelta(days=n)).isoformat() for n in (1, 8)]
    data = dict(body=base['body'], source=base['projection']['source'], starts=starts)
    frames = json.loads(subprocess.check_output(
        ['unshare', '-Urn', '--', 'node', '--input-type=module', '-e', """
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {installStaticWeeklySha256HexAccelerator} from './src/static-weekly-schedule-model.js';
import {prepareRegularContinuation} from './src/regular-week-projection.js';
installStaticWeeklySha256HexAccelerator(s=>createHash('sha256').update(s).digest('hex'));
const {body,source,starts}=JSON.parse(readFileSync(0,'utf8'));
process.stdout.write(JSON.stringify(starts.map(d=>prepareRegularContinuation(body,source,d))));
"""], text=True, input=json.dumps(data), timeout=45, stderr=subprocess.PIPE))
    assert [f['frameStart'] for f in frames] == starts
    # Each week gets a new transaction, its own service date and a new request.
    result = ["""
CREATE TEMP TABLE saved_series(frame_start date PRIMARY KEY, payload jsonb, outcome jsonb);
INSERT INTO saved_series SELECT frame_start,fixture_continuation(),receipt_json
 FROM custodial_coverall.regular_week_continuations;
"""]
    for frame in frames:
        payload = json.dumps(frame, separators=(',', ':'))
        if '$' in payload or chr(92) in payload:
            raise ValueError('Generated series cases only')
        result.append("""
BEGIN;
CREATE OR REPLACE FUNCTION public.sch_service_date(p_at timestamptz DEFAULT now())
 RETURNS date LANGUAGE sql STABLE AS $$SELECT current_setting('test.service_day')::date$$;
DO $issue$
DECLARE f jsonb:=$case$""" + payload + """$case$::jsonb;
 d date:=(f->>'frameStart')::date; ticket jsonb; r jsonb; k text; prior bigint;
BEGIN
 SELECT current_revision INTO STRICT prior FROM public.static_weekly_schedule_control WHERE singleton;
 SET ROLE static_weekly_control_plane;
 PERFORM set_config('test.service_day',(d-14)::text,true);
 ticket:=public.static_weekly_approved_calendar();
 ASSERT ticket->>'state'='CURRENT' AND (ticket->>'publishedThrough')::date=d-1,'Unexpected early issue';
 PERFORM set_config('test.service_day',(d-13)::text,true);
 ticket:=public.static_weekly_approved_calendar();
 ASSERT ticket->>'state'='DUE' AND ticket->>'frameStart'=d::text AND ticket->>'frameEnd'=(d+6)::text,
  'Later automatic week unavailable: '||coalesce(ticket->>'reason',ticket->>'state','unknown');
 k:=ticket->>'basisDigest';
 ASSERT public.static_weekly_calendar_inputs(k)->'source'=f#>'{envelope,authority,compilerInput}';
 r:=public.static_weekly_issue_calendar(k,f);
 ASSERT r->>'status'='PERSISTED_CURRENT' AND r->>'basisDigest'=k AND r->>'publishedThrough'=(d+6)::text
   AND (r->>'authorityRevision')::bigint=prior+1;
 ASSERT public.static_weekly_approved_calendar()->>'state'='CURRENT';
 RESET ROLE;
 INSERT INTO saved_series VALUES (d,f,r);
 EXECUTE (SELECT definition FROM fixture_old_date);
END $issue$;
COMMIT;
""")
    result.append("""
BEGIN;
DO $reopen$
DECLARE saved record; rev bigint; k text; original jsonb;
BEGIN
 SELECT current_revision INTO STRICT rev FROM public.static_weekly_schedule_control WHERE singleton;
 ASSERT (SELECT count(*)=3 FROM saved_series);
 ASSERT (SELECT count(*)=3 FROM custodial_coverall.regular_week_continuations);
 ASSERT (SELECT count(*)=5 FROM custodial_coverall.regular_week_native_frames);
 FOR saved IN SELECT * FROM saved_series ORDER BY frame_start LOOP
  k:=saved.outcome->>'basisDigest';
  SET ROLE static_weekly_control_plane;
  original:=public.static_weekly_issue_calendar(k,saved.payload);
  ASSERT original=saved.outcome,'Replay changed an earlier receipt';
  BEGIN
   PERFORM public.static_weekly_issue_calendar(k,saved.payload-'lunchDocument');
   RAISE EXCEPTION 'Changed replay accepted';
  EXCEPTION WHEN unique_violation THEN NULL;END;
  RESET ROLE;
  ASSERT (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton)=rev;
  ASSERT EXISTS(
   SELECT FROM custodial_coverall.regular_week_continuations c
   JOIN custodial_coverall.regular_week_native_frames f USING(publication_id,frame_start)
   JOIN public.weekly_schedule_compiled_projections q USING(projection_id,publication_id)
   JOIN public.weekly_schedule_lunch_documents l USING(projection_id)
   JOIN public.weekly_schedule_command_receipts cmd ON cmd.command_id=c.operation_id
   WHERE c.frame_start=saved.frame_start AND c.receipt_json=original
    AND c.reference_json->>'basisDigest'=k AND c.idempotency_key=f.continuation_key
    AND c.manager_id=f.continuation_manager_id AND f.continuation_xid IS NOT NULL
    AND q.projection_envelope=saved.payload->'envelope' AND q.week_start=saved.frame_start
    AND l.document_json=saved.payload->'lunchDocument' AND cmd.actor_manager_id=c.manager_id
    AND cmd.response_json->'revision'=original->'authorityRevision');
 END LOOP;
END $reopen$;
SELECT 'PASS three original calendar receipts after five weeks, unchanged revision and exact employee projections';
""")
    # Reapply the existing Manager reconstruction to all five stored weeks.
    readback = test[test.index("SELECT 'MGR:'"):test.index("SELECT 'PASS continuation'")]
    result.extend([readback.replace("'MGR:'", "'RW5:'"), 'ROLLBACK;'])
    return '\n'.join(result)
