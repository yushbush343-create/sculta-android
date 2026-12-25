"""Refusal paths of the SprongMotion provider; no model or binary needed."""
import os, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'ai-worker'))
from providers.motion_sprong import MODEL_FILE, PROVIDERS

provider = PROVIDERS[0]


class Refusals(unittest.TestCase):
    def test_unconfigured_and_wrong_hash(self):
        os.environ.pop('SCULTA_SPRONG_DIR', None)
        self.assertFalse(provider.available()[0])
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / MODEL_FILE).write_bytes(b'not the pinned model')
            os.environ.update(SCULTA_SPRONG_DIR=d, SCULTA_SPRONG_BINARY_SHA256='0' * 64)
            self.assertIn('pinned SHA-256', provider.available()[1])

    def test_request_bounds(self):
        for request, seed in (({'prompt': ''}, 1), ({'prompt': 'walk', 'seconds': 11}, 1), ({'prompt': 'walk'}, -1), ({'prompt': 'a\nb'}, 1)):
            with self.assertRaisesRegex(ValueError, 'must be'):
                provider.run('text-to-motion', request, {}, seed, Path('.'), None, lambda: False)


if __name__ == '__main__':
    unittest.main()
