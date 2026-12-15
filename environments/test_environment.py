import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import prepare
import portable_restore


class AcquisitionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='recall-input-test-')
        self.root = Path(self.temp.name).resolve()
        self.bundle = self.root / 'pack.zip'
        with zipfile.ZipFile(self.bundle, 'w') as z:
            item = zipfile.ZipInfo('store/payload')
            item.external_attr = 0o100644 << 16
            z.writestr(item, b'exact bytes')
        self.row = {'bytes': self.bundle.stat().st_size, 'sha256': prepare.digest_file(self.bundle),
                    'files': {'store/payload': {'bytes': 11, 'sha256': hashlib.sha256(b'exact bytes').hexdigest()}}}
        self.output = self.root / 'result'
        self.output.mkdir()

    def tearDown(self):
        self.temp.cleanup()

    def test_pack_verifies_members_and_payload(self):
        prepare.extract(self.bundle, self.row, self.output)
        self.assertEqual((self.output / 'store/payload').read_bytes(), b'exact bytes')

    def test_missing_or_tampered_pack_is_refused_before_extraction(self):
        with self.assertRaises(FileNotFoundError):
            prepare.extract(self.root / 'missing.zip', self.row, self.output)
        self.bundle.write_bytes(self.bundle.read_bytes() + b'tampered')
        with self.assertRaisesRegex(ValueError, 'size/hash'):
            prepare.extract(self.bundle, self.row, self.output)
        self.assertEqual(list(self.output.iterdir()), [])

    def test_duplicate_members_are_rejected_even_with_updated_outer_hash(self):
        with zipfile.ZipFile(self.bundle, 'a') as z:
            z.writestr('extra', b'unexpected')
        self.row.update(bytes=self.bundle.stat().st_size, sha256=prepare.digest_file(self.bundle))
        with self.assertRaisesRegex(ValueError, 'members'):
            prepare.extract(self.bundle, self.row, self.output)
        self.assertEqual(list(self.output.iterdir()), [])

    def test_path_escape_and_windows_drive_paths_are_refused(self):
        for value in ('../x', 'a/../x', '/tmp/x', 'C:/x', 'a\\x', './x', 'a//x', '', 'a.', 'a ', 'aux.txt'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                prepare.relative(value)

    def test_offline_cache_requires_exact_bytes(self):
        row = {**self.row['files']['store/payload'], 'path': 'payload', 'url': 'https://example.invalid/file'}
        with patch.object(prepare.urllib.request, 'urlopen', side_effect=AssertionError('network forbidden')):
            with self.assertRaisesRegex(FileNotFoundError, 'offline input'):
                prepare.fetch(row, self.output, self.root, True)
            (self.root / 'payload').write_bytes(b'incorrect')
            with self.assertRaisesRegex(ValueError, 'size/hash'):
                prepare.fetch(row, self.output, self.root, True)
            (self.root / 'payload').write_bytes(b'exact bytes')
            prepare.fetch(row, self.output, self.root, True)
            self.assertEqual((self.output / 'payload').read_bytes(), b'exact bytes')

    def test_existing_destination_is_preserved(self):
        marker = self.output / 'existing'
        marker.write_text('preserve', encoding='utf-8')
        with self.assertRaisesRegex(FileExistsError, 'new directory'):
            prepare.prepare(self.root, self.bundle, self.output)
        self.assertEqual(marker.read_text(), 'preserve')

    def test_missing_build_input_fails_before_docker(self):
        case = {'task': 'fixture', 'upstream': 'ghcr.io/example/task@sha256:' + 'a' * 64,
                'recipe': {'Dockerfile': 'b' * 64}}
        with patch.object(portable_restore, 'inspect_image', side_effect=AssertionError('must not call Docker')):
            with self.assertRaises(FileNotFoundError):
                portable_restore.prepare_image(self.root, case)

    def test_offline_missing_image_does_not_pull(self):
        case = {'task': 'fixture', 'upstream': 'ghcr.io/example/task@sha256:' + 'a' * 64, 'recipe': {}}
        with patch.object(portable_restore, 'inspect_image', side_effect=portable_restore.subprocess.CalledProcessError(1, 'inspect')):
            with patch.object(portable_restore.subprocess, 'run', side_effect=AssertionError('must not pull')):
                with self.assertRaisesRegex(ValueError, 'not available offline'):
                    portable_restore.prepare_image(self.root, case, offline=True)


if __name__ == '__main__':
    unittest.main()
