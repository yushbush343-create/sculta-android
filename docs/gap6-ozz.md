# G6.02 native ozz sampling experiment

This offline host test measures how much the default ozz runtime encoding and sampler change Sculta's synthetic motion. It uses the [MIT-licensed upstream revision](https://github.com/guillaumeblanc/ozz-animation/blob/744eb9d99f606eda849acb0b1204f7a3dc20bca1/LICENSE.md) without modifications. No upstream source, binaries or sample assets ship with Sculta from this test.

## Reproduce

Start in the project root with the vendor Three.js r180 files prepared. Use Bash on Linux with CMake, GNU Make, g++, curl, tar and Node. Only fetching the archive needs network access.

```bash
set -eo pipefail
root=$(mktemp -d)
rev=744eb9d99f606eda849acb0b1204f7a3dc20bca1
curl -fsSL "https://codeload.github.com/guillaumeblanc/ozz-animation/tar.gz/$rev" |
  tar xz -C "$root" --strip-components=1
cmake -S "$root" -B "$root/build" -DCMAKE_BUILD_TYPE=Release \
  -Dozz_build_{tools,fbx,gltf,samples,howtos,tests,postfix}=OFF
cmake --build "$root/build" --target ozz_animation_offline -j4
bash scripts/gap6-ozz/compile.sh "$root"
node scripts/gap6-ozz/compare.mjs "$root/build/sample"
node --expose-gc scripts/gap6-skeletal.mjs
```

## Host observations

2026-12-23 UTC, Sculta animation core from d53945c, AMD EPYC 9V74 x86-64, g++ 14.2.0, CMake 3.31.6, Node 24.22.3. The harness feeds both 64-joint clips directly from the JS fixture into AnimationBuilder, including all 65 keys per track and the alternating quaternion signs. SamplingJob evaluates both clips at 257 successive times over four seconds. JS applies the same mask, quaternion normalization, slerp and binary-tree forward kinematics to each backend. Four blend weights per time (0, 0.5, 1 and time/4) give 65,792 joint comparisons, including duplicate endpoint weights.

| Measurement | Result |
|---|---:|
| Maximum absolute world matrix element difference vs Sculta | 0.00135747 |
| Maximum world position distance in fixture units | 0.00077467 |
| RMS world position distance in fixture units | 0.00021263 |
| Two runtime clips, sum of Animation::size() | 225,768 bytes |
| Unstripped host executable including offline builder | 137,144 bytes |
| Single build and context setup, excluding input parsing | 7.671 ms |
| Median native sampling sweep, seven runs after three warmups | 0.494 ms |

The native timer excludes data transfer, blending, matrix composition and hierarchy traversal. It cannot establish a speedup over the JS full sweep. Clip bytes exclude caches, raw keys and output poses. Neither byte measurement predicts APK size or peak RAM.

The maximum matrix difference exceeds the JS benchmark's 1e-5 tolerance. The native harness uses 0.01 only to catch gross decoding regressions. Keep ozz experimental pending a motion-specific error budget, visual review and end-to-end mobile measurements including bridge costs. This test does not isolate compression from interpolation error or evaluate ozz's own blending.
