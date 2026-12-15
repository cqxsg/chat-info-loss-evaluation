"""Restore a frozen task workspace with Python 3.10+ and Linux Docker."""
import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import uuid

from docker_restore import restore_container
from inventory import checked_path, digest_file
from workspace import load_document, materialize, object_path


def docker(*args):
    return subprocess.check_output(['docker', *args])


def inspect_image(image):
    return json.loads(docker('image', 'inspect', image))[0]


def config_fields(image):
    config = image['Config']
    values = {key: config.get(key) for key in ('User', 'WorkingDir', 'Entrypoint', 'Cmd', 'Shell',
                                               'Volumes', 'Healthcheck')}
    values['Env'] = dict(item.split('=', 1) for item in config.get('Env') or [])
    return values


def prepare_image(root, case, no_cache=False, offline=False):
    ref = case['upstream']
    if not re.fullmatch(r'ghcr\.io/[\w./-]+@sha256:[0-9a-f]{64}', ref):
        raise ValueError('image must be a pinned public digest')
    if not re.fullmatch(r'[\w-]+', case['task']):
        raise ValueError('invalid task name')
    for name, digest in case['recipe'].items():
        if not re.fullmatch(r'[\w.-]+', name) or name in ('.', '..') or not re.fullmatch(r'[0-9a-f]{64}', digest):
            raise ValueError('invalid build input name or digest')
        path = root / 'recipes' / case['task'] / name if name == 'Dockerfile' else root / 'assets' / digest
        if digest_file(checked_path(path)) != digest:
            raise ValueError('build input hash mismatch: ' + name)
    try:
        upstream = inspect_image(ref)
    except subprocess.CalledProcessError:
        if offline:
            raise ValueError('pinned upstream image is not available offline: ' + ref)
        subprocess.run(['docker', 'pull', '--platform', 'linux/amd64', ref], check=True)
        upstream = inspect_image(ref)
    if ref not in upstream['RepoDigests'] or upstream['Os'] != 'linux' or upstream['Architecture'] != 'amd64':
        raise ValueError('upstream digest or platform mismatch')
    if not case['recipe']:
        if config_fields(upstream) != case['config']:
            raise ValueError('upstream image differs from the recorded task environment')
        return upstream['Id']
    with tempfile.TemporaryDirectory(prefix='swe-rebuild-') as tmp:
        context = Path(tmp)
        for name, digest in case['recipe'].items():
            if not re.fullmatch(r'[\w.-]+', name) or name in ('.', '..') or not re.fullmatch(r'[0-9a-f]{64}', digest):
                raise ValueError('invalid build input name or digest')
            path = root / 'recipes' / case['task'] / name if name == 'Dockerfile' else root / 'assets' / digest
            if digest_file(path) != digest:
                raise ValueError(f'build input hash mismatch: {name}')
            shutil.copyfile(path, context / name)
        # Unique tag avoids selecting a concurrent build made for another snapshot.
        tag = 'swe-restore-build:' + uuid.uuid4().hex
        subprocess.run(['docker', 'build', '--platform', 'linux/amd64', '--provenance=false',
                        *(['--network=none'] if offline else []),
                        *(['--no-cache'] if no_cache else []),
                        '-t', tag, str(context)], check=True)
        try:
            image = inspect_image(tag)
            layers = upstream['RootFS']['Layers']
            if (image['RootFS']['Layers'][:len(layers)] != layers or config_fields(image) != case['config']
                    or image['Os'] != 'linux' or image['Architecture'] != 'amd64'):
                raise ValueError('rebuilt image configuration or upstream layer identity differs')
            docker('tag', tag, 'swe-restore-local:' + image['Id'][7:])
            return image['Id']
        finally:
            docker('image', 'rm', tag)


def restore_source(root, case, source, image, preserve_git, container_name=None):
    store = root / 'store'
    snapshot_id = case['sources'][source]
    snapshot = load_document(store, 'snapshot', snapshot_id)
    baseline = load_document(store, 'baseline', snapshot['baselineId'])
    materialize(baseline, snapshot)
    env = baseline['environment']
    if env['task'] != case['task'] or env['image'] != case['historicalImage']:
        raise ValueError('source/task binding mismatch')
    if case.get('baselineId', baseline['id']) != baseline['id']:
        raise ValueError('wrong task baseline')
    for row in snapshot['operations']['put']:
        if row['kind'] == 'file':
            path = checked_path(object_path(store, row['sha256']))
            if path.stat().st_size != row['bytes'] or digest_file(path) != row['sha256']:
                raise ValueError('snapshot payload missing or corrupt')
    name = container_name or 'swe-restored-' + uuid.uuid4().hex[:12]
    if not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}', name):
        raise ValueError('invalid container name')
    container = docker('run', '-d', '--network=none', '--cpus=4', '--memory=4g', '--init',
                       '--name', name, image, 'sleep', 'infinity').decode().strip()
    try:
        for item in [*env.get('externalInputs', []), *case['tools']]:
            if docker('exec', container, 'sha256sum', item['path']).decode().split()[0] != item['sha256']:
                raise ValueError('environment file mismatch: ' + item['path'])
        index = root / 'indexes' / baseline['id'] if case['recipe'] else None
        result = restore_container(store, snapshot_id, container, preserve_git,
                                   built_image=image, original_index=index, docker_command=lambda args: ['docker', *args])
        return {'container': name, 'source': source, 'snapshot': snapshot_id, 'cwd': env['cwd'],
                'image': image, 'head': result['restoredHead'], 'digests': result['digests']}
    except BaseException:
        docker('rm', '-f', container)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('task', nargs='?', help='omit to list available task and source names')
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parent,
                        help='directory created by prepare.py')
    parser.add_argument('--source', help='source name from the catalog, defaults to the main history')
    parser.add_argument('--purpose', choices=['baseline', 'history', 'question-off', 'question-on', 'result-off', 'result-on'],
                        help='select a task binding; question inputs always retain baseline Git')
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--task-git', dest='task_git', action='store_true', default=None,
                       help='restore recorded Git history, index and refs (default for result viewing)')
    modes.add_argument('--baseline-git', dest='task_git', action='store_false',
                       help='restore task files while retaining Git from the baseline')
    parser.add_argument('--no-cache', action='store_true', help='rebuild Dockerfile steps without using the build cache')
    parser.add_argument('--offline', action='store_true', help='require local pinned images and disable build networking')
    parser.add_argument('--container-name', help='explicit unique name owned by an enclosing runner')
    args = parser.parse_args()
    root = checked_path(args.root.absolute())
    catalog = json.loads((root / 'cases.json').read_text(encoding='utf-8'))
    if args.purpose and args.task is None:
        parser.error('--purpose requires a task name')
    if args.task is None and args.source is None:
        for name, case in catalog.items():
            print(name, *case['aliases'], *case['sources'])
        return
    if args.task is None:
        matches = [name for name, c in catalog.items() if args.source in c['aliases'] or args.source in c['sources']]
        if len(matches) != 1:
            parser.error('source must identify exactly one task')
        args.task = matches[0]
    if args.task not in catalog:
        parser.error('unknown task')
    case = catalog[args.task]
    if args.purpose:
        if args.source:
            parser.error('--purpose and --source are mutually exclusive')
        if args.purpose in ('baseline', 'history'):
            args.source = case['bindings']['taskBaseline' if args.purpose == 'baseline' else 'history']
        else:
            kind, role = args.purpose.split('-')
            args.source = case['bindings']['question' if kind == 'question' else 'results'][role]
    source = args.source or case['main']
    source = case['aliases'].get(source, source)
    if source not in case['sources']:
        parser.error('unknown source for this task')
    question = source in case.get('bindings', {}).get('question', {}).values()
    if question and args.task_git:
        parser.error('question input uses baseline Git; task Git is a result-viewing mode')
    task_git = not question if args.task_git is None else args.task_git
    image = prepare_image(root, case, args.no_cache, args.offline)
    print(json.dumps(restore_source(root, case, source, image, task_git, args.container_name)))


if __name__ == '__main__':
    main()
