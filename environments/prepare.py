"""Fetch pinned public inputs and verify/extract the separately supplied resource pack."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import tempfile
import urllib.request
import zipfile

from inventory import checked_path, digest_file

HERE = Path(__file__).resolve().parent


def read(path):
    return json.loads(checked_path(path).read_text(encoding='utf-8'))


def relative(value):
    path = PurePosixPath(value)
    if (not isinstance(value, str) or not value or '\\' in value or ':' in value or '\0' in value
            or path.is_absolute() or any(p in ('.', '..') for p in value.split('/'))
            or any(p.endswith(('.', ' ')) or re.match(r'^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)', p, re.I)
                   for p in value.split('/'))
            or path.as_posix() != value):
        raise ValueError('unsafe resource path')
    return value


def verify(path, row):
    path = checked_path(path)
    if not path.is_file() or path.stat().st_size != row['bytes'] or digest_file(path) != row['sha256']:
        raise ValueError('resource size/hash mismatch: ' + str(path))


def extract(bundle, manifest, output):
    verify(bundle, manifest)
    expected = manifest['files']
    with zipfile.ZipFile(bundle) as z:
        entries = z.infolist()
        if len(entries) != len(expected) or {i.filename for i in entries} != set(expected):
            raise ValueError('resource pack members differ from manifest')
        for entry in entries:
            relative(entry.filename)
            if entry.file_size != expected[entry.filename]['bytes'] or entry.external_attr >> 16 & 0o170000 != 0o100000:
                raise ValueError('resource pack contains an unexpected file type or size')
        for entry in entries:
            target = output / entry.filename
            target.parent.mkdir(parents=True, exist_ok=True)
            with z.open(entry) as source, target.open('xb') as dest:
                shutil.copyfileobj(source, dest)
            verify(target, expected[entry.filename])


def fetch(row, output, cache=None, offline=False):
    name = relative(row['path'])
    target = output / name
    target.parent.mkdir(parents=True, exist_ok=True)
    if cache is not None and (cache / name).exists():
        source = cache / name
        verify(source, row)
        shutil.copyfile(source, target)
        return
    if offline:
        raise FileNotFoundError('offline input missing: ' + name)
    if not row['url'].startswith('https://'):
        raise ValueError('public input must use HTTPS')
    request = urllib.request.Request(row['url'], headers={'User-Agent': 'recall-evaluation-environment/1'})
    with urllib.request.urlopen(request, timeout=90) as source, target.open('xb') as dest:
        size = 0
        while block := source.read(1024 * 1024):
            size += len(block)
            if size > row['bytes']:
                raise ValueError('download exceeds the pinned size: ' + name)
            dest.write(block)
    verify(target, row)


def selected_inputs(cases, acquisitions):
    tasks = set(cases)
    assets = {v for case in cases.values() for k, v in case['recipe'].items() if k != 'Dockerfile'}
    return [row for row in acquisitions['files'] if row['path'] == 'upstream/LICENSE'
            or (row['path'].startswith('upstream/tasks/') and row['path'].split('/')[2] in tasks)
            or (row['path'].startswith('assets/') and row['path'].split('/')[1] in assets)]


def prepare(root, bundle, output, tasks=None, cache=None, offline=False, sources_only=False):
    output = output.absolute()
    checked_path(output.parent)
    if output.exists():
        raise FileExistsError('output must be a new directory')
    catalog = read(root / 'cases.json')
    chosen = tasks or list(catalog)
    if not chosen or len(set(chosen)) != len(chosen) or set(chosen) - catalog.keys():
        raise ValueError('unknown or duplicate task')
    cases = {name: catalog[name] for name in chosen}
    if any(not re.fullmatch(r'[A-Za-z0-9_-]+', name) or case['task'] != name for name, case in cases.items()):
        raise ValueError('invalid task binding')
    acquisitions = read(root / 'acquisitions.json')
    resources = read(root / 'resources.json')
    with tempfile.TemporaryDirectory(prefix='recall-prepare-', dir=output.parent) as tmp:
        stage = Path(tmp) / 'prepared'
        stage.mkdir()
        if not sources_only:
            if bundle is None:
                raise ValueError('--bundle is required for workspace preparation')
            extract(bundle, resources, stage)
        inputs = selected_inputs(cases, acquisitions)
        if sources_only:
            inputs = [row for row in inputs if row['path'].startswith('upstream/')]
        with ThreadPoolExecutor(max_workers=6) as pool:
            # Consume every future so failures cannot be hidden by a completed peer.
            list(pool.map(lambda row: fetch(row, stage, cache, offline), inputs))
        for case in cases.values():
            if case['recipe']:
                path = root / 'recipes' / case['task'] / 'Dockerfile'
                if digest_file(checked_path(path)) != case['recipe']['Dockerfile']:
                    raise ValueError('recipe hash mismatch')
                target = stage / 'recipes' / case['task'] / 'Dockerfile'
                target.parent.mkdir(parents=True)
                shutil.copyfile(path, target)
        (stage / 'cases.json').write_text(json.dumps(cases, indent=2, sort_keys=True) + '\n', encoding='utf-8')
        (stage / 'prepared.json').write_text(json.dumps({'version': 1, 'tasks': sorted(chosen),
            'sourcesOnly': sources_only, 'resourcePack': resources['sha256'] if not sources_only else None,
            'catalogSha256': digest_file(root / 'cases.json'), 'acquisitionsSha256': digest_file(root / 'acquisitions.json'),
            'downloadedOrCachedInputs': len(inputs)}, indent=2) + '\n', encoding='utf-8')
        stage.rename(output)
    return {'output': str(output), 'tasks': len(cases), 'inputs': len(inputs), 'sourcesOnly': sources_only}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--bundle', type=Path, help='resource ZIP distributed with this catalog')
    parser.add_argument('--output', required=True, type=Path, help='new preparation directory')
    parser.add_argument('--task', action='append', help='omit for all tasks')
    parser.add_argument('--cache', type=Path, help='previously fetched inputs in the same public layout')
    parser.add_argument('--offline', action='store_true', help='require every input in --cache; never fetch')
    parser.add_argument('--sources-only', action='store_true', help='fetch task inputs without the workspace pack or tools')
    args = parser.parse_args()
    print(json.dumps(prepare(HERE, args.bundle, args.output, args.task, args.cache, args.offline, args.sources_only)))
