#!/usr/bin/env python3
"""Check personal schedule lookups and weekly time facts against synthetic PostgreSQL.
Uses a local, pinned image on tmpfs, without a network, mounts, or operational records.
"""
import json
from pathlib import Path
import subprocess
import sys

runner = ['unshare', '-Urn', '--', 'node', '--input-type=module', '-e']
checks = r"""
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createScheduleRouter} from './src/schedule-api.js';
import {lookupScheduleEmployee} from './src/schedule-employee-identity.js';
import {readHomeTimeFacts} from './src/employee-home-time-facts.js';
import {sanitizeReadOnlySql} from './src/supabase/read.js';

const id=n=>'c0000000-0000-4000-8000-'+String(n).padStart(12,'0');
const input=JSON.parse(readFileSync(0,'utf8')), queries=[];
const cases=[
  [{employeeName:'Reed'},409], [{employeeName:'Reed Dawn'},1],
  [{employeeName:'Reed D'},409], [{employeeName:'Reed Day'},2],
  [{employeeName:'Taylor'},409], [{employeeName:'Unknown'},404],
  [{employeeName:"O'Brien"},6], [{employeeName:'Pat_'},7],
  [{employeeName:'%West!'},9], [{employeeCode:'staff_20'},1],
  [{employeeCode:'STAFF%'},404], [{employeeCode:'dup'},409],
  [{employeeName:'R.D.',aliases:true},409], [{employeeName:'rd one',aliases:true},1],
  [{employeeName:'Dawn',aliases:true},1], [{employeeName:'Taylor',aliases:true},409],
  [{employeeName:'West',aliases:true},9], [{employeeName:'Old Worker',aliases:true},404]
];
async function read(sql){
  sanitizeReadOnlySql(sql);
  const index=queries.push(sql)-1;
  return input ? input[index] : [];
}
for(const [selection,expected] of cases){
  const outcome=await lookupScheduleEmployee(read, selection).catch(e=>e.status);
  if(input)assert.equal(outcome,expected<100?id(expected):expected,JSON.stringify(selection));
}
for(const split of [false,true])for(const date of ['2027-02-15','2027-02-16','2027-02-17','2027-02-21']){
  const day={employee_id:id(1),service_date:date,projection_status:'current',projection_id:split&&date>='2027-02-17'?id(56):id(51),publication_id:id(52)};
  const facts=await readHomeTimeFacts({day,employeeId:id(1),runReadOnlySql:read});
  if(!input)continue;
  assert.equal(facts.reason,null);
  assert.deepEqual(facts.work_dates,['2027-02-15','2027-02-17','2027-02-18','2027-02-19','2027-02-20']);
  assert.equal(facts.work_week_start,'2027-02-15');
  assert.equal(facts.projection_id,day.projection_id);
  assert.equal(input[queries.length-1].length,7);
  assert.equal(new Set(input[queries.length-1].map(r=>r.projection_id)).size,split?2:1);
  assert.equal(facts.shift.active,facts.work_dates.includes(date));
  if(date==='2027-02-17')assert.equal(facts.has_partial_absence,true);
  const rows=structuredClone(input[queries.length-1]);
  rows[0].facts.publication_id=id(80);
  const mixed=await readHomeTimeFacts({day,employeeId:id(1),runReadOnlySql:async()=>rows});
  assert.equal(mixed.work_dates,undefined);
  if(date==='2027-02-15')assert.ok(mixed.reason);
}
const router=createScheduleRouter({runReadOnlySql:read,runRpc:async()=>assert.fail('read only'),
  requireAdminApiAuth:(_q,_s,next)=>next()});
for (const route of ['/employees','/employee-aliases','/pto']) {
  const res={setHeader(){},status(n){this.code=n;return this;},json(v){this.body=v;}};
  const handler=router.stack.find(l=>l.route?.path===route && l.route.methods.get).route.stack.at(-1).handle;
  await handler({query:{service_date:'2027-02-17'}},res);
  if(!input)continue;
  assert.equal(res.code,200,JSON.stringify(res.body));
  const data=res.body.data;
  if(route==='/employees'){
    assert.equal(data.length,10);
    assert.deepEqual(data.filter(e=>!e.absence_eligible).map(e=>e.employee_id),[id(12)]);
    assert.equal(data.filter(e=>e.display_name==='Taylor').length,2);
  }else if(route==='/employee-aliases'){
    assert.equal(data.length,6);
    assert.equal(data.filter(r=>r.alias_text==='R.D.').length,1);
  }else{
    assert.deepEqual(data.rows.map(r=>r.source_table).sort(),
      ['daily_absence_overrides','employee_planned_time_off','employee_pto']);
    const imported=data.rows.find(r=>r.source_table==='employee_planned_time_off');
    assert.equal(imported.employee_id,id(4));assert.equal(imported.employee_name,'Taylor');
    assert.equal(imported.start_date,'2027-02-16');assert.equal(imported.end_date,'2027-02-18');
    assert.equal(imported.notes,'confirmed retry');
  }
}
if(input){
  assert.equal(queries.length,input.length);
  console.log('PASS 18 employee lookups, 4 weekly views, full and partial absence, off day and mixed publication');
  console.log('PASS 4 more weekly views across the Wednesday boundary in the same publication');
  console.log('PASS employee and alias directories, repeated PTO command and overlapping date from three sources');
}else console.log(JSON.stringify(queries));
"""
queries = json.loads(subprocess.check_output(runner + [checks], input='null', text=True, timeout=20))
if len(queries) != 29 or any(';' in q for q in queries):
    raise SystemExit('Unexpected personal schedule reader query count or form')
setup = r"""
BEGIN;
CREATE FUNCTION fixture_id(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
 SELECT ('c0000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;
CREATE TABLE employees (id uuid, display_name text, employee_code text, active boolean);
INSERT INTO employees VALUES
 (fixture_id(1),'Reed Dawn','STAFF_20',true), (fixture_id(2),'Reed Day - Lead','STAFFX20',true),
 (fixture_id(3),'Reed Dawn Jr','EXAMPLE',true), (fixture_id(4),'Taylor','DUP',true),
 (fixture_id(5),'Taylor','dup',true),(fixture_id(6),'O''Brien','EMP06',true),
 (fixture_id(7),'Pat_Lee','EMP07',true),(fixture_id(8),'PatXLee','EMP08',true),
 (fixture_id(9),'%West!','EMP09',true),(fixture_id(10),'Old Worker','EMP10',false),
 (fixture_id(11),'Reed Dawn','STAFF_20',false);
CREATE TABLE employee_aliases (employee_id uuid, alias_text text, active boolean);
INSERT INTO employee_aliases VALUES (fixture_id(1),'R.D.',true),(fixture_id(2),'R D',true),
 (fixture_id(1),'RD One',true),(fixture_id(1),'RD-One',true),(fixture_id(3),'RD one',false),
 (fixture_id(1),'Dawn',true),(fixture_id(10),'RD One',true);
CREATE FUNCTION fixture_projection(d date) RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT fixture_id(CASE WHEN current_setting('test.split_week',true)='on' AND d>=date '2027-02-17' THEN 56 ELSE 51 END)
$$;
CREATE FUNCTION public.static_weekly_v6_schedule_authority_state(d date)
RETURNS TABLE(service_date date,projection_id uuid,publication_id uuid,version_id uuid,governed boolean,projection_status text)
LANGUAGE sql STABLE AS $$
 SELECT d,fixture_projection(d),fixture_id(52),fixture_id(55),true,'current'::text
$$;
CREATE FUNCTION public.static_weekly_v27_read_home_time_facts(d date,e uuid,p uuid,q uuid) RETURNS jsonb
LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN d<>date '2027-02-21' AND e=fixture_id(1) AND p=fixture_id(52)
  AND q=fixture_projection(d) THEN
  jsonb_build_object('contract_version','employee-home-projected-record.v1','service_date',d,'employee_active',true,
    'employee_id',e,'publication_id',p,'projection_id',q,'projection_status','current',
    'roster',jsonb_build_object('employee_id',e,'publication_id',p,'projection_id',q,'projection_status','current',
      'slot_id',fixture_id(54),'version_id',fixture_id(55),'staffing_state','working'),
    'availability',jsonb_build_array(jsonb_build_object('slotId',fixture_id(54),'serviceDate',d,
      'incumbentPersonId',e,'dayOfWeek',extract(dow from d),'status','working',
      'shift',jsonb_build_object('start','07:00','end','16:00'),
      'lunch',jsonb_build_object('start','11:00','end','12:00'),
      'blockedWindows',CASE WHEN d=date '2027-02-16' THEN '[{"start":"07:00","end":"12:00"},{"start":"12:00","end":"16:00"}]'::jsonb
        WHEN d=date '2027-02-17' THEN '[{"start":"13:00","end":"14:00"}]'::jsonb ELSE '[]'::jsonb END)))
 END $$;
CREATE FUNCTION public.static_weekly_v5_read_employee_day(d date,e uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN d=date '2027-02-21' AND e=fixture_id(1) THEN
 jsonb_build_object('service_date',d,'employee_id',e,'publication_id',fixture_id(52),'projection_id',fixture_projection(d),
   'governed',true,'source','static_weekly_projection','projection_status','current',
   'phase','off_day','schedule_status','off','shift',null,'all_items','[]'::jsonb) END $$;

"""
# Exercise the actual command function against a temporary test roster.
# The other schedule commands are never invoked.
definition = Path('supabase/migrations/20260810170000_finish_offline_authority_operational_closure.sql').read_text()
start = definition.index('create or replace function public.app_apply_schedule_command(')
stop = definition.index('$function$;', start) + len('$function$;')
setup += r"""
ALTER TABLE employees ADD role text DEFAULT 'custodian';
INSERT INTO employees(id,display_name,employee_code,active) VALUES (fixture_id(12),'Relief 1','COVERALL_01',true);
ALTER TABLE employee_aliases ADD id uuid DEFAULT gen_random_uuid(), ADD notes text, ADD created_at timestamptz, ADD updated_at timestamptz;
CREATE TABLE daily_schedule_assignments(id uuid, assigned_employee_id uuid, status text, owner_type text, source_type text);
CREATE TABLE employee_planned_time_off(id uuid DEFAULT gen_random_uuid(), employee_id uuid, start_date date, end_date date,
 pto_type text, source text, notes text, active boolean, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(),
 UNIQUE(employee_id,start_date,end_date,pto_type,source));
CREATE TABLE employee_pto(id uuid,employee_id uuid,start_date date,end_date date,absence_type text,notes text,active boolean,
 created_at timestamptz,updated_at timestamptz);
CREATE TABLE daily_absence_overrides(id uuid,employee_id uuid,absence_date date,absence_type text,notes text,active boolean,
 created_at timestamptz,updated_at timestamptz);
INSERT INTO employee_pto VALUES (fixture_id(21),fixture_id(2),'2027-02-17','2027-02-18','pto',null,true,now(),now()),
 (fixture_id(22),fixture_id(3),'2027-02-17','2027-02-18','pto',null,false,now(),now());
INSERT INTO daily_absence_overrides VALUES (fixture_id(23),fixture_id(3),'2027-02-17','callout',null,true,now(),now()),
 (fixture_id(24),fixture_id(4),'2027-02-18','callout',null,true,now(),now());
""" + definition[start:stop] + r"""
DO $$
DECLARE label text; receipt jsonb;
BEGIN
 FOREACH label IN ARRAY ARRAY['first','confirmed retry'] LOOP
   receipt := public.app_apply_schedule_command('pto_import',jsonb_build_object('rows',jsonb_build_array(
     jsonb_build_object('employee_id',fixture_id(4),'start_date','2027-02-16','end_date','2027-02-18',
       'pto_type','PTO','source','import','notes',label))));
   IF receipt IS DISTINCT FROM '{"ok":true}'::jsonb THEN RAISE EXCEPTION 'PTO not acknowledged'; END IF;
 END LOOP;
 IF (SELECT count(*) FROM employee_planned_time_off) <> 1 THEN RAISE EXCEPTION 'PTO retry duplicated'; END IF;
END $$;
"""
statements = ''
weekly = 0
for query in queries:
    if 'static_weekly_v27_read_home_time_facts' in query:
        if weekly == 4:
            statements += "\nSET LOCAL test.split_week='on';\n"
        weekly += 1
    statements += f"\nselect coalesce(jsonb_agg(q),'[]'::jsonb) from ({query}) q;\n"
if weekly != 8:
    raise SystemExit('Expected two sets of four weekly reads')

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
result = subprocess.run(image, input=setup + statements + 'ROLLBACK;', text=True, capture_output=True, timeout=60)
if result.returncode:
    print(result.stderr[:700], file=sys.stderr)
    raise SystemExit('Synthetic employee reader check failed')
answers = [json.loads(line) for line in result.stdout.splitlines() if line.strip()]
subprocess.run(runner + [checks], input=json.dumps(answers), text=True, check=True, timeout=20)
