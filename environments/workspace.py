"""Versioned baseline/delta trees and SHA-256 objects; no archive dependencies."""
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import posixpath
import re
import stat
import tarfile
import tempfile
import time
import uuid

from inventory import canonical, checked_path, digest_file

HEX = re.compile(r'^[0-9a-f]{64}$')


def identity(value):
    return hashlib.sha256(canonical(value)).hexdigest()


def name(value):
    if not isinstance(value, str) or '\\' in value or '\x00' in value or value.startswith('/') or '..' in PurePosixPath(value).parts:
        raise ValueError('unsafe workspace path')
    path = str(PurePosixPath(value))
    if path == '.':
        return path
    if any(not p or p in ('.', '..') for p in path.split('/')):
        raise ValueError('unsafe workspace path')
    return path


def is_git(path):
    return path == '.git' or path.startswith('.git/')


def validate_tree(files, max_bytes, max_entries):
    tree, total = {}, 0
    for row in files:
        path = row['path']
        # Manifest paths must already be canonical; unlike tar input they need
        # no normalization. Check components without constructing Path objects.
        if not isinstance(path, str) or '\\' in path or '\x00' in path or \
                any(part in ('', '.', '..') for part in path.split('/')) or path in tree:
            raise ValueError('noncanonical/duplicate workspace path')
        if row.get('kind') not in ('file', 'directory', 'symlink') or not isinstance(row.get('mode'), int) or not 0 <= row['mode'] <= 0o777:
            raise ValueError('unsupported workspace metadata')
        keys = {'path', 'kind', 'mode'}
        if row['kind'] == 'file':
            keys |= {'bytes', 'sha256'}
            if not isinstance(row.get('bytes'), int) or row['bytes'] < 0 or not HEX.fullmatch(row.get('sha256', '')):
                raise ValueError('invalid file identity')
            total += row['bytes']
        elif row['kind'] == 'symlink':
            keys |= {'target'}
            target = row.get('target')
            if not isinstance(target, str) or not target or target.startswith('/') or '\\' in target or '\x00' in target or is_git(path):
                raise ValueError('unsafe workspace symlink')
        if set(row) != keys:
            raise ValueError('unknown workspace fields')
        tree[path] = row
    if total > max_bytes or len(tree) > max_entries:
        raise ValueError('workspace size/count allowance')
    for path in tree:
        # Checking every row's immediate parent also checks all ancestors:
        # each required directory is itself a row in this complete tree.
        parent = path.rpartition('/')[0]
        if parent and (parent not in tree or tree[parent]['kind'] != 'directory'):
            raise ValueError('missing/non-directory workspace parent')
    # Resolve links against the complete prospective tree, including baseline links.
    def resolve_link(path, visited):
        if path in visited:
            raise ValueError('workspace symlink cycle')
        visited = visited | {path}
        target = tree[path]['target']
        pending = (posixpath.dirname(path) + '/' + target).split('/')
        resolved = []
        while pending:
            part = pending.pop(0)
            if part in ('', '.'):
                continue
            if part == '..':
                if not resolved:
                    raise ValueError('escaping workspace symlink')
                resolved.pop(); continue
            resolved.append(part)
            current = '/'.join(resolved)
            if is_git(current):
                raise ValueError('git-directed workspace symlink')
            if tree.get(current, {}).get('kind') == 'symlink':
                expanded = resolve_link(current, visited)
                resolved = expanded.split('/') if expanded else []
        return '/'.join(resolved)
    for path, row in tree.items():
        if row['kind'] == 'symlink':
            resolve_link(path, set())
    return tree


def scan_tar(stream, max_bytes, max_entries, consume=None):
    files, seen, total = [], set(), 0
    with tarfile.open(fileobj=stream, mode='r|') as archive:
        for member in archive:
            path = name(member.name)
            if path == '.':
                if not member.isdir():
                    raise ValueError('non-directory workspace root')
                continue
            if path in seen:
                raise ValueError('duplicate workspace member')
            seen.add(path)
            if len(seen) > max_entries or member.issparse() or not (member.isfile() or member.isdir() or member.issym()):
                raise ValueError('unsupported workspace member/count')
            row = {'path': path, 'mode': member.mode & 0o777}
            if member.isdir():
                row['kind'] = 'directory'
            elif member.issym():
                row.update(kind='symlink', target=member.linkname)
            else:
                total += member.size
                if total > max_bytes:
                    raise ValueError('workspace byte allowance')
                h = hashlib.sha256(); count = 0
                sink = consume(path) if consume else None
                try:
                    with archive.extractfile(member) as content:
                        for chunk in iter(lambda: content.read(1024 * 1024), b''):
                            h.update(chunk); count += len(chunk)
                            if sink:
                                sink.write(chunk)
                finally:
                    if sink:
                        sink.flush(); os.fsync(sink.fileno()); sink.close()
                if count != member.size:
                    raise ValueError('incomplete workspace member')
                row.update(kind='file', bytes=count, sha256=h.hexdigest())
            files.append(row)
    files.sort(key=lambda r: r['path'])
    validate_tree(files, max_bytes, max_entries)
    return files


def scan_fs(root, max_bytes, max_entries):
    """Independent actual filesystem scan for Linux restore verification."""
    root = Path(root)
    if root.is_symlink() or not root.is_dir():
        raise ValueError('invalid workspace root')
    rows = []
    def visit(base):
        for child in sorted(base.iterdir(), key=lambda p: p.name):
            info = child.lstat()
            row = {'path': child.relative_to(root).as_posix(), 'mode': stat.S_IMODE(info.st_mode) & 0o777}
            if stat.S_ISLNK(info.st_mode):
                row.update(kind='symlink', target=os.readlink(child))
            elif stat.S_ISDIR(info.st_mode):
                row['kind'] = 'directory'
                visit(child)
            elif stat.S_ISREG(info.st_mode) and info.st_nlink == 1:
                row.update(kind='file', bytes=info.st_size, sha256=digest_file(child))
            else:
                raise ValueError('unsupported filesystem entry')
            rows.append(row)
    visit(root)
    rows.sort(key=lambda r: r['path'])
    validate_tree(rows, max_bytes, max_entries)
    return rows


def tree_digests(files):
    return {'workspace': identity([r for r in files if not is_git(r['path'])]),
            'git': identity([r for r in files if is_git(r['path'])])}


def baseline(environment, files, limits):
    validate_tree(files, limits['maxBytes'], limits['maxEntries'])
    if not re.fullmatch(r'sha256:[0-9a-f]{64}', environment.get('image', '')) or not environment.get('cwd', '').startswith('/'):
        raise ValueError('baseline requires exact environment')
    body = {'version': 1, 'kind': 'baseline', 'environment': environment, 'limits': limits, 'files': files}
    return {'id': identity(body), **body}


def delta(base, files, capabilities=('workspace', 'git')):
    limits = base['limits']
    before = validate_tree(base['files'], limits['maxBytes'], limits['maxEntries'])
    after = validate_tree(files, limits['maxBytes'], limits['maxEntries'])
    operations = {'remove': [], 'put': [], 'setMode': []}
    for path in sorted(before.keys() | after.keys()):
        old, new = before.get(path), after.get(path)
        if new is None:
            operations['remove'].append(path)
        elif old is None:
            operations['put'].append(new)
        elif old != new:
            if {k: v for k, v in old.items() if k != 'mode'} == {k: v for k, v in new.items() if k != 'mode'}:
                operations['setMode'].append({'path': path, 'mode': new['mode']})
            else:
                if old['kind'] != new['kind']:
                    operations['remove'].append(path)
                operations['put'].append(new)
    if set(capabilities) - {'workspace', 'git'} or 'workspace' not in capabilities or len(set(capabilities)) != len(capabilities):
        raise ValueError('invalid snapshot capabilities')
    body = {'version': 1, 'kind': 'snapshot', 'baselineId': base['id'], 'capabilities': sorted(capabilities),
            'operations': operations, 'finalDigests': tree_digests(files)}
    return {'id': identity(body), **body}


def materialize(base, snapshot):
    if snapshot['baselineId'] != base['id']:
        raise ValueError('wrong snapshot baseline')
    validate_document(base, 'baseline'); validate_document(snapshot, 'snapshot')
    tree = {r['path']: dict(r) for r in base['files']}
    ops = snapshot['operations']
    if set(ops) != {'remove', 'put', 'setMode'}:
        raise ValueError('unknown snapshot operation')
    for operation in ops.values():
        paths = [r if isinstance(r, str) else r['path'] for r in operation]
        if len(paths) != len(set(paths)):
            raise ValueError('duplicate operation path')
    if {r['path'] for r in ops['setMode']} & (set(ops['remove']) | {r['path'] for r in ops['put']}):
        raise ValueError('conflicting mode operation')
    for path in ops['remove']:
        if path not in tree:
            raise ValueError('remove missing baseline path')
        del tree[path]
    for row in ops['put']:
        tree[row['path']] = row
    for row in ops['setMode']:
        if set(row) != {'path', 'mode'} or row['path'] not in tree:
            raise ValueError('mode target missing')
        tree[row['path']] = {**tree[row['path']], 'mode': row['mode']}
    files = sorted(tree.values(), key=lambda r: r['path'])
    validate_tree(files, base['limits']['maxBytes'], base['limits']['maxEntries'])
    if tree_digests(files) != snapshot['finalDigests']:
        raise ValueError('snapshot final tree mismatch')
    return files


def validate_document(value, kind):
    if kind not in ('baseline', 'snapshot'):
        raise ValueError('unknown archive document kind')
    body = {k: v for k, v in value.items() if k != 'id'}
    if value.get('version') != 1 or value.get('kind') != kind or identity(body) != value.get('id'):
        raise ValueError('invalid archive document identity/version')
    expected = {'version', 'kind', 'environment', 'limits', 'files'} if kind == 'baseline' else \
        {'version', 'kind', 'baselineId', 'capabilities', 'operations', 'finalDigests'}
    if set(body) != expected:
        raise ValueError('unknown archive document field')
    if kind == 'baseline':
        limits = value['limits']
        if set(limits) != {'maxBytes', 'maxEntries', 'copyTimeoutMs'} or any(type(v) is not int or v <= 0 for v in limits.values()):
            raise ValueError('invalid baseline allowances')
        if not re.fullmatch(r'sha256:[0-9a-f]{64}', value['environment'].get('image', '')):
            raise ValueError('invalid baseline image')
        validate_tree(value['files'], limits['maxBytes'], limits['maxEntries'])
    else:
        capabilities = value['capabilities']
        if not isinstance(capabilities, list) or capabilities != sorted(set(capabilities)) or \
                'workspace' not in capabilities or set(capabilities) - {'workspace', 'git'}:
            raise ValueError('unknown snapshot capability')
        if not HEX.fullmatch(value['baselineId']) or set(value['finalDigests']) != {'workspace', 'git'} or \
                any(not HEX.fullmatch(d) for d in value['finalDigests'].values()):
            raise ValueError('invalid snapshot tree identity')


@contextmanager
def writer_lock(store, timeout=60):
    store = Path(store)
    store.mkdir(parents=True, exist_ok=True)
    checked_path(store)
    if (store / '.writer.lock').exists() or (store / '.writer.lock').is_symlink():
        checked_path(store / '.writer.lock')
    with (store / '.writer.lock').open('a+b') as handle:
        if handle.tell() == 0:
            handle.write(b'0'); handle.flush()
        deadline = time.monotonic() + timeout
        while True:
            try:
                handle.seek(0)
                if os.name == 'nt':
                    import msvcrt
                    msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except OSError:
                if time.monotonic() >= deadline:
                    raise TimeoutError('archive store writer busy')
                time.sleep(0.05)
        try:
            yield
        finally:
            handle.seek(0)
            if os.name == 'nt':
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(handle, fcntl.LOCK_UN)


def object_path(store, digest):
    if not HEX.fullmatch(digest):
        raise ValueError('invalid content object ID')
    return Path(store) / 'objects/sha256' / digest[:2] / digest


def publish_document(store, value):
    kind = value['kind']; validate_document(value, kind)
    path = Path(store) / ('baselines' if kind == 'baseline' else 'snapshots') / (value['id'] + '.json')
    path.parent.mkdir(parents=True, exist_ok=True)
    checked_path(path.parent)
    data = canonical(value) + b'\n'
    if path.exists():
        if checked_path(path).read_bytes() != data:
            raise ValueError('existing archive document corrupted')
        return
    temporary = path.with_name('.' + uuid.uuid4().hex + '.partial')
    with temporary.open('xb') as target:
        target.write(data); target.flush(); os.fsync(target.fileno())
    temporary.rename(path)


def load_document(store, kind, digest):
    if not HEX.fullmatch(digest):
        raise ValueError('invalid archive ID')
    path = Path(store) / ('baselines' if kind == 'baseline' else 'snapshots') / (digest + '.json')
    value = json.loads(checked_path(path).read_text(encoding='utf-8'))
    validate_document(value, kind)
    if value['id'] != digest:
        raise ValueError('archive filename identity mismatch')
    return value


def capture(store, base, stream_factory):
    """Read the same frozen source twice; only write changed bytes on pass two."""
    with writer_lock(store):
        validate_document(base, 'baseline')
        limits = base['limits']
        with stream_factory() as stream:
            files = scan_tar(stream, limits['maxBytes'], limits['maxEntries'])
        snapshot = delta(base, files)
        materialize(base, snapshot)
        puts = {r['path']: r for r in snapshot['operations']['put'] if r['kind'] == 'file'}
        added = 0
        pending_root = Path(store) / 'staging'
        pending_root.mkdir(exist_ok=True)
        checked_path(pending_root)
        # Staging contains digest names, never source filenames.
        with tempfile.TemporaryDirectory(prefix='capture-', dir=pending_root) as temporary:
            pending = {}
            def sink(path):
                if path not in puts:
                    return None
                row = puts[path]; digest = row['sha256']
                target = object_path(store, digest)
                if target.exists():
                    if checked_path(target).stat().st_size != row['bytes'] or digest_file(target) != digest:
                        raise ValueError('existing content object corrupted')
                    return None
                if digest in pending:
                    return None
                pending[digest] = Path(temporary) / digest
                return pending[digest].open('xb')
            if puts:
                with stream_factory() as stream:
                    repeated = scan_tar(stream, limits['maxBytes'], limits['maxEntries'], sink)
                if repeated != files:
                    raise ValueError('frozen source changed between scans')
            for digest, source in pending.items():
                if digest_file(source) != digest:
                    raise ValueError('staged object corruption')
                target = object_path(store, digest)
                target.parent.mkdir(parents=True, exist_ok=True)
                checked_path(target.parent)
                if target.exists():
                    raise ValueError('uncoordinated content writer')
                added += source.stat().st_size
                source.rename(target)
            # Verify the payload closure before publishing any snapshot.
            for row in puts.values():
                target = checked_path(object_path(store, row['sha256']))
                if target.stat().st_size != row['bytes'] or digest_file(target) != row['sha256']:
                    raise ValueError('snapshot payload incomplete')
            publish_document(store, base)
            publish_document(store, snapshot)
        return {'snapshotId': snapshot['id'], 'baselineId': base['id'], 'newObjectBytes': added,
                'files': len(files), 'logicalBytes': sum(r.get('bytes', 0) for r in files),
                'secondScan': bool(puts), 'operations': {k: len(v) for k, v in snapshot['operations'].items()}}
