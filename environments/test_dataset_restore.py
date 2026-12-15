import json
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch

import portable_restore as runtime


class DatasetRestoreTests(unittest.TestCase):
    def test_manifest_can_resolve_to_a_different_local_image_id(self):
        ref = 'ghcr.io/example/task@sha256:' + 'a' * 64
        image = {'RepoDigests': [ref], 'Os': 'linux', 'Architecture': 'amd64',
                 'Config': {}, 'Id': 'sha256:' + 'b' * 64}
        case = {'task': 'synthetic', 'recipe': {}, 'upstream': ref, 'historicalImage': 'sha256:' + 'a' * 64,
                'config': runtime.config_fields(image)}
        with patch.object(runtime, 'inspect_image', return_value=image):
            self.assertEqual(runtime.prepare_image(Path('.'), case), image['Id'])
            image['RepoDigests'] = []
            with self.assertRaisesRegex(ValueError, 'digest'):
                runtime.prepare_image(Path('.'), case)

    def test_only_extra_optional_packages_are_removed(self):
        reconcile = runpy.run_path(str(Path(__file__).with_name('restore-npm-selection.py')))['reconcile']
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            extra = root / 'node_modules/extra'
            extra.mkdir(parents=True)
            data = {'packages': {'node_modules/required': {'version': '1'}}}
            frozen = root / 'historical.json'
            frozen.write_text(json.dumps(data), encoding='utf-8')
            installed = root / 'node_modules/.package-lock.json'
            data['packages']['node_modules/extra'] = {'version': '2'}
            installed.write_text(json.dumps(data), encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'unexpected npm'):
                reconcile(root, frozen)
            self.assertTrue(extra.exists())
            data['packages']['node_modules/extra']['optional'] = True
            installed.write_text(json.dumps(data), encoding='utf-8')
            reconcile(root, frozen)
            self.assertFalse(extra.exists())
            self.assertEqual(installed.read_bytes(), frozen.read_bytes())
