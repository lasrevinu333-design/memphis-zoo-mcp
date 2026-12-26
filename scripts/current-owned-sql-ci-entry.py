from pathlib import Path
import json,hashlib,subprocess,shutil,os,sys
import argparse
parser=argparse.ArgumentParser(description='Explicit owned SQL CI fixture, never an app build, deployment, or production migration')
parser.add_argument('--consumer',choices=['manager','owner','read-only','taxonomy','accepted-seven'],required=True)
parser.add_argument('--runtime',required=True,help='new absolute owned directory on an existing secondary disk')
parser.add_argument('--evidence',required=True,help='new absolute durable evidence directory')
parser.add_argument('--recorded-history',help='exact retained history; required only for the isolated accepted-seven consumer')
parser.add_argument('--current-week-regression',action='store_true',help='Existing retained-pattern current-week qualification; pending seven transition stays held')
args=parser.parse_args()
assert (args.recorded_history is not None)==(args.consumer=='accepted-seven')
assert not args.current_week_regression or args.consumer=='accepted-seven'
B=Path(__file__).resolve().parent.parent
T=Path(args.runtime);E=Path(args.evidence)
for p in [T,E]:
 assert p.is_absolute() and p.resolve()==p and not p.exists() and p.parent.is_dir() and not p.parent.is_symlink()
 assert p.parent.stat().st_uid==os.getuid(), 'Caller must provide its own parent directory'
fs=subprocess.check_output(['stat','-f','-c','%T',str(T.parent)],text=True).strip()
assert fs not in ['tmpfs','ramfs','overlayfs'] and T.parent.stat().st_dev!=Path('/').stat().st_dev,'Existing secondary disk required; no root/tmpfs fallback'
count=310 if args.consumer in ['taxonomy','accepted-seven'] else 308
consumer={'manager':'manager-scheduler-database-tests.mjs','owner':'owner-actions-database-tests.mjs','read-only':'read-only-database-authority-tests.mjs','taxonomy':'completion-taxonomy-database-tests.mjs','accepted-seven':'accepted-seven-update-database-tests.mjs'}[args.consumer]
constructor='current-qualification-rebuild.py' if count==310 else 'current-candidate-rebuild.py'
label=args.consumer
S=T/'source';O=E.parent
assert not T.is_relative_to(B) and not E.is_relative_to(B), 'Fixture roots must be outside source checkout'
assert not (O/(E.name+'-SOURCE.json')).exists() and not (O/(E.name+'.log')).exists(), 'Evidence identity already exists'
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
manifest=B/('scripts/fixtures/qualified-current310-reconstruction-manifest.json' if count==310 else 'scripts/fixtures/qualified-predecessor-current308-replay.json')
assert sha(manifest)==('731de02212315ce3af9985e5ff9258602c444a3b0439a5b736f11af9f807c3c1' if count==310 else '6037f9ef923c4173e0f5287ff4036d248c4afc18e5a130f380a413139e7a456b')
old=json.loads(manifest.read_text());rows=[r for p in old['phases'] for r in p['files']]
current=json.loads((B/'supabase/canonical/migration-replay-order.json').read_text());assert [r for p in current['phases'] for r in p['files']][:count]==rows and len(rows)==count
for row in rows:assert sha(B/'supabase/migrations'/row['name'])==row['sha256']
assert sha(B/'certs/supabase-root-2021-ca.pem')=='700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7', 'Exact existing public CA source required before reconstruction'
# Explicit source stage for the selected original admitted308/310 constructor. The current
# source-only fixture helper and 317-file directory are not execution grants.
T.mkdir(mode=0o700);S.mkdir(mode=0o700)
for n in ['scripts','src','release','config','certs']+(['proposals'] if args.consumer=='accepted-seven' else []):
 assert not any(p.is_symlink() for p in (B/n).rglob('*')), 'Source symlinks refused'
 shutil.copytree(B/n,S/n,symlinks=False)
for n in ['package.json','package-lock.json']:shutil.copy2(B/n,S/n)
(S/'node_modules').mkdir()
(T/'backend-deps').mkdir(mode=0o700)
shutil.copytree((B/'node_modules').resolve(),T/'backend-deps/node_modules',symlinks=True)
assert (T/'backend-deps/node_modules/pg/package.json').is_file()
# Fail before reconstruction if the original sandbox dependencies are absent.
subprocess.run(['bwrap','--unshare-net','--die-with-parent','--ro-bind','/','/','--bind',str(T),str(T),'--ro-bind',str(T/'backend-deps/node_modules'),str(S/'node_modules'),'--tmpfs','/tmp','--dev','/dev','--proc','/proc','node','--check',str(S/'scripts'/consumer)],check=True)
(S/'supabase/migrations').mkdir(parents=True);(S/'supabase/canonical').mkdir()
for row in rows:shutil.copy2(B/'supabase/migrations'/row['name'],S/'supabase/migrations'/row['name'])
shutil.copy2(manifest,S/'supabase/canonical/migration-replay-order.json')
consumer_args=[]
if args.consumer=='accepted-seven':
 history=Path(args.recorded_history);assert history.is_absolute() and history.resolve()==history and history.is_file() and not history.is_symlink()
 assert sha(history)=='a760bc82ee4f15806e84b856a7b7d9920e86d737f89a56d72635da16972d6f65'
 shutil.copy2(history,T/'recorded-history.json')
 profile=B/'scripts/fixtures/accepted-seven-current-week-forward.json'
 assert sha(profile)=='a3d9010f9bd055834daa86e3a993f5103aaf4658ddd6ad0aa142905dcd8ce5f4'
 selected=json.loads(profile.read_text());assert selected['constructor_migrations']==310 and selected['production'] is False and selected['release_admission'] is False
 # Stage only the original 322-file regression. Verify the whole source
 # inventory first, including the separate foundation and Scheduler changes.
 reader="""import {readDatabaseInventory} from './scripts/fixtures/database-checkout-sources.mjs';
 import {refs,archivePath428} from './scripts/current428-archive.mjs';
 const rows=readDatabaseInventory();
 process.stdout.write(JSON.stringify({names:rows.map(([name])=>name),
   archive:Object.fromEntries(refs.map(r=>[r.file,archivePath428(r.file)]))}));"""
 checked=json.loads(subprocess.check_output(['node','--input-type=module','-'],input=reader.encode(),cwd=B,timeout=60))
 actual=checked['names']
 assert len(actual)==328 and actual[310:322]==[r['name'] for r in selected['forward']+selected['deferred']]
 archive=checked['archive']
 assert sorted(archive)==actual[319:322]
 forward=T/'accepted-seven-forward';forward.mkdir(mode=0o700)
 for row in selected['forward']+selected['deferred']:
  name=row['name']
  original=B/archive[name] if name in archive else B/'supabase/migrations'/name
  assert original.resolve()==original and original.stat().st_nlink==1
  assert sha(original)==row['sha256'] and original.stat().st_size==row['bytes']
  if row in selected['forward']:shutil.copy2(original,forward/row['name'])
 for row in selected['prerequisites']:
  original=B/row['path'];assert sha(original)==row['sha256'] and original.stat().st_size==row['bytes']
  shutil.copy2(original,forward/row['name'])
 (forward/'manifest.json').write_text(json.dumps({'schema':'custodial.accepted-seven-current319-forward.v1','rows':selected['forward'],'prerequisites':selected['prerequisites'],'deferred_not_applied':selected['deferred'],'production':False},indent=2)+'\n')
 consumer_args=[str(T/'seven-result'),str(T/'recorded-history.json')]
 if args.current_week_regression:consumer_args.append('--current-week-regression')
source=B/'scripts/fixtures/custodial-pg-wire-relay.c';assert sha(source)=='5bd54bf0f8a7557fbb9f4867bfdf380feabbdfe73e8040d3f1f2540c8d42a732';relay=T/'custodial-pg-wire-relay'
subprocess.run(['cc','-static','-O2','-Wall','-Wextra','-o',str(relay),str(source)],check=True)
assert relay.read_bytes()[:4]==b'\x7fELF'
# The database runs as uid 100. Its read-only bind mount must allow the
# verified static relay to execute even when the runner starts with 0077.
# Only a copy under init is mounted. The host runtime stays private.
assert T.stat().st_mode & 0o777 == 0o700
relay.chmod(0o755)
for n in ['home','tmp']:(T/n).mkdir(mode=0o700)
spec={'schema':f'custodial.current{count}-local-ci-consumer.v1','script':consumer,'args':consumer_args,'relay':str(relay),'relay_sha256':sha(relay),'runtime':str(T)}
p=T/'consumer-spec.json';p.write_text(json.dumps(spec,indent=2)+'\n');p.chmod(0o600)
source_rows=[{'path':str(p.relative_to(S)),'sha256':sha(p)}for p in sorted(S.rglob('*'))if p.is_file()]
(O/(E.name+'-SOURCE.json')).write_text(json.dumps({'scope':f'Original current{count} constructor and current {consumer} assertions; isolated local CI qualification only','files':source_rows,'relay_source_sha256':sha(source),'production':False,'release_admission':False},indent=2)+'\n')
env={k:os.environ[k] for k in ['PATH','LANG'] if k in os.environ};env['TMPDIR']=str(T/'tmp')
# The historical constructors create a private 0700 workspace, evidence
# and PGDATA. Their empty, read-only init directory requests 0755. Keep
# that mode only in the isolated subprocess, never change the runner mask.
with (O/(E.name+'.log')).open('x') as log:
 result=subprocess.run(['python3',str(S/'scripts'/constructor),'--workspace',str(T/'database'),'--evidence',str(E),'--vendor-fixture',str(B/'scripts/fixtures/current-replay-vendor-sql'),'--consumer-spec',str(p)],env=env,stdout=log,stderr=subprocess.STDOUT,umask=0o022)
for row in source_rows:assert sha(S/row['path'])==row['sha256']
summary={'exit':result.returncode,'evidence':str(E),'source_unchanged':True}
if result.returncode:
 # Never echo raw database logs, SQL, environment or data into the public job.
 summary['consumer']=label
 summary['stage']='no verified result'
 try:
  report=E/'result.json'
  if report.resolve()==report and report.is_file() and report.stat().st_size<=16*1024*1024:
   state=json.loads(report.read_bytes())
   migrated=len(state['migrations'])
   if isinstance(state['migrations'],list) and 0<=migrated<=count:
    summary.update(migrations_observed=migrated,cleanup_verified=state.get('cleanup') is True)
    if state.get('passed') is True:summary['stage']='cleanup'
    elif 'consumer' in state:summary['stage']='consumer'
    elif migrated:summary['stage']='migration or database checks'
    elif state.get('final_state',{}).get('Running') is False:summary['stage']='database startup'
    else:summary['stage']='initialization'
 except (OSError,ValueError,TypeError,AttributeError,KeyError):
  pass
print(json.dumps(summary));raise SystemExit(result.returncode)
