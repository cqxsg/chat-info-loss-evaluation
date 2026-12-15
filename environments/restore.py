"""Apply a validated delta to a pristine Linux task baseline, then scan the result."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import struct
import subprocess
import tempfile
import time
import sys

from inventory import WORKSPACES, checked_path, digest_file
from workspace import delta, is_git, load_document, materialize, object_path, scan_fs, tree_digests, validate_tree


def index_without_stat_cache(data):
    """Keep Git paths, stages, mode, flags, object IDs, extensions and entry sizes."""
    version = int.from_bytes(data[4:8], 'big')
    if (len(data) < 32 or data[:4] != b'DIRC' or version not in (2, 3)
            or hashlib.sha1(data[:-20]).digest() != data[-20:]):
        raise ValueError('unsupported or corrupt Git index')
    body = bytearray(data[:-20])
    pos = 12
    for _ in range(int.from_bytes(data[8:12], 'big')):
        if pos + 62 >= len(body):
            raise ValueError('truncated Git index')
        flags = struct.unpack_from('>H', body, pos + 60)[0]
        if flags & 0x4000 and version < 3:
            raise ValueError('unexpected extended flags in Git index v2')
        name_start = pos + (64 if flags & 0x4000 else 62)
        end = body.index(0, name_start)
        if (flags & 0xfff) != min(end - name_start, 0xfff):
            raise ValueError('invalid Git index name')
        body[pos:pos + 24] = bytes(24)  # ctime, mtime, device and inode
        pos += ((end - pos + 8) // 8) * 8
        if pos > len(body):
            raise ValueError('truncated Git index padding')
    return body


def align_rebuilt_index(root, actual, expected, original):
    a = {row['path']: row for row in actual}
    b = {row['path']: row for row in expected}
    changed = sorted(path for path in a.keys() | b.keys() if a.get(path) != b.get(path))
    if changed != ['.git/index'] or '.git/index' not in a or '.git/index' not in b:
        raise ValueError(f'rebuilt baseline differs at {len(changed)} paths: {changed[:12]}')
    current, frozen = a['.git/index'], b['.git/index']
    if (frozen['path'] != '.git/index' or frozen['kind'] != 'file'
            or {k: v for k, v in current.items() if k != 'sha256'} !=
               {k: v for k, v in frozen.items() if k != 'sha256'}
            or original.stat().st_size != frozen['bytes'] or digest_file(original) != frozen['sha256']):
        raise ValueError('rebuilt workspace or original Git index differs from baseline')
    index = checked_path(root / '.git/index')
    if index_without_stat_cache(index.read_bytes()) != index_without_stat_cache(original.read_bytes()):
        raise ValueError('rebuilt Git index semantics differ from baseline')
    with tempfile.NamedTemporaryFile(dir=index.parent, delete=False) as tmp:
        temp = Path(tmp.name)
    try:
        shutil.copyfile(original, temp)
        os.chmod(temp, frozen['mode'])
        os.replace(temp, index)
    finally:
        temp.unlink(missing_ok=True)


def restore(store, base, snapshot, root, preserve_git=False, original_index=None):
    started = time.monotonic(); timings = []
    def phase(name):
        row = {'phase': name, 'seconds': time.monotonic() - started}
        timings.append(row); print(json.dumps(row), file=sys.stderr, flush=True)
    phase('restore-start')
    root = Path(root)
    if str(root) not in WORKSPACES or checked_path(root) != root or base['environment']['cwd'] != str(root):
        raise ValueError('unexpected restore destination')
    final = materialize(base, snapshot)
    if preserve_git and 'git' not in snapshot['capabilities']:
        raise ValueError('snapshot has no task Git capability')
    if not preserve_git:
        final = sorted([r for r in final if not is_git(r['path'])] +
                       [r for r in base['files'] if is_git(r['path'])], key=lambda r: r['path'])
    limits = base['limits']
    validate_tree(final, limits['maxBytes'], limits['maxEntries'])
    changes = delta(base, final)['operations']
    phase('restore-plan-validated')
    # No writes until the complete prospective tree, payload and actual baseline pass.
    for row in changes['put']:
        if row['kind'] == 'file':
            obj = checked_path(object_path(store, row['sha256']))
            if obj.stat().st_size != row['bytes'] or digest_file(obj) != row['sha256']:
                raise ValueError('missing/corrupt restore object')
    phase('restore-objects-verified')
    actual = scan_fs(root, limits['maxBytes'], limits['maxEntries'])
    if actual != base['files'] and original_index is not None:
        align_rebuilt_index(root, actual, base['files'], original_index)
        actual = scan_fs(root, limits['maxBytes'], limits['maxEntries'])
    if actual != base['files']:
        raise ValueError('actual workspace is not the complete expected baseline')
    phase('restore-baseline-verified')
    if not any(r['path'] == '.git' and r['kind'] == 'directory' for r in final):
        raise ValueError('restoration requires a real Git directory')
    before = {r['path']: r for r in actual}
    after = {r['path']: r for r in final}
    # Only directories needed for actual edits may need temporary owner access.
    # chmod of every unchanged dependency can trigger expensive overlay copy-up.
    relaxed = set()
    changed_paths = set(changes['remove']) | {r['path'] for r in changes['put']}
    for path in changed_paths:
        for parent in reversed(PurePosixPath(path).parents):
            key = str(parent)
            row = before.get(key)
            if row and row['kind'] == 'directory' and row['mode'] & 0o700 != 0o700 and key not in relaxed:
                os.chmod(root / key, row['mode'] | 0o700); relaxed.add(key)
    # Every path is relative and every ancestor is a real directory. Unlink links, never follow them.
    for path in sorted(changes['remove'], key=lambda p: (-p.count('/'), p)):
        target = root / path
        if before[path]['kind'] == 'directory':
            target.rmdir()
        else:
            target.unlink()
    for row in sorted(changes['put'], key=lambda r: (r['path'].count('/'), r['path'])):
        if row['kind'] == 'directory':
            (root / row['path']).mkdir(exist_ok=True)
    for row in changes['put']:
        if row['kind'] == 'directory':
            continue
        target = root / row['path']
        checked_path(target.parent)
        if target.is_symlink() or target.exists():
            target.unlink()
        if row['kind'] == 'file':
            with object_path(store, row['sha256']).open('rb') as source, target.open('xb') as output:
                shutil.copyfileobj(source, output, 1024 * 1024)
            os.chmod(target, row['mode'])
    # Symlinks last; prospective resolution has already been checked against all baseline paths.
    for row in changes['put']:
        if row['kind'] == 'symlink':
            (root / row['path']).symlink_to(row['target'])
    mode_paths = relaxed | {r['path'] for r in changes['setMode']} | {r['path'] for r in changes['put'] if r['kind'] == 'directory'}
    for row in sorted((after[p] for p in mode_paths if p in after), key=lambda r: (-r['path'].count('/'), r['path'])):
        if row['kind'] != 'symlink':
            os.chmod(root / row['path'], row['mode'])
    restored = scan_fs(root, limits['maxBytes'], limits['maxEntries'])
    if restored != final:
        raise ValueError('actual restored tree differs from complete expected tree')
    phase('restored-tree-verified')
    # Some task Git versions refresh the index for diff even with optional locks off.
    # Query an exact temporary index copy; never let reporting rewrite restored evidence.
    with tempfile.TemporaryDirectory(prefix='dsh-git-query-') as temporary:
        index = Path(temporary) / 'index'
        if (root / '.git/index').is_file():
            shutil.copyfile(root / '.git/index', index)
        report = git_report(root, index, base, snapshot, restored, preserve_git)
    if scan_fs(root, limits['maxBytes'], limits['maxEntries']) != restored:
        raise ValueError('Git reporting changed restored workspace')
    phase('restore-report-verified')
    report['timings'] = timings
    return report


def git_report(root, index, base, snapshot, restored, preserve_git):
    environment = {**os.environ, 'GIT_OPTIONAL_LOCKS': '0', 'GIT_INDEX_FILE': str(index)}
    def git(*args):
        before_index = digest_file(root / '.git/index') if (root / '.git/index').is_file() else None
        result = subprocess.check_output(['git', '-C', str(root), *args], text=True, env=environment).rstrip('\n')
        after_index = digest_file(root / '.git/index') if (root / '.git/index').is_file() else None
        if before_index != after_index:
            raise ValueError('Git query mutated index: ' + repr(args))
        return result
    base_commit = base['environment']['baseCommit']
    if not preserve_git and git('rev-parse', 'HEAD') != base_commit:
        raise ValueError('baseline Git HEAD mismatch')
    return {'files': restored, 'baseCommit': base_commit, 'restoredHead': git('rev-parse', 'HEAD'),
            'trackedChangesNulFields': list(filter(None, git('diff', '--no-ext-diff', '--no-textconv', '--name-status', '-z', 'HEAD').split('\0'))),
            'untracked': list(filter(None, git('ls-files', '--others', '--exclude-standard', '-z').split('\0'))),
            'ignored': list(filter(None, git('ls-files', '--others', '--ignored', '--exclude-standard', '-z').split('\0'))),
            'gitStatus': git('status', '--porcelain=v1', '--ignored'),
            'digests': tree_digests(restored), 'baselineId': base['id'], 'snapshotId': snapshot['id'],
            'gitMetadata': 'task Git restored from validated delta' if preserve_git else 'baseline preserved; task Git not applied'}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--store', required=True)
    parser.add_argument('--baseline', required=True)
    parser.add_argument('--snapshot', required=True)
    parser.add_argument('--include-git', action='store_true')
    parser.add_argument('--original-index', type=Path)
    args = parser.parse_args()
    base = load_document(args.store, 'baseline', args.baseline)
    snapshot = load_document(args.store, 'snapshot', args.snapshot)
    print(json.dumps(restore(args.store, base, snapshot, base['environment']['cwd'], args.include_git,
                             args.original_index)))
