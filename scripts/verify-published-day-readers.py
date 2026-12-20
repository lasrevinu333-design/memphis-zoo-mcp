#!/usr/bin/env python3
"""Exercise the exact API SELECT statements on synthetic PostgreSQL 17.6 rows.

Run from the service checkout. Uses only a cached database image without
network or host mounts. No archive, credentials, deployment or device calls.
"""
import json
import subprocess
import sys

if not __debug__:
    raise SystemExit('Run the fixture with Python assertions enabled')
queries = json.loads(subprocess.check_output(
    ['unshare', '-Urn', '--', 'node', 'scripts/schedule-published-days-tests.mjs', '--print-queries'],
    text=True, timeout=20))
assert list(queries) == ['window', 'day', 'audit', 'owner', 'detail']
assert all(';' not in text and 'public.sch_service_date(now())' in text for text in queries.values())

setup = r"""
BEGIN;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL plpgsql.check_asserts = true;
CREATE TABLE clock_day (service_date date);
INSERT INTO clock_day VALUES ('2027-02-15');
-- Model the database's configured service day, including a 4 am example.
-- A user-supplied observation time never moves the fixture's present.
CREATE FUNCTION sch_service_date(t timestamptz) RETURNS date LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN t=now() THEN (SELECT service_date FROM clock_day)
 ELSE ((t AT TIME ZONE 'America/Chicago')-interval '4 hours')::date END
$$;
CREATE TABLE authority_input(service_date date, governed boolean, authority_source text,
 projection_status text, version_id uuid, publication_id uuid, projection_id uuid);
INSERT INTO authority_input VALUES
 ('2027-02-15',false,'legacy_daily_schedule','legacy_ungoverned',null,null,null);
CREATE FUNCTION static_weekly_v6_schedule_authority_state(d date)
 RETURNS SETOF authority_input LANGUAGE sql STABLE AS $$
 SELECT * FROM authority_input WHERE service_date=d
$$;
-- Any attempt to read a forbidden row must fail even if JS would hide it.
CREATE FUNCTION allowed_read(d date, weekly boolean) RETURNS boolean LANGUAGE plpgsql VOLATILE AS $$
BEGIN
 IF NOT EXISTS(SELECT FROM authority_input a WHERE a.service_date=d AND
   ((weekly AND a.governed AND a.projection_status='current') OR
    (NOT a.governed AND d < sch_service_date(now()) AND a.version_id IS NULL
     AND a.authority_source='legacy_daily_schedule' AND a.projection_status='legacy_ungoverned'
     AND a.publication_id IS NULL AND a.projection_id IS NULL))) THEN
  RAISE EXCEPTION 'unexpected assignment lookup %',d;
 END IF;
 RETURN true;
END $$;
CREATE VIEW daily_work_roster AS SELECT service_date, true AS active FROM authority_input
 WHERE allowed_read(service_date,false);
CREATE VIEW daily_schedule_assignments AS SELECT service_date FROM daily_work_roster;
CREATE TABLE mismatch (wrong_version boolean, wrong_date boolean);
INSERT INTO mismatch VALUES (false,false);
CREATE TABLE locations(id uuid,location_type text, form_type text,location_name text);
CREATE FUNCTION static_weekly_v6_read_roster(d date) RETURNS TABLE(
 version_id uuid, governed boolean, projection_status text, publication_id uuid,projection_id uuid,
 active boolean,employee_id uuid,slot_id uuid,slot_label text,employee_code text,employee_name text,
 shift_start text,shift_end text,source_type text,notes text,staffing_state text) LANGUAGE plpgsql AS $$
BEGIN
 PERFORM allowed_read(d,true);
 RETURN QUERY SELECT case when (select wrong_version from mismatch) then md5('wrong')::uuid else a.version_id end,
 a.governed,a.projection_status,a.publication_id,a.projection_id,
 true,md5('employee')::uuid,'21000000-0000-4000-8000-000000000001'::uuid,'Slot'::text,'A'::text,'Fixture'::text,
 '07:00:00'::text,'16:00:00'::text,'static_weekly_projection'::text,null::text,'working'::text
 FROM authority_input a WHERE a.service_date=d;
END $$;
CREATE FUNCTION static_weekly_v6_read_schedule_segments(d date) RETURNS TABLE(
 service_date date, governed boolean,projection_status text,publication_id uuid,projection_id uuid,version_id uuid,
 assigned_employee_id uuid,assigned_employee_name text,segment_id uuid,location_group_id uuid,
 group_code text,group_name text,segment_number int,coverage_start text,coverage_end text,status text,
 owner_type text,coverage_purpose text,notes text,source_type text,load_points numeric,included_location_ids uuid[])
 LANGUAGE plpgsql AS $$
BEGIN
 PERFORM allowed_read(d,true);
 RETURN QUERY SELECT a.service_date + (select wrong_date::int from mismatch),a.governed,a.projection_status,a.publication_id,a.projection_id,a.version_id,
 md5('employee')::uuid,'Fixture'::text,md5('segment')::uuid,md5('group')::uuid,'GROUP'::text,
 'Test restroom'::text,1,'08:00:00'::text,'10:00:00'::text,'ASSIGNED'::text,'EMPLOYEE'::text,
 'area_owner'::text,null::text,'fixture'::text,5::numeric,ARRAY[]::uuid[]
 FROM authority_input a WHERE a.service_date=d;
END $$;
CREATE TABLE employees (id uuid PRIMARY KEY, display_name text);
INSERT INTO employees VALUES (md5('employee')::uuid,'Fixture'), (md5('planned')::uuid,'Planned'), (md5('recorded')::uuid,'Recorded');
CREATE TABLE employee_planned_time_off(employee_id uuid,active boolean,start_date date,end_date date,pto_type text);
CREATE TABLE employee_pto(employee_id uuid,active boolean,start_date date,end_date date,absence_type text);
INSERT INTO employee_planned_time_off VALUES (md5('planned')::uuid,true,'2027-02-14','2027-02-15','PTO'),
 (md5('planned')::uuid,true,'2027-02-16','2027-02-17','PTO');
INSERT INTO employee_pto VALUES (md5('recorded')::uuid,true,'2027-02-15','2027-02-16','PTO'),
 (md5('recorded')::uuid,false,'2027-02-15','2027-02-15','PTO');
CREATE FUNCTION sch_audit_schedule_day(d date) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
 PERFORM allowed_read(d,false);
 RETURN jsonb_build_object('service_date',d,'source','history');
END $$;
CREATE FUNCTION static_weekly_v27_read_home_time_facts(d date,employee uuid,pub uuid,proj uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
 PERFORM allowed_read(d,true);
 SELECT * INTO STRICT r FROM static_weekly_v6_read_roster(d)
 WHERE employee_id=employee AND publication_id=pub AND projection_id=proj;
 RETURN jsonb_build_object('contract_version','employee-home-projected-record.v1','service_date',d,
  'employee_id',employee,'employee_active',true,'projection_status','current','publication_id',pub,
  'projection_id',proj,'roster',to_jsonb(r),'availability',jsonb_build_array(jsonb_build_object(
   'slotId',r.slot_id,'incumbentPersonId',employee,'dayOfWeek',extract(dow from d),'serviceDate',d,
   'status','working','shift',jsonb_build_object('start','07:00','end','16:00'),
   'blockedWindows',jsonb_build_array(jsonb_build_object('start','09:45','end','10:30')))));
END $$;
CREATE FUNCTION sch_get_current_owner(code text, t timestamptz)
 RETURNS TABLE(service_date date,location_code text,source text) LANGUAGE plpgsql AS $$
BEGIN
 PERFORM allowed_read(sch_service_date(t),false);
 RETURN QUERY SELECT sch_service_date(t),code,'historical'::text;
END $$;
CREATE FUNCTION custodial_operational_location_assignments(d date) RETURNS TABLE(
 service_date date,publication_id uuid,projection_id uuid,location_code text,location_name text,
 group_code text, group_name text,assignment_status text,assigned_employee_id uuid,assigned_employee_name text,
 coverage_start time,coverage_end time,occurrence_id uuid,authority_source text) LANGUAGE plpgsql AS $$
BEGIN
 PERFORM allowed_read(d,true);
 RETURN QUERY SELECT a.service_date,a.publication_id,a.projection_id,'TEST'::text,'Fixture'::text,
 'GROUP'::text,'Test restroom'::text,'ASSIGNED'::text,md5('employee')::uuid,'Fixture'::text,
 '08:00'::time,'10:00'::time,md5('segment')::uuid,a.authority_source FROM authority_input a WHERE a.service_date=d;
END $$;
"""
views = '\n'.join('CREATE TEMP VIEW test_' + key + ' AS ' + sql + ';' for key, sql in queries.items())

proof = r"""
CREATE FUNCTION check_visibility(readable boolean, archived boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE w record; d record; a record; o record; detail record;
BEGIN
 SELECT * INTO STRICT w FROM test_window;
 SELECT * INTO STRICT d FROM test_day;
 SELECT * INTO STRICT a FROM test_audit;
 SELECT * INTO STRICT o FROM test_owner;
 SELECT * INTO STRICT detail FROM test_detail;
 ASSERT detail.current_service_date IS NOT DISTINCT FROM w.current_service_date;
 IF readable AND NOT archived THEN
  ASSERT detail.historical_report IS NULL;
  ASSERT jsonb_array_length(detail.day_roster)=1 AND jsonb_array_length(detail.day_segments)=1;
  ASSERT jsonb_array_length(detail.day_pto)=2 AND detail.day_roster#>>'{0,home_record,projection_status}'='current';
 ELSE
  ASSERT detail.day_roster IS NULL AND detail.day_segments IS NULL AND detail.day_pto IS NULL;
  IF archived THEN ASSERT detail.historical_report->>'source'='history';
  ELSE ASSERT detail.historical_report IS NULL; END IF;
 END IF;
 ASSERT w.current_service_date IS NOT DISTINCT FROM (SELECT service_date::text FROM clock_day);
 ASSERT w.current_service_date IS NOT DISTINCT FROM d.current_service_date;
 ASSERT a.current_service_date IS NOT DISTINCT FROM o.current_service_date;
 ASSERT w.current_service_date IS NOT DISTINCT FROM a.current_service_date;
 ASSERT a.same_authority;
 IF readable THEN
  ASSERT w.roster_count=1 AND w.assignment_count=1;
  ASSERT jsonb_array_length(d.day_roster)=1 AND jsonb_array_length(d.day_segments)=1;
  ASSERT jsonb_array_length(a.roster)=1 AND jsonb_array_length(a.assignments)=1;
  ASSERT o.owner->>'location_code'='TEST';
  IF archived THEN ASSERT o.owner->>'source'='historical';
  ELSE ASSERT o.owner->>'assigned_employee_name'='Fixture'; END IF;
 ELSE
  ASSERT w.roster_count IS NULL AND w.assignment_count IS NULL;
  ASSERT d.day_roster IS NULL AND d.day_segments IS NULL;
  ASSERT a.roster='[]'::jsonb AND a.assignments='[]'::jsonb;
  ASSERT o.owner IS NULL;
 END IF;
END $$;
SELECT check_visibility(false,false);
UPDATE clock_day SET service_date='2027-02-14';
SELECT check_visibility(false,false);
UPDATE clock_day SET service_date=null;
SELECT check_visibility(false,false);
UPDATE clock_day SET service_date='2027-02-16';
SELECT check_visibility(true,true);
UPDATE authority_input SET version_id=md5('crossed')::uuid;
SELECT check_visibility(false,false);
UPDATE authority_input SET version_id='22000000-0000-4000-8000-000000000001',governed=true,authority_source='static_weekly_projection',projection_status='current',
 publication_id=md5('weekly')::uuid,projection_id=md5('projection')::uuid;
SELECT check_visibility(true,false);
UPDATE clock_day SET service_date='2027-02-15';
SELECT check_visibility(true,false);
SELECT to_jsonb(t) FROM test_detail t;
UPDATE mismatch SET wrong_version=true;
DO $$ BEGIN
 ASSERT (SELECT NOT same_authority FROM test_audit), 'wrong roster version in audit';
 ASSERT (SELECT roster_count IS NULL FROM test_window), 'wrong roster version in schedule window';
END $$;
UPDATE mismatch SET wrong_version=false,wrong_date=true;
DO $$ BEGIN
 ASSERT (SELECT NOT same_authority FROM test_audit), 'wrong assignment date in audit';
 ASSERT (SELECT assignment_count IS NULL FROM test_window), 'wrong assignment date in schedule window';
END $$;
UPDATE mismatch SET wrong_date=false;
UPDATE authority_input SET projection_status='stale_staffing_change';
SELECT check_visibility(false,false);
SELECT 'PASS 5 readers across 8 service-day states and 2 mixed snapshots, old assignments read only from confirmed history';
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
lines = [line for line in result.stdout.splitlines() if line.strip()]
if result.returncode or len(lines) != 2 or not lines[1].startswith('PASS 5 readers across 8 service-day states and 2 mixed snapshots'):
    print(result.stderr[:650], file=sys.stderr)
    raise SystemExit('Synthetic service-day check failed')
subprocess.run(['unshare', '-Urn', '--', 'node', 'scripts/schedule-published-day-detail-tests.mjs', '--postgres'],
               input=lines[0], text=True, check=True, timeout=20)
print(lines[1])
