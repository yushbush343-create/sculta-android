# Gap 14 prompt generation: evidence and provenance

## Implemented paths
- Offline prompt adapter (no model inference or external request) reuses Sculta's
  existing procedural architecture and foliage engines and its indexed geometry
  kernels. Four supported families: house/building, tree, vessel/vase and lantern.
  The parser refuses unknown or ambiguous object types and negative prompts;
  descriptions, seeds, limited style/keywords and explicit XYZ dimensions drive
  the bounded geometry. A matched family is not evidence that every adjective in
  a free prompt was interpreted. Output is an editable, indexed multi-material
  mesh at Y=0; dimensional constraints are post-generation scale transforms.
  Geometry has independently authored UVs (may tile/overlap), not a production
  texture atlas. A lantern inset is solid frosted material, not real light or
  transparent/flame simulation.
- Offline and learned preview use the same validated JSON mesh boundary and
  material groups, with a bounded projected-triangle canvas preview. Dense
  previews may be sampled; full validated geometry is inserted with one undo
  operation only after a separate insert action. A project change invalidates
  pending previews. Splat-only manifests are rejected. Worker results are
  digest-verified by the authenticated job client before parsing.
- Optional learned model: Shap-E direct text-to-mesh adapter, **not run yet**.
  It requires an authorized operator to install pinned local weights and an
  isolated CUDA worker. It never downloads weights or dependencies
  automatically and uses local safetensors only. No arbitrary code execution
  through `trust_remote_code`. Negative prompts unsupported. Styles are
  prompt adjectives, not guarantees; generated vertex colors are not texture
  maps or production PBR. Generation stages check cancellation between latent
  sampling and mesh decoding; the upstream pipeline lacks a per-step callback
  at this pin, so a running stage may not stop immediately.
- Explicit XYZ dimensions are post-rescaled, not physical measurement.
  The optional learned path refuses a collapsed mesh and strips demonstrably
  degenerate/duplicate faces before reporting metrics. It is not a manifold /
  self-intersection / animation-quality guarantee.

## Provenance candidate: Shap-E

| Item | Pin / source | License / requirement |
|---|---|---|
| Original repository | https://github.com/openai/shap-e/tree/50131012ee11c9d2617f3886c10f000d3c7a3b43 | MIT project license; no source copied |
| Weights and configuration | https://huggingface.co/openai/shap-e/tree/7bd337afdea1c17842e1c3cc45c4e268356dba40 | Model card declares MIT. Training data rights and generated third-party asset similarity are not guarantees. No redistribution by Sculta. |
| Pipeline reference | https://github.com/huggingface/diffusers/blob/v0.34.0/src/diffusers/pipelines/shap_e/pipeline_shap_e.py | Apache-2.0; installed dependency, no vendored code |
| Dependencies | diffusers==0.34.0, transformers==4.53.3, torch==2.7.1, safetensors==0.5.3, accelerate==1.8.1; isolated environment | Primary dependency pins; transitive audit / lock / CUDA compatibility still pending; not installed by the app. |

Exact safetensor file sizes and SHA-256 from the pinned Hugging Face revision,
validated before model load (total 1,331,358,346 bytes, excluding configs):

| File | Bytes | SHA-256 |
|---|---:|---|
| prior/diffusion_pytorch_model.fp16.safetensors | 631435880 | 04ad95e7374796a817f5b5a32b885be457b013ffdadf5da2f99883886f417aac |
| renderer/diffusion_pytorch_model.fp16.safetensors | 452597858 | 394d52e159447b2bfb944d3bfa4f438180b72ba40644dc4c730282e7a9b62c65 |
| text_encoder/model.fp16.safetensors | 247324608 | fc42badf529dd83f2f7c3d20fe6bda1e22036162f37c4c668b9e130884e20561 |

The model snapshot contains legacy pickle files and a stale dual renderer entry.
The adapter explicitly loads the safe renderer from renderer/, and uses explicit
local Diffusers and Transformers classes rather than loading the stale index.
Set `SCULTA_SHAPE_E_SNAPSHOT` to a trusted local snapshot matching the above
revision; fetch only pinned configs/tokenizer and three safetensors after
operator approval. The worker's health endpoint reports unavailability until
the exact weights/dependencies and CUDA are present. The SHA checks run on actual
execution. No claim of learned generation pass without actual inference,
cross-device reproducibility, measured hardware peak memory and real renders.

## Reproducible tests
- `node --test tests/gap14-generation.test.mjs`
- `python tests/gap14-generation-worker.py`
- `CHROMIUM_EXECUTABLE_PATH=/path/to/chromium python tests/gap14-generation-touch.py`
  (actual editor and preview, mobile-size simulated touch; not physical Android)
- Future actual learned acceptance: run worker with installed audited CUDA
  dependencies and SHA-verified snapshot, submit e.g. "a brass lantern" with
  seed 17, run twice, validate output mesh, record wall time and peak memory,
  verify editor import/save/reopen/export; assess quality with multiple views.
  Without inference, do not close G14.05.

## Offline default benchmark (seed 17)
| Prompt | Vertices | Triangles | Size XYZ | Materials |
|---|---:|---:|---|---:|
| stone house | 7098 | 3548 | 8 × 5 × 6 | 5 |
| oak tree | 4820 | 6972 | 4 × 6 × 4 | 3 |
| blue ceramic vase | 3528 | 6720 | .35 × .60 × .35 | 1 |
| brass lantern | 756 | 816 | .27 × .50 × .27 | 2 |

These are real generated procedural meshes, not learned-model benchmark outputs.

## Optional Shap-E worker setup (operator action required)
On a CUDA workstation, use an isolated Python 3.11/3.12 environment, audit the
transitive dependencies and verify the matching CUDA wheel variant before
installing. This is a documented opt-in workflow; no installation or model
download happened in our tests.

```sh
python3 -m venv .venv-shape-e
. .venv-shape-e/bin/activate
# Choose the appropriate CUDA wheel index from the official PyTorch guidance.
pip install 'torch==2.7.1' 'diffusers==0.34.0' 'transformers==4.53.3' \
  'safetensors==0.5.3' 'accelerate==1.8.1'
# After licensing/dependency review and explicit operator authorization,
# prepare only this pinned revision; allow patterns exclude all .bin files.
python - <<'PY'
from huggingface_hub import snapshot_download
p=snapshot_download('openai/shap-e',revision='7bd337afdea1c17842e1c3cc45c4e268356dba40',
    local_dir='/path/to/fresh/staging-model',
    allow_patterns=['prior/config.json','renderer/config.json',
      'text_encoder/config.json','scheduler/scheduler_config.json',
      'tokenizer/vocab.json','tokenizer/merges.txt','tokenizer/tokenizer_config.json',
      'tokenizer/special_tokens_map.json','prior/diffusion_pytorch_model.fp16.safetensors',
      'renderer/diffusion_pytorch_model.fp16.safetensors','text_encoder/model.fp16.safetensors'])
print(p) # Ordinary staging files; verify and install into a fresh directory below.
PY
```

Use a fresh `local_dir`; Hugging Face default cache snapshots contain links to blobs,
which the offline verifier rejects. See [download documentation](https://huggingface.co/docs/huggingface_hub/v0.34.3/en/package_reference/file_download).
Verify the exact pinned local files (including eight config/tokenizer SHA-256
hashes) without network access:

```sh
python scripts/gap14-verify-shap-e.py /path/to/fresh/staging-model
# Copy only the eleven allowlisted verified files into a fresh
# destination after reviewing the model license. It verifies again after copying.
python scripts/gap14-verify-shap-e.py /path/to/fresh/staging-model \
  --install-to /path/to/fresh/verified-model --accept-model-license
```

The script never downloads anything, does not install dependencies, does not
copy legacy pickle files/unknown files, and refuses overwriting a destination.
Verification is not an inference test. The worker also checks exact weight and
configuration hashes before loading and refuses extra unverified files in
model component directories. Use the clean installer destination for inference,
not the full upstream cache. No actual model snapshot was obtained or
tested in this environment.

Set `SCULTA_SHAPE_E_SNAPSHOT=/path/to/fresh/verified-model` and start the
documented authenticated worker.
Use its health endpoint to check availability, then refresh provider list in AI
Studio, review the exact endpoint, permit the prompt upload, select Shap-E and
generate an actual preview. This needs the listed 1.33 GB of weights plus
runtime memory, not suitable for inference directly on the target phone.

## Actual editor results (Chromium, mobile-size simulated input)
- `tests/gap14-generation-touch.py`: four prompt previews, actual nonblank
  canvas output, real viewport insertion, editable topology, one native undo
  step and undo restoring object count. No phone test.
- `tests/gap14-generation-roundtrip.py`: generated four standalone GLBs,
  1080-square geometry-preview images and cumulative native project files,
  reopened each project through the real native file-picker callback and
  confirmed mesh class, editable topology, exact vertex and triangle counts,
  material counts and seed/provider provenance.
  Output directory configurable by `SCULTA_GENERATION_OUTPUT`.
- Preview initially showed painter-sort occlusion artifacts in the house.
  Bounded 1080-square z-buffer raster now resolves overlapping triangles;
  an ordering-independent overlapping-face test verifies the depth rule.
- Multi-material project safety: grouped parts use at most eight slots with
  bounded geometry; architectural tones sharing physical response use exact
  vertex tint to preserve their visible colors across a project roundtrip.
- Generation CPU time (100%-sized default assets, one Chromium run, not a
  mobile or GPU benchmark): house 50.7 ms; tree 217.5 ms; vase 461 ms; lantern
  96.4 ms. All four seed-17 assets retained exact vertex/triangle counts and
  material slots on reopen.
- Focused automated suites: 10 JavaScript tests passed (including actual
  Three.js geometry, validation, permission denial, cancelled/stale results
  and depth rendering); 5 Python availability/input tests passed. No learned
  model inference; no physical Android or actual Roblox Studio import.
- Independent Blender 4.3.2 import of all four standalone GLBs:
  `blender -b --factory-startup --python-exit-code 1 -P tests/gap14-generation-blender.py`.
  All four imported as one mesh each with exact triangulated faces
  (3548, 6972, 6720, 816) and material counts (5, 3, 1, 2). This is
  interchange evidence, not visual parity or Roblox Studio verification.


### Machine-readable generation benchmark evidence
`docs/gap14-generation-benchmarks.json` records the four actual procedural
benchmarks, per-file size and SHA-256, origin/seed/settings, exact native-project
roundtrip geometry, Blender verification, and PNG size. Regenerate from the
actual evidence directory with:

```sh
python scripts/gap14-generation-manifest.py /tmp/g14/generation-bench \
  --output /tmp/g14/generation-bench/manifest.json
python tests/gap14-setup.test.py
```

The manifest builder refuses a partial benchmark set or inconsistent
editor/GLB/Blender counts/provenance; all four assets are explicitly procedural,
not learned inference. The five focused offline setup/manifest tests passed;
license review and actual model execution remain separate gates.

## Bounded candidate batch (Wave 6)
Generate three offline candidates from consecutive seeds (wrap at 2^31);
the same dimensions and supported style stay applied. A candidate selector
previews the chosen result, no geometry is inserted automatically, and only
the explicitly selected candidate is inserted as one undo step. The operation
yields between candidates and cancellation/project changes invalidate results.
The bounded helper supports 2–4 candidates and caps total geometry scalar
count at two million. Remote/billed models are intentionally not batch
submitted. Neither Shap-E nor the offline rules implement negative prompts;
requests containing them are rejected with a clear message.
The node test suite covers deterministic and differing geometry, exact bounds,
seed wrap and cancelled/stale candidates.
Actual mobile-size Chromium touch verification passed:
`CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/gap14-generation-variants-touch.py`.
Three visible candidates, unchanged scene object count prior to insert, distinct
canvas preview when selecting seed 23, then exactly one editable low-poly vase
inserted with the selected seed and exact 2 × 3 × 1 bounds. All 12 focused JS
tests passed. No external generation, physical Android, or learned inference.

## Authorized Colab T4 capability check (fourth swarm)

Actual eligible T4 runtime allocated with owner approval. NVIDIA reported
Tesla T4, 15,360 MiB; a CUDA tensor computation ran successfully (Torch
2.14.1+cu130, Python 3.13). Pinned public Shap-E revision and MIT model-card
license confirmed, not gated. However, the host denied user/network namespace
creation (`unshare -Urn`: Operation not permitted); pinned Python 3.12
environment lacked pip/ensurepip, and installed Torch/Diffusers versions did
not match the adapter. As required by the security contract, no direct
provider invocation or weakened sandbox was attempted, no weights downloaded,
no model inferred. The new test runtime was released after the probe. G14.05
remains open pending a compatible operator-controlled isolated worker. Offline
provider readiness auditing and rejection of linked model files added:
```sh
python ai-worker/provider_audit.py
python tests/gap14-provider-audit.py
python tests/gap14-generation-worker.py
```

### Focused learned-pipeline fixes (ninth swarm)

The pinned Diffusers 0.34.0 renderer [already converts its vertex RGB to linear](https://github.com/huggingface/diffusers/blob/v0.34.0/src/diffusers/pipelines/shap_e/renderer.py#L1034-L1048).
The worker now preserves those values instead of applying a second conversion.
It drops geometric degeneracies and duplicate faces, compacts orphan points and
aligned colors before fitting the actual referenced surface to the requested
XYZ size, and checks the effective CLIP token budget including style/special tokens.
The offline evidence verifier rejects degenerate faces, duplicate faces, orphan
vertices, and invalid material metadata even when the artifact digest is correct.
The native preview and direct insertion check the pinned learned provenance,
request/asset binding, grounding and size rather than silently refitting wrong
learned geometry. A source-root link and linked cache components are rejected by
setup. These are actual normalization, transport and editor tests with synthetic
decoded geometry, not learned neural output.
