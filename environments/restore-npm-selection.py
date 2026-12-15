"""Reproduce the optional platform packages installed in a historical npm ci."""
import json
from pathlib import Path
import shutil
import sys


def reconcile(root, recorded):
    installed = root / 'node_modules/.package-lock.json'
    current = json.loads(installed.read_bytes())
    original = json.loads(recorded.read_bytes())
    actual = current.pop('packages')
    wanted = original.pop('packages')
    if current != original or any(actual.get(k) != v for k, v in wanted.items()):
        raise ValueError('installed npm packages differ from the historical lock')
    for key in sorted(actual.keys() - wanted.keys(), key=len, reverse=True):
        location = root / key
        if (not actual[key].get('optional') or not key.startswith('node_modules/')
                or '..' in Path(key).parts or location.resolve() != location or not location.is_dir()):
            raise ValueError('unexpected npm installation: ' + key)
        shutil.rmtree(location)
    installed.write_bytes(recorded.read_bytes())


if __name__ == '__main__':
    reconcile(Path.cwd(), Path(sys.argv[1]))
