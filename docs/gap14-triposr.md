# Optional single-image learned mesh adapter: TripoSR

**Not run on actual weights.** The current verified image-to-3D path remains the
calibrated visual-hull provider. The optional TripoSR adapter is a real local
inference and editable-mesh integration path, runtime availability remains
false here: no weight files obtained, no CUDA or qualified dependencies.

## Provenance and terms
- Official code: https://github.com/VAST-AI-Research/TripoSR/tree/107cefdc244c39106fa830359024f6a2f1c78871 (MIT; no code copied)
- Official checkpoint: https://huggingface.co/stabilityai/TripoSR/tree/5b521936b01fbe1890f6f9baed0254ab6351c04a (MIT model card; gated access with user details, operator must independently review/accept terms).
- Model card describes curated Objaverse CC-BY training subset; outputs are not a guarantee of third-party rights.
- DINO config only: https://huggingface.co/facebook/dino-vitb16/tree/f205d5d8e640a89a2b8ef0369670dfc37cc07fc2 (Apache-2.0 model card); no DINO weights fetched.
- Checkpoint is **not safetensors**. Original source uses an implicit
  `torch.load` default and calls HF for DINO config; our adapter bypasses
  `from_pretrained`, explicitly invokes `torch.load(..., weights_only=True)`
  with Torch >=2.6, never registers unsafe globals, and limits the exact DINO
  configuration loader to one verified local file. If loading fails, report
  failure; no pickle fallback. All model files byte hashes checked first.

| Local filename | Size | SHA-256 |
|---|---:|---|
| config.yaml | 987 | 74ca708ce086bf68e97709ea6b3d91f14717921c04691e84043f0eb8fcc68e62 |
| model.ckpt | 1677246742 | 429e2c6b22a0923967459de24d67f05962b235f79cde6b032aa7ed2ffcd970ee |
| dino-config.json | 454 | b87c0270b97db085fd82cf114a761fd0f62ae7914fbd407c752a2260646b689c |

## Operator setup
Obtain the exact upstream checkpoint and config only after accepting its
license/access conditions. Copy pinned DINO config.json to dino-config.json.
Set SCULTA_TRIPOSR_SNAPSHOT to their local directory, and SCULTA_TRIPOSR_CODE to
a clean pinned upstream checkout (source SHA above; no changes/untracked/ignored
files allowed). Install reviewed dependency versions in a separate isolated
worker environment. Upstream requirements at this source revision include
OmegaConf 2.3.0, Pillow 10.1.0, einops 0.7.0, transformers 4.35.0,
trimesh 4.0.5, torchmcubes, rembg, huggingface-hub, imageio; upstream unpinned
native extension and transitive dependency compatibility/license audit remains
pending. Do not install automatically or use unreviewed native dependencies.
Torch >=2.6 is required for the weights-only loader. CUDA required, upstream
estimates ~6GB VRAM, not a target phone. Sandbox worker with no network; its
third-party local dependencies are trusted executable code, not a sandbox.
No physical-device inference or performance claimed.

## Integration and test scope
Optional provider `triposr` advertises image-to-3d only when exact local source,
files and dependency checks pass. Accepts one alpha-masked or explicitly
background-keyed photo (16MP maximum), crops foreground and composites it
onto a 512-square neutral backplate. Bounded 128 marching-cubes resolution and
8192 renderer chunk size; postfits explicit dimensions, shifts Y to ground,
removes zero-area/duplicate triangles, preserves vertex colors in linear RGB,
rejects oversized/malformed geometry. No hidden-geometry certainty, texture
atlas, camera calibration or orientation/quality proof until actual inference.
Cancellation can occur between costly encoding and extraction stages only.

`python tests/gap14-triposr-worker.py`: four tests passed, actual preprocessing
without model plus numerical mesh conversion and rejection tests. Does not
test learned extraction, model memory, or actual learned result quality.
