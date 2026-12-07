"""Offline checks for the exact inline wait in the scheduled backup launcher."""
from io import BytesIO
from pathlib import Path
from textwrap import dedent
from unittest import TestCase, main
from unittest.mock import patch
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler
import json

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = (ROOT / '.github/workflows/production-disaster-recovery-backup.yml').read_text()
START = '      - name: Wait for the exact encrypted artifact to become readable\n'
END = '      - name: Download exact just-uploaded encrypted artifact\n'
STEP = WORKFLOW.split(START)[1].split(END)[0]
PROGRAM = compile(dedent(STEP.split('        run: |\n')[1]), '<backup artifact wait>', 'exec')
ENV = {'GITHUB_REPOSITORY': 'unit/repo', 'GITHUB_RUN_ID': '42', 'ARTIFACT_ID': '73', 'GH_TOKEN': 'unit-test'}
ROW = {'id': 73, 'name': 'memphis-zoo-disaster-recovery-42', 'workflow_run': {'id': 42}, 'expired': False}
BASE = 'https://api.github.com/repos/unit/repo/actions/'
LIST = BASE + 'runs/42/artifacts?per_page=100'
ZIP = BASE + 'artifacts/73/zip'


class Check(TestCase):
    def invoke(self, replies, **env):
        self.urls, self.delays = [], []

        def reply(req, timeout):
            self.assertEqual(timeout, 12)
            self.assertEqual(req.get_method(), 'GET')
            self.assertEqual(req.get_header('Authorization'), 'Bearer unit-test')
            self.urls.append(req.full_url)
            self.assertIn(req.full_url, (LIST, ZIP))
            if req.full_url == ZIP:
                self.assertEqual(req.get_header('Range'), 'bytes=0-1')
                redir = HTTPRedirectHandler().redirect_request(req, None, 302, 'Found', {}, 'https://storage.invalid/read')
                self.assertIsNone(redir.get_header('Authorization'))
                self.assertEqual(redir.get_header('Range'), 'bytes=0-1')
            value = replies.pop(0)
            if isinstance(value, Exception):
                raise value
            if isinstance(value, int):
                raise HTTPError(req.full_url, value, 'withheld', {}, BytesIO())
            if isinstance(value, list):
                self.assertEqual(req.full_url, LIST)
                value = json.dumps({'artifacts': value}).encode()
            body = BytesIO(value)
            body.status = 206 if req.full_url == ZIP else 200
            return body

        with patch.dict('os.environ', {**ENV, **env}, clear=True), patch('time.sleep', self.delays.append), \
                patch('urllib.request.urlopen', reply):
            exec(PROGRAM, {})

    def test_first_attempt_ready(self):
        self.invoke([[ROW], b'PK'])
        self.assertEqual(self.delays, [])
        self.assertEqual(self.urls, [LIST, ZIP])

    def test_unlisted_then_zip_404_then_readable(self):
        self.invoke([[], [{**ROW, 'id': 99}], [ROW], 404, [ROW], b'PK'])
        self.assertEqual(self.delays, [2, 4, 8])
        self.assertEqual(self.urls, [LIST, LIST, LIST, ZIP, LIST, ZIP])

    def test_missing_from_list_and_missing_zip_are_bounded(self):
        for pattern in ([404], [[]], [[ROW], 404]):
            with self.subTest(pattern=pattern), self.assertRaisesRegex(SystemExit, 'in time'):
                self.invoke(pattern * 6)
            self.assertEqual(self.delays, [2, 4, 8, 16, 30])
            self.assertEqual(len(self.urls), 6 * len(pattern))

    def test_non_404_never_retried(self):
        for code in (400, 401, 403, 409, 429, 500, 503):
            for pattern in ([code], [[ROW], code]):
                with self.subTest(code=code), self.assertRaisesRegex(SystemExit, str(code)):
                    self.invoke(pattern)
                self.assertEqual(self.delays, [])

    def test_wrong_ambiguous_or_expired_identity_stops(self):
        for rows in ([ROW, ROW], [{**ROW, 'expired': True}], [{**ROW, 'name': 'other'}],
                     [{**ROW, 'workflow_run': {'id': 43}}]):
            with self.subTest(rows=rows), self.assertRaisesRegex(SystemExit, 'identity'):
                self.invoke([rows])
            self.assertEqual(self.urls, [LIST])
            self.assertEqual(self.delays, [])

    def test_invalid_ids_do_not_issue_requests(self):
        for name in ('GITHUB_RUN_ID', 'ARTIFACT_ID'):
            for value in ('', '0', '003', '-3', '1/zip', 'x'):
                with self.subTest(name=name, value=value), self.assertRaisesRegex(SystemExit, 'Invalid'):
                    self.invoke([], **{name: value})
                self.assertEqual(self.urls, [])

    def test_malformed_metadata_short_zip_and_network_error_stop(self):
        for rows, exc in [([b'not-json'], ValueError), ([[ROW], b'P'], SystemExit),
                          ([[ROW], b'no'], SystemExit), ([URLError('offline')], URLError)]:
            with self.subTest(error=exc), self.assertRaises(exc):
                self.invoke(rows)
            self.assertEqual(self.delays, [])

    def test_existing_verification_order_and_pins(self):
        self.assertEqual(WORKFLOW.count(START), 1)
        self.assertIn('        shell: python\n', STEP)
        self.assertIn('ARTIFACT_ID: ${{ steps.encrypted_upload.outputs.artifact-id }}', STEP)
        self.assertNotIn('continue-on-error', WORKFLOW)
        sequence = ['id: encrypted_upload', START, END,
                    'uses: actions/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093',
                    'artifact-ids: ${{ steps.encrypted_upload.outputs.artifact-id }}',
                    'run-id: ${{ github.run_id }}', 'python3 scripts/verify-encrypted-backup-readback.py',
                    'Publish successful readback receipt only', 'if: ${{ success() }}']
        positions = [WORKFLOW.index(value) for value in sequence]
        self.assertEqual(positions, sorted(positions))


if __name__ == '__main__':
    main()
