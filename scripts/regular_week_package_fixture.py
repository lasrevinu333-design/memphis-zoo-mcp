"""Combined Manager SQL checks in verify-original-week-calendar's disposable PG17 fixture.
Only synthetic predecessors. No live database or archive, and no production ledger writes.
"""
import json
from pathlib import Path
import subprocess
from regular_week_absence_fixture import predecessor_ddl
from regular_week_stage_fixture import part,stage_defs
from regular_week_confirmation_fixture import confirmation_defs
from regular_week_coverall_fixture import coverall_defs
from regular_week_repeat_fixture import definitions as repeat_defs


def manual_sources(lib):
    block,candidate=lib['block'],lib['candidate']
    accepted=candidate('accepted-seven-on-call-lunch')
    repeat,=[item for item in json.loads(accepted.split('$target_defs$')[1]) if item['identity']=='public.static_weekly_manual_repeat_components(uuid,date)']
    repeat_definition=repeat['definition']+';\n'

    def excerpt(file,a,b):
     return '\n'.join(Path(file).read_text().splitlines()[a-1:b])+'\n'
    manual='proposals/approved-manual-native-period.sql'
    rec='proposals/approved-manual-recurring-period.sql'
    pr='20261031125902'
    shared_manual='\n'.join([block(pr,6401,6505),block('202610031400',242,266),
     excerpt('proposals/approved-manual-lunch-admission-proof.sql',130,148),excerpt(manual,111,197),accepted.split('$audit74_fixed_lunch$')[1]+";\n"+"""DO $check$ BEGIN
     ASSERT public.static_weekly_digest_text(pg_get_functiondef('public.static_weekly_v8_assert_lunch_document(uuid,jsonb)'::regprocedure))='6cc9a3a32bcc1456402341e99c413320d5b414f5097c34b60265ab2e48190023';
    END $check$;""",excerpt(rec,182,210)])
    return repeat_definition,shared_manual


def package_setup(lib,extra):
    block=lib['block']
    repeat_definition,shared_manual=manual_sources(lib)
    calendar_readers='\n'.join([block('20261004140657',9,29),block('20261004140657',174,189),
        block('20261030155202',38,47),block('20260926220510',8,20)])
    manual_inputs='\n'.join([repeat_definition,block('202608102200',92,103),shared_manual])
    base=predecessors(lib,extra,calendar_readers,manual_inputs)
    roster,package=exercise_package(lib)
    return roster+'\n'+base+'\n'+package+lib['guard_checks'](True)+'\n'


def predecessors(lib,extra,calendar_readers,manual):
    """Reuse each existing isolated test's earlier definitions once, before the 20 units."""
    capture,block,candidate=(lib[k] for k in ('capture','block','candidate'))
    def without_proposal(text,name):
        marker=candidate(name)
        assert text.endswith(marker) and text.count(marker)==1
        return text.removesuffix(marker)
    def omit(text,definition):
        assert text.count(definition)==1
        return text.replace(definition,'')
    # The absence helper normally runs after issuing a week. Here load only
    # its earlier definitions. Its roster and approval checks run separately.
    absence=predecessor_ddl()
    staging=without_proposal(stage_defs(),'regular-week-absence-pair')
    cover=without_proposal(coverall_defs(combined=True),'regular-week-coverall')
    repeats=omit(repeat_defs(block),block('202608102000',330,339))
    repeats=omit(repeats,block('202608102200',73,81))
    return '\n'.join([capture(lib['predecessor']),capture(lib['installed_fragments']),extra,
        calendar_readers,absence,staging,part('20260925054802',164,203),confirmation_defs(),
        repeats,cover,manual,
        # Step 19 verifies the exact function definition and preserves its grants.
        candidate('native-manual-current-roster').split('$definition$')[1]+';',
        'REVOKE ALL ON FUNCTION public.static_weekly_v6_read_roster_dated_base(date) FROM public;',
        'ALTER TABLE custodial_coverall.activation_receipts ADD COLUMN receipt_json jsonb NOT NULL;'])


def check_manager_routines(after):
    # Compare real PostgreSQL definitions with the same inventory used by
    # the isolated reader. Preserve the original setting between units.
    inventory=json.loads(Path('scripts/schedule-manager-functions.json').read_text())
    expected={k:v['after' if after else 'before'] for k,v in inventory['replaced'].items()}
    if after:
        expected.update(inventory['added'])
    assert len(expected)==(70 if after else 22)
    payload=json.dumps(expected,sort_keys=True).replace("'","''")
    return f"""SET LOCAL search_path=pg_catalog,public,extensions;
    SELECT pg_temp.require_week_check(NOT EXISTS(
      SELECT e.key FROM jsonb_each_text('{payload}'::jsonb) e
      LEFT JOIN pg_namespace n ON n.nspname=split_part(e.key,'.',1)
      LEFT JOIN pg_proc p ON p.pronamespace=n.oid AND p.proname=split_part(e.key,'.',2)
      GROUP BY e.key,e.value
      HAVING count(p.oid)<>1 OR bool_and(
        encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')=e.value
      ) IS NOT TRUE));
    SELECT set_config('search_path',:'baseline_search_path',true);"""


def exercise_package(lib):
    candidate=lib['candidate']
    # The serializer only ever reads the in-tree package. Capture its private
    # SQL on a pipe, never as arguments, a shared file or terminal output.
    source="""import {prepareRegularWeekPlan,readRegularWeekPlan} from './scripts/regular-week-plan.mjs';
    const bytes=prepareRegularWeekPlan();
    readRegularWeekPlan(bytes);
    process.stdout.write(bytes);"""
    packet=json.loads(subprocess.check_output(
        ['unshare','-Urn','--','node','--input-type=module','-'],input=source.encode(),timeout=45))
    assert packet['executionAuthorized'] is False and packet['production_mutation_authorized'] is False
    assert packet['source_ledger_count']==462 and packet['expected_target_ledger_count']==482
    assert len(packet['pending'])==20 and len(packet['excluded'])==2
    # Run a small reader comparison before creating the combined fixture.
    # Both tests consume the identical, verified transaction bodies.
    unit,personal=packet['pending'][-2:]
    assert personal['source']=='proposals/regular-week-employee-day.review.sql'
    assert unit['source']=='proposals/regular-week-roster.review.sql'
    roster=Path('scripts/fixtures/regular-week-roster.sql').read_text()
    assert roster.count('-- SCHEDULER_READER')==roster.count('-- MANAGER_READER')==1
    roster=roster.replace('-- SCHEDULER_READER',candidate('native-manual-current-roster').split('$definition$')[1]+';')
    roster=roster.replace('-- MANAGER_READER',unit['body'])
    # Reuse the exact Scheduler employee function from the combined fixture.
    earlier=lib['capture'](lib['lunch_schema'])
    prefix='create or replace function public.static_weekly_v5_read_employee_day_single_location_base('
    assert earlier.count(prefix)==1
    start=earlier.index(prefix)
    end=earlier.index('$function$;',start)+len('$function$;')
    employee=Path('scripts/fixtures/regular-week-employee-day.sql').read_text()
    assert employee.count('-- EMPLOYEE_READER')==employee.count('-- PERSONAL_READER')==1
    assert roster.count('-- PERSON_TEST')==1
    employee=employee.replace('-- EMPLOYEE_READER',earlier[start:end])
    roster=roster.replace('-- PERSON_TEST',employee.replace('-- PERSONAL_READER',personal['body']))
    assert roster.rstrip().endswith('rollback;')
    # Capture stable object identities and definitions, including grants.
    checks=[r"""
CREATE FUNCTION pg_temp.require_week_check(ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Manager package expectation failed'; END IF; END $$;
SELECT pg_temp.require_week_check(current_setting('server_version_num')::int / 10000=17);
CREATE TEMP VIEW week_objects AS
 SELECT 'relation' AS kind,c.oid,to_jsonb(c) - ARRAY['relpages','reltuples','relallvisible'] AS definition
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('public','custodial_coverall')
 UNION ALL
 SELECT 'column:'||a.attnum::text,a.attrelid,to_jsonb(a)
 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname IN('public','custodial_coverall')
 UNION ALL
 SELECT 'constraint',k.oid,to_jsonb(k) FROM pg_constraint k JOIN pg_namespace n ON n.oid=k.connamespace
 WHERE n.nspname IN('public','custodial_coverall')
 UNION ALL
 SELECT 'function',f.oid,to_jsonb(f) FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace
 WHERE n.nspname IN('public','custodial_coverall')
 UNION ALL
 SELECT 'trigger',t.oid,to_jsonb(t) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
 JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('public','custodial_coverall');
CREATE TEMP TABLE before_week AS TABLE week_objects;
CREATE TEMP TABLE applied_units(step integer PRIMARY KEY,source_sha256 text NOT NULL);
SET plpgsql.check_asserts=on;
SET lock_timeout='11s';
SET search_path=public, pg_catalog;
""",packet['transaction']['captureSettings']+r' \gset baseline_']
    baseline="SELECT pg_temp.require_week_check("+' AND '.join(
        "current_setting('"+k+"')=:'baseline_"+k+"'" for k in ['lock_timeout','statement_timeout','search_path'])+');'
    body=['BEGIN ISOLATION LEVEL SERIALIZABLE;',
          r"SELECT pg_current_xact_id()::text AS package_xid, current_user AS package_role \gset",
          check_manager_routines(False)]
    restored=0
    for unit in packet['pending']:
        body.extend([baseline,unit['body']])
        for item in unit['restore']:
            key=item['key']
            assert key in ('lock_timeout','statement_timeout','search_path')
            body.extend(['PREPARE restore_setting(text) AS '+item['sql']+';',
                         "EXECUTE restore_setting(:'baseline_"+key+"');",'DEALLOCATE restore_setting;'])
            restored+=1
        body.extend([baseline,
            "SELECT pg_temp.require_week_check(pg_current_xact_id()::text=:'package_xid' AND current_user=:'package_role' AND current_user=session_user);",
            f"INSERT INTO applied_units VALUES ({unit['step']},'{unit['sha256']}');"])
    assert restored==54
    body.extend([check_manager_routines(True),baseline])
    body.append('SELECT pg_temp.require_week_check((SELECT count(*) FROM applied_units)=20);')
    # Verify the altered bindings relation as well as all six new tables.
    relations=packet['preservation']['tables']
    assert len(relations)==7 and relations[-1]['table_name']=='manual_application_bindings'
    for table in relations:
        relation=table['schema_name']+'.'+table['table_name']
        cols=','.join(c['name']+':'+c['data_type'] for c in table['columns'])
        keys=','.join(table['primary_key'])
        body.append(f"""SELECT pg_temp.require_week_check(
           (SELECT string_agg(attname||':'||format_type(atttypid,atttypmod),',' ORDER BY attnum) FROM pg_attribute
            WHERE attrelid='{relation}'::regclass AND attnum>0 AND NOT attisdropped AND attidentity='' AND attgenerated='')='{cols}'
           AND (SELECT string_agg(attname,',' ORDER BY k.ord) FROM pg_index i
             CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(n,ord)
             JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.n
             WHERE i.indrelid='{relation}'::regclass AND i.indisprimary)='{keys}');""")
    checks.extend(body)
    checks.extend(['ROLLBACK;',baseline,"""SELECT pg_temp.require_week_check(
      NOT EXISTS(TABLE applied_units) AND NOT EXISTS(
        (TABLE before_week EXCEPT ALL TABLE week_objects) UNION ALL
        (TABLE week_objects EXCEPT ALL TABLE before_week)));
    SELECT 'PASS package rollback, 20 units, 54 setting restorations and 7 table definitions';"""])
    checks.extend(body)
    checks.extend(['COMMIT;',baseline,'RESET search_path;','RESET lock_timeout;'])
    return roster,'\n'.join(checks)+'\n'


def staffing_helper():
    # The integrated compiler now reads the staffing tables. A synthetic GUC
    # would no longer exercise that decision.
    fixture=Path('scripts/fixtures/regular-week-absence-basis.sql').read_text()
    return fixture[fixture.index('CREATE FUNCTION pg_temp.stage_fixture'):fixture.index('DO $test$')]
