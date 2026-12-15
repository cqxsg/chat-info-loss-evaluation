"""Capture or restore a constructed conversation's workspace against its published baseline."""
import argparse
from contextlib import contextmanager
import json
from pathlib import Path
import subprocess
import tempfile
import threading
from inventory import canonical, checked_path
from workspace import capture, load_document
from docker_restore import restore_container


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['capture', 'restore'])
    parser.add_argument('--root', type=Path, required=True)
    parser.add_argument('--task', required=True)
    parser.add_argument('--container', required=True)
    parser.add_argument('--state', type=Path, required=True)
    parser.add_argument('--image', required=True)
    args = parser.parse_args()
    root = checked_path(args.root.resolve())
    case = json.loads((root / 'cases.json').read_text(encoding='utf-8'))[args.task]
    base = load_document(root / 'store', 'baseline', case['baselineId'])
    inspection = json.loads(subprocess.check_output(['docker', 'inspect', args.container]))[0]
    if inspection['Mounts'] or not inspection['State']['Running'] or inspection['Image'] != args.image:
        raise ValueError('construction workspace environment mismatch')
    if args.action == 'capture':
        args.state.mkdir()  # Each capture has a new owner and cannot overwrite a checkpoint.
        @contextmanager
        def stream():
            with tempfile.TemporaryFile() as error:
                process = subprocess.Popen(['docker', 'exec', args.container, 'tar', '--hard-dereference',
                    '-C', base['environment']['cwd'], '-cf', '-', '.'], stdout=subprocess.PIPE, stderr=error)
                timer = threading.Timer(base['limits']['copyTimeoutMs'] / 1000, process.kill)
                timer.start()
                try:
                    yield process.stdout
                    # tarfile stops at the archive terminator. Drain block padding so
                    # Docker can finish writing even when the Windows pipe is small.
                    while process.stdout.read(1024 * 1024):
                        pass
                    if process.wait():
                        error.seek(0)
                        raise RuntimeError('workspace capture failed: ' + error.read(2000).decode('utf-8', 'replace'))
                finally:
                    timer.cancel()
                    if process.poll() is None:
                        process.kill(); process.wait()
                    process.stdout.close()
        result = capture(args.state / 'store', base, stream)
        result.update(task=case['task'], image=args.image)
        (args.state / 'checkpoint.json').write_bytes(canonical(result) + b'\n')
    else:
        state = json.loads(checked_path(args.state / 'checkpoint.json').read_text(encoding='utf-8'))
        if state['baselineId'] != base['id'] or state['task'] != case['task']:
            raise ValueError('resumed workspace baseline mismatch')
        result = restore_container(args.state / 'store', state['snapshotId'], args.container, True,
            built_image=args.image, original_index=root / 'indexes' / base['id'] if case['recipe'] else None)
    print(json.dumps(result))


if __name__ == '__main__':
    main()
