from contextlib import contextmanager
import copy
import hashlib
import io
import multiprocessing
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

from workspace import baseline, capture, delta, identity, load_document, materialize, scan_tar, validate_tree, writer_lock

LIMITS = {'maxBytes': 16 * 1024 * 1024, 'maxEntries': 100, 'copyTimeoutMs': 10000}
ENV = {'image': 'sha256:' + 'a' * 64, 'cwd': '/workspace/repo', 'platform': 'linux/amd64',
       'task': 'synthetic', 'baseCommit': 'b' * 40, 'externalInputs': []}


def tar_bytes(rows):
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode='w') as tar:
        for path, kind, data, mode in rows:
            item = tarfile.TarInfo(path); item.mode = mode
            if kind == 'directory':
                item.type = tarfile.DIRTYPE
            elif kind == 'symlink':
                item.type = tarfile.SYMTYPE; item.linkname = data
            elif kind == 'hardlink':
                item.type = tarfile.LNKTYPE; item.linkname = data
            else:
                item.size = len(data)
            tar.addfile(item, io.BytesIO(data) if kind == 'file' else None)
    return out.getvalue()


def factory(data):
    @contextmanager
    def stream():
        yield io.BytesIO(data)
    return stream


INITIAL = [('.git', 'directory', None, 0o755), ('.git/HEAD', 'file', b'baseline-head', 0o644),
           ('dependency', 'file', b'x' * (2 * 1024 * 1024), 0o644), ('old', 'file', b'gone', 0o644),
           ('switch', 'file', b'was a file', 0o644)]


def base_document():
    return baseline(ENV, scan_tar(io.BytesIO(tar_bytes(INITIAL)), LIMITS['maxBytes'], LIMITS['maxEntries']), LIMITS)


def concurrent_capture(store, data, queue):
    try:
        queue.put(capture(store, base_document(), factory(data)))
    except Exception as error:
        queue.put({'error': repr(error)})


def hold_lock(store, ready):
    import time
    with writer_lock(store):
        ready.set()
        time.sleep(30)


class WorkspaceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='dsh-snapshot-test-')
        self.store = Path(self.temp.name) / 'store'
        self.base = base_document()

    def tearDown(self):
        self.temp.cleanup()

    def test_complete_delta_and_mode_only_payload(self):
        final = [('.git', 'directory', None, 0o755), ('.git/HEAD', 'file', b'new-head', 0o644),
                 ('dependency', 'file', INITIAL[2][2], 0o755), ('switch', 'directory', None, 0o750),
                 ('switch/new', 'file', bytes([0, 255, 13, 10]), 0o755), ('empty', 'directory', None, 0o700),
                 ('.ignored', 'file', b'ignored', 0o600), ('link', 'symlink', 'switch/new', 0o777)]
        packed = tar_bytes(final)
        result = capture(self.store, self.base, factory(packed))
        self.assertEqual(result['newObjectBytes'], len(b'new-head') + 4 + len(b'ignored'))
        snapshot = load_document(self.store, 'snapshot', result['snapshotId'])
        expected = scan_tar(io.BytesIO(packed), LIMITS['maxBytes'], LIMITS['maxEntries'])
        self.assertEqual(materialize(self.base, snapshot), expected)
        self.assertIn('old', snapshot['operations']['remove'])
        self.assertEqual(snapshot['operations']['setMode'], [{'path': 'dependency', 'mode': 0o755}])
        repeated = capture(self.store, self.base, factory(packed))
        self.assertEqual(repeated['snapshotId'], result['snapshotId'])
        self.assertEqual(repeated['newObjectBytes'], 0)

    def test_unchanged_tree_stores_no_payload_or_second_scan(self):
        result = capture(self.store, self.base, factory(tar_bytes(INITIAL)))
        self.assertEqual(result['newObjectBytes'], 0)
        self.assertFalse(result['secondScan'])
        self.assertEqual(result['operations'], {'remove': 0, 'put': 0, 'setMode': 0})

    def test_real_dependency_mutation_is_captured(self):
        rows = copy.deepcopy(INITIAL); rows[2] = ('dependency', 'file', b'changed dependency', 0o644)
        result = capture(self.store, self.base, factory(tar_bytes(rows)))
        self.assertEqual(result['newObjectBytes'], len(b'changed dependency'))

    def test_second_scan_validates_unchanged_files_too(self):
        first = tar_bytes(INITIAL + [('new', 'file', b'new', 0o644)])
        changed = copy.deepcopy(INITIAL); changed[2] = ('dependency', 'file', b'changed in second stream', 0o644)
        second = tar_bytes(changed + [('new', 'file', b'new', 0o644)])
        streams = iter([first, second])
        @contextmanager
        def stream():
            yield io.BytesIO(next(streams))
        with self.assertRaisesRegex(ValueError, 'between scans'):
            capture(self.store, self.base, stream)
        self.assertFalse((self.store / 'snapshots').exists())

    def test_wrong_baseline_missing_delete_and_corrupt_object(self):
        result = capture(self.store, self.base, factory(tar_bytes(INITIAL[0:3])))
        snapshot = load_document(self.store, 'snapshot', result['snapshotId'])
        other = baseline({**ENV, 'image': 'sha256:' + 'c' * 64}, self.base['files'], LIMITS)
        with self.assertRaisesRegex(ValueError, 'wrong snapshot baseline'):
            materialize(other, snapshot)
        snapshot['operations']['remove'].pop()
        snapshot['id'] = identity({k: v for k, v in snapshot.items() if k != 'id'})
        with self.assertRaisesRegex(ValueError, 'final tree mismatch'):
            materialize(self.base, snapshot)
        changed = tar_bytes(INITIAL + [('new', 'file', b'new', 0o644)])
        capture(self.store, self.base, factory(changed))
        digest = hashlib.sha256(b'new').hexdigest()
        (self.store / 'objects/sha256' / digest[:2] / digest).write_bytes(b'bad')
        with self.assertRaisesRegex(ValueError, 'corrupted'):
            capture(self.store, self.base, factory(changed))

    def test_path_link_parent_git_link_hardlink_and_duplicates_rejected(self):
        cases = [
            [('../escape', 'file', b'x', 0o644)],
            [('/escape', 'file', b'x', 0o644)],
            [('l', 'symlink', '../escape', 0o777)],
            [('l', 'symlink', '.git/HEAD', 0o777)],
            [('l', 'symlink', 'other', 0o777), ('l/child', 'file', b'x', 0o644)],
            [('l', 'hardlink', 'dependency', 0o644)],
            [('x', 'file', b'x', 0o644), ('./x', 'file', b'x', 0o644)],
            [('a', 'symlink', 'b', 0o777), ('b', 'symlink', 'a', 0o777)],
        ]
        for rows in cases:
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                scan_tar(io.BytesIO(tar_bytes(INITIAL + rows)), LIMITS['maxBytes'], LIMITS['maxEntries'])

    def test_final_tree_limit_and_symlink_baseline_parent(self):
        with self.assertRaisesRegex(ValueError, 'allowance'):
            scan_tar(io.BytesIO(tar_bytes(INITIAL)), 100, 100)
        rows = self.base['files'] + [{'path': 'l', 'kind': 'symlink', 'target': '.', 'mode': 0o777},
                                    {'path': 'l/child', 'kind': 'file', 'bytes': 0, 'sha256': hashlib.sha256(b'').hexdigest(), 'mode': 0o644}]
        with self.assertRaisesRegex(ValueError, 'parent'):
            delta(self.base, rows)

    def test_manifest_paths_must_already_be_canonical(self):
        # Unlike tar input, published tree rows must never be normalized silently.
        for path in ('', '.', './x', 'x/', 'x//y', 'x/./y', 'x/../y', '../x',
                     '/x', '//x', 'x\\y', 'x\x00y', None, 42):
            with self.subTest(path=path), self.assertRaises(ValueError):
                validate_tree([{'path': path, 'kind': 'directory', 'mode': 0o755}], 100, 100)
        rows = [{'path': p, 'kind': 'directory', 'mode': 0o755} for p in
                ('a...b', '.hidden', 'white space', '中文')]
        self.assertEqual(set(validate_tree(rows, 100, 100)), {r['path'] for r in rows})

    def test_all_ancestors_required_independent_of_row_order(self):
        rows = [{'path': p, 'kind': 'directory', 'mode': 0o755} for p in
                ('a/b/c/leaf', 'a/b/c', 'a/b', 'a')]
        self.assertEqual(len(validate_tree(rows, 100, 100)), 4)
        for ancestor in ('a', 'a/b', 'a/b/c'):
            for replacement in (None,
                                {'kind': 'file', 'bytes': 0, 'sha256': hashlib.sha256(b'').hexdigest()},
                                {'kind': 'symlink', 'target': '.'}):
                invalid = [r for r in rows if r['path'] != ancestor]
                if replacement:
                    invalid.append({'path': ancestor, 'mode': 0o755, **replacement})
                with self.subTest(ancestor=ancestor, replacement=replacement), self.assertRaisesRegex(ValueError, 'parent'):
                    validate_tree(invalid, 100, 100)

    def test_concurrent_publish_uses_one_payload_and_same_snapshot(self):
        data = tar_bytes(INITIAL + [('new', 'file', b'concurrent', 0o644)])
        context = multiprocessing.get_context('spawn'); queue = context.Queue()
        processes = [context.Process(target=concurrent_capture, args=(str(self.store), data, queue)) for _ in range(2)]
        for process in processes:
            process.start()
        results = [queue.get(timeout=30) for _ in processes]
        for process in processes:
            process.join(30); self.assertEqual(process.exitcode, 0)
        self.assertTrue(all('error' not in result for result in results), results)
        self.assertEqual(results[0]['snapshotId'], results[1]['snapshotId'])
        self.assertEqual(sum(r['newObjectBytes'] for r in results), len(b'concurrent'))

    def test_failed_publish_and_killed_writer_do_not_leave_success_or_lock(self):
        data = tar_bytes(INITIAL + [('new', 'file', b'new', 0o644)])
        with patch('workspace.publish_document', side_effect=OSError('synthetic disk full')):
            with self.assertRaisesRegex(OSError, 'disk full'):
                capture(self.store, self.base, factory(data))
        self.assertFalse((self.store / 'snapshots').exists())
        context = multiprocessing.get_context('spawn'); ready = context.Event()
        process = context.Process(target=hold_lock, args=(str(self.store), ready))
        process.start(); self.assertTrue(ready.wait(15))
        process.terminate(); process.join(15)
        self.assertFalse(process.is_alive())
        result = capture(self.store, self.base, factory(data))
        self.assertEqual(result['newObjectBytes'], 0)
        self.assertTrue(load_document(self.store, 'snapshot', result['snapshotId']))


if __name__ == '__main__':
    unittest.main()
