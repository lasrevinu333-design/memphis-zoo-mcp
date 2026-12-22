"""CoverAll in the disposable edited-week test only. No host connection."""
from pathlib import Path
from regular_week_stage_fixture import part

def coverall_defs(*,combined=False):
 # Combined tests already loaded the original recurring operation tables.
 # Both modes need the complete third-absence protections before Manager.
 tables='' if combined else part('20261031125902',4377,4399)
 return '\n'.join([part('20261003140000',32,59),part('20260810220000',73,91),part('20260823113624',6,29),
 part('20261031125902',2586,2674),part('20261031125902',3660,3750),
 """
 REVOKE ALL ON FUNCTION public.static_weekly_capacity_registered(jsonb),public.static_weekly_capacity_assert_shape(jsonb),
 public.static_weekly_coverall_validate_choice_day(uuid,uuid,jsonb),public.static_weekly_coverall_bind_actor(uuid,uuid,uuid,text,text),
 public.static_weekly_prepare_coverall_choice(jsonb,uuid,text,text),
 public.static_weekly_read_coverall_choice_summary(uuid,uuid),
 public.static_weekly_read_coverall_manager_basis(uuid,uuid,uuid,text,text) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION public.static_weekly_prepare_coverall_choice(jsonb,uuid,text,text),
 public.static_weekly_read_coverall_choice_summary(uuid,uuid),
 public.static_weekly_read_coverall_manager_basis(uuid,uuid,uuid,text,text),
 public.static_weekly_coverall_bind_actor(uuid,uuid,uuid,text,text) TO static_weekly_control_plane;
 """,tables,part('20261216043848',21,30),
 'REVOKE ALL ON FUNCTION custodial_coverall.dated_staffing_operations(uuid,date) FROM PUBLIC;',
 Path('proposals/guard-third-absence-coverall.sql').read_text(),
 Path('proposals/regular-week-coverall.review.sql').read_text()])

def verify_coverall(scheduler,exchange):
 import json,subprocess
 from tempfile import TemporaryFile
 from regular_week_stage_fixture import value,rpc
 def run(name,raw):
  with TemporaryFile() as out:
   result=subprocess.run(['unshare','-Urn','--','node','scripts/regular-week-coverall-'+name+'.mjs',str(out.fileno())],
    input=json.dumps(raw).encode(),capture_output=True,cwd=scheduler,pass_fds=(out.fileno(),),timeout=45)
   if result.returncode:raise ValueError('CoverAll '+name+' failed')
   for line in result.stdout.decode().splitlines():
    if line.startswith('PASS '):print(line)
   out.seek(0)
   data=out.read()
   return json.loads(data) if data else None
 options=rpc("public.static_weekly_read_coverall_manager_basis(fixture_id(1),fixture_id(936),fixture_id(200),'fixture-200','full_access')")
 read=rpc("""public.static_weekly_read_regular_week_absence_basis(fixture_id(1),fixture_id(936),
  (fixture_continuation()#>>'{envelope,authority,compilerInput,version,publicationId}')::uuid,
  (fixture_continuation()->>'frameStart')::date,(public.static_weekly_v10_read_staffing_command(fixture_id(936),fixture_id(1))->>'expected_revision')::bigint)""")
 manager=exchange(Path('scripts/fixtures/regular-week-coverall.sql').read_text()+'\n'+options)
 assert manager['choice'] is None and manager['eligible'] is True and manager['state']=='PREPARING'
 assert len(manager['retainedDays'])==1 and manager['retainedDays'][0]['kind']=='REGULAR_WEEK'
 assert run('worker',exchange(read)) is None
 selected=run('selection',manager)
 submit=rpc("public.static_weekly_prepare_coverall_choice(pg_temp.selection(),fixture_id(200),'fixture-200','full_access')")
 create="CREATE FUNCTION pg_temp.selection() RETURNS jsonb LANGUAGE sql AS $$ SELECT "+value(selected)+"$$;\n"
 receipt=exchange(create+"SELECT pg_temp.refuse_choice(pg_temp.selection());\n"+submit)
 assert receipt['accepted'] is False and receipt['choiceDigest']==selected['choiceDigest']
 assert exchange(submit)=={**{k:v for k,v in receipt.items() if k!='accepted'},'replayed':True}
 assert exchange(options)=={**manager,'choice':selected}
 basis=exchange(read)
 assert basis['originalCommand']==manager['originalCommand']
 candidate=run('worker',basis)
 assert candidate['envelope']['authority']['operationId']==manager['operationId']
 assert exchange("""SELECT 'RESULT:'||to_jsonb(
  EXISTS(SELECT FROM public.static_weekly_staffing_commands WHERE operation_id=fixture_id(936) AND state='PREPARING')
  AND NOT EXISTS(SELECT FROM custodial_coverall.accepted_days WHERE operation_id=fixture_id(936))
  AND NOT EXISTS(SELECT FROM public.static_weekly_schedule_application_intents WHERE operation_id=fixture_id(936)))::text;
 """) is True
 print('PASS Manager choice retained after retry, eight SQL refusals including same-day capacity, no booking or premature publication')
 from regular_week_stage_fixture import drive
 for op in (936,937):
  req=exchange(f"SELECT 'RESULT:'||pg_temp.coverall_request(fixture_id({op}))::text;\n")
  if op==936:
   assert req['weeks']==[basis]
   exchange("SELECT pg_temp.check_third_pair("+value(basis)+","+value(candidate)+");SELECT 'RESULT:true';\n")
   print('PASS compared confirmed work and rejected four altered contractor plans')
  saved=drive(scheduler,req,exchange,op,True)
  if op==936:assert saved==[candidate]
  assert exchange(f"SELECT 'RESULT:'||pg_temp.check_coverall(fixture_id({op}))::text;\n") is True
 print('PASS Manager accepted and reopened actual CoverAll hours and restored the exact two-absence approval')
