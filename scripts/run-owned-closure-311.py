from pathlib import Path
import json,hashlib,subprocess,shutil,os,sys
import argparse
parser=argparse.ArgumentParser(description='Explicit owned SQL CI fixture, never an app build, deployment, or production migration')
if not __debug__:raise SystemExit('Assertions required')
parser.add_argument('--runtime',required=True,help='new absolute owned directory on an existing secondary disk')
parser.add_argument('--evidence',required=True,help='new absolute durable evidence directory')
args=parser.parse_args()
os.umask(0o022)
B=Path(__file__).resolve().parents[1]
T=Path(args.runtime);E=Path(args.evidence)
for p in [T,E]:
 assert p.is_absolute() and p.resolve()==p and not p.exists() and p.parent.is_dir() and not p.parent.is_symlink()
 assert p.parent.stat().st_uid==os.getuid(), 'Caller must provide its own parent directory'
fs=subprocess.check_output(['stat','-f','-c','%T',str(T.parent)],text=True).strip()
assert fs not in ['tmpfs','ramfs','overlayfs'] and T.parent.stat().st_dev!=Path('/').stat().st_dev,'Existing secondary disk required; no root/tmpfs fallback'
count=310
consumer='current311-owned-closure.mjs'
constructor='current311-owned-rebuild.py'
S=T/'source';O=E.parent
assert not T.is_relative_to(B) and not E.is_relative_to(B), 'Fixture roots must be outside source checkout'
assert not (O/(E.name+'-SOURCE.json')).exists() and not (O/(E.name+'.log')).exists(), 'Evidence identity already exists'
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
manifest=B/'scripts/fixtures/qualified-current310-reconstruction-manifest.json'
assert sha(manifest)=='731de02212315ce3af9985e5ff9258602c444a3b0439a5b736f11af9f807c3c1'
for n,pin in {
  "current311-owned-closure.mjs": "408986d080a2075367c78474f71835161f2b0ea236a5070a08168bb55b755e0b",
  "historical180-fences.mjs": "271219e4bf94585b5e3e9d982c041452e50c221756fee84887ca08fea8235661",
  "current-qualification-rebuild.py": "85b8e99d9e041bd1ccc9814e24a59050ce499032ff7040ab87972fec3270d455",
  "final-uncertainty-closure-database-tests.mjs": "d3d209aa96e494723ddc71a20454620bb668da57d383f9317d43facf5f44bca0",
  "release-canary-recovery-database-tests.mjs": "9539196c6cde96abaad33b0790460af175e83a66a508d23f6770b60adbb14896",
  "build52-release-recovery-binding-database-tests.mjs": "0e4e52451ee0d287a3ac0785ff3b3c8b25e449f7f7d98a473e5d2a231ded01a0",
  "recovery-inventory-closure-database-tests.mjs": "5f778925389fc82c41a89df327fa429f687bb7764b9e005fd21135a30bf9d966",
  "refresh-schema-fingerprint.mjs": "d8a10dea745f5a2080376c1d872b53cef97871cdc9b5fd27002215646751f0a9"
}.items(): assert sha(B/'scripts'/n)==pin,n
old=json.loads(manifest.read_text());rows=[r for p in old['phases'] for r in p['files']]
current=json.loads((B/'supabase/canonical/migration-replay-order.json').read_text());assert [r for p in current['phases'] for r in p['files']][:count]==rows and len(rows)==count
for row in rows:assert sha(B/'supabase/migrations'/row['name'])==row['sha256']
assert sha(B/'certs/supabase-root-2021-ca.pem')=='700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7', 'Exact existing public CA source required before reconstruction'
# The complete current inventory and its exact 310 prefix must agree.
T.mkdir(mode=0o700);S.mkdir(mode=0o700)
for n in ['scripts','src','release','config','certs']:
 assert not any(p.is_symlink() for p in (B/n).rglob('*')), 'Source symlinks refused'
 shutil.copytree(B/n,S/n,symlinks=False)
for n in ['package.json','package-lock.json']:shutil.copy2(B/n,S/n)
# The predecessor source remains read only. Construct each version-specific
# test inside the new disposable workspace. Check both sides byte for byte.
for output,(original,old,delta,patch_hash,new) in {
  "current311-canary.mjs": [
    "release-canary-recovery-database-tests.mjs",
    "9539196c6cde96abaad33b0790460af175e83a66a508d23f6770b60adbb14896",
    "closure-304/current311-canary.mjs.patch",
    "ffba38dbd509487846533597279a0798394d480473fc52ee7ab66d3d6e02a63a",
    "87816142b4ee4de0bfe02283e1e4e7f97b93c86cefe8d4ef8225aeeef6da9fbd"
  ],
  "current311-owned-rebuild.py": [
    "current-qualification-rebuild.py",
    "85b8e99d9e041bd1ccc9814e24a59050ce499032ff7040ab87972fec3270d455",
    "closure-304/current311-owned-rebuild.py.patch",
    "dab1f19354281f6be9ccb990533331a756d3b7ed3eee68abae78e3f248009944",
    "1239a81edf78b28b4545ce432f21b0a6875609fde439410fd796f2d9a8b0957b"
  ],
  "current311-inventory.mjs": [
    "recovery-inventory-closure-database-tests.mjs",
    "5f778925389fc82c41a89df327fa429f687bb7764b9e005fd21135a30bf9d966",
    "closure-304/current311-inventory.mjs.patch",
    "edcc756367978c2ff3efcf393ba3ad6387f40dece3912d623126a1e7544259eb",
    "7745b2d4f4b1f8d6548cd30b7e83ae97f26aaa36193d36c1bc9cfb7f1b29b1db"
  ]
}.items():
 source=B/'scripts'/original
 patch=B/'scripts/fixtures'/delta
 assert sha(source)==old and sha(patch)==patch_hash
 data=subprocess.check_output(['/usr/bin/patch','--posix','--batch','--silent','--fuzz=0','-o','-',str(source)],input=patch.read_bytes())
 assert hashlib.sha256(data).hexdigest()==new
 with (S/'scripts'/output).open('xb') as f:f.write(data)
m=[r for p in current['phases'] for r in p['files']][310]
assert m['sha256']=='21aae942d552b162e024061d34c0fe164adafaa58c6ceb735761f0a2c95a537b'
(S/'scripts/fixtures/311').mkdir()
shutil.copy2(B/'supabase/migrations'/m['name'],S/'scripts/fixtures/311'/m['name'])
(S/'node_modules').mkdir()
(T/'backend-deps').mkdir(mode=0o700)
shutil.copytree((B/'node_modules').resolve(),T/'backend-deps/node_modules',symlinks=True)
assert (T/'backend-deps/node_modules/pg/package.json').is_file()
# Fail before reconstruction if the original sandbox dependencies are absent.
subprocess.run(['bwrap','--unshare-net','--die-with-parent','--ro-bind','/','/','--bind',str(T),str(T),'--ro-bind',str(T/'backend-deps/node_modules'),str(S/'node_modules'),'--tmpfs','/tmp','--dev','/dev','--proc','/proc','node','--check',str(S/'scripts'/consumer)],check=True)
(S/'supabase/migrations').mkdir(parents=True);(S/'supabase/canonical').mkdir()
for row in rows:shutil.copy2(B/'supabase/migrations'/row['name'],S/'supabase/migrations'/row['name'])
shutil.copy2(manifest,S/'supabase/canonical/migration-replay-order.json')
# Source binding only. Do not update either checked-in file or substitute
# them for the fresh before-versus-after catalog taken by the test itself.
for file,pin in [('schema-fingerprint.txt','92864be338d5fb46c9a25ae43f0311ef945d522c13fb54a3fa99b3b907088b92'),('schema-fingerprint-input.json','988a56fca0d09f2b0cc08c25895d53e8b21ed83d79186b13d7f8707334c093c0')]:
 f=B/'supabase/canonical'/file;target=S/'supabase/canonical'/file
 assert f.is_file() and not f.is_symlink() and sha(f)==pin and not target.exists()
 shutil.copy2(f,target)
 assert sha(target)==pin
subprocess.run(['bwrap','--unshare-net','--die-with-parent','--ro-bind','/','/','--ro-bind',str(T/'backend-deps/node_modules'),str(S/'node_modules'),'--tmpfs','/tmp','--dev','/dev','--proc','/proc','node','--input-type=module','-e',"import {currentQualificationSource,verifyCurrentFinalCounterpart} from './scripts/current-qualified-catalog-invariant.mjs';verifyCurrentFinalCounterpart();if(currentQualificationSource().profile.migration_count!==310)throw Error('profile');"],cwd=S,check=True)

source=B/'scripts/fixtures/custodial-pg-wire-relay.c';assert sha(source)=='5bd54bf0f8a7557fbb9f4867bfdf380feabbdfe73e8040d3f1f2540c8d42a732';relay=T/'custodial-pg-wire-relay'
subprocess.run(['cc','-static','-O2','-Wall','-Wextra','-o',str(relay),str(source)],check=True)
assert relay.read_bytes()[:4]==b'\x7fELF'
for f in ('frontend/node_modules','frontend-deps/node_modules','ci-output'):(T/f).mkdir(parents=True,mode=0o700)
for n in ['home','tmp']:(T/n).mkdir(mode=0o700)
spec={'schema':f'custodial.current{count}-local-ci-consumer.v1','script':consumer,'args':[],'relay':str(relay),'relay_sha256':sha(relay),'runtime':str(T)}
p=T/'consumer-spec.json';p.write_text(json.dumps(spec,indent=2)+'\n');p.chmod(0o600)
source_rows=[{'path':str(p.relative_to(S)),'sha256':sha(p)}for p in sorted(S.rglob('*'))if p.is_file()]
(O/(E.name+'-SOURCE.json')).write_text(json.dumps({'scope':f'Isolated current311 closure from current{count} prefix and {consumer} assertions; isolated local CI qualification only','files':source_rows,'relay_source_sha256':sha(source),'production':False,'release_admission':False},indent=2)+'\n')
env={k:os.environ[k] for k in ['PATH','LANG'] if k in os.environ};env['TMPDIR']=str(T/'tmp')
with (O/(E.name+'.log')).open('x') as log:
 result=subprocess.run(['python3',str(S/'scripts'/constructor),'--workspace',str(T/'database'),'--evidence',str(E),'--vendor-fixture',str(B/'scripts/fixtures/current-replay-vendor-sql'),'--consumer-spec',str(p)],env=env,stdout=log,stderr=subprocess.STDOUT)
if result.returncode: print('See private closure evidence at',E,file=sys.stderr)
for row in source_rows:assert sha(S/row['path'])==row['sha256']
print(json.dumps({'exit':result.returncode,'evidence':str(E),'source_unchanged':True}));raise SystemExit(result.returncode)
