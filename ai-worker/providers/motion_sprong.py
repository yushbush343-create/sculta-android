"""Local CPU text-to-motion: pinned SprongMotion-14M weights run by an operator-built binary.

SCULTA_SPRONG_DIR holds the model file and the `generate` binary built from
motion_sprong.c and the pinned runtime. SCULTA_SPRONG_BINARY_SHA256 is the
digest the operator recorded at build time. See docs/gap14-learned-motion.md.
"""
import hashlib
import os
import subprocess
from pathlib import Path

MODEL_FILE = 'SprongMotion-14M-v1.0-Q8_0.gguf'
MODEL_SHA256 = '68fbd311a0d7d75f60508b35254171583c85880e7e124140457b57ac84c5de9d'
MODEL_REVISION = 'f1c84bf0819fc408fd27187c3ecfd323e3e9412c'
RUNTIME_REVISION = 'e11fe9ae04cefdf964345670eea0427e4d0049a3'


def _sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class SprongMotion:
    id = 'sprong-motion'
    operations = ['text-to-motion']
    license = 'Apache-2.0 weights and runtime; training data attributions in docs/gap14-learned-motion.md'
    model = 'SegerEnd/SprongMotion-14M'
    revision = MODEL_REVISION
    hardware = 'CPU, about 100 MB RAM'

    def _files(self):
        root = os.environ.get('SCULTA_SPRONG_DIR')
        expected = os.environ.get('SCULTA_SPRONG_BINARY_SHA256', '')
        if not root or not expected:
            raise ValueError('Configure SCULTA_SPRONG_DIR and SCULTA_SPRONG_BINARY_SHA256.')
        model, binary = Path(root) / MODEL_FILE, Path(root) / 'generate'
        for path, digest in ((model, MODEL_SHA256), (binary, expected)):
            if path.is_symlink() or not path.is_file() or _sha256(path) != digest:
                raise ValueError(path.name + ' is missing or does not match its pinned SHA-256.')
        return model, binary, expected

    def available(self):
        try:
            self._files()
        except (ValueError, OSError) as exc:
            return False, str(exc) if isinstance(exc, ValueError) else 'Model directory unreadable.'
        return True, 'Pinned model and operator binary verified.'

    def run(self, op, input, files, seed, out, progress, cancelled):
        if op != 'text-to-motion' or files or not isinstance(input, dict) or not {'prompt'} <= set(input) <= {'prompt', 'seconds'}:
            raise ValueError('Supply a motion prompt, optional seconds and no files.')
        prompt, seconds = input['prompt'], input.get('seconds', 4)
        if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 300 or any(ord(c) < 32 for c in prompt):
            raise ValueError('Prompt must be 1-300 printable characters.')
        if type(seconds) not in (int, float) or not 0.5 <= seconds <= 10 or type(seed) is not int or not 0 <= seed <= 2147483647:
            raise ValueError('Seconds must be 0.5-10 and seed 0 to 2147483647.')
        model, binary, digest = self._files()
        if cancelled():
            raise RuntimeError('Cancelled')
        path = out / 'motion.bvh'
        # Cancellation and timeout of the whole sandbox are enforced by the worker.
        done = subprocess.run([str(binary), str(model), prompt, str(seconds), str(seed), str(path)],
                              capture_output=True, text=True, timeout=600)
        if done.returncode or not path.is_file():
            raise RuntimeError('Motion runtime failed.')
        frames, fps, build = done.stdout.strip().split(' ', 2)
        progress(1, 'Motion ready')
        return {'assets': [{'name': 'motion.bvh', 'kind': 'motion', 'mime': 'text/x-bvh'}],
                'metrics': {'frames': int(frames), 'fps': int(fps)},
                'warnings': [],
                'settings': {'device': 'cpu', 'seconds': seconds, 'modelSha256': MODEL_SHA256,
                             'runtimeRevisionExpected': RUNTIME_REVISION, 'binarySha256': digest, 'build': build[:100]}}


PROVIDERS = [SprongMotion()]
