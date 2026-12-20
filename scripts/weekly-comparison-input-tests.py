"""No browser, private schedule, production service or database needed.

Use the retained data check only with --actual /absolute/fixture-directory.
For the separate 218/219 test, CUSTODIAL_RECURRING_FIXTURE_BACKEND selects
the installed dependency checkout. Its exact historical lock still applies.
"""
import importlib.util
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from unittest import TestCase, main
from unittest.mock import patch

scripts = Path(__file__).resolve().parent
source = scripts / 'static-weekly-recurring-browser-lease-launcher.py'
spec = importlib.util.spec_from_file_location('historical_browser_test', source)
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)
rank = scripts / 'static-weekly-fixed-rank-link-tests.mjs'


class PortableInputs(TestCase):
    def test_missing_input_never_guesses(self):
        with patch.dict(os.environ, {}, clear=True):
            with self.assertRaisesRegex(ValueError, launcher.DEPENDENCY_INPUT):
                launcher.installed_backend()
        for script in (source, rank):
            self.assertNotIn('/home/', script.read_text())
            self.assertNotIn('/mnt/', script.read_text())

    def test_dependencies(self):
        with TemporaryDirectory() as tmp:
            folder = Path(tmp).resolve()
            link = folder / 'link'
            link.symlink_to(folder, target_is_directory=True)
            for invalid in ['relative', link, folder / 'absent']:
                with self.assertRaises(ValueError):
                    launcher.installed_backend(invalid)
            with patch.dict(os.environ, {launcher.DEPENDENCY_INPUT: str(folder)}):
                self.assertEqual(launcher.installed_backend(), folder)
                (folder / 'package-lock.json').write_text('{}')
                with self.assertRaisesRegex(ValueError, 'dependency lock changed'):
                    launcher.validate_backend_dependency_source(folder)

    def test_actual_requires_directory(self):
        with TemporaryDirectory() as tmp:
            folder = Path(tmp).resolve()
            private = folder / 'private-tier44'
            private.symlink_to(folder, target_is_directory=True)
            for args, reason in [([], 'AssertionError'), (['relative'], 'explicit absolute'),
                                 ([str(folder)], 'AssertionError')]:
                p = subprocess.run(['node', str(rank), '--actual', *args], cwd=folder,
                                   capture_output=True, text=True, timeout=15)
                self.assertNotEqual(p.returncode, 0)
                self.assertIn(reason, p.stderr)
                self.assertNotIn('input.json', p.stderr)
            private.unlink()
            private.mkdir()
            wrong = folder / 'input.json'
            wrong.write_text('{}')
            wrong.chmod(0o600)
            p = subprocess.run(['node', str(rank), '--actual', str(folder)], cwd=folder,
                               capture_output=True, text=True, timeout=15)
            self.assertNotEqual(p.returncode, 0)
            self.assertIn('privateFile', p.stderr)
            self.assertNotIn('ENOENT', p.stderr)


if __name__ == '__main__':
    main()
