"""Synthetic inputs for verify-regular-week-continuation.py.
The user of this script controls the isolated test instance. No connections are made here.
"""
from pathlib import Path

here=Path('scripts/fixtures')
db=Path.cwd()
props=db/'proposals'
def lines(src,a,b):
    assert src.is_file()
    return '\n'.join(src.read_text().splitlines()[a-1:b])+'\n'
def migration(prefix,a,b):
    [source]=(db/'supabase/migrations').glob(prefix+'*.sql')
    return lines(source,a,b)

def predecessor_ddl():
    pending=props/'approved-static-pending-staffing.sql'
    manual=props/'approved-manual-native-period.sql'
    cover=props/'approved-manual-coverall-workflow.sql'
    setup='\n'.join([
        "BEGIN;",
        migration('20260925050718',52,111),migration('20260925054802',15,24),
        migration('20260810200000',201,217), migration('20260925054802',91,136),
        lines(manual,10,17),lines(pending,47,133),lines(manual,1429,1465),lines(pending,169,174),
        lines(manual,202,216),lines(cover,8,37),lines(cover,177,243),lines(cover,716,754),
        "COMMIT;",
        (props/'approved-manual-employment-native-read.sql').read_text()])
    for needle in ['END $context$;', 'END $pending_exception_reader$;', 'END $copy_readers$;',
                   'static_weekly_pending_summary(p_operation uuid', 'CREATE TABLE custodial_coverall.choices(']:
        if setup.count(needle)!=1: raise ValueError('Unexpected fixture predecessor '+needle)
    return setup

def suffix(*,combined=False):
    parts=["DO $fixture$ BEGIN IF to_regprocedure('public.fixture_continuation()') IS NULL OR to_regprocedure('public.test_case()') IS NULL THEN RAISE EXCEPTION 'Run after the synthetic continuation only';END IF;END $fixture$;"]
    if not combined:
        basis=(props/'regular-week-absence-basis.review.sql').read_text()
        if basis.count('CREATE FUNCTION public.static_weekly_read_regular_week_absence_basis(')!=1:
            raise ValueError('Unexpected absence basis definition')
        parts.extend([predecessor_ddl(),basis])
    parts.append((here/'regular-week-absence-basis.sql').read_text())
    return '\n'.join(parts)

def pair_inputs(basis,proposal,prefix):
    parts=[]
    for name,content in [('before_image',basis.encode()),('proposed_week',proposal)]:
        if len(content)>16777216:raise ValueError('Unexpected test case size')
        parts.append(f"CREATE FUNCTION pg_temp.{prefix}{name}() RETURNS jsonb LANGUAGE sql AS $$ SELECT convert_from(decode('{content.hex()}','hex'),'UTF8')::jsonb $$;")
    return parts

def compare_first(basis,proposal):
    parts=pair_inputs(basis,proposal,'first_')
    parts.append("SELECT custodial_coverall.assert_regular_week_absence_pair(pg_temp.first_before_image(),pg_temp.first_proposed_week()); SELECT 'PASS both Manager weeks compared';")
    return '\n'.join(parts)

def pair(basis,proposal,*,combined=False):
    parts=pair_inputs(basis,proposal,'')
    if not combined:
        parts.insert(0,(props/'regular-week-absence-pair.review.sql').read_text())
    parts.append((here/'regular-week-absence-pair.sql').read_text())
    return '\n'.join(parts)
