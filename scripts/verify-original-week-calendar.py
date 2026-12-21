#!/usr/bin/env python3
"""Run from the database checkout with the Scheduler checkout as one argument.
Append --full-package to exercise all 20 reviewed changes together.
Only a disposable PG17.6 container with networking disabled is used. Both
synthetic weeks originate in the current seven-person Scheduler fixture.
"""
from pathlib import Path
from tempfile import TemporaryFile
import json,runpy,subprocess,sys

combined=sys.argv[-1]=="--full-package"
if combined:sys.argv.pop()
if len(sys.argv)!=2 or not __debug__:raise SystemExit('Expected Scheduler checkout path and enabled assertions')
scheduler=Path(sys.argv[1]).resolve()
lib=runpy.run_path('scripts/verify-regular-week-native.py')
capture,block,candidate=(lib[k] for k in ('capture','block','candidate'))

def literal(value):
 data=json.dumps(value,separators=(',',':'),ensure_ascii=False)
 if '$' in data or chr(92) in data:raise ValueError('Only generated synthetic fixture data is permitted')
 return '$data$'+data+'$data$::jsonb'

def fixture_id(n):
 return '10000000-0000-4000-8000-'+str(n).zfill(12)

ids=dict(origin='2026-12-23',publicationId=fixture_id(3),versionId=fixture_id(2),sourceId=fixture_id(1))
with TemporaryFile() as out:
 subprocess.run(['unshare','-Urn','--','node','scripts/fixtures/approved-seven-calendar.mjs',str(out.fileno())],
  cwd=scheduler,input=json.dumps(ids).encode(),pass_fds=(out.fileno(),),check=True,timeout=45)
 out.seek(0)
 v=json.load(out)
source=v['result']['candidateSource']
people=[dict(position=s['id'],id=a['personId'],name=a['displayName']) for s in source['slots'] for a in s['incumbencies']]
assert len(people)==7 and len(v['weeks'])==2
binding={**ids,'managerId':fixture_id(90),'previousPublishedThrough':'2026-12-29','authorityRevision':41}
example={'body':{'people':people,'request':{'binding':binding}}}
seed=capture(lambda:lib['synthetic_publication'](example,source))
extra=block('202610311259',20,40)+'\n'+block('202610311259',151,171)+'\n'+block('20260926194644',8,17)+'\n'+block('20260926194644',67,75)
calendar=runpy.run_path('scripts/regular_week_calendar_fixture.py')
if combined:
 from regular_week_package_fixture import package_setup,staffing_helper
 setup=package_setup(lib,extra)
else:
 definitions='\n'.join([capture(lib['predecessor']),candidate('regular-manager-hires'),
  candidate('regular-week-publication'),candidate('regular-week-appointments'),candidate('regular-week-native-authority'),capture(lib['installed_fragments']),
  candidate('regular-week-lunch'),candidate('regular-week-lunch-readers'),candidate('regular-week-native-writer'),
  extra,candidate('regular-week-continuation'),candidate('regular-week-manager-publication'),lib['guard_checks'](True)])
 setup='\n'.join([definitions,block('20261004140657',9,29),block('20261004140657',174,189),
  block('20261030155202',38,47),candidate('regular-week-calendar'),
  block('20260926220510',8,20),candidate('regular-week-issuance')])+'\n'
 from regular_week_package_fixture import manual_sources
 repeat_definition,shared_manual=manual_sources(lib)
 pr='20261031125902'
 setup+='\n'.join([repeat_definition,block('20260925050718',52,84),block(pr,4050,4056),block(pr,4377,4391),
  block('202608102200',73,103),block('202608231136',6,29),shared_manual])+'\n'
# Reuse the actual accepted binding test. Give it all baseline rows and
# one stored slot for each duty. Keep rollback after the two committed writes.
initial=calendar['original'](seed).split(' INSERT INTO public.static_weekly_approved_template_retirements',1)[0]
initial+='\nEND $original$;\n'
a=initial.index("jsonb_build_object('candidateSource'")
b=initial.index(",repeat('a',64));\n INSERT INTO weekly_schedule_compiled_projections")
initial=initial[:a]+'fixture_feasibility()'+initial[b:]
external=seed.split('-- Fixtures for external')[1].split('SET client_min_messages=NOTICE;')[0]
helper='-- Fixtures for external'+external+'\n'
for name,data in [('fixture_feasibility',v['result']),('fixture_expected_periods',v['weeks'])]:
 helper+=f"CREATE FUNCTION {name}() RETURNS jsonb LANGUAGE sql AS $def$ SELECT "+literal(data)+" $def$;\n"
initial=initial.replace('DO $original$',helper+'DO $original$',1)
slots=Path('scripts/fixtures/original-seven-slots.sql').read_text()
anchor=' INSERT INTO weekly_schedule_compiled_projections('
assert initial.count(anchor)==1
initial=initial.replace(anchor,slots+anchor)
if not combined:
 # The narrow test models the older reader patch. The full package applies
 # the actual absence acceptance input, so it must never run this stand-in.
 setup+="""ALTER TABLE custodial_coverall.activation_receipts ADD COLUMN receipt_json jsonb NOT NULL;
DO $dated$
DECLARE f regprocedure:='public.static_weekly_v8_read_lunch_document(date)'::regprocedure;
BEGIN
 ASSERT public.static_weekly_digest_text(pg_get_functiondef(f))='ba4043c9f545222cecf0d5f9c4e9b2d81b82c27ab7a75535945f0c7ec5c2c3b0';
 EXECUTE replace(pg_get_functiondef(f),$a$'custodial.regular-week-adapter.v1')$a$,
   $b$'custodial.regular-week-adapter.v1','custodial.regular-week-dated-adapter.v1')$b$);

END $dated$;
"""
 setup+=candidate('regular-week-initial-calendar')
tests=Path('scripts/fixtures/original-seven-calendar.sql').read_text()
if combined:tests=staffing_helper()+tests
sql=setup+initial+tests
image=['docker','run','--rm','--pull','never','--network','none','--user','postgres','--read-only',
 '--tmpfs','/tmp:rw,nosuid,nodev,mode=1777,size=384m','--cap-drop','ALL','--security-opt','no-new-privileges',
 '--cpus=1','-i','--entrypoint','/bin/bash',
 'sha256:28f0e16a019e648089fc1a6d333549a55548f6019c15ae4bd7cd58b989027518','-ceu',
 '''cat > /tmp/unit.sql
mkdir /tmp/db /tmp/socket
initdb -D /tmp/db -A trust -E UTF8 --no-locale >/dev/null
pg_ctl -D /tmp/db -l /tmp/run.log -o "-c jit=off -c listen_addresses= -c unix_socket_directories=/tmp/socket -c statement_timeout=60000" -w start >/dev/null
psql -X -Atq -v ON_ERROR_STOP=1 -h /tmp/socket -d postgres -f /tmp/unit.sql
pg_ctl -D /tmp/db -m fast -w stop >/dev/null''']
result=subprocess.run(image,input=sql,capture_output=True,text=True,timeout=125)
if result.returncode:
 raise SystemExit(next((line[:145] for line in result.stderr.splitlines() if 'ERROR:' in line),'Original calendar test failed'))
messages=[line for line in result.stdout.splitlines() if line.startswith('PASS ')]
if combined:
 assert messages.pop(0)=='PASS package rollback, 20 units, 54 setting restorations and 7 table definitions'
 print('PASS package rollback, 20 units, 54 setting restorations and 7 table definitions')
assert len(messages)==2 and 'last-day rollback' in messages[0] and 'invalid proofs' in messages[1]
print(*messages,sep='\n')
