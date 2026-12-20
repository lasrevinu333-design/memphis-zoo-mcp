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

def drive(scheduler,request,exchange):
 """Connect the actual service's preparation commands to the pinned fixture."""
 import json,subprocess,socket,threading
 from tempfile import TemporaryFile
 command=request['weeks'][0]['originalCommand']
 identity=[command['operationId'],command['preparerId']]
 if identity!=['10000000-0000-4000-8000-000000001930','10000000-0000-4000-8000-000000000051']:
  raise ValueError('Only synthetic Manager and operation are permitted')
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
       setup='CREATE FUNCTION pg_temp.args() RETURNS jsonb LANGUAGE sql AS $$SELECT '+value(data)+'$$;\nSAVEPOINT original_request;\n'
       receipt=result=exchange(setup+rpc(stage_call))
       if receipt.get('replayed') is not False:raise ValueError('First stage returned a replay')
      elif name in ('read','cancel') and args==identity:
       fn='read_staffing_command' if name=='read' else 'cancel_staffing_preparation'
       result=exchange(rpc('public.static_weekly_v10_'+fn+'(fixture_id(930),fixture_id(1))'))
       if result.get('state')=='PREPARED':
        if stored is not None and result!=stored:raise ValueError('Prepared command changed on read')
        stored=result
      else:raise ValueError('Unrecognized synthetic database operation')
      parent.sendall(json.dumps(result,separators=(',',':')).encode()+b'\n')
    if runner.wait(timeout=15):
     log.seek(0)
     for line in log.read().decode().splitlines():
      if '    at ' in line:print(line[:154])
     raise ValueError('Manager command failed')
   finally:
    timer.cancel()
    if runner.poll() is None:runner.kill()
   log.seek(0)
   report=log.read().decode()
   if 'PASS PostgreSQL seasonal preview' not in report or 'PASS refused seven' not in report:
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
 setup+=fixture[:split]+'\n'+"SAVEPOINT private_stage;\n"+gate_defs()+command_setup()
 rest=fixture[split:]
 program=image.copy()
 program[-1]=image[-1].replace('cat > /tmp/unit.sql\n','').replace('-f /tmp/unit.sql','-f -')
 assert program[-1]!=image[-1] and '/tmp/unit.sql' not in program[-1]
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
   def exchange(statement):
    pg.stdin.write(statement+"SELECT 'BOUNDARY';SELECT repeat('x',8192);\n")
    pg.stdin.flush()
    batch=[]
    for line in iter(stream.get,None):
     if line.strip()=='BOUNDARY':return get(batch,'RESULT:')
     batch.append(line)
    raise ValueError('Missing isolated database response')
   pairs=drive(scheduler,request,exchange)
   more=Path('scripts/fixtures/regular-week-stage-refusals.sql').read_text()+'\nROLLBACK TO SAVEPOINT private_stage;\n'+rest
   pg.stdin.write(more)
   pg.stdin.close()
   lines+=list(iter(stream.get,None))
   if pg.wait(timeout=15):raise ValueError('Database staging failed')
   for marker in ['PASS refused five altered','PASS one seasonal','PASS refused changed']:
    if not any(l.startswith(marker) for l in lines):raise ValueError('Missing stage test '+marker)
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
