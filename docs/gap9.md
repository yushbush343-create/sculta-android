# Sculta gap9 roadmap

Branch: gap9-10; base merged-gap1-5 at 1d1d51619330e31e879926472e38d7889c2f0826.

**Owner acceptance (2026-12-24 PHT): Gap 9 development closed at 30/30 owner-accepted (QA78).** The roadmap closure is the owner's scope decision, not a new implementation or test result.

Progress: 25/30 supported software requirements independently verified; 5 owner-accepted as deferred. G9-11 physically validated SSS, G9-13 merged Gap 8 smoke, G9-28 physical thermal/memory measurements, G9-29 full reference quality suite, and G9-30 physical release verification remain deferred. All prior evidence and limitations are retained. Gap6–8, Gap11/12 remain separate branches.

## 4. Gap 9 — Rendering roadmap (30 phases)
- [x] ~~G9-01 **Audit renderer and baseline:** Record device capabilities, existing scene/material formats and reproducible baseline renders.~~
- [x] ~~G9-02 **Backend abstraction:** Define capability negotiation, raster/CPU/compute backends and fallback behavior.~~
- [x] ~~G9-03 **Scene translation:** Preserve transforms, instances, animation, materials, lights and cameras.~~
- [x] ~~G9-04 **Acceleration structures:** Implement or integrate BVH construction, traversal and updates; compare intersections with brute force.~~
- [x] ~~G9-05 **Path tracing integrator:** Progressive Monte Carlo rendering with seeded sampling and convergence tests.~~
- [x] ~~G9-06 **Sampling and light transport:** Importance sampling, next-event estimation, MIS and Russian roulette; validate against reference scenes.~~
- [x] ~~G9-07 **Global illumination:** Indirect diffuse/specular transport, emissive geometry and energy conservation.~~
- [x] ~~G9-08 **Reflections:** Rough and mirror reflections with physically based BRDFs.~~
- [x] ~~G9-09 **Refractions:** Dielectric transmission, IOR, total internal reflection and absorption.~~
- [x] ~~G9-10 **Material integration:** PBR textures, normal maps, metallic/roughness and material fidelity.~~
- [x] ~~G9-11 **Subsurface scattering:** Validated diffusion or random-walk model with adjustable parameters.~~ — **OWNER-ACCEPTED (deferred; not fully verified).**
- [x] ~~G9-12 **Volumetric transport:** Participating media, absorption, scattering and phase functions.~~
- [x] ~~G9-13 **Volumetric lighting:** Fog, shafts, shadows and Gap 8 smoke integration.~~ — **OWNER-ACCEPTED (deferred; not fully verified).**
- [x] ~~G9-14 **Realistic shadows:** Area lights, soft shadows, contact shadows and bias control.~~
- [x] ~~G9-15 **Ambient occlusion:** Raster AO and optional traced AO; avoid double-counting indirect lighting.~~
- [x] ~~G9-16 **Camera model:** Perspective/orthographic, focal length, sensor size and exposure.~~
- [x] ~~G9-17 **Lens effects:** Depth of field, aperture shape, motion blur and optional lens distortion.~~
- [x] ~~G9-18 **Color pipeline:** Linear HDR, tone mapping, display transforms and color-space metadata.~~
- [x] ~~G9-19 **Render passes:** Beauty, depth, normals, albedo, emission, object IDs and lighting AOVs.~~
- [x] ~~G9-20 **Compositor graph:** Typed sockets, graph validation, caching, undo and serialization.~~
- [x] ~~G9-21 **Compositing operators:** Blend, mask, grade, blur, glow, transform and alpha handling.~~
- [x] ~~G9-22 **Denoising:** Integrate compatible denoiser using auxiliary passes; measure detail preservation.~~
- [x] ~~G9-23 **Progressive preview:** Interactive accumulation, invalidation, cancellation and adaptive sampling.~~
- [x] ~~G9-24 **High-resolution stills:** Tiled rendering, bounded memory and HDR/image output.~~
- [x] ~~G9-25 **Animation rendering:** Frame ranges, rational FPS, deterministic evaluation and motion blur.~~
- [x] ~~G9-26 **Render queue:** Pause/resume, checkpoints, failed-frame retry and disk preflight.~~
- [x] ~~G9-27 **Android capability tiers:** Raster preview, supported compute paths and CPU fallback; no assumed hardware RT.~~
- [x] ~~G9-28 **Thermal and memory optimization:** Adaptive budgets, profiling, lifecycle recovery and long-run tests.~~ — **OWNER-ACCEPTED (deferred; not fully verified).**
- [x] ~~G9-29 **Reference quality suite:** Compare against trusted offline reference renders with documented metrics.~~ — **OWNER-ACCEPTED (deferred; not fully verified).**
- [x] ~~G9-30 **Gap 9 release gate:** Full editor workflow, regression, APK and physical-device evidence.~~ — **OWNER-ACCEPTED (deferred; not fully verified).**


## Waves 2–5 evidence and limitations
- Actual worker CPU path trace with deterministic BVH/brute-force parity, MIS, emissive/directional/point/spot lights, GGX metal and dielectric transport, texture maps, thin lens, bounded homogeneous participating medium, linear HDR+AOVs and guided denoising. CPU/raster explicitly distinct; no compute or hardware RT.
- Three snapshot handles transforms, groups, instancing, skin/morph position, material textures, lights. Deformed normals reconstructed; single medium, no nested dielectric stack, unsupported custom shaders explicitly not equivalent. Scene translation and full fidelity remain open. Material overrides saved via GLB extras and independently restored; raster unchanged.
- Actual mobile Chromium live renderer 64×48, 4–8 adaptive samples, native AOV depth and object IDs; compositor changed displayed image, queue cancellation preserved queued settings, project reopen restored adaptive/shutter/queue. Blender 4.3.2 loaded Radiance HDR with max linear 4.875; FFmpeg decoded. Raw SAV1 AOV float/uint precision; not OpenEXR.
- Nine reference scenes real CPU 64×48 12/48 samples: all visible, raw relative RMSE .229–.885; numerical smoke thresholds 5% mean brightness and relative RMSE ≤1.0, not parity. Cornell 128spp vs independent Blender Cycles 128spp: mean .37912/.40086 (5.4% low), correlation .99488, RMSE .17125. Reference 128 vs256 samples relative RMSE .155, own denoise .05878→.04982; rough-metal 128×96 64/128samples, RMSE .05276→.03888, CPU 144.56s under concurrent load, peak process RSS115.8MB. No device claim. Approximate spatial SSS not random-walk or validated BSSRDF.
- Native animation shutter subframes 1/3/5/7 via actual Three pose packets and central AOV; test moving geometry broadens silhouette; stateful cloth/springs/imported mixer explicitly excluded. No Gap8 smoke/animated VFX on this base. Motion blur/high-resolution and reference suite remain partial.
- Commands: node --test tests/gap9*.test.mjs; node tests/gap9-production-app-browser.mjs; node tests/gap9-reference-render.mjs; Blender reference and comparison scripts in tests. Set Chromium/Playwright environment paths.

## Wave 6
- Explicit CPU-only per-material roughness/IOR/transmission/SSS/absorption inspector, clone-on-share and undo history; actual selected mesh override transmission .65, IOR1.4, SSS .15 persists in project save/reopen. GLTFExporter/Loader of material.extras verified; raster opacity unchanged. True HDR equirectangular map samples >1 with luminance-solid-angle importance and MIS. Resolved supported scene/material paths; arbitrary custom shaders remain unsupported.
- Independent traced AO AOV leaves beauty bit-identical; area emitter vs point light test confirms smooth penumbra. Native worker region coordinates and RNG bit-exact with full frame, 7680×4320 logical frame edge 32² region under4MiB; strip sink backpressure. Actual editor tiled Radiance HDR independently FFmpeg decoded; source scanline stream avoids a resident full-frame float buffer, output still capped25MiB. Large physical-device quality/runtime remains open.
- Actual UI animation with two authored transform keys, 3 shutter samples, VP8 48×32 4 frames at24fps; changing rendered frame hashes, project reopen preserved clip timeline, cancellation verified. Host separate 12-frame/12fps 64×40 traced native moving fixture rendered88.12s concurrent; FFmpeg H264 and VP9 independently decoded 12 frames/1s. Not device or app H264 animation pack. Native shutter excludes imported mixer, springs/cloth and live physics. Gap8 not merged.
- Foliage 32/128 samples raw RMSE .03793→.01976 (47.9% reduction), desktop only. Spatial SSS approximation .06656→.03490 denoise; no validated full BSSRDF. 9 reference fixtures + motion, missing heterogeneous smoke and Gap8 VFX remain. A29 quality suite not fully met.
