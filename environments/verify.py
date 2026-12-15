"""Verify full task trees and Git in disposable offline containers, without model calls."""
import argparse
import json
from pathlib import Path
import time

from portable_restore import docker, prepare_image, restore_source
from inventory import digest_file


def verify(root, jobs, output, no_cache=False):
    output.mkdir(parents=True, exist_ok=False)
    cases = json.loads((root / 'cases.json').read_text(encoding='utf-8'))
    for task, snapshots in jobs.items():
        case = cases[task]
        if len(set(snapshots)) != len(snapshots) or set(snapshots) - set(case['sources'].values()):
            raise ValueError('unknown or duplicate snapshot')
        started = time.monotonic()
        print('preparing ' + task, flush=True)
        image = prepare_image(root, case, no_cache)
        checks = []
        for snapshot in snapshots:
            source = next(k for k, v in case['sources'].items() if v == snapshot)
            for task_git in (False, True):
                result = restore_source(root, case, source, image, task_git)
                try:
                    head = docker('exec', '-e', 'GIT_OPTIONAL_LOCKS=0', result['container'], 'git', '-C', result['cwd'], 'rev-parse', 'HEAD').decode().strip()
                    if head != result['head']:
                        raise ValueError('independent HEAD mismatch')
                    inspection = json.loads(docker('inspect', result['container']))[0]
                    if inspection['Mounts'] or inspection['HostConfig']['NetworkMode'] != 'none':
                        raise ValueError('restore container is not isolated')
                    docker('exec', result['container'], 'python3', '-c',
                           "from pathlib import Path; import sys; sys.exit(any(Path('/tmp').glob('dsh-delta-' + '[0-9a-f]' * 32)))")
                    checks.append({k: result[k] for k in ('source', 'snapshot', 'cwd', 'image', 'head', 'digests')} | {'taskGit': task_git, 'network': 'none', 'mounts': []})
                finally:
                    docker('rm', '-f', result['container'])
                print(task + ' restored ' + snapshot[:12] + ' taskGit=' + str(task_git), flush=True)
        record = {'task': task, 'upstream': case['upstream'], 'image': image, 'checks': checks, 'seconds': time.monotonic() - started,
                  'implementation': {n: digest_file(Path(__file__).with_name(n)) for n in ('portable_restore.py', 'docker_restore.py', 'restore.py', 'workspace.py', 'inventory.py')}}
        (output / (task + '.json')).write_text(json.dumps(record, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', required=True, type=Path)
    parser.add_argument('--jobs', type=Path, help='JSON task -> snapshot ID array; omit for all catalog snapshots')
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--no-cache', action='store_true')
    args = parser.parse_args()
    catalog = json.loads((args.root / 'cases.json').read_text(encoding='utf-8'))
    jobs = json.loads(args.jobs.read_text(encoding='utf-8')) if args.jobs else {t: sorted(set(c['sources'].values())) for t, c in catalog.items()}
    verify(args.root, jobs, args.output, args.no_cache)
