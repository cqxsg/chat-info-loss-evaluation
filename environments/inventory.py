"""Read-only file inventory and path checks (Python standard library)."""
import argparse
from collections import deque
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import stat
import time

WORKSPACES = {'/workspace/repo', '/workspace/pi-mono', '/workspace/desloppify',
              '/workspace/cli', '/workspace/entireio-cli', '/workspace/lock_code_manager', '/home/user/light-protocol',
              '/workspace/VibeComfy', '/workspace/sd-scripts', '/opt/amytis'}


def digest_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as source:
        for block in iter(lambda: source.read(4 * 1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def reparse(info):
    return stat.S_ISLNK(info.st_mode) or bool(getattr(info, 'st_file_attributes', 0) & 0x400)


def checked_path(path):
    """Do not resolve through a junction before checking its ancestry."""
    path = Path(os.path.abspath(path))
    for parent in reversed((path, *path.parents)):
        if reparse(parent.lstat()):
            raise ValueError('reparse source: ' + str(parent))
    return path


def canonical(value):
    return json.dumps(value, ensure_ascii=True, sort_keys=True, separators=(',', ':')).encode('ascii')


def scan(roots, excludes=(), created_before=None, workers=8):
    if not 1 <= workers <= 32:
        raise ValueError('inventory workers must be between 1 and 32')
    started = time.time()
    entries, errors, skipped = [], [], []
    excluded = {str(Path(os.path.abspath(p))) for p in excludes}
    totals = {}
    for label, source in sorted(roots.items()):
        root = checked_path(source)
        totals[label] = {'files': 0, 'bytes': 0, 'directories': 0}
        jobs = deque()
        def hash_row(path, info, row):
            before = path.lstat()
            if reparse(before) or (info.st_size, info.st_mtime_ns, info.st_ino) != (before.st_size, before.st_mtime_ns, before.st_ino):
                raise ValueError('source changed before hashing')
            digest = digest_file(path)
            after = path.lstat()
            if reparse(after) or (info.st_size, info.st_mtime_ns, info.st_ino) != (after.st_size, after.st_mtime_ns, after.st_ino):
                raise ValueError('source changed during scan')
            return {**row, 'kind': 'file', 'bytes': info.st_size, 'sha256': digest}
        def finish_one():
            identity, future = jobs.popleft()
            try:
                row = future.result()
                entries.append(row)
                totals[label]['files'] += 1
                totals[label]['bytes'] += row['bytes']
                if totals[label]['files'] % 25000 == 0:
                    print(json.dumps({'progress': label, **totals[label]}), flush=True)
            except (OSError, ValueError) as error:
                errors.append({**identity, 'error': str(error)})
        def visit(base):
            with os.scandir(base) as children:
                names = sorted(children, key=lambda e: e.name)
            for child in names:
                path = Path(child.path)
                relative = path.relative_to(root).as_posix()
                identity = {'root': label, 'path': relative}
                if str(path) in excluded:
                    skipped.append({**identity, 'reason': 'explicit_exclusion'})
                    continue
                try:
                    # Windows DirEntry.stat can report st_ino=0; compare lstat with lstat.
                    info = path.lstat()
                    created = getattr(info, 'st_birthtime', info.st_ctime if os.name == 'nt' else None)
                    if created_before is not None and created is not None and created >= created_before:
                        skipped.append({**identity, 'reason': 'created_after_source_cutoff'})
                        continue
                    if reparse(info):
                        skipped.append({**identity, 'reason': 'reparse_point'})
                        continue
                    row = {**identity, 'mode': stat.S_IMODE(info.st_mode), 'mtimeNs': info.st_mtime_ns}
                    if stat.S_ISDIR(info.st_mode):
                        entries.append({**row, 'kind': 'directory'})
                        totals[label]['directories'] += 1
                        visit(path)
                    elif stat.S_ISREG(info.st_mode):
                        jobs.append((identity, pool.submit(hash_row, path, info, row)))
                        if len(jobs) >= workers * 16:
                            finish_one()
                    else:
                        skipped.append({**identity, 'reason': 'unsupported_type'})
                except (OSError, ValueError) as error:
                    errors.append({**identity, 'error': str(error)})
        with ThreadPoolExecutor(max_workers=workers) as pool:
            visit(root)
            while jobs:
                finish_one()
        print(json.dumps({'scanned': label, **totals[label]}, ensure_ascii=True), flush=True)
    entries.sort(key=lambda row: (row['root'], row['path']))
    body = {'version': 1, 'createdBeforeUnix': created_before,
            'roots': {k: str(checked_path(v)) for k, v in sorted(roots.items())},
            'entries': entries, 'errors': errors, 'skipped': skipped}
    body['inventoryId'] = hashlib.sha256(canonical(body)).hexdigest()
    return {'inventory': body, 'summary': {'startedUnix': started, 'seconds': time.time() - started,
                                          'totals': totals, 'errors': len(errors), 'skipped': len(skipped)}}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', action='append', required=True, help='LABEL=absolute directory')
    parser.add_argument('--exclude', action='append', default=[])
    parser.add_argument('--output', required=True)
    parser.add_argument('--created-before', type=float)
    parser.add_argument('--workers', type=int, default=8)
    args = parser.parse_args()
    roots = dict(item.split('=', 1) for item in args.root)
    if len(roots) != len(args.root):
        raise ValueError('duplicate root label')
    output = Path(args.output)
    if output.exists():
        raise ValueError('inventory output already exists')
    result = scan(roots, args.exclude, args.created_before, args.workers)
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open('xb') as target:
        target.write(canonical(result) + b'\n')
        target.flush()
        os.fsync(target.fileno())
    print(json.dumps({'output': str(output), 'sha256': digest_file(output), **result['summary']}), flush=True)
    if result['summary']['errors']:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
