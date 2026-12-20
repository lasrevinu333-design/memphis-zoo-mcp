"""Synthetic PG17 staging extension for verify-regular-week-continuation.py.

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
def command_setup():
 return r"""
SET ROLE static_weekly_control_plane;
SELECT 'TARGETS:'||public.static_weekly_v11_read_current_refresh_targets((fixture_continuation()->>'frameStart')::date-7,
  (fixture_continuation()->>'frameStart')::date+6,fixture_id(1))::text;
RESET ROLE;
SELECT 'BOUNDARY';
SELECT repeat('x',8192);
"""

def stage_sql(args):
 return """CREATE FUNCTION pg_temp.args() RETURNS jsonb LANGUAGE sql AS $$SELECT convert_from(decode('"""+args.hex()+"""','hex'),'UTF8')::jsonb$$;
"""+Path('scripts/fixtures/regular-week-stage-refusals.sql').read_text()+"""
SET ROLE static_weekly_control_plane;
SELECT 'STAGED:'||public.static_weekly_v10_stage_staffing_command(fixture_id(930),pg_temp.args()->'candidates',pg_temp.args()->>'preview',
 pg_temp.args()->>'input',pg_temp.args()->'vector',fixture_id(1))::text;
SELECT 'DISPLAY:'||public.static_weekly_v10_read_staffing_command(fixture_id(930),fixture_id(1))::text;
RESET ROLE;
ROLLBACK TO SAVEPOINT check_pending;
SELECT 'PASS stored PREPARED and rolled back the private command';
"""

def verify_stage(image,sql,scheduler):
 import json,subprocess,threading,queue
 from tempfile import TemporaryFile
 # Keep one isolated backend. Projection identities are newly generated
 # during original issuance and must never be transplanted between runs.
 boundary=sql.index('-- Private synthetic case 8.')
 setup=sql[:boundary]+stage_defs()+'\n'+part('20260925054802',164,203)
 setup+=Path('proposals/regular-week-absence-stage.review.sql').read_text()+'\n'
 fixture=sql[boundary:]
 split=fixture.index('RESET ROLE;',fixture.index("SELECT 'FIRST:'"))+len('RESET ROLE;')
 setup+=fixture[:split]+'\n'+command_setup()
 rest=fixture[split:]
 program=image.copy()
 program[-1]=image[-1].replace('cat > /tmp/unit.sql\n','').replace('-f /tmp/unit.sql','-f -')
 assert program[-1]!=image[-1] and '/tmp/unit.sql' not in program[-1]
 def run(data,f=None):
  with TemporaryFile() as output:
   extra=([str(output.fileno()),str(f.fileno())] if f is not None else [])
   descriptors=((output.fileno(),f.fileno()) if f is not None else ())
   cp=subprocess.run(['unshare','-Urn','--','node','scripts/regular-week-staffing-control-tests.mjs',*extra],
      input=json.dumps(data),text=True,capture_output=True,pass_fds=descriptors,cwd=scheduler,timeout=75)
   if cp.returncode:raise ValueError('Unexpected preparation result')
   if f is None:
    if 'PASS actual PostgreSQL preview' not in cp.stdout:raise ValueError('Missing preview evidence')
    print('PASS actual PostgreSQL preview through both Manager reads')
   else:
    if 'PASS refused seven' not in cp.stdout:raise ValueError('Missing refusal cases')
    print(cp.stdout.strip())
    output.seek(0)
    return json.load(output)
 def get(lines,prefix):
  value,=[line[len(prefix):] for line in lines if line.startswith(prefix)]
  return json.loads(value)
 with TemporaryFile() as log,subprocess.Popen(program,text=True,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=log) as pg:
  timer=threading.Timer(155,pg.kill)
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
   with TemporaryFile() as args:
    pairs=run(request,args)
    args.seek(0)
    current=args.read()
   # Continue the fixture's synthetic ledger tests in their original
   # transaction. Stage in a rollback-only nested savepoint first.
   more='SAVEPOINT check_pending;\n'+stage_sql(current)+rest
   pg.stdin.write(more)
   pg.stdin.close()
   lines+=list(iter(stream.get,None))
   if pg.wait(timeout=15):raise ValueError('Database staging failed')
   if not any(l.startswith('PASS refused five altered') for l in lines):raise ValueError('Stage refusal tests missing')
   print('PASS refused five altered database stages without saving a candidate or receipt')
   receipt=get(lines,'STAGED:')
   stored=get(lines,'DISPLAY:')
   if stored['state']!='PREPARED' or stored['preview_digest']!=json.loads(current)['preview'] or receipt['candidate_set_digest']!=stored['candidate_set_digest']:
    raise ValueError('Original preview receipt changed')
   run(dict(request,stored=stored,receipt=receipt))
   print('PASS private database staging',json.dumps({'weeks':len(stored['preview']['weeks']),'rows':receipt['candidate_row_count'],
    'days':sum(len(w['days']) for w in request['weeks']),'assignments':sum(len(w['assignments']) for w in stored['preview']['weeks']),
    'lunches':sum(len(w['lunch_loans']) for w in stored['preview']['weeks'])}))
   return subprocess.CompletedProcess(program,0,stdout=''.join(lines),stderr=''),pairs
  except Exception:
   if not pg.stdin.closed:pg.stdin.close()
   if pg.poll() is None:pg.wait(timeout=15)
   log.seek(0)
   for l in log.read().decode().splitlines():
    if 'ERROR:' in l or 'CONTEXT:' in l:print(l[:154])
   raise
  finally:
   timer.cancel()
   thread.join(timeout=5)
