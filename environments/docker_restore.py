"""Send only a snapshot's closure to a disposable container and run Linux restoration."""
import argparse
from contextlib import contextmanager
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import tarfile
import tempfile
import threading
import uuid

from inventory import canonical, checked_path, digest_file
from workspace import is_git, load_document, materialize, object_path


def docker_args(args):
    return ['docker', *args]


@contextmanager
def restore_staging(container, docker_command, timeout):
    destination = '/tmp/dsh-delta-' + uuid.uuid4().hex
    subprocess.run(docker_command(['exec', container, 'mkdir', '-m', '700', destination]),
                   check=True, capture_output=True, timeout=timeout)
    try:
        yield destination
    finally:
        # docker cp creates root-owned subdirectories even in images with a non-root task user.
        subprocess.run(docker_command(['exec', '--user', '0', container, 'rm', '-r', '--', destination]),
                       check=True, capture_output=True, timeout=timeout)


def restore_container(store, snapshot_id, container, preserve_git=False, *, built_image=None, original_index=None,
                      docker_command=docker_args):
    snapshot = load_document(store, 'snapshot', snapshot_id)
    base = load_document(store, 'baseline', snapshot['baselineId'])
    materialize(base, snapshot)
    inspection = json.loads(subprocess.check_output(docker_command(['inspect', container])))[0]
    # built_image is the immutable result of the bundle's own pinned build.
    expected_image = built_image or base['environment']['image']
    if not inspection['State']['Running'] or inspection['Mounts'] or inspection['Image'] != expected_image:
        raise ValueError('restore target environment mismatch')
    timeout = base['limits']['copyTimeoutMs'] / 1000
    scripts = {name: Path(__file__).with_name(name).read_bytes() for name in ('inventory.py', 'workspace.py', 'restore.py')}
    with (restore_staging(container, docker_command, timeout) as destination,
          tempfile.TemporaryFile() as output, tempfile.TemporaryFile() as error):
        process = subprocess.Popen(docker_command(['cp', '-', container + ':' + destination]), stdin=subprocess.PIPE,
            stdout=output, stderr=error, creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
        timer = threading.Timer(timeout, process.kill); timer.daemon = True; timer.start()
        try:
            with tarfile.open(fileobj=process.stdin, mode='w|') as archive:
                def add(name, data):
                    member = tarfile.TarInfo(name); member.mode = 0o644; member.size = len(data)
                    archive.addfile(member, io.BytesIO(data))
                for script, content in scripts.items():
                    add(script, content)
                if original_index is not None:
                    index = next(row for row in base['files'] if row['path'] == '.git/index')
                    if original_index.stat().st_size != index['bytes'] or digest_file(original_index) != index['sha256']:
                        raise ValueError('original Git index differs from frozen baseline')
                    add('original-index', original_index.read_bytes())
                for prefix, value in [('baselines', base), ('snapshots', snapshot)]:
                    add(prefix + '/' + value['id'] + '.json', canonical(value) + b'\n')
                seen = set()
                for row in snapshot['operations']['put']:
                    if not preserve_git and is_git(row['path']):
                        continue
                    if row['kind'] != 'file' or row['sha256'] in seen:
                        continue
                    digest = row['sha256']; seen.add(digest)
                    obj = checked_path(object_path(store, digest))
                    if obj.stat().st_size != row['bytes'] or digest_file(obj) != digest:
                        raise ValueError('corrupt transfer payload')
                    member = tarfile.TarInfo('objects/sha256/' + digest[:2] + '/' + digest)
                    member.mode = 0o644; member.size = row['bytes']
                    with obj.open('rb') as source:
                        archive.addfile(member, source)
            process.stdin.close()
            if process.wait(timeout=timeout):
                error.seek(0); raise RuntimeError('delta transfer failed: ' + error.read(2000).decode('utf-8', 'replace'))
        finally:
            timer.cancel()
            if process.poll() is None:
                process.kill(); process.wait()
        try:
            execution = subprocess.run(docker_command(['exec', container, 'python3', destination + '/restore.py',
                '--store', destination, '--baseline', base['id'], '--snapshot', snapshot_id,
                *(['--include-git'] if preserve_git else []),
                *(['--original-index', destination + '/original-index'] if original_index is not None else [])]),
                capture_output=True, timeout=timeout)
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError('delta restore timed out; last progress: ' + (exc.stderr or b'')[-4000:].decode('utf-8', 'replace')) from exc
        if execution.returncode:
            raise RuntimeError('delta restore failed: ' + execution.stderr[-4000:].decode('utf-8', 'replace'))
        result = json.loads(execution.stdout)
    result['restoreImplementation'] = {name: hashlib.sha256(content).hexdigest() for name, content in scripts.items()}
    return result


def main(docker_command=docker_args):
    parser = argparse.ArgumentParser()
    parser.add_argument('--store', required=True)
    parser.add_argument('--snapshot', required=True)
    parser.add_argument('--container', required=True)
    parser.add_argument('--include-git', action='store_true')
    parser.add_argument('--output', required=True)
    args = parser.parse_args()
    result = restore_container(args.store, args.snapshot, args.container, args.include_git, docker_command=docker_command)
    with Path(args.output).open('xb') as target:
        target.write(canonical(result) + b'\n')
    print(json.dumps({k: v for k, v in result.items() if k not in ('files', 'ignored', 'gitStatus')}))


if __name__ == '__main__':
    main()
