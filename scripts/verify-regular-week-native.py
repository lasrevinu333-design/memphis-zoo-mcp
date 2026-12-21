#!/usr/bin/env python3
"""Networkless, synthetic SQL contract test only. No server address, credentials or device access.

Run from a local pinned database source checkout with candidate SQL in proposals.
Pass matching untracked JS case-{7,8,9,off,tail,handoff}.json and prior-{...}.json.
The second hire case also requires sibling case-8.json. These fixtures use
two complete frames. No real accounts, device enrollment or network.
Use --repeat-permissions alone for the original-pattern permission fixture.
Append --scheduling-manager to exercise the regular-week scheduling permission
without general administrative access, using the same synthetic publication.
Requires the matching PG17.6 image to be present. Never downloads a missing image.
"""
from pathlib import Path
from functools import cache
from uuid import UUID
from datetime import date,timedelta
from subprocess import run,check_output
from contextlib import redirect_stdout
from io import StringIO
import sys,os,json,re,hashlib

pin='3c442bd9b7e53cdb1352c518d591020594886d6c'
def git(*args):
 return check_output(['git',*args],env={**os.environ,'GIT_NO_LAZY_FETCH':'1','GIT_ALLOW_PROTOCOL':'file','GIT_OPTIONAL_LOCKS':'0'}).decode()

def capture(fn):
 with StringIO() as output:
  with redirect_stdout(output):
   fn()
  return output.getvalue()

def candidate(name):
 return (Path('proposals')/(name+'.review.sql')).read_text()

def guard_checks(continuation=False):
 # Use the actual candidate relations. The native-only test installs the first five.
 names=['regular_hires','regular_hire_placements','regular_week_confirmations',
        'regular_week_native_admissions','regular_week_native_frames']
 if continuation:names.append('regular_week_continuations')
 return """DO $guards$
 DECLARE rel regclass; n text;
 BEGIN
  FOREACH n IN ARRAY ARRAY['"""+"','".join(names)+"""'] LOOP
   rel:=('custodial_coverall.'||n)::regclass;
   IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=rel)
    OR (SELECT count(*) FROM pg_trigger WHERE tgrelid=rel AND NOT tgisinternal)<>2
    OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid=rel AND NOT tgisinternal AND tgenabled='A'
     AND tgname='custodial_disaster_restore_mutation_fence' AND tgtype=62 AND tgqual IS NULL
     AND tgnargs=0 AND tgattr::text='' AND tgfoid='custodial_dr.guard_application_mutation()'::regprocedure)
    OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid=rel AND NOT tgisinternal AND tgenabled='A'
     AND tgtype=27 AND tgqual IS NULL AND tgnargs=0 AND tgattr::text=''
     AND tgfoid='public.static_weekly_reject_update_delete()'::regprocedure)
    OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role',
      'static_weekly_control_plane','static_weekly_release_operator','custodial_application_reader')
      AND has_table_privilege(oid,rel,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))
   THEN RAISE EXCEPTION 'Private table safeguards differ for %',n;END IF;
  END LOOP;
 END $guards$;"""

migrations=git('ls-tree','-r','--name-only',pin,'--','supabase/migrations/').splitlines()
@cache
def source(prefix):
 [path]=[f for f in migrations if f.startswith('supabase/migrations/'+prefix)]
 return git('show',pin+':'+path)
m=source

def base_schema():
 def block(prefix,*ranges):
  for start,end in ranges:
   print('--',prefix,start,end)
   print('\n'.join(source(prefix).splitlines()[start-1:end]))
 print("""SET client_min_messages='warning';
 CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE ROLE static_weekly_control_plane;
 CREATE ROLE static_weekly_release_operator;CREATE ROLE custodial_application_reader;
 """)
 block('000000',(497,506),(935,945),(1280,1285),(3289,3309))
 for text in source('000000').splitlines():
  if re.match('alter table only "public"."(employees|msg_users)" add constraint',text):print(text)
 block('202607172002',(9,30))
 block('202607180559',(11,21))
 block('202607211900',(4,8))
 block('202607181032',(181,192))
 block('202607181846',(5,19))
 block('202607221430',(23,83))
 block('202608102000',(10,117),(170,199),(280,283),(312,316))
 block('202608102200',(47,64),(469,480))
 block('202608121300',(11,13),(27,53),(202,221))
 block('202608130700',(6,16))
 block('202608201253',(4,38))
 block('202608270105',(52,56))
 block('202608271500',(6,32),(65,76))
 block('202609230650',(6,12),(28,51))
 block('202609250507',(16,51))
 block('202609250548',(46,53),(210,241))
 block('202610301552',(378,390))
 block('202610311259',(2553,2554),(5493,5504),(5907,5922))
 block('202610312252',(126,133))
 print('CREATE FUNCTION fixture_id(i int) RETURNS uuid LANGUAGE sql AS $$ SELECT (\'10000000-0000-4000-8000-\'||lpad(i::text,12,\'0\'))::uuid $$;')
 print("CREATE FUNCTION fixture_source() RETURNS jsonb LANGUAGE sql AS $$ SELECT '"+"{}"+"'::jsonb $$;")
 for table in ['weekly_roster_slots','weekly_roster_slot_incumbencies','weekly_schedule_authority_revisions','weekly_roster_slot_incumbency_closures','weekly_schedule_publications','weekly_schedule_effective_range_closures']:
  print(f'CREATE TRIGGER trg_static_weekly_{table}_immutable BEFORE UPDATE OR DELETE ON public.{table} FOR EACH ROW EXECUTE FUNCTION public.static_weekly_reject_update_delete();')
 for table in ['static_weekly_schedule_control','weekly_roster_slots','weekly_roster_slot_incumbencies','weekly_schedule_authority_revisions','weekly_roster_slot_incumbency_closures','weekly_schedule_publications','weekly_schedule_effective_range_closures','weekly_schedule_versions','static_weekly_authority_source_documents','ops_manager_managers']:
  print(f'ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY;ALTER TABLE public.{table} FORCE ROW LEVEL SECURITY;')
 block('202610311259',(5524,5537),(5813,5818),(5853,5872),(5933,5956))
 # Only external account directory values are synthetic, including the six stable test keys.
 names='\n'.join(source('202610311259').splitlines()[5570:5586])
 names,n=re.subn(r"\(([1-6]),'[^']+','[^']+'\)",r"(\1,'Synthetic account \1','synthetic_key_\1')",names)
 assert n==6
 print(names)
 block('202610312252',(354,355),(365,376),(383,400),(414,436))
 print("REVOKE ALL ON ALL FUNCTIONS IN SCHEMA custodial_leadership_private FROM PUBLIC,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader;")

def block(prefix,start,end):return '\n'.join(m(prefix).splitlines()[start-1:end])

def predecessor():
 prev=capture(base_schema)
 for prefix,start,end in re.findall(r'^-- (\d+) (\d+) (\d+)$',prev,re.M):
  assert block(prefix,int(start),int(end)) in prev,prefix
 print(prev)
 for prefix,start,end in [('000000',970,986),('202607172002',43,46),('202610311259',5962,5999),
  ('202608102000',139,158),('202608102000',219,264),('202608102000',266,274),('202608271500',172,185),
  ('202610301552',7,36),('202609221630',7,19),('202609221630',207,220)]:print(block(prefix,start,end))
 print(block('202608242130',9,95).replace('v_week_start := p_service_date - (extract(isodow from p_service_date)::integer - 1);','v_week_start := public.static_weekly_projection_window_start(p_service_date);'))
 # Synthetic test only. Mirror the relevant intent columns and checks with no device FKs.
 i=block('20260926223914',7,27).replace('public.static_weekly_recurring_application_intents','custodial_coverall.manual_application_intents')
 print(re.sub(r' references public\.(static_weekly_recurring_confirmations|static_weekly_recurring_publication_bindings|devices|device_auth_credentials)\([a-z_]+\) on delete restrict','',i))
 print("""CREATE FUNCTION static_weekly_accepted_exception_set(uuid,date) RETURNS jsonb LANGUAGE sql AS $$SELECT '[]'::jsonb $$;
 CREATE FUNCTION static_weekly_compiler_exception_set(uuid,date) RETURNS jsonb LANGUAGE sql AS $$SELECT coalesce(nullif(current_setting('test.exceptions',true),''),'[]')::jsonb $$;
 CREATE FUNCTION static_weekly_v3_read_publication_source(uuid,date) RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$
  SELECT jsonb_build_object('compiler_input',s.canonical_source) FROM weekly_schedule_publications p JOIN weekly_schedule_versions v USING(version_id)
  JOIN static_weekly_authority_source_documents s ON s.source_id=v.authority_source_id WHERE p.publication_id=$1 AND v.version_id=static_weekly_effective_version($2)
 $$;""")


def lunch_schema():
 mig=source
 def pick(text,start,end):
  i=text.index(start);return text[i:text.index(end,i)+len(end)]+'\n'
 m=mig('20261031125902');d=mig('20261216043848');v8=mig('20260924023930');sp=mig('20261008032718')
 s='''create table public.operational_notification_jobs(job_id uuid);
 create function custodial_coverall.lunch_validator_fingerprint() returns text language sql stable as $$select repeat('a',64)$$;
 '''
 s+=pick(m,'create or replace function public.static_weekly_manual_identity_json','end $fn$;')
 s+=pick(m,'CREATE TABLE custodial_coverall.manual_lunch_admission_proofs(',');')
 s+=pick(d,'create table custodial_coverall.dated_staffing_lunch_proofs (',');')
 proof=pick(d,'create function custodial_coverall.require_current_staffing_lunch_proof(','end $fn$;')
 c=git('show',pin+':proposals/dated-lunch-proof-continuity.review.sql')
 proof=proof.replace('proof custodial_coverall.dated_staffing_lunch_proofs%rowtype;','proof custodial_coverall.dated_staffing_lunch_proofs%rowtype;fingerprint text;')
 for i in [1,3]:proof=proof.replace(c.split('$old$')[i],c.split('$new$')[i])
 s+=proof
 generic=pick(v8,'create or replace function public.static_weekly_v8_read_lunch_document(','end $function$;')
 s+=generic.replace(m.split('$old_lunch_assertion$')[1],m.split('$native_lunch_dispatch$')[1]).replace('perform custodial_coverall.require_lunch_admission_proof(','perform custodial_coverall.require_current_staffing_lunch_proof(')
 s+=pick(sp,'create function public.custodial_native_lunch_spoken_body(','end $fn$;')
 s+=pick(m,'CREATE OR REPLACE FUNCTION public.custodial_native_lunch_live(','end $function$;')
 s+=git('show',pin+':proposals/native-dated-lunch.review.sql')

 print(s)
 # Use the registered capacity FK and owner constraints on both tables.
 # The bare employee writer rejects every valid nonemployee assignment.
 print(block('20261003140000',9,22))
 print(block('20261003140000',139,152))
 print(block('20261031125902',2411,2544))
 print(block('20261216052624',212,228))
 print('REVOKE ALL ON FUNCTION public.static_weekly_capacity_assert_projection_owner(jsonb,uuid,jsonb) FROM PUBLIC;')
 print('''
 CREATE TABLE public.location_groups(id uuid default gen_random_uuid(),group_code text,group_name text,active boolean);
 CREATE FUNCTION public.sch_is_public_restroom_group(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;''')
 publication=mig('20260922163000')
 segment=pick(publication,'create or replace function public.static_weekly_v8_read_lunch_segments(','$function$;').replace('static_weekly_v8_read_lunch_segments(','static_weekly_v8_read_lunch_segments_dated_base(',1)
 capacity=mig('20261003140000').split('do $readers$')[1].split('-- NULL for a nonemployee')[0]
 for old,new in re.findall(r'old:=\$s\$(.*?)\$s\$;\s+new:=\$s\$(.*?)\$s\$;',capacity,re.S):
  assert segment.count(old)==1;segment=segment.replace(old,new)
 policy=mig('20261028224728').split('-- The reader emits full coverage')[1]
 segment=segment.replace(policy.split('$old$')[1],policy.split('$new$')[1])
 day=pick(publication,'create or replace function public.static_weekly_v5_read_employee_day(','$function$;').replace('static_weekly_v5_read_employee_day(','static_weekly_v5_read_employee_day_dated_base(',1)
 wrapper=segment.split('language plpgsql')[0].replace('static_weekly_v8_read_lunch_segments_dated_base(','static_weekly_v8_read_lunch_segments(')+'language sql stable as $$select * from public.static_weekly_v8_read_lunch_segments_dated_base($1)$$;\n'
 base=pick(mig('20260812130000'),'create or replace function public.static_weekly_v5_read_employee_day(','$function$;').replace('static_weekly_v5_read_employee_day(','static_weekly_v5_read_employee_day_single_location_base(',1)
 base=base.replace('v_week_start:=p_service_date-(extract(isodow from p_service_date)::integer-1);','v_week_start:=public.static_weekly_projection_window_start(p_service_date);')
 base=base.replace(m.split('$old_expression$')[1],m.split('$new_expression$')[1])
 ab=git('show',pin+':proposals/employee-absence-reader.review.sql')
 base=base.replace(ab.split('$before$')[1],ab.split('$after$')[1])

 print(base+segment+day+wrapper)
 print(block('20260926223914',56,74))

def installed_fragments():
 def sub(s,old,new):
  assert s.count(old)==1,old
  return s.replace(old,new)
 for prefix,a,b in [('202608102000',119,138),('202608102000',160,169),('202608102000',330,349),('202608102000',513,537),('20260827010500',95,118),('20260923065000',372,428)]:
  print(block(prefix,a,b))
 # Use the later per-authority projection key. A return can restore
 # the exact same empty exception set under a different approved revision.
 print(block('20260812130000',430,434))
 print('CREATE TABLE custodial_coverall.activation_receipts(operation_id uuid PRIMARY KEY);')
 print(block('202610311259',6272,6287))
 t=m('20261115094558').split('$new_body$')[1]
 x=m('202612141313')
 t=sub(t,x.split('$old_line$')[1],x.split('$new_lines$')[1])
 assert hashlib.sha256(t.encode()).hexdigest()=='e030c4817847098a91165609a504e6744e31a8605ab3681b3b4d57d08caca6ad'
 print(block('202610311259',6507,6512)+t+'$function$;')
 print('REVOKE ALL ON FUNCTION custodial_coverall.reconcile_manual_application_date(date) FROM PUBLIC;')
 print(block('202610311259',7144,7161))
 lunch_schema()
 print('REVOKE ALL ON FUNCTION custodial_coverall.require_current_staffing_lunch_proof(uuid,jsonb) FROM PUBLIC;')
 d=block('20260824130500',244,267)
 d=sub(d,"p_input_provenance->>'adapter_schema' is distinct from 'memphis-zoo.static-weekly-database-adapter.v1'", "p_input_provenance->>'adapter_schema' is distinct from p_document#>>'{adapter,schema}'")
 d=sub(d,"p_document#>'{authority,optimizerResult,objective}'","p_document->'objective'")
 pub=block('20260810210000',297,329)
 mat=block('20260812130000',436,456)
 seam=block('20260924042758',313,313).split(":= '")[1].split("';")[0].replace("''","'")
 mat=sub(mat,seam+';',block('20260924042758',317,330).split('$new$')[1])
 mat=sub(mat,"'memphis-zoo.static-weekly-authority.v4'","'custodial.approved-static-authority.v1'\n    and jsonb_typeof(p_assignments#>'{authority,shiftEndDerivation}')='object'")
 # The approved initial writer descends from v2 after the capacity migration.
 # Apply the same four edits with exact counts before cloning its name.
 patch=block('20261003140000',211,224)
 terms=patch.split('$s$')
 assert len(terms)==13
 for old,new,count in [(terms[1],terms[3],1),('owner_person_id_snapshot,owner_name_snapshot',
    'owner_person_id_snapshot,owner_name_snapshot,owner_kind,owner_capacity_id',2),
    (terms[5],terms[5]+terms[7],2),(terms[9],terms[11],1)]:
  if mat.count(old)!=count:raise ValueError('Unexpected capacity writer predecessor')
  mat=mat.replace(old,new)
 for src in (d,pub,mat):
  print(src.replace('public.static_weekly_v2_','public.static_weekly_approved_initial_').replace('static_weekly_assert_document_attested','static_weekly_assert_approved_initial_document').replace('static_weekly_assert_projection_envelope_attested','static_weekly_assert_approved_initial_projection'))

def test():
 synthetic_publication(json.loads(Path(sys.argv[1]).read_text()),json.loads(Path(sys.argv[2]).read_text()))

def synthetic_publication(case,prior):
 x={**case,'prior':prior}
 binding=x['body']['request']['binding']
 start=date.fromisoformat(x['prior']['version']['effectiveStart'])
 prior_end=date.fromisoformat(binding['previousPublishedThrough'])
 today=start+timedelta(days=2)
 rev=int(binding['authorityRevision'])
 if 'regularWeekRevision' in x['prior']['version']:
  x['previous']=json.loads(Path(sys.argv[1]).with_name('case-8.json').read_text())['body']

 if '$' in json.dumps(x) or chr(92) in json.dumps(x,ensure_ascii=False): raise ValueError('Only use the generated JS fixtures.')
 print("BEGIN;")
 print("""CREATE OR REPLACE FUNCTION fixture_id(i int) RETURNS uuid LANGUAGE sql AS $$ SELECT CASE i
 WHEN 1 THEN '%s'::uuid WHEN 3 THEN '%s'::uuid WHEN 4 THEN '%s'::uuid WHEN 5 THEN '%s'::uuid
 ELSE ('10000000-0000-4000-8000-'||lpad((i+1000)::text,12,'0'))::uuid END $$;
 CREATE OR REPLACE FUNCTION sch_service_date(p_at timestamptz default now()) RETURNS date LANGUAGE sql STABLE AS $$SELECT date '%s'$$;"""%(tuple(str(UUID(binding[k])) for k in ['managerId','publicationId','versionId','sourceId'])+(today,)))
 for name,val in [('fixture_source',x['prior']),('test_case',x['body'])]:
  print('CREATE OR REPLACE FUNCTION '+name+'() RETURNS jsonb LANGUAGE sql AS $case$ SELECT $json$'+json.dumps(val,separators=(',',':'))+'$json$::jsonb $case$;')
 seed='''-- These identifiers designate synthetic fixture principals, not real sign-ins.
 INSERT INTO ops_manager_managers(manager_id,display_name,roles) VALUES
  (fixture_id(1),'Synthetic Manager A',ARRAY['CUSTODIAL_MANAGER','OPS_MANAGER']),
  (fixture_id(2),'Synthetic Manager B',ARRAY['CUSTODIAL_MANAGER']),
  (fixture_id(8),'Synthetic OPS',ARRAY['OPS_MANAGER']);
 INSERT INTO ops_manager_managers(manager_id,display_name,active) VALUES(fixture_id(9),'Inactive',false);
 UPDATE static_weekly_schedule_control SET current_revision=41 WHERE singleton;
 INSERT INTO weekly_roster_slots(slot_id,slot_code,slot_label,created_by_manager_id,created_by_manager_name_snapshot,content_digest)
  SELECT (x->>'id')::uuid,'synthetic-'||i,'Synthetic position '||i,fixture_id(1),'Synthetic Manager A',repeat('a',64)
  FROM jsonb_array_elements(fixture_source()->'slots') WITH ORDINALITY AS t(x,i);
 INSERT INTO static_weekly_authority_source_documents(source_id,canonical_source,source_digest,configured_by)
  VALUES(fixture_id(5),fixture_source(),static_weekly_digest_jsonb(fixture_source()),'Test');
 INSERT INTO weekly_schedule_versions(version_id,authority_source_id,version_number,lifecycle_state,effective_start,objective_version,
  objective_json,input_provenance_json,draft_document,content_digest,created_by_manager_id,created_by_manager_name_snapshot,
  published_by_manager_id,published_by_manager_name_snapshot,published_at)
  VALUES(fixture_id(4),fixture_id(5),1,'published','{start}'::date,'synthetic','{}','{}','{}',repeat('a',64),
  fixture_id(1),'Synthetic Manager A',fixture_id(1),'Synthetic Manager A',now());
 INSERT INTO weekly_schedule_authority_revisions(authority_revision,command_id,operation,actor_manager_id,actor_manager_name_snapshot,content_digest)
  SELECT n,fixture_id(200+n),CASE n WHEN 39 THEN 'vacate_roster_slot' ELSE 'publish' END,fixture_id(1),'Synthetic Manager A',repeat('a',64)
  FROM generate_series(39,41)n;
 INSERT INTO weekly_schedule_publications(publication_id,version_id,authority_revision,publication_kind,effective_start,expected_revision,
  idempotency_key,actor_manager_id,actor_manager_name_snapshot,request_digest,replay_digest,content_digest,output_digest)
  VALUES(fixture_id(3),fixture_id(4),41,'publish','{start}'::date,'{expected_revision}'::bigint,'fixture',fixture_id(1),'Synthetic Manager A',
  repeat('a',64),repeat('a',64),repeat('a',64),repeat('a',64));
 UPDATE ops_manager_managers SET system_key='eric_custodial_manager' WHERE manager_id=fixture_id(1);
 INSERT INTO ops_manager_trusted_devices(credential_id,manager_id,device_id,device_label,token_hash,expires_at)
  SELECT fixture_id(i),fixture_id(1),'fixture-'||i,'Synthetic','Synthetic',now()+interval '1 day' FROM generate_series(200,201)i;
 INSERT INTO employees(id,display_name,active,role) SELECT (p->>'id')::uuid,p->>'name',true,'staff' FROM jsonb_array_elements(test_case()->'people') p;
 INSERT INTO weekly_roster_slot_incumbencies(slot_id,person_id,person_name_snapshot,effective_start,created_by_manager_id,created_by_manager_name_snapshot,content_digest)
  SELECT (p->>'position')::uuid,(p->>'id')::uuid,p->>'name','{start}'::date,fixture_id(1),'Synthetic',repeat('a',64) FROM jsonb_array_elements(test_case()->'people') p;
 INSERT INTO weekly_schedule_compiled_projections(projection_id,publication_id,version_id,week_start,week_end,exception_set_json,exception_set_digest,
  compiler_version,objective_json,metrics_json,replay_digest,authority_digest,receipt_json,projection_envelope,compiled_by_manager_id)
 VALUES(fixture_id(301),fixture_id(3),fixture_id(4),'{prior_start}'::date,'{prior_end}'::date,'[]',static_weekly_digest_jsonb('[]'),'fixture','{}','{}',repeat('a',64),repeat('a',64),'{}','{}',fixture_id(1));
 INSERT INTO custodial_coverall.manual_application_intents(operation_id,publication_id,projection_id,service_date,employee_id,authority_revision,
  lunch_document_identity,view_json,view_digest,target_json,target_digest)
 VALUES(fixture_id(302),fixture_id(3),fixture_id(301),'{prior_end}'::date,fixture_id(100),41,repeat('a',64),'{}',repeat('a',64),'{}',repeat('a',64));
 '''
 seed=seed.replace('{start}',str(start)).replace('{prior_start}',str(prior_end-timedelta(days=6))).replace('{prior_end}',str(prior_end))
 seed=seed.replace('41',str(rev)).replace('{expected_revision}',str(rev-1)).replace("jsonb_array_elements(test_case()->'people') p;","jsonb_array_elements(test_case()->'people') p WHERE NOT p?'hireId';")
 print(seed.replace("fixture_id(100)", "(test_case()#>>'{people,0,id}')::uuid"))
 if 'previous' in x:
  # Recreate the first confirmed placement, not just its employee row.
  print('''WITH data AS (SELECT $json$'''+json.dumps(x['previous'],separators=(',',':'))+'''$json$::jsonb b),
   prior_hire AS (
    INSERT INTO custodial_coverall.regular_hires(hire_id,employee_id,slot_id,actor_id,idempotency_key,eligible_from,display_name,original_outcome)
    SELECT (p->>'hireId')::uuid,(p->>'id')::uuid,(p->>'position')::uuid,fixture_id(1),'staffing-hire-'||(p->>'hireId'),
     (b#>>'{request,effectiveStart}')::date,p->>'name','{"original_request":{"reason":"Synthetic prior hire position"}}'::jsonb
    FROM data CROSS JOIN LATERAL jsonb_array_elements(b->'people') p WHERE p?'hireId'
    RETURNING hire_id,employee_id,slot_id)
   INSERT INTO custodial_coverall.regular_hire_placements(hire_id,incumbency_id)
    SELECT hire_id,i.incumbency_id FROM prior_hire h JOIN weekly_roster_slot_incumbencies i
     ON i.slot_id=h.slot_id AND i.person_id=h.employee_id;''')
  print('''WITH data AS (SELECT $json$'''+json.dumps(x['previous'],separators=(',',':'))+'''$json$::jsonb b,
    jsonb_build_object('sourceId',fixture_id(5),'publicationId',fixture_id(3),'versionId',fixture_id(4),'effectiveStart',fixture_source()#>'{version,effectiveStart}') r)
   INSERT INTO custodial_coverall.regular_week_confirmations(publication_id,manager_id,idempotency_key,credential_id,device_id,request_json,request_digest,receipt_json,receipt_digest)
   SELECT fixture_id(3),fixture_id(1),'seed-previous',fixture_id(200),'fixture-200',b,static_weekly_digest_jsonb(b),r,static_weekly_digest_jsonb(r) FROM data;''')
 print("""
 INSERT INTO custodial_coverall.regular_hires(hire_id,employee_id,slot_id,actor_id,idempotency_key,eligible_from,display_name,original_outcome)
 SELECT (p->>'hireId')::uuid,(p->>'id')::uuid,(p->>'position')::uuid,fixture_id(1),'staffing-hire-'||(p->>'hireId'),
  (test_case()#>>'{request,effectiveStart}')::date,p->>'name','{"original_request":{"reason":"Synthetic approved new hire position"}}'::jsonb
 FROM jsonb_array_elements(test_case()->'people') p WHERE p?'hireId';
 """)
 external=''' no devices, dependency events, ancillary reminders or October overlays.
 CREATE TABLE public.devices(id text,assigned_employee_id uuid,active boolean,assignment_epoch bigint);
 CREATE TABLE public.device_auth_credentials(credential_id uuid,device_id text,confirmed_at timestamptz,revoked_at timestamptz,expires_at timestamptz);
 INSERT INTO public.location_groups(group_code,group_name,active)
  SELECT DISTINCT z->>'locationCodeSnapshot',z->>'locationNameSnapshot',true FROM jsonb_array_elements(fixture_source()#>'{version,assignments}') z;
 -- Non-October fixtures use the actual accepted employee reader.
 CREATE FUNCTION public.static_weekly_v5_read_employee_day(date,uuid,timestamptz) RETURNS jsonb LANGUAGE plpgsql AS $$
 BEGIN
  IF current_setting('test.late',true)=$1::text THEN RAISE EXCEPTION USING ERRCODE='P0100',MESSAGE='synthetic interrupted delivery'; END IF;
  RETURN public.static_weekly_v5_read_employee_day_dated_base($1,$2,$3);
 END $$;
 CREATE FUNCTION custodial_coverall.with_weekly_teton_reminder(jsonb) RETURNS jsonb LANGUAGE sql AS $$SELECT $1$$;
 CREATE FUNCTION custodial_coverall.with_hospital_monday_reminder(jsonb) RETURNS jsonb LANGUAGE sql AS $$SELECT $1$$;
 CREATE FUNCTION public.static_weekly_v21_reconcile_dependency_changes(uuid) RETURNS jsonb LANGUAGE sql AS $$SELECT '{}'::jsonb$$;
 '''
 print('-- Fixtures for external'+external)
 print("""SET client_min_messages=NOTICE;
 SET ROLE static_weekly_control_plane;
 DO $test$
 DECLARE started timestamptz;x jsonb:=$json$"""+json.dumps(x,separators=(',',':'))+"""$json$;p jsonb:=x->'projection';b jsonb:=x->'body';m uuid:=fixture_id(1);k text:='regular-week-'||fixture_id(799);receipt jsonb;f jsonb;due date;
 BEGIN
  PERFORM set_config('test.late',(SELECT max(a->>'serviceDate') FROM jsonb_array_elements(p->'frames') f0
    CROSS JOIN LATERAL jsonb_array_elements(f0#>'{envelope,authority,projectionAvailability}') a),true);
  BEGIN
   PERFORM public.static_weekly_publish_regular_week(m,k,b,fixture_id(200),'fixture-200','full_access',p);
   RAISE EXCEPTION 'Late delivery failure missed';
  EXCEPTION WHEN SQLSTATE 'P0100' THEN NULL; END;
  RESET ROLE;
  ASSERT (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton)=(b#>>'{request,binding,authorityRevision}')::bigint;
  ASSERT NOT EXISTS(SELECT FROM custodial_coverall.regular_week_native_admissions);
  ASSERT NOT EXISTS(SELECT FROM public.weekly_schedule_occurrences);
  ASSERT NOT EXISTS(SELECT FROM public.weekly_schedule_lunch_documents);
  ASSERT (SELECT count(*) FROM custodial_coverall.regular_hire_placements)=coalesce(jsonb_array_length(x#>'{previous,qualifiedHireIds}'),0);
  ASSERT NOT EXISTS(SELECT FROM public.employees JOIN custodial_coverall.regular_hires ON id=employee_id
    WHERE b->'qualifiedHireIds' ? hire_id::text);
  IF x?'previous' THEN
   SET ROLE static_weekly_control_plane;
   ASSERT jsonb_array_length(public.static_weekly_read_regular_week_appointments(m,fixture_id(3),(b#>>'{request,effectiveStart}')::date))=1;
   RESET ROLE;
  END IF;
  ASSERT NOT EXISTS(SELECT FROM custodial_coverall.manual_application_intents WHERE publication_id=(p->>'publicationId')::uuid);
  SET ROLE static_weekly_control_plane;
  PERFORM set_config('test.late','',true);
  started:=clock_timestamp();
  receipt:=public.static_weekly_publish_regular_week(m,k,b,fixture_id(200),'fixture-200','full_access',p);
  RAISE NOTICE 'Native publication elapsed milliseconds %',round(extract(epoch FROM clock_timestamp()-started)*1000);
  ASSERT receipt->>'publicationId'=p->>'publicationId';
  ASSERT public.static_weekly_read_regular_week_basis(m,(receipt->>'effectiveStart')::date)->>'previousPublishedThrough'=receipt->>'publishedThrough';
  ASSERT receipt=public.static_weekly_publish_regular_week(m,k,b,fixture_id(200),'fixture-200','full_access',p);
  ASSERT public.static_weekly_read_published_regular_week(m,(p->>'publicationId')::uuid)->'request'=b;
  -- Reopen from the manager's actual effective appointment reader. A worker
  -- record by itself does not establish a confirmed hire placement.
  FOR due IN SELECT (receipt->>'effectiveStart')::date UNION SELECT (receipt->>'publishedThrough')::date LOOP
   ASSERT public.static_weekly_read_regular_week_appointments(m,(p->>'publicationId')::uuid,due)
    =(SELECT coalesce(jsonb_agg(jsonb_build_object('slotId',person->'position','employeeId',person->'id',
      'displayName',person->'name','active',true) ORDER BY person->>'position'),'[]'::jsonb)
      FROM jsonb_array_elements(b->'people') WITH ORDINALITY AS staff(person,idx) WHERE idx>7),
     'Reopened appointments must contain every prior and newly placed employee';
  END LOOP;
  BEGIN
   PERFORM public.static_weekly_read_regular_week_appointments(m,fixture_id(3),(receipt->>'effectiveStart')::date);
   RAISE EXCEPTION 'Replaced publication must not supply current appointments';
  EXCEPTION WHEN SQLSTATE '40001' THEN NULL; END;
  ASSERT public.static_weekly_read_regular_week_outcome(m,k,fixture_id(200),'fixture-200','full_access')->'receipt'=receipt;
  RESET ROLE;
  FOR f IN SELECT value FROM jsonb_array_elements(p->'frames') LOOP
   FOR i IN 0..6 LOOP
    ASSERT public.static_weekly_v8_read_lunch_document((f->>'frameStart')::date+i)->>'document_identity'=f#>>'{lunchDocument,document_identity}';
   END LOOP;
  END LOOP;
  ASSERT (SELECT empty_delivery_dates FROM custodial_coverall.regular_week_confirmations WHERE publication_id=(p->>'publicationId')::uuid)
   =ARRAY(SELECT dt::date FROM generate_series((receipt->>'effectiveStart')::timestamp,(receipt->>'publishedThrough')::timestamp,interval '1 day') dt
     JOIN jsonb_array_elements(b#>'{request,plan,days}') dy ON (dy->>'weekday')::int=extract(dow FROM dt)::int WHERE dy->'shifts'='[]'::jsonb ORDER BY 1);
  ASSERT NOT EXISTS(SELECT FROM public.weekly_schedule_occurrences WHERE assignment_id IS NULL);
  ASSERT NOT EXISTS(
    WITH actual AS (
     SELECT (z->>'occurrence_id')::uuid occurrence_id,t.employee_id,t.service_date
      FROM custodial_coverall.manual_application_intents t CROSS JOIN LATERAL jsonb_array_elements(t.view_json->'raw_items') z
      WHERE t.publication_id=(p->>'publicationId')::uuid
    ), expected AS (
     SELECT occurrence_id,owner_person_id_snapshot employee_id,service_date FROM public.weekly_schedule_occurrences
      WHERE publication_id=(p->>'publicationId')::uuid AND state='created'
    ) (SELECT * FROM expected EXCEPT ALL SELECT * FROM actual)
     UNION ALL (SELECT * FROM actual EXCEPT ALL SELECT * FROM expected));
  ASSERT (SELECT count(*) FROM custodial_coverall.regular_hire_placements)=jsonb_array_length(b->'people')-7;
 END $test$;
 RESET ROLE;
 SET CONSTRAINTS ALL IMMEDIATE;
 SELECT 'PASS public wrapper, placement, last staffed day rollback, retry and 14 reopens',count(*), count(*) FILTER(WHERE state='open'),
  (SELECT count(*) FROM custodial_coverall.manual_application_intents WHERE publication_id<>fixture_id(3)),(SELECT count(*) FROM custodial_coverall.regular_hire_placements)
  FROM public.weekly_schedule_occurrences;
 ROLLBACK;""")

def scheduling_fixture(sql):
 # Bind the reviewed fixture to a named scheduling manager. A different synthetic
 # manager holds general administration. Keep the reviewed manager UUID intact.
 owner="UPDATE ops_manager_managers SET system_key='eric_custodial_manager' WHERE manager_id=fixture_id(1);"
 assert sql.count(owner)==1 and sql.count("'fixture-200','full_access'")==4
 sql=sql.replace(owner,owner.replace('fixture_id(1)','fixture_id(2)')).replace("'fixture-200','full_access'","'fixture-200','read_only'")
 receipt="  ASSERT receipt->>'publicationId'=p->>'publicationId';"
 assert sql.count(receipt)==1
 return sql.replace(receipt,receipt+"""
  ASSERT receipt->>'managerId'=m::text;
  BEGIN
   PERFORM public.custodial_action_actor_v1(m,fixture_id(200),'fixture-200','read_only','write');
   RAISE EXCEPTION 'Scheduler unexpectedly gained administrative access';
  EXCEPTION WHEN insufficient_privilege THEN NULL;END;
  BEGIN
   PERFORM public.static_weekly_read_regular_week_outcome(m,k,fixture_id(201),'fixture-201','read_only');
   RAISE EXCEPTION 'Receipt available outside the original device';
  EXCEPTION WHEN insufficient_privilege THEN NULL;END;""")

if __name__=='__main__':
 if sys.argv[1:]==['--repeat-permissions'] and __debug__:
  import runpy
  suite=runpy.run_path('scripts/regular_week_repeat_fixture.py')
  sql='\n'.join([capture(predecessor),suite['definitions'](block),candidate('regular-week-manager-repeat'),suite['test']])
  marker='PASS original week scheduling permission'
 else:
  marker='PASS public wrapper'
  scheduling=len(sys.argv)==4 and sys.argv[3]=='--scheduling-manager'
  if (len(sys.argv)!=3 and not scheduling) or not __debug__: raise SystemExit('Use python3 with the matching generated JS case and prior paths')
  pr=capture(predecessor)
  sql='\n'.join([pr,candidate('regular-manager-hires'),
   candidate('regular-week-publication'),candidate('regular-week-appointments'),candidate('regular-week-native-authority'),
   capture(installed_fragments),candidate('regular-week-lunch'),
   candidate('regular-week-lunch-readers'),candidate('regular-week-native-writer'),guard_checks(),
   candidate('regular-week-manager-publication'),
   scheduling_fixture(capture(test)) if scheduling else capture(test)])
 result=run(['docker','run','--rm','--pull','never','--network','none','--user','postgres','--read-only',
  '--tmpfs','/tmp:rw,nosuid,nodev,mode=1777,size=384m','--cap-drop','ALL','--security-opt','no-new-privileges',
  '--cpus=1','-i','--entrypoint','/bin/bash',
  'sha256:28f0e16a019e648089fc1a6d333549a55548f6019c15ae4bd7cd58b989027518','-ceu',
  '''cat > /tmp/unit.sql
mkdir /tmp/db /tmp/socket
initdb -D /tmp/db -A trust -E UTF8 --no-locale >/dev/null
pg_ctl -D /tmp/db -l /tmp/run.log -o "-c jit=off -c listen_addresses= -c unix_socket_directories=/tmp/socket -c statement_timeout=60000" -w start >/dev/null
psql -X -Atq -v ON_ERROR_STOP=1 -h /tmp/socket -d postgres -f /tmp/unit.sql
pg_ctl -D /tmp/db -m fast -w stop >/dev/null'''],input=sql,capture_output=True,text=True)
 if result.returncode:
  print(next((line[:165] for line in result.stderr.splitlines() if 'ERROR:' in line),'Synthetic PG test failed'),file=sys.stderr)
  raise SystemExit(1)
 if marker not in result.stdout: raise SystemExit('Missing final native publication proof')
 print(result.stdout.strip())
 for line in result.stderr.splitlines():
  if 'Native publication elapsed' in line: print(line)
