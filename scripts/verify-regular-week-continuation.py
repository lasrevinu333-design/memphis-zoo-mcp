#!/usr/bin/env python3
"""Isolated successor test. Run from the candidate database root with matching
untracked case-8.json, prior-8.json and continuation-8.json positional paths.
Optionally include a Scheduler checkout as a fourth argument for case 7, 8 or 9.
Append --calendar to issue the third week from the approved calendar.
Add --full-package to verify the 20 changes together.
With --calendar --full-package and no Scheduler path, append --backup-rows
to compare the committed synthetic schedule records and their text encoding.
Append --series after --backup-rows to check five weeks and three snapshots.
Tests use only the cached PG17.6 image, no network or host data mounts.
"""
from pathlib import Path
import json,sys,runpy,subprocess
series_check=sys.argv[-1]=='--series'
if series_check:
 sys.argv.pop()
 if sys.argv[-1]!='--backup-rows':raise SystemExit('--series requires --calendar --full-package --backup-rows')
backup_rows=sys.argv[-1]=='--backup-rows'
if backup_rows:sys.argv.pop()
combined=sys.argv[-1]=='--full-package'
if combined:sys.argv.pop()
automatic=sys.argv[-1]=='--calendar'
if automatic:sys.argv.pop()
if len(sys.argv) not in (4,5) or not __debug__: raise SystemExit('Use python3 plus case, prior and continuation fixture paths')
lib=runpy.run_path('scripts/verify-regular-week-native.py')
capture,block,candidate=(lib[k] for k in ('capture','block','candidate'))
frame=json.loads(Path(sys.argv[3]).read_text())
if '$' in json.dumps(frame) or chr(92) in json.dumps(frame,ensure_ascii=False): raise ValueError('Generated JS fixtures only')
initial=capture(lib['test'])
# The native driver already covers rollback and replay. Here one successful
# original publication must survive into a different transaction and actor.
initial=initial[:initial.index("  PERFORM set_config('test.late'")]+initial[initial.index("  started:=clock_timestamp();"):]
initial=initial.replace("ROLLBACK;","COMMIT;").replace("PASS public wrapper, placement, last staffed day rollback, retry and 14 reopens","PASS original public issuance and 14 reopens")
extra=block('202610311259',20,40)+'\n'+block('202610311259',151,171)+'\n'+block('20260926194644',8,17)+'\n'+block('20260926194644',67,75)
test="""BEGIN;
INSERT INTO ops_manager_trusted_devices(credential_id,manager_id,device_id,device_label,token_hash,expires_at)
 SELECT fixture_id(i),fixture_id(2),'fixture-'||i,'Synthetic','Synthetic',now()+interval '1 day' FROM generate_series(210,211)i;
-- Use only the two fixture identities named in the pinned DDL constraint.
INSERT INTO custodial_employment.admissions(employee_id,employment_revision,request_id,manager_id,authority_revision,effective_from,command)
 SELECT e.id,1,gen_random_uuid(),fixture_id(1),41,sch_service_date(),jsonb_build_object('requestId',gen_random_uuid(),
 'fact',jsonb_build_object('state','ACTIVE_FOR_APPROVED_SCHEDULE','approvedLunch',NULL,'firstServiceDate',NULL))
 FROM public.employees e JOIN pg_constraint c ON c.conrelid='custodial_employment.admissions'::regclass
  AND c.contype='c' AND position(e.id::text in pg_get_constraintdef(c.oid))>0;
CREATE FUNCTION fixture_continuation() RETURNS jsonb LANGUAGE sql AS $$SELECT $json$"""+json.dumps(frame,separators=(',',':'))+"""$json$::jsonb$$;
DO $test$
DECLARE f jsonb:=fixture_continuation();ref jsonb;basis jsonb;r jsonb;k text:='regular-week-next-'||repeat('a',64);
 m uuid:=fixture_id(2);cred uuid:=fixture_id(210);pub uuid:=(f#>>'{envelope,authority,compilerInput,version,publicationId}')::uuid;
 dev text:='fixture-210';access_level text:='read_only';started timestamptz;changed jsonb;at_date date;
BEGIN
 SET ROLE static_weekly_control_plane;
 ASSERT public.static_weekly_read_regular_week_continuation_outcome(m,k,cred,dev,access_level) IS NULL;
 basis:=public.static_weekly_read_regular_week_continuation(m,pub,cred,dev,access_level);
 ref:=basis->'reference';
 ASSERT basis->'source'=f#>'{envelope,authority,compilerInput}' AND basis->'body'=test_case() AND ref->'frameStart'=f->'frameStart';
 BEGIN
  RESET ROLE;
  UPDATE public.static_weekly_recurring_generation SET generation=generation+1;
  SET ROLE static_weekly_control_plane;
  PERFORM public.static_weekly_continue_regular_week(m,k,ref,cred,dev,access_level,f);
  RAISE EXCEPTION 'Changed generation accepted';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 BEGIN
  RESET ROLE;
  INSERT INTO custodial_employment.admissions(employee_id,employment_revision,request_id,manager_id,authority_revision,effective_from,command)
   SELECT employee_id,2,gen_random_uuid(),manager_id,authority_revision,(ref->>'frameStart')::date,
     jsonb_set(command,'{fact,state}','"PRE_START"') FROM custodial_employment.admissions;
  SET ROLE static_weekly_control_plane;
  PERFORM public.static_weekly_read_regular_week_continuation(m,pub,cred,dev,access_level);
  RAISE EXCEPTION 'Pre-start assignment accepted';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 BEGIN
  PERFORM public.static_weekly_continue_regular_week(m,k,jsonb_set(ref,'{frameStart}',to_jsonb((ref->>'frameStart')::date+7)),cred,dev,access_level,f);
  RAISE EXCEPTION 'Skipped earliest open date';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL;END;
 BEGIN
  IF to_regclass('public.weekly_schedule_exception_commands') IS NULL THEN
   PERFORM set_config('test.exceptions','[{"serviceDate":"2027-01-20"}]',true);
  ELSE
   -- The integrated case uses the real exception reader. Insert a fixture
   -- fact inside this rejected subtransaction only.
   RESET ROLE;
   INSERT INTO public.weekly_schedule_exception_commands(authority_revision,exception_type,service_date,
     base_version_id,publication_id,expected_revision,idempotency_key,actor_manager_id,actor_manager_name_snapshot,
     reason,payload_json,payload_digest)
   SELECT authority_revision,'manager_correction',(ref->>'frameStart')::date,version_id,publication_id,expected_revision,
     'test-block',m,'Synthetic Manager','Continuation must refuse a dated fact','{}',public.static_weekly_digest_jsonb('{}')
    FROM public.weekly_schedule_publications WHERE publication_id=pub;
   ASSERT public.static_weekly_compiler_exception_set(pub,(ref->>'frameStart')::date)<>'[]'::jsonb;
   SET ROLE static_weekly_control_plane;
  END IF;
  PERFORM public.static_weekly_continue_regular_week(m,k,ref,cred,dev,access_level,f);
  RAISE EXCEPTION 'Dated exception ignored';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;END;
 BEGIN
  changed:=jsonb_set(f,'{envelope,assignments,0,owner_person_id}',to_jsonb(gen_random_uuid()));
  PERFORM public.static_weekly_continue_regular_week(m,k,ref,cred,dev,access_level,changed);
  RAISE EXCEPTION 'Owner changed via continuation';
 EXCEPTION WHEN SQLSTATE '23514' THEN NULL;END;
 BEGIN
  PERFORM set_config('test.late',(SELECT max(v->>'serviceDate') FROM jsonb_array_elements(f#>'{envelope,authority,projectionAvailability}') v),true);
  PERFORM public.static_weekly_continue_regular_week(m,k,ref,cred,dev,access_level,f);
  RAISE EXCEPTION 'Interrupted continuation persisted';
 EXCEPTION WHEN SQLSTATE 'P0100' THEN NULL;END;
 RESET ROLE;
 ASSERT NOT EXISTS(SELECT FROM custodial_coverall.regular_week_continuations);
 ASSERT NOT EXISTS(SELECT FROM custodial_coverall.regular_week_native_frames WHERE continuation_key IS NOT NULL);
 ASSERT (SELECT current_revision FROM public.static_weekly_schedule_control WHERE singleton)=(ref->>'authorityRevision')::bigint;
 SET ROLE static_weekly_control_plane;
 started:=clock_timestamp();
 r:=public.static_weekly_continue_regular_week(m,k,ref,cred,dev,access_level,f);
 RAISE NOTICE 'Continuation elapsed milliseconds %',round(extract(epoch FROM clock_timestamp()-started)*1000);
 ASSERT r->>'status'='PERSISTED_CURRENT' AND r->'lunchDocumentIdentity'=f#>'{lunchDocument,document_identity}';
 ASSERT (r->>'authorityRevision')::bigint=(ref->>'authorityRevision')::bigint+1 AND r->'publishedThrough'=f->'frameEnd';
 ASSERT r=public.static_weekly_continue_regular_week(m,k,ref,cred,dev,access_level,f);
 BEGIN
  PERFORM public.static_weekly_continue_regular_week(m,k,ref,cred,dev,access_level,f-'lunchDocument');
  RAISE EXCEPTION 'Changed replay accepted';
 EXCEPTION WHEN SQLSTATE '23505' THEN NULL;END;
 BEGIN
  PERFORM public.static_weekly_read_regular_week_continuation_outcome(m,k,fixture_id(211),'fixture-211',access_level);
  RAISE EXCEPTION 'Changed credential accepted';
 EXCEPTION WHEN SQLSTATE '42501' THEN NULL;END;
 RESET ROLE;
 ASSERT EXISTS(SELECT FROM custodial_coverall.regular_week_continuations h JOIN custodial_coverall.regular_week_native_frames n USING(publication_id,frame_start)
   JOIN custodial_coverall.regular_week_native_admissions a USING(publication_id)
   WHERE h.manager_id=m AND h.operation_id=(r->>'operationId')::uuid AND n.continuation_xid<>a.owner_xid AND n.continuation_manager_id<>a.manager_id);
END $test$;
COMMIT;
BEGIN;
DO $test$
DECLARE f jsonb:=fixture_continuation();r jsonb;k text:='regular-week-next-'||repeat('a',64);
 m uuid:=fixture_id(2);cred uuid:=fixture_id(210);pub uuid:=(f#>>'{envelope,authority,compilerInput,version,publicationId}')::uuid;
 dev text:='fixture-210';access_level text:='read_only';at_date date;next_basis jsonb;
BEGIN
 SET ROLE static_weekly_control_plane;
 r:=public.static_weekly_read_regular_week_continuation_outcome(m,k,cred,dev,access_level)->'receipt';
 next_basis:=public.static_weekly_read_regular_week_continuation(m,pub,cred,dev,access_level);
 ASSERT next_basis#>>'{reference,previousPublishedThrough}'=f->>'frameEnd'
  AND (next_basis#>>'{reference,frameStart}')::date=(f->>'frameEnd')::date+1;
 RESET ROLE;
 FOR i IN 0..6 LOOP
  at_date:=(f->>'frameStart')::date+i;
  ASSERT public.static_weekly_v8_read_lunch_document(at_date)->'document_identity'=r->'lunchDocumentIdentity';
  PERFORM custodial_coverall.reconcile_manual_application_date(at_date);
 END LOOP;
 ASSERT (SELECT count(*) FROM public.weekly_schedule_occurrences WHERE projection_id=(r->>'projectionId')::uuid)=jsonb_array_length(f#>'{envelope,assignments}');
 -- Later operational changes can prevent a fresh continuation but cannot
 -- erase or recalculate the original immutable command receipt.
 -- Keep this deliberately stale week separate from the Manager readback.
 BEGIN
  IF to_regclass('public.weekly_schedule_exception_commands') IS NULL THEN
   PERFORM set_config('test.exceptions','[{"kind":"new-dated-change"}]',true);
  ELSE
   INSERT INTO public.weekly_schedule_exception_commands(authority_revision,exception_type,service_date,
     base_version_id,publication_id,expected_revision,idempotency_key,actor_manager_id,actor_manager_name_snapshot,
     reason,payload_json,payload_digest)
   SELECT authority_revision,'manager_correction',(f->>'frameStart')::date,version_id,publication_id,expected_revision,
     'test-after-change',m,'Synthetic Manager','Preserve the original receipt','{}',public.static_weekly_digest_jsonb('{}')
    FROM public.weekly_schedule_publications WHERE publication_id=pub;
   ASSERT public.static_weekly_compiler_exception_set(pub,(f->>'frameStart')::date)<>'[]'::jsonb;
  END IF;
  SET ROLE static_weekly_control_plane;
  ASSERT public.static_weekly_read_regular_week_continuation_outcome(m,k,cred,dev,access_level)->'receipt'=r;
  RESET ROLE;
  IF to_regclass('public.weekly_schedule_exception_commands') IS NOT NULL THEN
   FOR i IN 0..6 LOOP
    ASSERT public.static_weekly_v8_read_lunch_document((f->>'frameStart')::date+i)->>'persistence_status'='UNAVAILABLE';
   END LOOP;
  END IF;
  RAISE EXCEPTION 'Discard only the synthetic correction' USING ERRCODE='ZWC01';
 EXCEPTION WHEN SQLSTATE 'ZWC01' THEN NULL;
 END;
 FOR i IN 0..6 LOOP
  ASSERT public.static_weekly_v8_read_lunch_document((f->>'frameStart')::date+i)->'document_identity'=r->'lunchDocumentIdentity';
 END LOOP;
 ASSERT NOT EXISTS(
  WITH actual AS (
   SELECT (z->>'occurrence_id')::uuid occurrence_id,t.employee_id,t.service_date
     FROM custodial_coverall.manual_application_intents t CROSS JOIN LATERAL jsonb_array_elements(t.view_json->'raw_items') z
     WHERE t.projection_id=(r->>'projectionId')::uuid
  ), expected AS (
   SELECT occurrence_id,owner_person_id_snapshot employee_id,service_date FROM public.weekly_schedule_occurrences
     WHERE projection_id=(r->>'projectionId')::uuid AND state='created'
  ) (SELECT * FROM expected EXCEPT ALL SELECT * FROM actual)
    UNION ALL (SELECT * FROM actual EXCEPT ALL SELECT * FROM expected));
END $test$;

SELECT 'MGR:'::text||jsonb_build_object('source',s.canonical_source,'body',a.body,'projection',jsonb_build_object(
 'projection_id',q.projection_id,'compiler_version',q.compiler_version,'publication_id',q.publication_id,
 'version_id',q.version_id,'week_start',q.week_start,'week_end',q.week_end,'replay_digest',q.replay_digest,
 'assignments',q.projection_envelope->'assignments'),
 'lunch',(SELECT jsonb_agg(public.static_weekly_v8_read_lunch_document(q.week_start+i) ORDER BY i)
   FROM generate_series(0,6) g(i)))::text
FROM public.weekly_schedule_compiled_projections q JOIN custodial_coverall.regular_week_native_admissions a ON a.publication_id=q.publication_id
JOIN public.static_weekly_authority_source_documents s ON s.source_id=a.source_id
ORDER BY q.week_start;
SELECT 'PASS continuation',count(*),count(*) FILTER(WHERE state='open'),
 (SELECT count(*) FROM custodial_coverall.manual_application_intents t JOIN custodial_coverall.regular_week_continuations c USING(projection_id))
 FROM public.weekly_schedule_occurrences o JOIN custodial_coverall.regular_week_continuations c USING(projection_id);
ROLLBACK;"""
calendar=runpy.run_path('scripts/regular_week_calendar_fixture.py')
people=len(json.loads(Path(sys.argv[1]).read_text())['body']['people'])
original=calendar['original'](initial) if people==7 else ''
if automatic:
 test=runpy.run_path('scripts/regular_week_issuance_fixture.py')['exercise'](test,calendar['admissions'])
if combined:
 from regular_week_package_fixture import package_setup
 setup=package_setup(lib,extra)
else:
 definitions='\n'.join([capture(lib['predecessor']),candidate('regular-manager-hires'),
  candidate('regular-week-publication'),candidate('regular-week-appointments'),candidate('regular-week-native-authority'),capture(lib['installed_fragments']),
  candidate('regular-week-lunch'),candidate('regular-week-lunch-readers'),candidate('regular-week-native-writer'),
  extra,candidate('regular-week-continuation'),candidate('regular-week-manager-publication'),lib['guard_checks'](True)])
 setup='\n'.join([definitions,block('20261004140657',9,29),block('20261004140657',174,189),
  block('20261030155202',38,47),candidate('regular-week-calendar'),
  block('20260926220510',8,20),candidate('regular-week-issuance')])
steps=[setup,original,initial,calendar['before'],test,calendar['after']]
if backup_rows:
 if not (combined and automatic and len(sys.argv)==4 and people in (7,8,9) and Path(sys.argv[1]).name==f'case-{people}.json'):
  raise SystemExit('Use --calendar --full-package --backup-rows with a synthetic case 7, 8 or 9')
 row_tool=['unshare','-Urn','--','node','scripts/fixtures/backup-text/regular-week-rows.mjs']
 snapshot=subprocess.check_output([*row_tool,'--projection'],text=True,timeout=45)
 if series_check:steps.insert(3,snapshot)
 steps.append(snapshot)
check_absence=people==8 or len(sys.argv)==5
if len(sys.argv)==5:
 if people not in (7,8,9) or Path(sys.argv[1]).name!=f'case-{people}.json':raise SystemExit('Use synthetic case 7, 8 or 9 for the staffing check')
 print('Testing synthetic edited week with',people,'employees')
if check_absence:
 from regular_week_absence_fixture import suffix
 steps.append(suffix(combined=combined))
if series_check:
 from regular_week_series_fixture import series
 steps.extend([series(frame,sys.argv[1],test),snapshot])
sql='\n'.join(steps)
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
if len(sys.argv)==5:
 from regular_week_stage_fixture import verify_stage
 result,pairs=verify_stage(image,sql,Path(sys.argv[4]).resolve(),combined=combined)
else:result=subprocess.run(image,input=sql,capture_output=True,text=True,timeout=240 if series_check else 120)
if result.returncode:
 print(next((line[:165] for line in result.stderr.splitlines() if 'ERROR:' in line),'Synthetic PG test failed'),file=sys.stderr)
 raise SystemExit(1)
if backup_rows:
 rows='\n'.join(line[4:] for line in result.stdout.splitlines() if line.startswith('RWB:'))
 check=subprocess.run([*row_tool,'--series' if series_check else '--check',str(people)],input=rows,capture_output=True,text=True,timeout=45)
 if check.returncode or not check.stdout.startswith(f'PASS {people} employees, 7 tables, 83 columns, '):
  where=next((l.rsplit('/',1)[-1][:70] for l in check.stderr.splitlines() if 'regular-week-rows.mjs:' in l),'missing evidence')
  raise SystemExit('Synthetic backup row comparison failed at '+where)
 print(check.stdout.strip())
 if series_check:
  if 'PASS three original calendar receipts' not in result.stdout:raise SystemExit('Missing receipt checks')
  reread=subprocess.run(['unshare','-Urn','--','node','scripts/regular-week-manager-roundtrip.mjs','--series'],
   input='\n'.join(l for l in result.stdout.splitlines() if l.startswith('RW5:')),capture_output=True,text=True,timeout=60)
  if reread.returncode or not reread.stdout.startswith('PASS Manager readback {"weeks":5,'):
   raise SystemExit('Manager five-week readback differs')
  print(reread.stdout.strip())
if combined and 'PASS package rollback, 20 units, 54 setting restorations and 7 table definitions' not in result.stdout:
 raise SystemExit('Missing combined package check')
if automatic and ('PASS committed automatic week' not in result.stdout or 'PASS automatic calendar matches' not in result.stdout):
 raise SystemExit('Automatic calendar was not reopened')
if original and 'PASS original seven requires matching confirmation' not in result.stdout:
 raise SystemExit('Missing original seven confirmation check')
if 'PASS 14-day approved window' not in result.stdout or 'PASS independent calendar read' not in result.stdout:
 raise SystemExit('Missing published calendar evidence')
if 'PASS continuation' not in result.stdout: raise SystemExit('Missing final native publication proof')
if check_absence and ('PASS regular-week absence basis' not in result.stdout or 'PASS accepted operation' not in result.stdout):
 raise SystemExit('Missing original command and dated staffing checks')
if len(sys.argv)==5:
 from tempfile import TemporaryFile
 basis,=[line[6:] for line in result.stdout.splitlines() if line.startswith('BASIS:')]
 # Do not print the proposal. It includes the synthetic roster.
 with TemporaryFile() as out:
  check=subprocess.run(['unshare','-Urn','--','node','scripts/regular-week-absence-roundtrip.mjs',str(out.fileno())],
   cwd=Path(sys.argv[4]).resolve(),input=basis,pass_fds=(out.fileno(),),capture_output=True,text=True,timeout=75)
  if check.returncode or 'PASS SQL to isolated dated planner' not in check.stdout:raise SystemExit('Scheduler rejected the dated input')
  print(check.stdout.strip())
  out.seek(0)
  proposal=out.read()
 # Reuse both PostgreSQL results from the same command. Send them
 # through the Manager transaction, the isolated compiler and the actual
 # staging payload builder. The private pipe returns the actual database
 # receipt. Compare both unpacked weeks in a second isolated database.
 first,=[line[6:] for line in result.stdout.splitlines() if line.startswith('FIRST:')]
 if len(pairs)!=2 or pairs[1]!=json.loads(proposal):raise SystemExit('Manager and isolated worker payloads differ')
 fixture=runpy.run_path('scripts/regular_week_absence_fixture.py')
 pair=fixture['pair'](basis,proposal,combined=combined)
 # Also check the first frame on the same temporary cluster. Use separate
 # function names, with the comparison installed only once.
 pair+='\n'+fixture['compare_first'](first,json.dumps(pairs[0],separators=(',',':')).encode())
 compared=subprocess.run(image,input=(setup if combined else definitions)+'\n'+pair,capture_output=True,text=True,timeout=90)
 if compared.returncode or 'PASS PostgreSQL compared' not in compared.stdout or 'PASS both Manager weeks compared' not in compared.stdout:
  print(next((line[:165] for line in compared.stderr.splitlines() if 'ERROR:' in line),'Pair validation failed'),file=sys.stderr)
  raise SystemExit(1)
 print(next(line for line in compared.stdout.splitlines() if line.startswith('PASS PostgreSQL compared')))
 print('PASS both Manager weeks compared in PostgreSQL')
# Feed actual stored rows into the same Manager view without printing
# synthetic employee records. Only aggregate counters leave the check.
display=subprocess.run(['unshare','-Urn','--','node','scripts/regular-week-manager-roundtrip.mjs'],
 input=result.stdout,capture_output=True,text=True,timeout=40)
if display.returncode or 'PASS Manager readback' not in display.stdout:
 raise SystemExit('Manager readback did not match the stored assignments, lunches and gaps')
for line in result.stdout.splitlines():
 if line.startswith('PASS '): print(line)
print(display.stdout.strip())
for line in result.stderr.splitlines():
 if 'Continuation elapsed' in line: print(line)
