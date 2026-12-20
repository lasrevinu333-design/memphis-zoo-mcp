#!/usr/bin/env python3
"""Run the exact Dashboard and private Map SQL against isolated synthetic work.
No network, host mounts, backups, operational data, phone or deployment.
"""
import json
import subprocess
import sys

runner = ['unshare', '-Urn', '--', 'node', 'scripts/work-session-observation-tests.mjs']
queries = json.loads(subprocess.check_output(runner + ['--print-queries'], text=True, timeout=15))
if set(queries) != {'dashboard', 'history'} or any(';' in q for q in queries.values()):
    raise SystemExit('Expected two single-statement readers')
setup = r"""
BEGIN;
SET LOCAL TIME ZONE 'UTC';
CREATE TABLE visits (
 open_work_id uuid, source_kind text, session_id uuid, context_id uuid,
 session_uuid text, client_session_id text, location_id uuid, location_code text, location_name text,
 employee_id uuid, employee_name text, device_id uuid, device_identifier text,
 status text, started_at timestamptz, ended_at timestamptz, expected text
);
CREATE FUNCTION public.custodial_open_work() RETURNS SETOF visits LANGUAGE SQL STABLE AS $$ SELECT * FROM visits $$;
CREATE FUNCTION public.get_setting_int(text,integer) RETURNS integer LANGUAGE SQL AS $$ SELECT $2 $$;
CREATE TABLE public.scan_events (
 id uuid DEFAULT gen_random_uuid(), scanned_at timestamptz NOT NULL, session_id uuid, location_id uuid,
 location_code text, device_id uuid, device_identifier text, event_type text, result text, payload_json jsonb
);
INSERT INTO visits
SELECT gen_random_uuid(), CASE WHEN name IN ('native','bad_native') THEN 'native_offline_context' ELSE 'session' END,
 NULL,NULL,name,name,gen_random_uuid(),name,'Area',gen_random_uuid(),'Fixture',gen_random_uuid(),name,
 CASE WHEN name='finished' THEN 'pending_submit' ELSE 'active' END,
 '2026-12-19T18:50:00Z', CASE WHEN name='finished' THEN '2026-12-19T18:59:59Z'::timestamptz END,
 CASE name WHEN 'material' THEN 'near' WHEN 'native' THEN 'away'
   WHEN 'perimeter' THEN 'offsite_outside_zoo_campus' WHEN 'boundary' THEN 'near'
   ELSE 'gps_unverified' END
FROM unnest(ARRAY['material','native','actor','empty','finished','bad_native','conflict','damaged','tie',
 'perimeter','accuracy','motion','stale','boundary','future','predates','invalid','untrusted','device','location']) name;
UPDATE visits SET session_id=open_work_id WHERE source_kind='session';
UPDATE visits SET context_id=open_work_id WHERE source_kind='native_offline_context';
INSERT INTO scan_events(scanned_at,session_id,location_id,location_code,device_id,device_identifier,event_type,result,payload_json)
SELECT '2026-12-19T18:59:56Z',session_id,
 CASE WHEN session_uuid='location' THEN gen_random_uuid() ELSE location_id END,location_code,
 CASE WHEN session_uuid='device' THEN gen_random_uuid() ELSE device_id END,device_identifier,
 'work_position_check', CASE session_uuid WHEN 'native' THEN 'away' WHEN 'perimeter' THEN 'location_uncalibrated' ELSE 'near' END,
 jsonb_build_object(
  'notes','PRIVATE', 'session_uuid',session_uuid, 'client_session_id',
    CASE WHEN session_uuid IN ('conflict','bad_native') THEN 'PRIVATE' ELSE client_session_id END,
  'original_employee_id',CASE WHEN session_uuid='actor' THEN gen_random_uuid() ELSE employee_id END,
  'evidence_scope','active_work_advisory','session_state','active',
  'authority_scope',CASE WHEN session_uuid='perimeter' THEN 'advisory_uncalibrated' ELSE 'surveyed_location_radius' END,
  'authoritative',session_uuid NOT IN ('untrusted','perimeter'),
  'client_latitude',CASE WHEN session_uuid='perimeter' THEN 35.3 ELSE 35.15 END,'client_longitude',-89.99,
  'accuracy_m',CASE WHEN session_uuid='accuracy' THEN 101 ELSE 7 END,
  'motion_speed_mps',CASE WHEN session_uuid='motion' THEN 13 ELSE 2 END,
  'observed_at',CASE session_uuid
    WHEN 'boundary' THEN '2026-12-19T18:58:00Z' WHEN 'stale' THEN '2026-12-19T18:57:59.999Z'
    WHEN 'future' THEN '2026-12-19T18:59:57Z' WHEN 'predates' THEN '2026-12-19T18:49:59Z'
    WHEN 'invalid' THEN '2026-02-30T18:59:55Z' ELSE '2026-12-19T12:59:55-06:00' END)
FROM visits WHERE session_uuid <> 'empty';
-- A delayed upload must not override newer evidence. Equal captures and
-- unreadable later samples cannot be resolved by receipt time alone.
INSERT INTO scan_events(scanned_at,session_id,location_id,location_code,device_id,device_identifier,event_type,result,payload_json)
SELECT '2026-12-19T18:59:58Z',session_id,location_id,location_code, device_id,device_identifier,event_type,'away',
 payload_json || jsonb_build_object('observed_at',CASE location_code WHEN 'material' THEN '2026-12-19T18:59:53Z'
   WHEN 'tie' THEN '2026-12-19T18:59:55Z' ELSE 'bad' END)
FROM scan_events WHERE location_code IN ('material','tie','damaged');
"""
views = '\n'.join(f'CREATE TEMP VIEW test_{name} AS {query};' for name, query in queries.items())
proof = """
SELECT jsonb_build_object('readings',(SELECT jsonb_agg(d) FROM test_dashboard d),
 'history',(SELECT jsonb_agg(h) FROM test_history h),
 'expected',(SELECT jsonb_object_agg(session_uuid,expected) FROM visits));
ROLLBACK;
"""
image = ['docker', 'run', '--rm', '--pull', 'never', '--network', 'none', '--user', 'postgres', '--read-only',
         '--tmpfs', '/tmp:rw,nosuid,nodev,mode=1777,size=192m', '--cap-drop', 'ALL', '--security-opt',
         'no-new-privileges', '--cpus=1', '-i', '--entrypoint', '/bin/bash',
         'sha256:28f0e16a019e648089fc1a6d333549a55548f6019c15ae4bd7cd58b989027518', '-ceu',
         '''cat >/tmp/test.sql
mkdir /tmp/db /tmp/socket
initdb -D /tmp/db -A trust -E UTF8 --no-locale >/dev/null
pg_ctl -D /tmp/db -l /tmp/db.log -o "-c jit=off -c listen_addresses= -c unix_socket_directories=/tmp/socket -c statement_timeout=10000" -w start >/dev/null
psql -X -Atq -v ON_ERROR_STOP=1 -h /tmp/socket -d postgres -f /tmp/test.sql
pg_ctl -D /tmp/db -m fast -w stop >/dev/null''']
result = subprocess.run(image, input=setup + views + proof, text=True, capture_output=True, timeout=60)
if result.returncode:
    print(result.stderr[:650], file=sys.stderr)
    raise SystemExit('Synthetic GPS query check failed')
subprocess.run(runner + ['--postgres'], input=result.stdout, text=True, check=True, timeout=20)
