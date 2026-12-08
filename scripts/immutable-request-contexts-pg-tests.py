"""Exercise current and proposed restore functions on isolated synthetic PG17.
This is a regression fixture. No live authority, archive, VM or production data.
"""
import hashlib,json,os,subprocess
from pathlib import Path
if not __debug__: raise RuntimeError('Assertions must be enabled')
os.umask(0o077)
d=Path(__file__).resolve().parent.parent
def sha(v):return hashlib.sha256(v.encode() if isinstance(v,str) else v).hexdigest()
def serial(v):return json.dumps(v,ensure_ascii=False,indent=2)+'\n'
candidatefile=d/'proposals/immutable-private-current-postgres-program.json'
invfile=d/'release/installed-source/20261207_current_scalar_codec_inverse.json'
candidate=json.loads(candidatefile.read_bytes())
inverse=json.loads(invfile.read_bytes())
assert sha(candidatefile.read_bytes())=='182e83ddb0565c4637dc039cae1ae64187b189cf2962c6e5afffff0d1d16476b'
lookupbytes=(d/'release/installed-source/20261208_context_lookup_inverse.json').read_bytes()
assert sha(lookupbytes)=='3d9d438f3077f2889b7cb20aa14f8c9f20105c4f55525e8fc1094e533cc9541a'
lookupproof=json.loads(lookupbytes)
current=candidate['statements'][0]['sql']
assert sha(current)==candidate['statements'][0]['sourceSha256']==lookupproof['currentSha256']
catalog=current
for h in reversed(lookupproof['hunks']):
 assert catalog.count(h['after'])==1
 catalog=catalog.replace(h['after'],h['before'])
assert sha(catalog)==lookupproof['previousSha256']
candidate['statements'][0].update(sql=catalog,sourceSha256=sha(catalog))
assert sha(serial(candidate))=='827f5d5b83bec950a7a65fedb05cb5a3746491fa3c7a40c20ffc97b93045890c'
guardbytes=(d/'release/installed-source/20261207_direct_catalog_guard_inverse.json').read_bytes()
assert sha(guardbytes)=='63133f5d94faab43a0333baeeb444ab17a4c36513fc7f7afe8756d433781f016'
guardproof=json.loads(guardbytes)
assert sha(catalog)==candidate['statements'][0]['sourceSha256']==guardproof['currentSha256']
staged=catalog
for part in reversed(guardproof['hunks']):
 assert staged.count(part['after'])==1
 staged=staged.replace(part['after'],part['before'])
assert sha(staged)==guardproof['previousSha256']
candidate['statements'][0].update(sql=staged,sourceSha256=sha(staged))
assert sha(serial(candidate))=='b67ff14edf3bd7f132384a4dfc6428a4f8b87b9ef61c3d38047a4943033e18b8'
batchfile=d/'release/installed-source/20261207_context_batch_statement_inverse.json'
batchbytes=batchfile.read_bytes()
assert sha(batchbytes)=='abe99f5134a7ce8345f8d46e910808f6a4054af4bac6d87f21f19a511bdb689d'
batchproof=json.loads(batchbytes)
assert sha(invfile.read_bytes())=='2f82bec72e6730f8a3a885b223deb905de714db33a2175e9a4f15bfc05628dc9'
assert sha(staged)==candidate['statements'][0]['sourceSha256']==batchproof['currentSha256']
old=staged
for h in reversed(batchproof['hunks']):
 assert old.count(h['after'])==1
 old=old.replace(h['after'],h['before'])
assert sha(old)==batchproof['previousSha256']==inverse['currentStatementSha256']
candidate['statements'][0].update(sql=old,sourceSha256=sha(old))
assert sha(serial(candidate))=='293066fa5a723776f34d2e89466f4207e3e7ebe36f8e3b7bf1f6677c52f944af'
for h in reversed(inverse['hunks']):
 assert old.count(h['after'])==1
 old=old.replace(h['after'],h['before'])
assert sha(old)==inverse['previousStatementSha256']
candidate['statements'][0].update(sql=old,sourceSha256=sha(old))
assert sha(serial(candidate))=='1a8d0fa880541a23bb093d4ecd47b40f4b9ca339063ffa90e421599cb0f7d4f4'
def fn(sql,name,end='END $fn$;'):
 a=sql.index('CREATE FUNCTION custodial_dr.'+name+'(')
 return sql[a:sql.index(end,a)+len(end)]+'\n'
def part(sql,a,b):return sql[sql.index(a):sql.index(b,sql.index(a))]+'\n'
ddl="""set track_functions='all';set timezone='UTC';set datestyle='ISO,YMD';set intervalstyle='postgres';set bytea_output='hex';set extra_float_digits=3;set row_security=off;
create role anon;create role authenticated;create role service_role;create role custodial_application_reader;
create schema extensions;create extension pgcrypto with schema extensions;
create schema custodial_dr;create schema custodial_release_identity;
create schema custodial_leadership_private;create schema supabase_migrations;
create table supabase_migrations.schema_migrations(version text);insert into supabase_migrations.schema_migrations values('fixture');
create table public.release_deployment_manifest(release_id text,backend_commit text,frontend_commit text,migration_head text,migration_manifest_sha256 text,status text);
insert into public.release_deployment_manifest values('fixture','fixture','fixture','fixture','fixture','deployed');
create table public.custodial_release_authority_restore_inventory(restore_order integer,object_kind text,object_identity text,inventory_id integer);
insert into public.custodial_release_authority_restore_inventory values(1,'fixture','fixture',1);
create table custodial_dr.restore_control(singleton boolean primary key,mutations_paused boolean,state text);
insert into custodial_dr.restore_control values(true,true,'PREPARING');
create table custodial_dr.restore_manifests(id int);
create table custodial_dr.application_mutation_leases(id int);
create table custodial_release_identity.group_original_creations(id int);
create table custodial_release_identity.employee_message_original_outcomes(id int);
create function custodial_release_identity.guard_group_original_creation() returns trigger language plpgsql as $$begin raise exception 'unexpected synthetic usage';end$$;
create function public.custodial_feedback_triage_immutable() returns trigger language plpgsql as $$begin raise exception 'unexpected synthetic usage';end$$;
create function custodial_dr.guard_application_mutation() returns trigger language plpgsql set search_path=pg_catalog as $$begin
 if tg_op<>'INSERT' or not exists(select 1 from custodial_dr.immutable_private_import_context where backend_pid=pg_backend_pid() and transaction_id=txid_current() and phase='INSERTING_ORDINARY_SET' and active_table_oid=tg_relid) then raise exception 'synthetic guard refused';end if;
 perform custodial_dr.immutable_import_assert_context();return null;end$$;
create table custodial_leadership_private.registrations(registration_id uuid primary key);
insert into custodial_leadership_private.registrations values(md5('fixture')::uuid);
create table custodial_leadership_private.request_contexts(
 backend_pid integer not null,transaction_id bigint not null,request_id uuid not null,
 registration_id uuid not null references custodial_leadership_private.registrations(registration_id),
 cohort_principal_id uuid not null,policy_version integer not null,permission text not null,
 created_at timestamptz not null default clock_timestamp(),primary key(backend_pid,transaction_id));
alter table custodial_leadership_private.request_contexts enable row level security;
create table public.fallback_case(id integer,n numeric,j json,b bytea,ar text[],label varchar(5));
insert into public.fallback_case values(1,1.2300,'{"n":1.2300,"n":2}',decode('00ff','hex'),array['a','b'],'abc');
create table public.inputs(ordinal int primary key,raw text);
create table public.expected(like custodial_leadership_private.request_contexts including all);
insert into public.expected select i/700,9007199254740992::bigint+i,md5(i::text)::uuid,md5('fixture')::uuid,md5((i*3)::text)::uuid,
 i*7,'synthetic 🦒 '||chr(92)||chr(34)||chr(10)||i,timestamptz '2026-01-01T22:00:00Z'+i*interval '1 microsecond' from generate_series(1,4096) i;
insert into public.inputs select row_number() over(order by backend_pid,transaction_id),
 json_object(array['backend_pid','transaction_id','request_id','registration_id','cohort_principal_id','policy_version','permission','created_at'],
 array[backend_pid::text,transaction_id::text,request_id::text,registration_id::text,cohort_principal_id::text,policy_version::text,permission::text,created_at::text])::text
 from public.expected;
"""+part(old,'CREATE TABLE custodial_dr.immutable_private_import_context(','CREATE FUNCTION custodial_dr.begin_immutable_private_import(')+"""
revoke all on function custodial_dr.immutable_import_context_source_immutable() from public;
create trigger custodial_disaster_restore_mutation_fence before insert or update or delete or truncate on custodial_leadership_private.request_contexts for each statement execute function custodial_dr.guard_application_mutation();
"""+part(old,'CREATE FUNCTION custodial_dr.immutable_import_text_projection(', 'CREATE FUNCTION custodial_dr.immutable_import_matches_ordinary_staged(')+part(catalog,'CREATE FUNCTION custodial_dr.immutable_import_lock_catalogs()', 'DO $catalog_acl$')
# Container is new and tmpfs-only. The fixture's synthetic context is created
# for this transaction, from the actual locked catalog, inventory and control.
def experiment(label,sql,n,variant,challenge,stride=128):
 assert stride==128 or (stride==1024 and sql==current and variant=='canonical')
 defs=''.join(fn(sql,name) for name in ['stage_immutable_ordinary_rows','insert_staged_immutable_ordinary_table','finish_immutable_private_import'])
 if sql==current:
  # Exercise each changed function in its native owner/lock/codec context.
  defs=''.join(fn(sql,name,end).replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1) for name,end in [
   ('immutable_import_assert_context','END $fn$;'),('immutable_import_row_encoding','END $fn$;'),
   ('immutable_import_catalog_matches','END $catalog$;')])+defs
 pre='begin;\n'+defs
 if variant=='settings':pre+="set local timezone='America/Chicago';\n"
 if variant=='typmod':pre+="alter table custodial_leadership_private.request_contexts alter column created_at type timestamptz(6);\n"
 if variant=='extra_trigger':pre+="""
create function public.extra_guard() returns trigger language plpgsql as $$begin return new;end$$;
create trigger arbitrary_trigger before insert on custodial_leadership_private.request_contexts for each row execute function public.extra_guard();
"""
 pre+="""
create temp table results(label text,steps int,rows int,bad_rows int,decoded bigint,projected bigint,assertions bigint,stage_ms numeric,insert_ms numeric,finish_ms numeric);
set local search_path=pg_catalog;
lock table only public.custodial_release_authority_restore_inventory in share mode;
lock table only custodial_leadership_private.request_contexts in access exclusive mode;
lock table only public.fallback_case in access exclusive mode;
do $fixture$
declare ctx custodial_dr.immutable_private_import_context; target jsonb; expected jsonb; previous jsonb; witness jsonb; member jsonb; r record; raw text; inp text[];
 rejected integer:=0; ordinal_value integer; bad text; n integer:=__N__; started timestamptz;staged numeric;inserted numeric;finished numeric;raw_fallback text;
 calls_before bigint; calls_after bigint; projected bigint; assertions bigint; mismatch boolean; expected_check int:=0; success boolean;
begin
 perform pg_advisory_xact_lock(hashtextextended('memphis-zoo-application-mutation-fence',0));
 perform custodial_dr.immutable_import_lock_catalogs();
 target:=custodial_dr.immutable_import_target_shape();
 expected:=jsonb_build_object('migration_head',target->'migration_head','release',target->'release','recovery_inventory',target->'recovery_inventory');
 member:=jsonb_build_object('schema_name','custodial_leadership_private','table_name','request_contexts','row_count',n::text,'data_encoding','postgres-text-columns-line.v2');
 insert into custodial_dr.immutable_private_import_context values((select oid from pg_database where datname=current_database()),pg_backend_pid(),txid_current(),md5('fixture')::uuid,1,repeat('a',64),
  jsonb_build_object('expires_at',clock_timestamp()+interval '10 minutes','catalog',jsonb_build_array(member,jsonb_build_object('schema_name','public','table_name','fallback_case','row_count','1','data_encoding','postgres-text-columns-line.v2')),'private_data_members','[]'::jsonb),
  (select to_jsonb(c) from custodial_dr.restore_control c),target,'STAGING',null,null,custodial_dr.immutable_import_catalog_epoch(),expected) returning * into ctx;
 witness:=jsonb_build_object('database_oid',ctx.database_oid::text,'backend_pid',ctx.backend_pid,
  'transaction_id',ctx.transaction_id::text,'restore_id',ctx.restore_id::text,
  'authority_generation',ctx.authority_generation::text,'archive_digest',ctx.archive_digest);
 perform custodial_dr.immutable_import_assert_context();
 select i.raw into raw from public.inputs i where ordinal=1;
 if __BATCH_CHALLENGE__ then
  -- Rejection must come from the precise bound, before row parsing or ordinal checks.
  for ordinal_value in 1..4 loop
   inp:=case ordinal_value
    when 1 then array_fill(raw,ARRAY[1025])
    when 2 then array_fill(repeat('X',512),ARRAY[1023])||array[repeat('X',513)]
    when 3 then array[repeat('A',65537)]
    else array_fill(repeat('X',256),ARRAY[256])||array['X'] end;
   begin
    perform custodial_dr.stage_immutable_ordinary_rows(
      case when ordinal_value=4 then 'public' else 'custodial_leadership_private' end,
      case when ordinal_value=4 then 'fallback_case' else 'request_contexts' end,1,inp,witness);
    raise exception 'out-of-bounds batch admitted';
   exception when raise_exception then
    if sqlerrm<>'Bounded original batch staging refused' then raise;end if;
   end;
  end loop;
 end if;
 if __CHALLENGE__ then
  foreach bad in array array[null,'{}','[]','null','{',
    replace(raw,'"backend_pid" : "0"','"backend_pid" : "00"'),
    replace(raw,'"backend_pid" : "0"','"backend_pid" : 0'),
    replace(raw,'"backend_pid" : "0"','"backend_pid" : "2147483648"'),
    replace(raw,'"backend_pid" : "0"','"backend_pid" : "0", "backend_pid" : "0"'),
    replace(raw,'"backend_pid" : "0"','"backend_pid" : "0", "extra" : null'),
    replace(raw,'"transaction_id" : "9007199254740993"','"transaction_id" : "9223372036854775808"'),
    replace(raw,'"backend_pid" : "0", ',''),replace(raw,'2026-01-01','2026-01-00'),
    replace(raw,md5('1')::uuid::text,'not-a-uuid'),replace(raw,md5('1')::uuid::text,upper(md5('1')::uuid::text))] loop
   success:=false;
   begin
    perform custodial_dr.stage_immutable_ordinary_rows('custodial_leadership_private','request_contexts',1,array[bad],witness);
    success:=true;
   exception when others then rejected:=rejected+1;end;
   if success then raise exception 'Admitted invalid input %',bad;end if;
  end loop;
  if rejected<>15 then raise exception 'Wrong invalid count %',rejected;end if;
  begin
   perform custodial_dr.stage_immutable_ordinary_rows('custodial_leadership_private','request_contexts',1,array[raw],witness-'authority_generation');
   raise exception 'wrong witness admitted';
  exception when sqlstate '55000' then if sqlerrm<>'Immutable import original mutation witness differs' then raise;end if;end;
  begin
   perform custodial_dr.stage_immutable_ordinary_rows('custodial_leadership_private','request_contexts',2,array[raw],witness);
   raise exception 'wrong ordinal admitted';
  exception when raise_exception then if sqlerrm<>'Immutable ordinary batch original ordinal differs' then raise;end if;end;
  begin
   perform custodial_dr.stage_immutable_ordinary_rows('custodial_leadership_private','request_contexts',1,array[raw::jsonb::text],witness);
   if not exists(select 1 from custodial_dr.immutable_ordinary_import_rows t where typed_original_text=raw and t.original_row_utf8=raw::jsonb::text) then raise exception 'alternate spacing lost';end if;
   raise exception 'fixture rollback' using errcode='Z0001';
  exception when sqlstate 'Z0001' then null;end;
 end if;
 select custodial_dr.immutable_import_text_projection(t) into raw_fallback from public.fallback_case t;
 -- Exercise the unmodified fallback with the original JSON spelling, arrays, bytea and typmods.
 truncate public.fallback_case;
 perform custodial_dr.stage_immutable_ordinary_rows('public','fallback_case',1,array[raw_fallback],witness);
 perform custodial_dr.insert_staged_immutable_ordinary_table('public','fallback_case',witness);
 if (select custodial_dr.immutable_import_text_projection(t) from public.fallback_case t) is distinct from raw_fallback then raise exception 'fallback mismatch';end if;
 calls_before:=coalesce(pg_stat_get_xact_function_calls('custodial_dr.immutable_import_text_record(anyelement,text)'::regprocedure),0);
 started:=clock_timestamp();
 for ordinal_value in 1..n by __STRIDE__ loop
  select array_agg(i.raw order by i.ordinal) into inp from public.inputs i where i.ordinal between ordinal_value and least(ordinal_value+__STRIDE__-1,n);
  if custodial_dr.stage_immutable_ordinary_rows('custodial_leadership_private','request_contexts',ordinal_value,inp,witness) is distinct from witness then raise exception 'stage witness mismatch';end if;
 end loop;
 staged:=round(extract(epoch from clock_timestamp()-started)*1000,2);
 if exists(select 1 from public.inputs i left join custodial_dr.immutable_ordinary_import_rows s on s.ordinal=i.ordinal and s.table_oid='custodial_leadership_private.request_contexts'::regclass where i.ordinal<=n and
   (s.original_row_utf8 is distinct from i.raw or s.typed_original_text is distinct from i.raw or s.original_row_sha256 is distinct from encode(sha256(convert_to(i.raw,'UTF8')),'hex')))
 then raise exception 'staged rows mismatch';end if;
 started:=clock_timestamp();
 if custodial_dr.insert_staged_immutable_ordinary_table('custodial_leadership_private','request_contexts',witness) is distinct from witness then raise exception 'insert witness mismatch';end if;
 inserted:=round(extract(epoch from clock_timestamp()-started)*1000,2);
 if exists((select * from custodial_leadership_private.request_contexts except all (select * from public.expected order by backend_pid,transaction_id limit n)) union all ((select * from public.expected order by backend_pid,transaction_id limit n) except all select * from custodial_leadership_private.request_contexts)) then raise exception 'actual rows differ';end if;
 if __CHALLENGE__ then
  begin
   update custodial_dr.restore_control set mutations_paused=false;
   perform custodial_dr.finish_immutable_private_import();
   raise exception 'wrong control admitted';
  exception when sqlstate '55000' then if sqlerrm<>'Immutable import original context changed' then raise;end if;end;
  begin
   update public.fallback_case set label='xyz';
   perform custodial_dr.finish_immutable_private_import();
   raise exception 'altered target admitted';
  exception when raise_exception then if sqlerrm<>'Immutable ordinary final DATA multiset differs' then raise;end if;end;
 end if;
 started:=clock_timestamp();
 previous:=custodial_dr.finish_immutable_private_import();
 finished:=round(extract(epoch from clock_timestamp()-started)*1000,2);
 if previous is distinct from witness||jsonb_build_object('private_rows','0','transaction_authority',false,'admission_resumed',false) then raise exception 'finish witness mismatch';end if;
 if (select phase from custodial_dr.immutable_private_import_context)<>'FINISHED' then raise exception 'missing finished phase';end if;
 calls_after:=coalesce(pg_stat_get_xact_function_calls('custodial_dr.immutable_import_text_record(anyelement,text)'::regprocedure),0);
 projected:=pg_stat_get_xact_function_calls('custodial_dr.immutable_import_text_projection(anyelement)'::regprocedure);
 assertions:=pg_stat_get_xact_function_calls('custodial_dr.immutable_import_assert_context()'::regprocedure);
 if __FAST__ and calls_after-calls_before>=n then raise exception 'canonical path not reached: %',calls_after-calls_before;end if;
 if not __FAST__ and calls_after-calls_before<n*4 then raise exception 'fallback path not reached: %',calls_after-calls_before;end if;
 insert into pg_temp.results values('__LABEL__',ceil(n/__STRIDE__.0),n,rejected,calls_after-calls_before,projected,assertions,staged,inserted,finished);
end $fixture$;
select row_to_json(r) from pg_temp.results r;
rollback;
"""
 pre=pre.replace('__STRIDE__',str(stride)).replace('__BATCH_CHALLENGE__',str(stride==1024).lower())
 return pre.replace('__LABEL__',label).replace('__N__',str(n)).replace('__CHALLENGE__',str(challenge).lower()).replace('__FAST__',str(label.startswith('new') and variant=='canonical').lower())
setup=ddl+experiment('new_smoke',current,128,'canonical',True)+experiment('new_typmod',current,4,'typmod',False)+experiment('new_timezone',current,4,'settings',False)+experiment('new_trigger',current,4,'extra_trigger',False)+experiment('base',old,1024,'canonical',True)+experiment('new',current,1024,'canonical',True)+experiment('new_scale',current,4096,'canonical',False)
setup+=experiment('new_grouped',current,2048,'canonical',True,1024)
shell="""set -euo pipefail
initdb -D /fixture/db -U postgres -A trust --no-locale --encoding=UTF8 >/dev/null
pg_ctl -D /fixture/db -l /fixture/server.log -o "-c listen_addresses='' -c unix_socket_directories=/fixture -c shared_preload_libraries=''" -w start >/dev/null
trap 'pg_ctl -D /fixture/db -m immediate -w stop >/dev/null' EXIT
psql -h /fixture -U postgres -d postgres -XAtq -v ON_ERROR_STOP=1
"""
p=subprocess.run(['docker','run','-i','--pull=never','--rm','--network','none','--read-only','--user','100:101','--tmpfs','/fixture:rw,mode=0700,uid=100,gid=101','--tmpfs','/tmp:rw,mode=1777','--memory','512m','--cpus','1','--pids-limit','96','--entrypoint','/bin/bash','supabase/postgres@sha256:fbf77524fc188126c1775fd2d2e54040bde295438a3e6f07936f3c39e6f688ed','-c',shell],input=setup,text=True,capture_output=True,timeout=180)
if p.returncode:raise SystemExit(p.stderr[:3500])
results=[json.loads(s) for s in p.stdout.splitlines() if s.strip()]
assert len(results)==8
assert results[-1]['label']=='new_grouped' and results[-1]['steps']==2 and results[-1]['bad_rows']==15
receipt={'scope':'Synthetic PG17 tmpfs test. Actual immutable functions for staging, set insert, finish, context, catalog and owner. Synthetic manifest, target, fixtures and application trigger. No archive, live data, VM, signature or release acceptance.','program_sha256':sha(candidatefile.read_bytes()),'inverse_sha256':sha(invfile.read_bytes()),'batch_inverse_sha256':sha(batchbytes),'lookup_inverse_sha256':sha(lookupbytes),'rows_and_witnesses_match':True,'results':results}
print(serial(receipt))
