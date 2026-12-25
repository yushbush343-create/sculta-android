#!/usr/bin/env python3
"""Local CPU text-to-motion with the pinned SprongMotion-14M weights and runtime (docs/gap14-learned-motion.md).

Writes a BVH plus provenance JSON. Import the BVH with the editor's
"Review external SprongMotion-format BVH" option. No network access; the
operator supplies an off-repository runtime checkout and model file.
"""
import argparse, hashlib, json, subprocess, sys, tempfile, time
from pathlib import Path

RUNTIME_REVISION = 'e11fe9ae04cefdf964345670eea0427e4d0049a3'
MODEL_REVISION = 'f1c84bf0819fc408fd27187c3ecfd323e3e9412c'
MODEL_SHA256 = '68fbd311a0d7d75f60508b35254171583c85880e7e124140457b57ac84c5de9d'


def sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--runtime', type=Path, required=True, help='sprongmotion-runtime git checkout, already `make lib`')
    ap.add_argument('--model', type=Path, required=True)
    ap.add_argument('--prompt', required=True)
    ap.add_argument('--seconds', type=float, default=4)
    ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--out', type=Path, required=True, help='output .bvh')
    a = ap.parse_args(argv)
    if not a.prompt.strip() or len(a.prompt) > 300 or not 0.5 <= a.seconds <= 10 or not 0 <= a.seed <= 2147483647:
        sys.exit('Prompt 1-300 characters, seconds 0.5-10, seed 0..2^31-1.')
    if sha256(a.model) != MODEL_SHA256:
        sys.exit('Model file does not match the pinned SHA-256.')
    git = ['git', '-C', str(a.runtime)]
    head = subprocess.check_output(git + ['rev-parse', 'HEAD'], text=True).strip()
    if head != RUNTIME_REVISION or subprocess.check_output(git + ['status', '--porcelain', '--untracked-files=no'], text=True):
        sys.exit('Runtime checkout is not the clean pinned revision.')
    # shortcut: trusts the prebuilt static library in the checkout; rebuild with `make clean lib` if unsure.
    library = a.runtime / 'build' / 'libsprongmotion.a'
    with tempfile.TemporaryDirectory() as tmp:
        exe = Path(tmp) / 'generate'
        subprocess.run(['cc', '-O2', '-ffp-contract=off', '-I', str(a.runtime / 'include'),
                        str(Path(__file__).with_name('gap14-sprong-generate.c')), str(library), '-lm', '-pthread', '-o', str(exe)], check=True)
        started = time.monotonic()
        out = subprocess.check_output([str(exe), str(a.model), a.prompt, str(a.seconds), str(a.seed), str(a.out)], text=True, timeout=600)
        elapsed = time.monotonic() - started
    frames, fps, build = out.strip().split(' ', 2)
    proof = {'model': 'SegerEnd/SprongMotion-14M', 'modelRevision': MODEL_REVISION, 'modelSha256': MODEL_SHA256,
             'runtimeRevision': head, 'librarySha256': sha256(library), 'build': build, 'device': 'cpu',
             'prompt': a.prompt, 'seed': a.seed, 'seconds': a.seconds, 'frames': int(frames), 'fps': int(fps),
             'elapsedSeconds': round(elapsed, 2), 'artifactSha256': sha256(a.out)}
    a.out.with_suffix('.provenance.json').write_text(json.dumps(proof, indent=2) + '\n')
    print(json.dumps(proof))


if __name__ == '__main__':
    main()
