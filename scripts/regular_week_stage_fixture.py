"""Synthetic PG17 staging and confirmation extension for verify-regular-week-continuation.py.

Use only with the pinned disposable image and generated fixture data. Never
print roster documents or pass them in command-line arguments.
"""
from pathlib import Path
def part(prefix,a,b):
 [p]=Path('supabase/migrations').glob(prefix+'*.sql')
 return '\n'.join(p.read_text().splitlines()[a-1:b])+'\n'
def stage_defs():
 stage=part('20261031125902',1669,1806)
 hook=part('20261031125902',3346,3347)
 needle=hook.split("'")[1]
 add=hook.split("'")[3].replace('\\n','\n')
 assert stage.count(needle)==1 and add.endswith(needle)
 stage=stage.replace(needle,add)
 remove=part('20261031225210',2332,2355)
 old=remove.split('$old$')[1]
 assert stage.count(old)==1
 stage=stage.replace(old,remove.split('$new$')[1])
 return '\n'.join([part('20261031125902',2675,2693),stage,part('20261031125902',2140,2408),
 """REVOKE ALL ON FUNCTION public.static_weekly_v10_stage_staffing_command(uuid,jsonb,text,text,jsonb,uuid),
 public.static_weekly_v10_read_staffing_command(uuid,uuid) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION public.static_weekly_v10_stage_staffing_command(uuid,jsonb,text,text,jsonb,uuid),
 public.static_weekly_v10_read_staffing_command(uuid,uuid) TO static_weekly_control_plane;""",
 (Path('proposals/prepared-preview-reader.review.sql')).read_text(),
 Path('proposals/regular-week-absence-pair.review.sql').read_text()])
def request_cache():
 # Keep just one decoded synthetic payload in this disposable session.
 # The staging actor can read it but cannot issue or replace a request.
 return r"""
CREATE TEMP TABLE stage_input(singleton boolean PRIMARY KEY CHECK (singleton),payload jsonb NOT NULL);
GRANT SELECT ON pg_temp.stage_input TO static_weekly_control_plane;
CREATE FUNCTION pg_temp.args() RETURNS jsonb LANGUAGE sql AS $$SELECT payload FROM pg_temp.stage_input$$;
"""

def stage_request(data):
 # The first rejection test rolls back to this savepoint. Keep the exact
 # same input across retries, and replace it before the next operation.
 return ('INSERT INTO pg_temp.stage_input VALUES (true,'+value(data)+') '
   'ON CONFLICT (singleton) DO UPDATE SET payload=excluded.payload;\nSAVEPOINT original_request;\n')

def command_setup():
 return request_cache()+r"""
SET ROLE static_weekly_control_plane;
SELECT 'TARGETS:'||public.static_weekly_v11_read_current_refresh_targets((fixture_continuation()->>'frameStart')::date-7,
  (fixture_continuation()->>'frameStart')::date+6,fixture_id(1))::text;
RESET ROLE;
SELECT 'BOUNDARY';
SELECT repeat('x',8192);
"""

def gate_defs():
 # This fixture issues ordinary dates with no seasonal duties. The tables
 # are present so the real work witness locks and reads an empty catalog.
 return '\n'.join(["""
 CREATE TABLE public.locations(id uuid PRIMARY KEY,active boolean,updated_at timestamptz);
 CREATE TABLE public.location_group_memberships(id uuid PRIMARY KEY,location_group_id uuid,location_id uuid,
  active boolean,updated_at timestamptz);
 CREATE TABLE public.custodial_place_source_versions(legacy_kind text,legacy_id uuid,revision bigint,
  effective_at timestamptz,source_row_sha256 text);
 """,part('20261003211000',8,89),part('20261003210000',105,108),part('20261003210000',124,142),
 part('20261003210000',194,324),part('20260925054802',26,44),part('20260925050718',168,169),
 part('20260925050718',521,549),"""
 REVOKE ALL ON FUNCTION public.static_weekly_v10_cancel_staffing_preparation(uuid,uuid),
  public.static_weekly_v10_staffing_guard() FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION public.static_weekly_v10_cancel_staffing_preparation(uuid,uuid)
  TO static_weekly_control_plane;
 """])

def value(payload):
 import json
 # Transport a value as data, never as a statement or a psql variable.
 data=json.dumps(payload,separators=(',',':')).encode()
 return "convert_from(decode('"+data.hex()+"','hex'),'UTF8')::jsonb"

def rpc(expr):
 return "SET ROLE static_weekly_control_plane;\nSELECT 'RESULT:'||("+expr+")::text;\nRESET ROLE;\n"

stage_call="""public.static_weekly_sch022_stage_staffing_command(
 fixture_id(930),pg_temp.args()->'candidates',pg_temp.args()->>'preview',pg_temp.args()->>'input',
 pg_temp.args()->'vector',fixture_id(1),pg_temp.args()->>'witness')"""

def drive(scheduler,request,exchange,operation=930,confirm=False):
 """Connect the actual service's preparation commands to the pinned fixture."""
 import json,subprocess,socket,threading
 from tempfile import TemporaryFile
 command=request['weeks'][0]['originalCommand']
 identity=[command['operationId'],command['preparerId']]
 if operation not in (930,932,933,934,935,936,937) or identity!=[f'10000000-0000-4000-8000-{operation+1000:012d}',request['weeks'][0]['managerId']]:
  raise ValueError('Only synthetic Manager and operation are permitted')
 approval=operation+30
 if confirm:request=dict(request,expectedDeviceIntents=int(operation in (934,935)),confirmationKey=f'10000000-0000-4000-8000-{approval+1000:012d}')
 parent,child=socket.socketpair()
 with parent,child,TemporaryFile() as output,TemporaryFile() as log,TemporaryFile() as source:
  source.write(json.dumps(request).encode())
  source.seek(0)
  fds=(output.fileno(),child.fileno())
  argv=['unshare','-Urn','--','node','scripts/regular-week-staffing-control-tests.mjs',str(fds[0]),'-',str(fds[1])]
  with subprocess.Popen(argv,stdin=source,stdout=log,stderr=log,pass_fds=fds,cwd=scheduler) as runner:
   child.close()
   timer=threading.Timer(105,runner.kill)
   timer.start()
   witness=raw=receipt=stored=None
   try:
    with parent.makefile('rb') as messages:
     for message in messages:
      name,args=json.loads(message)
      if name=='witness' and witness is None and args[1:]==identity[1:]:
       raw=args[0]
       witness=result=exchange(rpc('public.static_weekly_sch022_preview_staffing_witness('+value(json.loads(raw))+',fixture_id(1))'))
      elif name=='stage' and receipt is None and raw==args[1] and [args[0],args[5]]==identity and args[6]==witness['digest']:
       data=dict(candidates=json.loads(raw),preview=args[2],input=args[3],vector=args[4],witness=args[6])
       setup=stage_request(data)
       receipt=result=exchange(setup+rpc(stage_call.replace('fixture_id(930)',f'fixture_id({operation})')))
       if confirm:
        if operation in (934,935):
         exchange(f"COMMIT;BEGIN;SELECT pg_temp.change_phone(fixture_id({operation}));COMMIT;BEGIN;SELECT 'RESULT:true';\n")
        exchange(f"COMMIT;BEGIN;SELECT pg_temp.check_confirm(fixture_id({operation}),fixture_id({approval}));SELECT 'RESULT:true';\n")
       if receipt.get('replayed') is not False:raise ValueError('First stage returned a replay')
      elif name=='accept' and confirm and args==[identity[0],data['preview'],request['confirmationKey'],identity[1]]:
       result=exchange(rpc(f"public.static_weekly_v11_accept_staffing_command(fixture_id({operation}),pg_temp.args()->>'preview',fixture_id({approval}),fixture_id(1))")+'COMMIT;BEGIN;\n')
      elif name=='choice' and operation in (936,937) and args==identity:
       result=exchange(rpc(f'public.static_weekly_read_coverall_choice_summary(fixture_id({operation}),fixture_id(1))'))
      elif name=='bind' and operation==937 and args==identity+['10000000-0000-4000-8000-000000001200','fixture-200','full_access']:
       result=exchange("SET ROLE static_weekly_control_plane;SELECT public.static_weekly_coverall_bind_actor(fixture_id(937),fixture_id(1),fixture_id(200),'fixture-200','full_access');RESET ROLE;SELECT 'RESULT:true';\n")
      elif name in ('read','cancel') and args==identity:
       fn='read_staffing_command' if name=='read' else 'cancel_staffing_preparation'
       result=exchange(rpc('public.static_weekly_v10_'+fn+f'(fixture_id({operation}),fixture_id(1))'))
       if result.get('state')=='PREPARED':
        if stored is not None and result!=stored:raise ValueError('Prepared command changed on read')
        stored=result
      else:raise ValueError('Unrecognized synthetic database operation')
      parent.sendall(json.dumps(result,separators=(',',':')).encode()+b'\n')
    if runner.wait(timeout=15):
     log.seek(0)
     for line in log.read().decode().splitlines():
      if '    at ' in line:print(line[:154],flush=True)
     raise ValueError('Manager command failed')
   finally:
    timer.cancel()
    if runner.poll() is None:runner.kill()
   log.seek(0)
   report=log.read().decode()
   if confirm:
    if 'PASS Manager confirmation' not in report:raise ValueError('Manager receipt check missing')
    counts=exchange(f"SELECT 'RESULT:'||pg_temp.check_saved(fixture_id({operation}))::text;\n")
    views=exchange(manager_view(operation))
    single=operation in (934,935,936,937)
    if len(views)!=(1 if single else 2):raise ValueError('Private frame count changed')
    for view in views:
     q=view['projection']
     params=value([q['publication_id'],q['week_start'],q['projection_id']])
     view['frameRead']=exchange(rpc('public.static_weekly_read_regular_week_frame(fixture_id(1),('+params+'->>0)::uuid,('+params+'->>1)::date,('+params+'->>2)::uuid)'))
    args=['unshare','-Urn','node','scripts/regular-week-dated-manager-roundtrip.mjs']
    display=subprocess.run(args+(['one-day'] if single else []),
      input=json.dumps(views),text=True,capture_output=True,timeout=45)
    if display.returncode or 'PASS Manager reopened accepted work' not in display.stdout:
     for line in display.stderr.splitlines():
      if line.startswith('    at '):print(line[:144])
     raise ValueError('Manager readback of the dated schedule failed')
    if operation in (934,935):
     receipt_check=exchange(f"SELECT 'RESULT:'||pg_temp.check_one_day(fixture_id({operation}))::text;\n")
     print('PASS one-day recipients and unchanged duties',json.dumps(receipt_check))
    print(display.stdout.strip())
    print('PASS saved',command['semanticBody']['commandKind'],json.dumps(counts),flush=True)
   elif 'PASS PostgreSQL seasonal preview' not in report or 'PASS refused seven' not in report:
    raise ValueError('Missing Manager fixture results')
   if not stored or stored['preview_digest']!=data['preview'] or receipt['candidate_set_digest']!=stored['candidate_set_digest']:
    raise ValueError('Original preview receipt changed')
   for line in report.splitlines():
    if line.startswith('PASS '):print(line)
   print('PASS private database staging',json.dumps({'weeks':len(stored['preview']['weeks']),'rows':receipt['candidate_row_count'],
    'days':sum(len(w['days']) for w in request['weeks']),'assignments':sum(len(w['assignments']) for w in stored['preview']['weeks']),
    'lunches':sum(len(w['lunch_loans']) for w in stored['preview']['weeks'])}))
   output.seek(0)
   return json.load(output)


def verify_stage(image,sql,scheduler,*,combined=False):
 import json,subprocess,threading,queue
 from tempfile import TemporaryFile
 # Keep one isolated backend. Projection identities are newly generated
 # during original issuance and must never be transplanted between runs.
 boundary=sql.index('-- Private synthetic edited week.')
 from regular_week_confirmation_fixture import confirmation_defs,empty_targets
 # Move complete test transactions, including the independent initial
 # publication fixture. Installing the staging definitions closes its own
 # transaction and must never commit the fixture's throwaway records.
 origin=sql.index('BEGIN;\nCREATE OR REPLACE FUNCTION fixture_id(i int)')
 check=sql.index('DO $fixture$ BEGIN IF to_regprocedure')
 end=sql.index('END $fixture$;',check)+len('END $fixture$;')
 assert origin<check<end<boundary
 from regular_week_coverall_fixture import coverall_defs,verify_coverall
 if combined:
  # The complete proposal already installed the staging and acceptance
  # functions in dependency order. Keep only the exercise and its inputs.
  assert not sql[end:boundary].strip()
  setup=sql[:boundary]
 else:
  setup=sql[:origin]+sql[end:boundary]+stage_defs()+'\n'+part('20260925054802',164,203)
  setup+=Path('proposals/regular-week-absence-stage.review.sql').read_text()+'\n'
  setup+=confirmation_defs()+Path('proposals/regular-week-absence-accept.review.sql').read_text()+'\n'
  setup+=coverall_defs()
  setup+=sql[origin:check]+sql[check:end]+'\n'
 fixture=sql[boundary:]
 split=fixture.index('RESET ROLE;',fixture.index("SELECT 'FIRST:'"))+len('RESET ROLE;')
 # Check the incomplete ledger separately. Its rollback precedes the
 # guarded Manager case. No data or command states carry across.
 setup+=fixture.replace("'FIRST:'","'FIXTURE_FIRST:'").replace("'BASIS:'","'FIXTURE_BASIS:'")+'\n'
 setup+=fixture[:split]+'\n'+gate_defs()+empty_targets()+command_setup()

 program=image.copy()
 program[-1]=image[-1].replace('cat > /tmp/unit.sql\n','').replace('-f /tmp/unit.sql','-f -')
 assert program[-1]!=image[-1] and '/tmp/unit.sql' not in program[-1]
 def get(lines,prefix):
  value,=[line[len(prefix):] for line in lines if line.startswith(prefix)]
  return json.loads(value)
 with TemporaryFile() as log,subprocess.Popen(program,text=True,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=log) as pg:
  expired=threading.Event()
  def stop_overdue():
   expired.set()
   pg.kill()
  timer=threading.Timer(435,stop_overdue)
  timer.start()
  stream=queue.SimpleQueue()
  def drain():
   try:
    for line in pg.stdout:stream.put(line)
   finally:stream.put(None)
  thread=threading.Thread(target=drain,daemon=True)
  thread.start()
  try:
   pg.stdin.write(setup)
   pg.stdin.flush()
   lines=[]
   for line in iter(stream.get,None):
    if line.strip()=='BOUNDARY':break
    lines.append(line)
   else: raise ValueError('No database basis')
   request={'weeks':[get(lines,'FIRST:'),get(lines,'BASIS:')],'targets':get(lines,'TARGETS:')}
   def exchange(statement):
    pg.stdin.write(statement+"SELECT 'BOUNDARY';SELECT repeat('x',8192);\n")
    pg.stdin.flush()
    batch=[]
    for line in iter(stream.get,None):
     if line.strip()=='BOUNDARY':return get(batch,'RESULT:')
     if line.startswith('PASS '):lines.append(line)
     batch.append(line)
    raise ValueError('Missing isolated database response')
   pairs=drive(scheduler,request,exchange)
   negative=Path('scripts/fixtures/regular-week-stage-refusals.sql').read_text()
   checks=Path('scripts/fixtures/regular-week-confirmation.sql').read_text()
   checks+='\n'+Path('scripts/fixtures/regular-week-one-day.sql').read_text()
   exchange(negative+"\nROLLBACK TO SAVEPOINT original_request;\n"+checks+"\nSELECT 'RESULT:true';\n")
   if drive(scheduler,request,exchange,930,True)!=pairs:raise ValueError('Saved staffing pair changed')
   called_out=calendar_after_change(exchange)
   returned=exchange(remaining_window(932,True))
   drive(scheduler,returned,exchange,932,True)
   back=calendar_after_change(exchange)
   if called_out['frameStart']!=back['frameStart'] or called_out['basisDigest']==back['basisDigest']:
    raise ValueError('Returning to the standing week lost the dates or reused the absence')
   earlier=exchange(r"""
 SET ROLE static_weekly_control_plane;
 SELECT 'RESULT:'||(public.static_weekly_read_regular_week_continuation(fixture_id(2),
  (fixture_continuation()#>>'{envelope,authority,compilerInput,version,publicationId}')::uuid,
  fixture_id(210),'fixture-210','read_only')->'reference')::text;
 RESET ROLE;
 """)
   if earlier['previousPublishedThrough']!=request['weeks'][1]['frameEnd']:raise ValueError('Lost publication horizon')
   if earlier['frameStart']!=back['frameStart']:raise ValueError('Automatic and manual calendar disagree')
   issue_following_week(exchange,earlier,request['weeks'][1],scheduler)
   current=calendar_after_change(exchange,True)
   if current['publishedThrough']!=back['frameEnd']:raise ValueError('Issued week still due')
   print('PASS calendar followed absence and return without changing future dates and recognized the issued week')
   again=exchange(remaining_window(933,False))
   drive(scheduler,again,exchange,933,True)
   print('PASS two interrupted approvals rolled back and retried without partial work')
   for operation in (934,935):
    one=exchange(f"SELECT 'RESULT:'||pg_temp.short_request(fixture_id({operation}))::text;\n")
    drive(scheduler,one,exchange,operation,True)
    if operation==934:verify_coverall(scheduler,exchange)
   pg.stdin.write("ROLLBACK;\n")
   pg.stdin.close()
   lines+=list(iter(stream.get,None))
   if pg.wait(timeout=15):raise ValueError('Database staging failed')
   for marker in ['PASS refused five altered','PASS one seasonal','PASS refused changed']:
    if not any(l.startswith(marker) for l in lines):raise ValueError('Missing stage test '+marker)
   return subprocess.CompletedProcess(program,0,stdout=''.join(lines),stderr=''),pairs
  except Exception:
   if not pg.stdin.closed:pg.stdin.close()
   if pg.poll() is None:pg.wait(timeout=15)
   if expired.is_set():
    raise TimeoutError('Disposable staffing test exceeded 435 seconds before all checks completed')
   log.seek(0)
   for l in log.read().decode().splitlines():
    if 'ERROR:' in l or 'CONTEXT:' in l or 'PL/pgSQL function' in l:print(l[:160])
   raise
  finally:
   timer.cancel()
   thread.join(timeout=5)

def manager_view(operation):
 if operation not in (930,932,933,934,935,936,937):raise ValueError('Synthetic operation required')
 return f"""
 SELECT 'RESULT:'||jsonb_agg(jsonb_build_object(
  'source',s.canonical_source,'managerId',fixture_id(1),'authorityRevision',c.accepted_revision,
  'exceptions',public.static_weekly_compiler_exception_set(q.publication_id,q.week_start),
  'projection',jsonb_build_object('projection_id',q.projection_id,'compiler_version',q.compiler_version,
   'publication_id',q.publication_id,'version_id',q.version_id,'week_start',q.week_start,'week_end',q.week_end,
   'replay_digest',q.replay_digest,'assignments',q.projection_envelope->'assignments'),
  'lunch',(SELECT jsonb_agg(public.static_weekly_v8_read_lunch_document(q.week_start+i) ORDER BY i)
    FROM generate_series(0,6) g(i))) ORDER BY q.week_start)::text
 FROM public.weekly_schedule_compiled_projections q JOIN custodial_coverall.regular_week_native_admissions a USING(publication_id)
 JOIN public.static_weekly_authority_source_documents s ON s.source_id=a.source_id
 JOIN public.static_weekly_staffing_commands c ON c.operation_id=fixture_id({operation})
  AND c.operation_id::text=q.projection_envelope#>>'{{authority,operationId}}';
 """


def remaining_window(operation,cancel):
 if operation not in (932,933):raise ValueError('Synthetic operation required')
 target='fixture_id(930)' if cancel else 'NULL'
 return f"""
 DO $create$
 DECLARE c public.static_weekly_staffing_commands%rowtype;
 BEGIN
  SELECT * INTO STRICT c FROM public.static_weekly_staffing_commands WHERE operation_id=fixture_id(930);
  PERFORM pg_temp.stage_fixture(fixture_id({operation}),c.employee_id,c.start_date,c.end_date,{target},fixture_id(1),
   (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton));
 END $create$;
 SELECT current_revision AS check_rev FROM public.static_weekly_schedule_control WHERE singleton \\gset
 SET ROLE static_weekly_control_plane;
 WITH params AS (SELECT (fixture_continuation()->>'frameStart')::date d,
  (fixture_continuation()#>>'{{envelope,authority,compilerInput,version,publicationId}}')::uuid pub)
 SELECT 'RESULT:'||jsonb_build_object('weeks',jsonb_build_array(
   public.static_weekly_read_regular_week_absence_basis(fixture_id(1),fixture_id({operation}),pub,d-7,:check_rev),
   public.static_weekly_read_regular_week_absence_basis(fixture_id(1),fixture_id({operation}),pub,d,:check_rev)),
  'targets',public.static_weekly_v11_read_current_refresh_targets(d-7,d+6,fixture_id(1)))::text FROM params;
 RESET ROLE;
 """

def issue_following_week(exchange,reference,week,scheduler):
 """After a published return, issue the next frame in its own transaction."""
 import json,subprocess
 worker="""import {readFileSync} from 'node:fs';
 import {createHash} from 'node:crypto';
 import {prepareRegularContinuation} from './src/regular-week-projection.js';
 import {installStaticWeeklySha256HexAccelerator} from './src/static-weekly-schedule-model.js';
 installStaticWeeklySha256HexAccelerator(s=>createHash('sha256').update(s).digest('hex'));
 const {body,source,date}=JSON.parse(readFileSync(0));
 process.stdout.write(JSON.stringify(prepareRegularContinuation(body,source,date)));"""
 result=subprocess.run(['unshare','-Urn','node','--input-type=module','-e',worker],
    input=json.dumps(dict(body=week['body'],source=week['originalSource'],date=reference['frameStart'])),
    text=True,cwd=scheduler,capture_output=True,timeout=30)
 if result.returncode:raise ValueError('Unable to compile next frame')
 frame=json.loads(result.stdout)
 create="CREATE FUNCTION pg_temp.next_frame() RETURNS jsonb LANGUAGE sql AS $$SELECT "+value(frame)+"$$;\n"
 submit=rpc("public.static_weekly_continue_regular_week(fixture_id(2),'regular-week-next-'||repeat('b',64),"+
    value(reference)+",fixture_id(210),'fixture-210','read_only',pg_temp.next_frame())")+'COMMIT;BEGIN;\n'
 saved=exchange(create+submit)
 if saved['status']!='PERSISTED_CURRENT' or saved['authorityRevision']!=reference['authorityRevision']+1 or saved!=exchange(submit):
  raise ValueError('Inconsistent weekly continuation receipt')
 if saved['frameStart']!=frame['frameStart'] or saved['publishedThrough']!=frame['frameEnd']:
  raise ValueError('Incorrect continuation dates')
 if exchange("""
 SELECT 'RESULT:'||to_jsonb(count(*))::text FROM generate_series(0,6) i
 CROSS JOIN LATERAL public.static_weekly_v6_schedule_authority_state((pg_temp.next_frame()->>'frameStart')::date+i) s
 JOIN public.weekly_schedule_compiled_projections p ON p.projection_id=s.projection_id
 JOIN public.weekly_schedule_lunch_documents l ON l.projection_id=p.projection_id
 WHERE s.projection_status='current' AND p.projection_envelope=pg_temp.next_frame()->'envelope'
  AND l.document_json=pg_temp.next_frame()->'lunchDocument';
 """)!=7:
  raise ValueError('Following week differs after commit')
 print('PASS issued, retried and reopened all seven days following the return')

def calendar_after_change(exchange,issued=False):
 # At the first day requiring another week, the 14-day range includes
 # both amended frames. Use a savepoint to restore the original test day.
 value=exchange("""
 SAVEPOINT calendar_day;
 CREATE OR REPLACE FUNCTION public.sch_service_date(p_at timestamptz DEFAULT now())
 RETURNS date LANGUAGE sql STABLE AS $$SELECT (fixture_continuation()->>'frameStart')::date-6$$;
 SET ROLE static_weekly_control_plane;
 SELECT 'RESULT:'||public.static_weekly_approved_calendar()::text;
 RESET ROLE;
 ROLLBACK TO SAVEPOINT calendar_day;
 RELEASE SAVEPOINT calendar_day;
 """)
 if value.get('state')!=('CURRENT' if issued else 'DUE'):
  raise ValueError('Dated calendar mismatch '+str(value.get('reason')))
 return value
