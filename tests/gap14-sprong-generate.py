"""Refusal paths of the SprongMotion generator; no model or runtime needed."""
import subprocess, sys, tempfile, unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts/gap14-generate-sprong.py'


class Refusals(unittest.TestCase):
    def run_with(self, *extra):
        with tempfile.TemporaryDirectory() as d:
            model = Path(d) / 'wrong.gguf'
            model.write_bytes(b'not the pinned model')
            return subprocess.run([sys.executable, str(SCRIPT), '--runtime', d, '--model', str(model), '--out', d + '/x.bvh', *extra],
                                  capture_output=True, text=True)

    def test_wrong_model_hash(self):
        r = self.run_with('--prompt', 'walk')
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('pinned SHA-256', r.stderr)

    def test_bounds(self):
        self.assertIn('seconds 0.5-10', self.run_with('--prompt', 'walk', '--seconds', '11').stderr)


if __name__ == '__main__':
    unittest.main()
