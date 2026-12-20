"""Offline structural regressions for review-only SQL. Does not start PostgreSQL."""
from pathlib import Path
import re
import unittest

candidate=Path('proposals/regular-week-absence-basis.review.sql')

class Guards(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql=re.sub(r'--[^\n]*','',candidate.read_text())
        cls.flat=' '.join(cls.sql.lower().split())

    def test_read_only_entry_and_owner_privileges(self):
        self.assertEqual(self.flat.count('create function public.'),1)
        self.assertEqual(self.flat.count('grant execute on function'),1)
        self.assertEqual(self.flat.count('security definer'),1)
        self.assertNotRegex(self.flat,r'\b(create or replace|alter|delete|insert|truncate|drop|set role|set_config|execute immediate)\b')
        self.assertEqual(self.flat.count('set search_path=pg_catalog,public as'),self.flat.count('create function '))
        self.assertIn('from public,anon,authenticated,service_role,static_weekly_control_plane,static_weekly_release_operator,custodial_application_reader',self.flat)
        self.assertIn('to static_weekly_control_plane;',self.flat)
        self.assertIn('aclexplode(',self.flat)

    def test_authoritative_original(self):
        for fragment in ['static_weekly_v3_assert_control_plane()', 'static_weekly_v3_manager_actor(p_manager)',
                         'static_weekly_staffing_period_frames(p_operation,p_manager)', 'pg_advisory_xact_lock(',
                         'static_weekly_pending_original_exception_set(', 'static_weekly_pending_exception_set(',
                         'static_weekly_staffing_absence_cancellations', 'originalcancellationtarget', 'static_weekly_staffing_command_receipts',
                         'remaining_start_date','remaining_end_date','static_weekly_staffing_absences','semantic_digest']:
            self.assertIn(fragment,self.flat)

    def test_published_dates_and_roster(self):
        for fragment in ['regular_week_native_frames','regular_week_native_admissions','regular_week_confirmations',
                         'static_weekly_v6_schedule_authority_state(', 'assert_regular_week_delivery(',
                         'static_weekly_projection_window_start(', 'static_weekly_effective_version(',
                         'v_weekly_roster_slot_incumbency_ranges','regular_hire_placements',
                         'custodial_employment.native_read(', 'weekly_roster_slot_staffing_states',
                         's.source_digest=public.static_weekly_digest_jsonb(s.canonical_source)']:
            self.assertIn(fragment,self.flat)

    def test_pair(self):
        text=Path('proposals/regular-week-absence-pair.review.sql').read_text().lower()
        self.assertEqual(text.count('create function '),1)
        self.assertIn('security invoker',text)
        self.assertNotIn('grant execute',text)
        self.assertNotRegex(text,r'\b(create or replace|alter|delete|insert|truncate|drop|set role|set_config|execute immediate)\b')
        for item in ('expected_regular_week_lunch(review,e)','revoke all','assignmentsdigest','requiredqualifications',
                     'scopedates','parentworkids','protectedlunchemployeeids','priorenvelopeidentity','owner_digest'):
            self.assertIn(item,text)

    def test_wire(self):
        for field in ('managerId publicationId versionId sourceId frameStart frameEnd authorityRevision '
                      'currentServiceDate originalCommand reviewedDigest sourceDigest body receipt originalSource '
                      'originalExceptions preparedExceptions preparedSummary priorProjection projectionId '
                      'envelopeIdentity lunchDocumentIdentity dayBases days serviceDate shifts employeeId slotId '
                      'start end lunch acceptedAbsences preparedAbsences offShiftAcceptedAbsences '
                      'offShiftPreparedAbsences absenceId absenceKind basisDigest').split():
            self.assertIn("'"+field+"'",self.sql)
        self.assertIn("'custodial.regular-week-absence-basis.v1'",self.sql)
        self.assertIn("public.static_weekly_digest_jsonb(result)",self.sql)
        self.assertTrue(self.flat.endswith('commit;'))

if __name__=='__main__': unittest.main()
