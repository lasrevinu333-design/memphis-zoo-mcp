"""Prove Viewer counts with the frozen SQL definition and an isolated PostgreSQL fixture.
Runs a new, networkless, memory-only test container. Never connects to a configured database.
"""
from pathlib import Path
import json
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
catalog = json.loads((root / 'supabase/canonical/schema-fingerprint-input.json').read_text())
def definition(name):
    [item] = [f for f in catalog['functions'] if f['function_name'] == name and f['schema_name'] == 'public']
    return item['definition'] + ';\n'

target = 'public_viewer_dashboard_snapshot'
original = definition(target)
if original.split('$function$')[1] not in (root / 'supabase/migrations/20260721190000_operations_leadership_mobile_foundation.sql').read_text():
    raise ValueError('Viewer baseline differs from the historical migration')
baseline = sys.argv[1:] == ['--baseline']
if not baseline and sys.argv[1:]:
    raise ValueError('Only --baseline or no arguments are supported')
patch = root / 'proposals/viewer-cleaning-counts.review.sql'
rollback = root / 'proposals/viewer-cleaning-counts-inverse.review.sql'
ddl = '' if baseline else patch.read_text()
inverse = '' if baseline else rollback.read_text()
setup = """
create role service_role;
create function public.get_setting_int(text,int) returns int language sql immutable as 'select $2';
""" + definition('operational_day_start') + definition('sch_service_date') + definition('custodial_oc24_service_trim') + """
create table public.events_app_events(status text, event_date date, end_date date);
create table public.sessions(id int primary key, status text, started_at timestamptz, ended_at timestamptz, created_at timestamptz);
create table public.completion_responses(session_id int unique references public.sessions, response_json jsonb, submitted_at timestamptz);
create table public.locations(id int primary key, active boolean);
create table public.v_location_dashboard_status(
 location_id int, location_code text, status_code text, open_session_status text,
 open_session_uuid text, open_session_started_at timestamptz);
create view public.v_admin_health_snapshot as
select now() snapshot_at, (select count(*) from public.locations where active) active_locations,
 (select count(*) from public.sessions where status='closed'
   and coalesce(ended_at,started_at,created_at)>=public.operational_day_start(now())) closed_sessions_today;
""" + original + """
revoke all on function public.public_viewer_dashboard_snapshot() from public;
grant execute on function public.public_viewer_dashboard_snapshot() to service_role;
create temp table prior as select p.oid, p.proowner, p.proacl, pg_get_functiondef(p.oid) body
 from pg_proc p where p.oid='public.public_viewer_dashboard_snapshot()'::regprocedure;
"""
same_access = """
do $verify$
begin
 if not exists(select 1 from prior b join pg_proc p on p.oid=b.oid
   where p.proowner=b.proowner and p.proacl=b.proacl and p.prosecdef and p.provolatile='s') then
   raise exception 'Viewer function identity or access changed';
 end if;
end
$verify$;
"""
cases = {}
def sample(label, cleanings=None, active=0):
    cases[label] = None if cleanings is None else (cleanings,active)
    return f"""
set local role service_role;
select jsonb_build_object('case','{label}','data',public.public_viewer_dashboard_snapshot());
reset role;
"""

def visit(key, result, when='now()', services=None):
    if services is None:
        services = {'full':['Full cleaning services'],'details':['Sinks'],'checked_no_cleaning_needed':[]}.get(result,['Other'])
    record = {'services_performed':services}
    if result is not None:
        record['work_result'] = result
    return f"""
insert into sessions values({key},'closed',{when}-interval '1 minute',{when},{when});
insert into completion_responses values({key},'{json.dumps(record)}'::jsonb,{when});
"""
examples = """
set local time zone 'Asia/Tokyo';
insert into locations values(1,true),(2,true),(3,true);
insert into v_location_dashboard_status values
 (1,'A','not_cleaned',null,null,null),(2,'B','due_soon',null,null,null),(3,'C','overdue',null,null,null);
""" + sample('verified empty',0) + visit(1,'checked_no_cleaning_needed') + sample('check only',0) + visit(2,'full') + """
update v_location_dashboard_status set status_code='okay' where location_id=1;
""" + sample('full and check',1) + """
update v_location_dashboard_status set status_code='in_progress',open_session_status='pending_submit',
 open_session_uuid='pending',open_session_started_at=now() where location_id=1;
""" + sample('pending form',1) + """
update v_location_dashboard_status set status_code='in_progress',open_session_status='active',
 open_session_uuid='current',open_session_started_at=now() where location_id=2;
""" + sample('active and pending',1,1) + visit(3,'details','public.operational_day_start(now())') + visit(4,'checked_no_cleaning_needed') + visit(5,'full',"public.operational_day_start(now())-interval '1 microsecond'") + sample('boundary and later check',2,1) + visit(6,None) + sample('legacy service',3,1)
def isolated(label, change):
    return 'savepoint one;\n' + change + sample(label) + 'rollback to one;\n'
examples += isolated('missing area',"delete from v_location_dashboard_status where location_id=1;")
examples += isolated('duplicated area',"update v_location_dashboard_status set location_id=3 where location_id=1;")
examples += isolated('wrong area',"update v_location_dashboard_status set location_id=4 where location_id=1;")
examples += isolated('unidentified active',"update v_location_dashboard_status set open_session_uuid=null where location_id=2;")
examples += isolated('future start',"update v_location_dashboard_status set open_session_started_at=now()+interval '1 second' where location_id=2;")
examples += isolated('future finish',visit(7,'full',"now()+interval '1 minute'"))
examples += isolated('unknown outcome',visit(7,'unknown'))
examples += isolated('absent evidence',"delete from completion_responses where session_id=1;")
examples += isolated('unknown area state',"update v_location_dashboard_status set status_code=null where location_id=1;")
examples += isolated('wrong service type',visit(7,'details',services=[42]))
examples += isolated('empty historical service',visit(7,None,services=[' ']))
examples += isolated('check claiming services',visit(7,'checked_no_cleaning_needed',services=['Sinks']))
examples += isolated('invalid full service',visit(7,'full',services=['Sinks']))
examples += isolated('missing completion date',"update sessions set ended_at=null,started_at=now() where id=1;")
examples += isolated('duplicate active reference',"update v_location_dashboard_status set open_session_uuid='pending' where location_id=2;")
examples += isolated('duplicate area code',"update v_location_dashboard_status set location_code=' b ' where location_id=1;")
examples += isolated('future clock with no session',"update v_location_dashboard_status set open_session_started_at=now()+interval '1 second' where location_id=3;")
examples += isolated('full in detail list',visit(7,'details',services=['Full cleaning services']))
examples += isolated('incomplete confirmation',visit(7,'full',services=['Full cleaning services','Sinks']))
examples += isolated('blank detail list',visit(7,'details',services=['\t']))
examples += isolated('active visit has outer space',"update v_location_dashboard_status set open_session_uuid=' a' where location_id=2;")
same_function = """
do $verify$
begin
 if not exists(select 1 from prior where body=pg_get_functiondef(oid)) then raise exception 'Rollback changed original';end if;
end
$verify$;
"""
# Apply only the reviewed inner statements in one disposable transaction.
# The temporary row verifies statement identity. It cannot stand in for a live ledger.
def packaged_check():
    program = """
import {prepareViewerPlan,readViewerPlan} from './scripts/viewer-plan.mjs';
process.stdout.write(JSON.stringify(readViewerPlan(prepareViewerPlan())));
"""
    proc = subprocess.run(['node','--input-type=module','-e',program],cwd=root,check=True,
                          stdout=subprocess.PIPE,timeout=90)
    plan = json.loads(proc.stdout)
    [unit] = plan['pending']
    if (unit['sql'] != ddl or unit['statementCount'] != 3
        or [entry['key'] for entry in unit['restore']] != ['lock_timeout','statement_timeout']
        or plan['executionAuthorized'] or plan['production_mutation_authorized']):
        raise ValueError('Unexpected Viewer plan')
    return """
set lock_timeout='5s';
set statement_timeout='60s';
create temp table viewer_control as select current_setting('lock_timeout') as locks,
 current_setting('statement_timeout') as deadline, current_setting('search_path') as prior_path;
create temp table viewer_added(version text primary key, name text, statements text[]);
begin isolation level serializable;
""" + unit['body'] + f"""
do $packaged$
declare saved record;
begin
 select * into strict saved from viewer_control;
 if current_setting('lock_timeout')<>'3s' or current_setting('statement_timeout')<>'15s' then
   raise exception 'Viewer statement settings were not applied';
 end if;
 perform pg_catalog.set_config('lock_timeout',saved.locks,true);
 perform pg_catalog.set_config('statement_timeout',saved.deadline,true);
 if current_setting('lock_timeout')<>saved.locks or current_setting('statement_timeout')<>saved.deadline
    or current_setting('search_path')<>saved.prior_path then raise exception 'Viewer setting leak'; end if;
 insert into viewer_added values('{unit['version']}','viewer_cleaning_counts',array[$raw${unit['sql']}$raw$]);
 if not exists(select 1 from viewer_added where cardinality(statements)=1
    and encode(sha256(convert_to(statements[1],'UTF8')),'hex')='{unit['sha256']}') then
   raise exception 'Wrong Viewer ledger statement';
 end if;
end
$packaged$;
""" + same_access + examples + """
rollback;
do $after$
begin
 if exists(select 1 from viewer_added) or exists(select 1 from sessions)
    or exists(select 1 from completion_responses) then raise exception 'Viewer fixture retained writes'; end if;
end
$after$;
""" + same_access + same_function

sql = setup + ddl + same_access + 'begin;' + examples + 'rollback;' + inverse + same_access + same_function
if not baseline:
    sql += packaged_check()


image = ['docker','run','--rm','--pull','never','--network','none','--user','postgres','--read-only',
 '--tmpfs','/tmp:rw,nosuid,nodev,mode=1777,size=192m','--cap-drop','ALL','--security-opt','no-new-privileges',
 '--cpus=1','-i','--entrypoint','/bin/bash',
 'sha256:28f0e16a019e648089fc1a6d333549a55548f6019c15ae4bd7cd58b989027518','-ceu',
 '''cat > /tmp/unit.sql
mkdir /tmp/db /tmp/socket
initdb -D /tmp/db -A trust -E UTF8 --no-locale >/dev/null
pg_ctl -D /tmp/db -l /tmp/run.log -o "-c jit=off -c listen_addresses= -c unix_socket_directories=/tmp/socket -c statement_timeout=10000" -w start >/dev/null
psql -X -Atq -v ON_ERROR_STOP=1 -h /tmp/socket -d postgres -f /tmp/unit.sql
pg_ctl -D /tmp/db -m fast -w stop >/dev/null''']
completed = subprocess.run(image,input=sql,capture_output=True,text=True,timeout=65)
if completed.returncode:
    raise RuntimeError(completed.stderr[-800:])
observed = [json.loads(row) for row in completed.stdout.splitlines() if row]
if [r['case'] for r in observed] != list(cases) * (1 if baseline else 2):
    raise RuntimeError('Missing test output')
failures = []
for record in observed:
    label, data = record['case'], record['data']
    actual = None if data is None else (data['cleanings_completed_today'],data['locations_in_progress'])
    if actual != cases[label] or (data and data['locations_total']!=3):
        failures.append([label,actual,cases[label]])
first = observed[:len(cases)]
second = observed[len(cases):]
def counts(row):
    return {k:v for k,v in (row['data'] or {}).items() if k!='generated_at'}
if not baseline and list(map(counts,first)) != list(map(counts,second)):
    raise RuntimeError('Standalone and packaged Viewer responses disagree')
print(json.dumps(dict(baseline=baseline,cases=len(cases),packagedCases=len(second),failures=failures,rows=first)))
if failures:
    sys.exit(1)
