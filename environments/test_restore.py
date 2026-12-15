"""Run in Linux: independent filesystem and Git assertions for both restore modes."""
from contextlib import contextmanager
import io
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import Mock, patch

import docker_restore
import restore as engine
from workspace import baseline, capture, load_document, object_path, scan_fs

LIMITS = {'maxBytes': 16 * 1024 * 1024, 'maxEntries': 500, 'copyTimeoutMs': 30000}


@unittest.skipUnless(os.name == 'posix', 'Linux workspace permission/Git verification')
class RestoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='dsh-restore-test-')
        self.directory = Path(self.temp.name)
        self.root = self.directory / 'target'; self.root.mkdir()
        self.source = self.directory / 'source'; self.store = self.directory / 'store'
        engine.WORKSPACES.add(str(self.root))
        self.git(self.root, 'init', '-q')
        self.git(self.root, 'config', 'user.email', 'archive@example.invalid')
        self.git(self.root, 'config', 'user.name', 'Archive fixture')
        (self.root / 'tracked').write_bytes(b'original\x00content')
        (self.root / 'obsolete').mkdir(); (self.root / 'obsolete/old').write_text('old')
        (self.root / 'kind').write_text('file')
        (self.root / '.gitignore').write_text('dependency\n.ignored\n')
        (self.root / 'dependency').write_bytes(b'x' * 1024 * 1024)
        (self.root / 'unchanged-dependency').write_bytes(b'y' * 512 * 1024)
        (self.root / 'readonly').mkdir(mode=0o555)
        self.git(self.root, 'add', '.'); self.git(self.root, 'commit', '-qm', 'baseline')
        self.environment = {'image': 'sha256:' + '1' * 64, 'cwd': str(self.root),
                            'baseCommit': self.git(self.root, 'rev-parse', 'HEAD').strip()}
        self.base = baseline(self.environment, self.scan(self.root), LIMITS)
        shutil.copytree(self.root, self.source)
        (self.source / 'tracked').write_bytes(b'committed\x00change')
        self.git(self.source, 'add', 'tracked'); self.git(self.source, 'commit', '-qm', 'task commit')
        (self.source / 'tracked').write_bytes(b'staged\xffchange')
        self.git(self.source, 'add', 'tracked')
        (self.source / 'tracked').write_bytes(b'unstaged\x00change')
        (self.source / 'obsolete/old').unlink(); (self.source / 'obsolete').rmdir()
        (self.source / 'kind').unlink(); (self.source / 'kind').mkdir(); (self.source / 'kind/new').write_bytes(b'new')
        (self.source / 'empty').mkdir(mode=0o700)
        (self.source / '.ignored').write_bytes(bytes([0, 255, 13, 10]))
        (self.source / 'link').symlink_to('kind/new')
        (self.source / 'dependency').chmod(0o755)
        (self.source / 'readonly').chmod(0o755)
        (self.source / 'readonly/new').write_bytes(b'new child under read-only final directory')
        (self.source / 'readonly').chmod(0o555)
        self.expected = self.scan(self.source)
        @contextmanager
        def stream():
            packed = io.BytesIO()
            with tarfile.open(fileobj=packed, mode='w') as archive:
                archive.add(self.source, arcname='.')
            packed.seek(0); yield packed
        captured = capture(self.store, self.base, stream)
        self.snapshot = load_document(self.store, 'snapshot', captured['snapshotId'])
        self.assertLess(captured['newObjectBytes'], 100000)

    def tearDown(self):
        for parent in (self.root, self.source):
            if (parent / 'readonly').is_dir():
                (parent / 'readonly').chmod(0o755)
        engine.WORKSPACES.discard(str(self.root)); self.temp.cleanup()

    def git(self, root, *args):
        return subprocess.check_output(['git', '-C', str(root), *args], env={**os.environ, 'GIT_OPTIONAL_LOCKS': '0'}, text=True)

    def scan(self, root):
        return scan_fs(root, LIMITS['maxBytes'], LIMITS['maxEntries'])

    def test_container_transfer_and_cleanup_in_both_git_modes(self):
        files = [row for row in self.snapshot['operations']['put'] if row['kind'] == 'file']
        workspace = {row['sha256'] for row in files if not row['path'].startswith('.git/')}
        all_objects = {row['sha256'] for row in files}
        self.assertTrue(all_objects - workspace)
        inspection = [{'State': {'Running': True}, 'Mounts': [], 'Image': self.environment['image']}]
        upload = self.directory / 'upload.tar'
        for task_git, expected in ((False, workspace), (True, all_objects)):
            with self.subTest(task_git=task_git), upload.open('wb') as stream:
                process = Mock(stdin=stream)
                process.wait.return_value = process.poll.return_value = 0
                applied = subprocess.CompletedProcess([], 0, b'{}', b'')
                with (patch.object(subprocess, 'check_output', return_value=json.dumps(inspection)),
                      patch.object(subprocess, 'Popen', return_value=process),
                      patch.object(subprocess, 'run', side_effect=[None, applied, None]) as run):
                    docker_restore.restore_container(self.store, self.snapshot['id'], 'test-container', task_git)
                create, restore, remove = [call.args[0] for call in run.call_args_list]
                staging = create[-1]
                self.assertIn(staging + '/restore.py', restore)
                self.assertEqual(remove, ['docker', 'exec', '--user', '0', 'test-container', 'rm', '-r', '--', staging])
                with tarfile.open(upload) as archive:
                    objects = {name.rsplit('/', 1)[1] for name in archive.getnames() if name.startswith('objects/')}
                self.assertEqual(objects, expected)

    def test_staging_cleanup_after_restore_error_and_cleanup_failure(self):
        with patch.object(subprocess, 'run') as run:
            with self.assertRaisesRegex(ValueError, 'restore failed'):
                with docker_restore.restore_staging('test-container', docker_restore.docker_args, 30) as staging:
                    raise ValueError('restore failed')
            self.assertEqual(run.call_args.args[0][-4:], ['rm', '-r', '--', staging])
        with patch.object(subprocess, 'run', side_effect=[None, subprocess.CalledProcessError(1, 'rm')]):
            with self.assertRaises(subprocess.CalledProcessError):
                with docker_restore.restore_staging('test-container', docker_restore.docker_args, 30):
                    pass

    def test_actual_git_and_complete_filesystem(self):
        result = engine.restore(self.store, self.base, self.snapshot, self.root, True)
        actual = self.scan(self.root)
        differences = [(a, b) for a, b in zip(actual, self.expected) if a != b]
        self.assertFalse(differences, differences)
        self.assertEqual(result['restoredHead'], self.git(self.source, 'rev-parse', 'HEAD').strip())
        for command in [('status', '--porcelain=v1', '--ignored'), ('diff', '--cached'), ('diff',), ('show-ref',)]:
            self.assertEqual(self.git(self.root, *command), self.git(self.source, *command))
        self.git(self.root, 'fsck', '--no-reflogs')

    def test_normal_mode_preserves_complete_baseline_git(self):
        result = engine.restore(self.store, self.base, self.snapshot, self.root, False)
        actual = self.scan(self.root)
        self.assertEqual([r for r in actual if r['path'] == '.git' or r['path'].startswith('.git/')],
                         [r for r in self.base['files'] if r['path'] == '.git' or r['path'].startswith('.git/')])
        self.assertEqual([r for r in actual if r['path'] != '.git' and not r['path'].startswith('.git/')],
                         [r for r in self.expected if r['path'] != '.git' and not r['path'].startswith('.git/')])
        self.assertEqual(result['restoredHead'], self.environment['baseCommit'])

    def test_unchanged_dependency_does_not_receive_chmod_or_copyup(self):
        real_chmod = os.chmod
        with patch('restore.os.chmod', wraps=real_chmod) as observed:
            engine.restore(self.store, self.base, self.snapshot, self.root, False)
        self.assertNotIn(self.root / 'unchanged-dependency', [Path(call.args[0]) for call in observed.call_args_list])
        self.assertEqual((self.root / 'readonly/new').read_bytes(), b'new child under read-only final directory')
        self.assertEqual((self.root / 'readonly').stat().st_mode & 0o777, 0o555)

    def test_bad_payload_rejected_before_target_mutation(self):
        row = next(r for r in self.snapshot['operations']['put'] if r['kind'] == 'file')
        object_path(self.store, row['sha256']).write_bytes(b'corrupt')
        with self.assertRaisesRegex(ValueError, 'corrupt'):
            engine.restore(self.store, self.base, self.snapshot, self.root, True)
        self.assertEqual(self.scan(self.root), self.base['files'])

    def test_unexpected_baseline_file_and_link_rejected(self):
        (self.root / 'unlisted').write_text('must remain')
        before = self.scan(self.root)
        with self.assertRaisesRegex(ValueError, 'expected baseline'):
            engine.restore(self.store, self.base, self.snapshot, self.root, False)
        self.assertEqual(self.scan(self.root), before)
        (self.root / 'unlisted').unlink()
        (self.root / 'tracked').unlink(); (self.root / 'tracked').symlink_to('/tmp')
        with self.assertRaises(ValueError):
            engine.restore(self.store, self.base, self.snapshot, self.root, False)
        self.assertTrue((self.root / 'tracked').is_symlink())

    def test_rebuilt_index_is_aligned_only_for_stat_cache_differences(self):
        index = self.root / '.git/index'
        original = self.directory / 'frozen-index'
        original.write_bytes(index.read_bytes())
        for offset, accepted in [(12 + 40, False), (12 + 22, True)]:
            data = bytearray(original.read_bytes())
            data[offset] ^= 1
            data[-20:] = hashlib.sha1(data[:-20]).digest()
            index.write_bytes(data)
            if accepted:
                result = engine.restore(self.store, self.base, self.snapshot, self.root, True, original)
                self.assertEqual(result['files'], self.expected)
            else:
                before = self.scan(self.root)
                with self.assertRaisesRegex(ValueError, 'semantics'):
                    engine.restore(self.store, self.base, self.snapshot, self.root, True, original)
                self.assertEqual(self.scan(self.root), before)


if __name__ == '__main__':
    unittest.main()
