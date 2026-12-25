# G14.19: learned texture generation on CPU

Real inference with the pinned SDXL base 1.0 weights on CPU (device=cpu, float32). No GPU, no CUDA run, no phone.

## Update after review (80b36bc9)
The first images below, drawn at 512 px, had grey bricks and a black grid. The provider now draws at 1024 px and scales down to the 512 px contract size, and the prompt prefix no longer asks for a squared swatch. Same prompts and seeds, through the worker and sandbox:

| prompt | seed | time | PNG SHA-256 |
|---|---|---|---|
| brick | 7 | 1115 s | 89b327a4... |
| wood | 11 | 1024 s | d202cc6d... |

`brick-1024-seed7.png` and `wood-1024-seed11.png` match their prompts with no grid. Not repeated on this version: same-seed repeat, seam metrics and mesh renders. In the real editor (Chromium), Apply, undo, redo, save and reopen worked on a UV atlas cube with the local brick recipe. Applying one of these neural images there was not finished: work was stopped at the owner's request.

The sections below describe the earlier 512 px version.

## Change
- `SCULTA_AI_ALLOW_CPU=1` lets the texture provider run without CUDA. Without it, behaviour is as before. CUDA path unchanged apart from `device`/`dtype` in settings.
- CPU loads one large stage at a time (text encoders, then UNet, then VAE).
- With the opt-in, the sandbox limits rise from 900 s to 14400 CPU seconds and 3600 s wall. The first run took 1106 s, so the old limits would not have allowed it.

## Setup
- Host: 4 vCPU Xeon (AVX-512, no BF16/AMX), 15 GB RAM. bubblewrap, Linux 6.18.
- torch 2.7.1+cpu, diffusers 0.34.0, transformers 4.53.3, safetensors 0.5.3, accelerate 1.8.1.
- Model `stabilityai/stable-diffusion-xl-base-1.0` at `462165984030d82259a11f4367a4eed129e94a7b`; only the 17 files pinned in `texture_sdxl.py` were fetched, and `_verify` passed (SHA-256 for weights, Git blob IDs for configs).
- `SCULTA_SDXL_LICENSE_ACCEPTED=1` was set for this run by the agent doing the test. The model is not gated; the operator of a real deployment still has to review the Open RAIL++-M terms.

## Runs
All through the running worker's HTTP API and the bubblewrap sandbox (code including the security branch merge), 512 px, 25 steps (the editor requires 25).

| run | prompt | seed | job time | PNG SHA-256 |
|---|---|---|---|---|
| API | weathered red brick wall with grey mortar | 7 | 1106 s (shared machine) | caa5612203084e979658c2ad81dbef0d33acf675e78283958a65433be4dba0c4 |
| editor job client | same | 7 | 460 s | identical |
| API | oak wood planks with visible grain | 11 | 322 s | 38a5072652126282db5c52d6fb6a43c33f40986ff9e6890e7ef8fe8d3ab11d18 |

Same-seed repeat was byte-identical on this host. The model process used about 10.5 GB RSS.

## Editor path
`docs/gap14-evidence/texture/editor.py` runs the shipped modules in headless Chromium: `createAiJobClient` -> worker -> `workerMaterialPreview` (manifest, PNG and hash checks) -> `generateSurfaceTexture` on a box with a 3x2 UV atlas. The page is blank with `three@0.180.0` from npm: the app shell, its buttons and Apply were not exercised because the engine is not built here.
Result: 220900 covered texels, 0 overlap, 14075 seam pixels corrected.

## Seam error
`pairedSeamMetrics` colour delta, 0-255, mean / max. raw = model PNG mapped straight to the UVs; tiled = mirrored tiling; surface = surface-space bake with seam correction. Box: 12 seam edges, 96 samples. Cylinder: 1 wrap seam, 8 samples, positions rounded to 1e-5 so the metric can pair it.

| source | box raw | box tiled | box surface | cylinder raw / tiled / surface |
|---|---|---|---|---|
| brick | 41.3 / 147.1 | 26.1 / 103.2 | 4.0 / 16.7 | 28.2 / 0 / 0 |
| wood | 19.4 / 73.0 | 14.8 / 93.8 | 3.5 / 25.8 | 87.4 / 0 / 0 |
| reference stripes | 60.0 / 129 | 51.4 / 104.7 | 4.4 / 23.0 | 70.0 / 0 / 0 |

## What the images show (looked at)
- Brick: weak match. A clean tiled grid, many bricks grey, white mortar, nothing weathered.
- Wood: partial match. Oak colour and grain are right, but heavy black grid lines make it read as square panels, not planks.
- Box seams: much smaller after the bake but still visible as pattern breaks at cube edges. The bake also repeats the pattern much more finely than the raw mapping, which hides detail. Cylinder wrap seam is not visible after tiling or baking.

## Reference input
The model provider is text-only and rejects files. "Reference" is covered by the editor's local path: a reference image is tiled or surface-baked without any neural step. Run here with a drawn stripe image (`reference-compare.jpg`); it is not image-conditioned generation. The title says "Prompt/reference", which this meets only if local reference projection counts.

## Limits
Diffuse colour only; other PBR maps are procedural estimates. Minutes per image on CPU. Two prompts are not a quality benchmark. GPU inference and on-device behaviour are not verified. The worker ran as root; the security branch notes its process limit does not bind root.

Evidence: `docs/gap14-evidence/texture/` (images, job status, metrics, scripts; script paths are placeholders).
