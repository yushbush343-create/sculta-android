# G6.02 skeletal sampling comparison

Run `node --expose-gc scripts/gap6-skeletal.mjs` with the prepared app vendor directory. The fixture generates all keys in memory. It uses Sculta at d53945c and the existing MIT-licensed Three.js r180 bundle. No new APK code, model weights, datasets or assets are required. Both samplers work offline.

Two clips each have 64 local bone transforms with 65 keys across four seconds. Quaternions alternate signs. Both paths sample both clips for every joint. A shared harness blends translation and scale linearly, applies shortest-path quaternion interpolation, and multiplies parent and local matrices down a binary tree. Joint weights repeat 0, ¼, ¾ and 1. The timed sweep ramps the overlay weight from 0 to 1 in 257 frames. This isolates the sampler choice under a common workload. It does not test a production graph, AnimationMixer, inverse bind matrices, skinning or rendering.

The correctness pass compares every world matrix element at three fixed overlay weights across the sweep plus seeks before and after the clip, a backward seek, either side of a key and a return to zero. The maximum absolute difference was 1.93 × 10⁻⁶ in both runs, below the 10⁻⁵ assertion. An initial experiment without normalizing both sampled quaternions before blending reached 1.83 × 10⁻⁴. Keep the normalization step when adapting float32 samples. Agreement between samplers cannot validate the shared blend math independently.

## Measurements

Linux x64, Node v24.22.3, two invocations. Each cell gives the first and second observations.

| Sampler | Setup ms | 257 frames ms | Additional retained MiB |
| --- | ---: | ---: | ---: |
| Sculta compileAnimationTrack | 24.91 / 10.75 | 42.76 / 41.68 | 2.78 / 2.78 |
| Three track interpolants | 7.73 / 4.65 | 6.20 / 6.35 | 0.72 / 0.73 |

Each backend runs in a separate process. Setup is the median of nine builds after one warmup. Memory estimates use the change in heapUsed plus arrayBuffers after explicit GC divided by nine retained builds, excluding source keys. This is neither peak memory nor process RSS. Playback takes the median of seven sweeps after three warmups. Cloud scheduling and GC particularly affect setup times.

Three is a strong candidate for cached linear playback. Its interpolants reuse output buffers, so consumers retaining poses must copy values. Keep authored Sculta keys for editing and precise times. Before switching playback, test float32 key collisions, curve baking, cache invalidation and actual WebView costs. No ozz timings are claimed. The checkout lacks an installed ozz library and CMake. A pinned native or WASM build and an equivalent fixture are still needed for that comparison. Device, visual and binary-size comparisons remain open.
