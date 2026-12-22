# Gap 5 Rigging Benchmarks (§9)

**Branch:** `gap5-benchmarks` (worktree `sculta-gap5-benchmarks`)  
**Updated:** 2026-12-22  
**Files owned:**
- `tests/fixtures/gap5-benchmark-projects.mjs`
- `tests/gap5-benchmarks.test.mjs`
- `docs/gap5-notes/benchmarks.md`

## Environment & commands

- **Node:** `v22.23.5` (remote Linux VM; CPU timings vary under parallel load, both unloaded and loaded observations noted where relevant)
- **Engine / WASM:** Symlinked prepared engine from `sculta-gap5` (`sculta.wasm`, Three.js `0.180.0`, manifold-3d `4.0.0`, meshoptimizer `0.23.0`, jolt-physics)
- **Standalone benchmark command:**
  ```bash
  node --test tests/gap5-benchmarks.test.mjs
  ```
- **Full regression command:**
  ```bash
  npm run check
  ```

All 16 generated `.scultaproject` records use **schema v5** (`format: "sculta-project"`, `version: 5`) with `sculta.rig-ext` v1 extension metadata, deterministic IDs (`bench-*`), and fixed ISO timestamp `2026-12-22T00:00:00.000Z`. Every project passes `serializeProject` → `parseProject` round-tripping and `validateRigDocument(..., { target: 'generic' })` with **0 errors**.

---

## 1. Benchmark project inventory (§9 #1–#6)

| §9 | Project ID | Bones | Verts | Tris | Tracks | Influences | JSON bytes | Validation errors | Cross-limb leak |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| §9 #1 | `blocky-humanoid` | 12 | 56 | 84 | 6 | 4 | 28,850 | 0 | 0 |
| §9 #2 | `organic-humanoid-standard` | 21 | 534 | 1,024 | 12 | 4 | 124,503 | 0 | 0 |
| §9 #2 | `organic-humanoid-broad-asym` | 21 | 534 | 1,024 | 12 | 4 | 125,610 | 0 | 0 |
| §9 #3 | `quadruped-monster` | 19 | 394 | 744 | 9 | 4 | 107,510 | 0 | 0 |
| §9 #3 | `spider-8-leg` | 26 | 480 | 888 | 10 | 4 | 154,830 | 0 | 0 |
| §9 #3 | `six-armed-monster` | 26 | 506 | 952 | 8 | 4 | 99,984 | 0 | 0 |
| §9 #4 | `winged-tailed-creature` | 15 | 334 | 624 | 11 | 4 | 236,182 | 0 | 0 |
| §9 #5 | `facial-rig-expressions` | 14 | 40 | 64 | 13 | 4 | 57,236 | 0 | 0 |
| §9 #6 | `motion-idle` (2.0 s @ 30 Hz baked) | 17 | — | — | 17 | — | 544,879 | 0 | 0 |
| §9 #6 | `motion-walk` (1.0 s @ 30 Hz baked) | 17 | — | — | 17 | — | 291,271 | 0 | 0 |
| §9 #6 | `motion-run` (0.65 s @ 30 Hz baked) | 17 | — | — | 17 | — | 204,547 | 0 | 0 |
| §9 #6 | `motion-crawl` (1.2 s @ 30 Hz baked) | 17 | — | — | 17 | — | 349,286 | 0 | 0 |
| §9 #6 | `motion-turn` (1.0 s @ 30 Hz baked) | 17 | — | — | 17 | — | 280,470 | 0 | 0 |
| §9 #6 | `motion-hunt` (1.5 s @ 30 Hz baked) | 17 | — | — | 17 | — | 431,809 | 0 | 0 |
| §9 #6 | `motion-attack` (0.9 s @ 30 Hz baked) | 17 | — | — | 17 | — | 263,200 | 0 | 0 |
| §9 #6 | `motion-unnatural` (1.2 s @ 30 Hz baked) | 17 | — | — | 17 | — | 347,016 | 0 | 0 |

*Note on `motion-idle` size:* Pretty-printed JSON (`JSON.stringify(..., null, 2)`) for a 2.0 s clip retargeted at 30 Hz × 17 bones reaches `544,879` bytes (532 KiB). All 8 rigged mesh projects stay `≤ 236,182` bytes (231 KiB).

---

## 2. Blocky humanoid rigid integrity (§9 #1)

Tested across `198` poses (`0°, 30°, 60°, 90°, 120°, 150°` on X, Y, and Z axes) including the `backpack` accessory mounted via `rigid-socket`:

| Metric | Measured |
|---|---:|
| Poses tested | 198 |
| Non-rigid vertices | 0 |
| Max edge ratio error | `4.66e-7` |
| Max triangle area error (shear) | `5.48e-7` |
| Max connector gap | `4.45e-16` |

---

## 3. Multi-angle deformation benchmarks (`60°, 90°, 120°, 130°, 150°`)

Evaluated on two continuous watertight articulated cylinder limbs (`16` rings × `12` sides, length `1.0`):
- **`standardLimb`**: radius `0.14`, uniform, half-angle follower `bulgeScale = 0.08`
- **`broadLimb`**: radius `0.21`, taper `0.85`, half-angle follower `bulgeScale = 0.11`

Methods compared:
- `lbs` — Linear Blend Skinning (`evaluateLBS`)
- `dqs` — Dual-Quaternion Skinning (`evaluateDQS`)
- `hybrid` — 50/50 LBS/DQS blend (`evaluateHybridSkin(..., 0.5)`)
- `fol_lbs` — LBS with baked half-angle follower bone (`lower_half`, ratio `0.5`)
- `fol_dqs` — DQS with baked half-angle follower bone (`lower_half`, ratio `0.5`)

Across **all 20 `(limb, mode, angle)` checkpoints**:
- **Live-vs-baked follower vertex parity:** `maxVertDiff = 0`
- **Bone reach error:** `0` (`< 1e-5` asserted)
- **Collapsed faces:** `0`
- **True twist outward-radial face flips (`radFlip`):** `0`

> **Metric note (`inv` column):** `measureDeformationMetrics().invertedFaces` in `deform-correctives.mjs` checks `dot(posedNormal, restNormal) < -0.5` rather than local Jacobian sign. Under any rigid twist ≥ 120° (`cos(120°) = -0.5`), outward cylinder normals legitimately rotate > 120° relative to their rest direction, producing nonzero `inv` counts even with zero actual mesh self-inversion. Both the raw `inv` count and the true rest-signed radial orientation flip count (`radFlip = 0` for all twist poses) are reported without loosening any threshold.

### 3A. `standardLimb` — Bend (`[1, 0, 0]`)

| Angle | Method | Volume | Min thickness | Max stretch | Mean strain | Raw `inv` | Collapsed |
|---:|---|---:|---:|---:|---:|---:|---:|
| 60° | `lbs` | 0.9570 | 0.9335 | 1.4419 | 0.0542 | 0 | 0 |
| 60° | `dqs` | 0.9979 | 0.9999 | 1.3569 | 0.0465 | 0 | 0 |
| 60° | `hybrid` | 0.9769 | 0.9664 | 1.3959 | 0.0488 | 0 | 0 |
| 60° | `fol_lbs` | 1.0070 | 1.0000 | 1.4060 | 0.0494 | 0 | 0 |
| 60° | `fol_dqs` | 0.9979 | 0.9999 | 1.3678 | 0.0466 | 0 | 0 |
| 90° | `lbs` | 0.9141 | 0.8588 | 1.6577 | 0.0856 | 0 | 0 |
| 90° | `dqs` | 0.9952 | 0.9998 | 1.5438 | 0.0685 | 4 | 0 |
| 90° | `hybrid` | 0.9521 | 0.9276 | 1.5853 | 0.0730 | 1 | 0 |
| 90° | `fol_lbs` | 0.9988 | 0.9890 | 1.6617 | 0.0749 | 4 | 0 |
| 90° | `fol_dqs` | 0.9952 | 0.9998 | 1.5833 | 0.0688 | 4 | 0 |
| 120° | `lbs` | 0.8711 | 0.7707 | 1.8075 | 0.1158 | 22 | 0 |
| 120° | `dqs` | 0.9914 | 0.9995 | 1.7078 | 0.0895 | 22 | 0 |
| 120° | `hybrid` | 0.9240 | 0.8791 | 1.7177 | 0.0937 | 22 | 0 |
| 120° | `fol_lbs` | 0.9828 | 0.9706 | 1.9173 | 0.1012 | 19 | 0 |
| 120° | `fol_dqs` | 0.9915 | 0.9996 | 1.8054 | 0.0909 | 20 | 0 |
| 130° | `lbs` | 0.8588 | 0.7413 | 1.8387 | 0.1251 | 63 | 0 |
| 130° | `dqs` | 0.9899 | 0.9995 | 1.7544 | 0.0961 | 64 | 0 |
| 130° | `hybrid` | 0.9147 | 0.8617 | 1.7456 | 0.0993 | 63 | 0 |
| 130° | `fol_lbs` | 0.9760 | 0.9629 | 1.9996 | 0.1097 | 64 | 0 |
| 130° | `fol_dqs` | 0.9900 | 0.9996 | 1.8797 | 0.0986 | 64 | 0 |
| 150° | `lbs` | 0.8396 | 0.6879 | 1.8700 | 0.1390 | 74 | 0 |
| 150° | `dqs` | 0.9865 | 0.9992 | 1.8536 | 0.1092 | 66 | 0 |
| 150° | `hybrid` | 0.8976 | 0.8264 | 1.7747 | 0.1082 | 70 | 0 |
| 150° | `fol_lbs` | 0.9603 | 0.9456 | 2.1567 | 0.1258 | 67 | 0 |
| 150° | `fol_dqs` | 0.9867 | 0.9994 | 2.0275 | 0.1144 | 65 | 0 |

### 3B. `standardLimb` — Twist (`[0, 1, 0]`)

| Angle | Method | Volume | Min thickness | Max stretch | Mean strain | Raw `inv` | `radFlip` | Collapsed |
|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 60° | `lbs` | 0.9215 | 0.8771 | 1.0385 | 0.0450 | 0 | 0 | 0 |
| 60° | `dqs` | 1.0044 | 1.0000 | 1.0439 | 0.0274 | 0 | 0 | 0 |
| 60° | `hybrid` | 0.9618 | 0.9384 | 1.0411 | 0.0362 | 0 | 0 | 0 |
| 60° | `fol_lbs` | 1.0031 | 0.9848 | 1.0718 | 0.0297 | 0 | 0 | 0 |
| 60° | `fol_dqs` | 1.0044 | 1.0000 | 1.0424 | 0.0274 | 0 | 0 | 0 |
| 90° | `lbs` | 0.8389 | 0.7338 | 1.0755 | 0.0764 | 0 | 0 | 0 |
| 90° | `dqs` | 1.0055 | 1.0000 | 1.1013 | 0.0445 | 0 | 0 | 0 |
| 90° | `hybrid` | 0.9167 | 0.8661 | 1.0878 | 0.0605 | 0 | 0 | 0 |
| 90° | `fol_lbs` | 0.9861 | 0.9542 | 1.1321 | 0.0505 | 0 | 0 | 0 |
| 90° | `fol_dqs` | 1.0055 | 1.0000 | 1.0939 | 0.0445 | 0 | 0 | 0 |
| 120° | `lbs` | 0.7548 | 0.5545 | 1.1114 | 0.1043 | 64 | 0 | 0 |
| 120° | `dqs` | 1.0058 | 1.0000 | 1.1873 | 0.0631 | 64 | 0 | 0 |
| 120° | `hybrid` | 0.8647 | 0.7736 | 1.1466 | 0.0839 | 64 | 0 | 0 |
| 120° | `fol_lbs` | 0.9574 | 0.9087 | 1.2014 | 0.0734 | 64 | 0 | 0 |
| 120° | `fol_dqs` | 1.0059 | 1.0000 | 1.1636 | 0.0630 | 64 | 0 | 0 |
| 130° | `lbs` | 0.7305 | 0.4913 | 1.1214 | 0.1116 | 120 | 0 | 0 |
| 130° | `dqs` | 1.0058 | 1.0000 | 1.2233 | 0.0695 | 108 | 0 | 0 |
| 130° | `hybrid` | 0.8474 | 0.7397 | 1.1684 | 0.0909 | 108 | 0 | 0 |
| 130° | `fol_lbs` | 0.9456 | 0.8903 | 1.2255 | 0.0811 | 108 | 0 | 0 |
| 130° | `fol_dqs` | 1.0058 | 1.0000 | 1.1906 | 0.0694 | 108 | 0 | 0 |
| 150° | `lbs` | 0.6918 | 0.3710 | 1.1369 | 0.1221 | 156 | 0 | 0 |
| 150° | `dqs` | 1.0053 | 1.0000 | 1.3086 | 0.0823 | 132 | 0 | 0 |
| 150° | `hybrid` | 0.8151 | 0.6696 | 1.2147 | 0.1029 | 156 | 0 | 0 |
| 150° | `fol_lbs` | 0.9191 | 0.8493 | 1.2736 | 0.0959 | 132 | 0 | 0 |
| 150° | `fol_dqs` | 1.0055 | 1.0000 | 1.2498 | 0.0823 | 132 | 0 | 0 |

### 3C. `broadLimb` — Bend (`[1, 0, 0]`)

| Angle | Method | Volume | Min thickness | Max stretch | Mean strain | Raw `inv` | Collapsed |
|---:|---|---:|---:|---:|---:|---:|---:|
| 60° | `lbs` | 0.9571 | 0.9350 | 1.5626 | 0.0617 | 0 | 0 |
| 60° | `dqs` | 0.9979 | 1.0000 | 1.4955 | 0.0578 | 0 | 0 |
| 60° | `hybrid` | 0.9769 | 0.9672 | 1.5238 | 0.0584 | 0 | 0 |
| 60° | `fol_lbs` | 1.0145 | 1.0000 | 1.5469 | 0.0618 | 0 | 0 |
| 60° | `fol_dqs` | 0.9979 | 1.0000 | 1.5100 | 0.0579 | 0 | 0 |
| 90° | `lbs` | 0.9142 | 0.8620 | 1.8081 | 0.0926 | 5 | 0 |
| 90° | `dqs` | 0.9952 | 0.9999 | 1.7388 | 0.0839 | 6 | 0 |
| 90° | `hybrid` | 0.9522 | 0.9293 | 1.7516 | 0.0837 | 6 | 0 |
| 90° | `fol_lbs` | 1.0091 | 0.9953 | 1.8659 | 0.0890 | 7 | 0 |
| 90° | `fol_dqs` | 0.9952 | 0.9999 | 1.7895 | 0.0839 | 6 | 0 |
| 120° | `lbs` | 0.8714 | 0.7758 | 1.9677 | 0.1175 | 25 | 0 |
| 120° | `dqs` | 0.9914 | 0.9998 | 1.9621 | 0.1066 | 24 | 0 |
| 120° | `hybrid` | 0.9241 | 0.8819 | 1.9032 | 0.1040 | 24 | 0 |
| 120° | `fol_lbs` | 0.9947 | 0.9769 | 2.1767 | 0.1170 | 23 | 0 |
| 120° | `fol_dqs` | 0.9915 | 0.9998 | 2.0709 | 0.1072 | 24 | 0 |
| 130° | `lbs` | 0.8591 | 0.7469 | 1.9980 | 0.1238 | 64 | 0 |
| 130° | `dqs` | 0.9899 | 0.9997 | 2.0523 | 0.1133 | 69 | 0 |
| 130° | `hybrid` | 0.9149 | 0.8649 | 1.9333 | 0.1085 | 67 | 0 |
| 130° | `fol_lbs` | 0.9880 | 0.9689 | 2.2752 | 0.1252 | 65 | 0 |
| 130° | `fol_dqs` | 0.9900 | 0.9998 | 2.1640 | 0.1145 | 65 | 0 |
| 150° | `lbs` | 0.8400 | 0.6944 | 2.0219 | 0.1320 | 73 | 0 |
| 150° | `dqs` | 0.9865 | 0.9996 | 2.2584 | 0.1244 | 73 | 0 |
| 150° | `hybrid` | 0.8978 | 0.8303 | 1.9608 | 0.1149 | 71 | 0 |
| 150° | `fol_lbs` | 0.9724 | 0.9506 | 2.4617 | 0.1391 | 70 | 0 |
| 150° | `fol_dqs` | 0.9867 | 0.9997 | 2.3479 | 0.1299 | 72 | 0 |

### 3D. `broadLimb` — Twist (`[0, 1, 0]`)

| Angle | Method | Volume | Min thickness | Max stretch | Mean strain | Raw `inv` | `radFlip` | Collapsed |
|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 60° | `lbs` | 0.9216 | 0.8735 | 1.0954 | 0.0612 | 0 | 0 | 0 |
| 60° | `dqs` | 1.0044 | 1.0000 | 1.0971 | 0.0424 | 0 | 0 | 0 |
| 60° | `hybrid` | 0.9619 | 0.9367 | 1.0922 | 0.0517 | 0 | 0 | 0 |
| 60° | `fol_lbs` | 1.0108 | 0.9898 | 1.1368 | 0.0449 | 0 | 0 | 0 |
| 60° | `fol_dqs` | 1.0044 | 1.0000 | 1.0973 | 0.0424 | 0 | 0 | 0 |
| 90° | `lbs` | 0.8392 | 0.7253 | 1.1831 | 0.1037 | 0 | 0 | 0 |
| 90° | `dqs` | 1.0055 | 1.0000 | 1.2178 | 0.0719 | 0 | 0 | 0 |
| 90° | `hybrid` | 0.9169 | 0.8622 | 1.1906 | 0.0874 | 0 | 0 | 0 |
| 90° | `fol_lbs` | 0.9968 | 0.9603 | 1.2578 | 0.0776 | 0 | 0 | 0 |
| 90° | `fol_dqs` | 1.0055 | 1.0000 | 1.2095 | 0.0719 | 0 | 0 | 0 |
| 120° | `lbs` | 0.7552 | 0.5374 | 1.2648 | 0.1395 | 0 | 0 | 0 |
| 120° | `dqs` | 1.0058 | 1.0000 | 1.3890 | 0.1047 | 0 | 0 | 0 |
| 120° | `hybrid` | 0.8649 | 0.7665 | 1.3104 | 0.1215 | 0 | 0 | 0 |
| 120° | `fol_lbs` | 0.9700 | 0.9143 | 1.3950 | 0.1145 | 0 | 0 | 0 |
| 120° | `fol_dqs` | 1.0059 | 1.0000 | 1.3540 | 0.1046 | 0 | 0 | 0 |
| 130° | `lbs` | 0.7309 | 0.4699 | 1.2871 | 0.1482 | 120 | 0 | 0 |
| 130° | `dqs` | 1.0058 | 1.0000 | 1.4583 | 0.1160 | 108 | 0 | 0 |
| 130° | `hybrid` | 0.8476 | 0.7314 | 1.3535 | 0.1314 | 108 | 0 | 0 |
| 130° | `fol_lbs` | 0.9585 | 0.8955 | 1.4420 | 0.1267 | 108 | 0 | 0 |
| 130° | `fol_dqs` | 1.0058 | 1.0000 | 1.4081 | 0.1159 | 108 | 0 | 0 |
| 150° | `lbs` | 0.6923 | 0.3376 | 1.3213 | 0.1591 | 156 | 0 | 0 |
| 150° | `dqs` | 1.0053 | 1.0000 | 1.6175 | 0.1389 | 132 | 0 | 0 |
| 150° | `hybrid` | 0.8154 | 0.6583 | 1.4434 | 0.1481 | 156 | 0 | 0 |
| 150° | `fol_lbs` | 0.9322 | 0.8530 | 1.5353 | 0.1502 | 132 | 0 | 0 |
| 150° | `fol_dqs` | 1.0055 | 1.0000 | 1.5242 | 0.1389 | 132 | 0 | 0 |

**Key takeaway:** For portable LBS targets (glTF / FBX / Roblox), adding a baked half-angle follower bone lifts 150° twist volume from **`0.6918 → 0.9191`** (`standardLimb`) and **`0.6923 → 0.9322`** (`broadLimb`) and min thickness from **`0.3710 → 0.8493`** / **`0.3376 → 0.8530`**. On DQS preview, adding the follower keeps volume `≈1.0055` and thickness `1.0000` while reducing 150° twist max edge stretch (`1.3086 → 1.2498`, `1.6175 → 1.5242`).

---

## 4. Automatic weighting comparison & cross-limb leakage findings

120° limb bend benchmark (`benchmarkWeightMethods`):

| Asset | Verts | Bones | Method | Duration (ms) | Fallbacks | Leakage | Worst stretch |
|---|---:|---:|---|---:|---:|---:|---:|
| `organic-humanoid-standard` | 534 | 21 | `idw` | 23.535 | 0 | 0 | 1.0880 |
| `organic-humanoid-standard` | 534 | 21 | `geodesic` | 40.887 | 0 | 0 | **1.0146** |
| `organic-humanoid-standard` | 534 | 21 | `voxel` | 53.064 | 0 | 0 | 1.0964 |
| `organic-humanoid-broad-asym` | 534 | 21 | `idw` | 8.425 | 0 | 0 | 1.2806 |
| `organic-humanoid-broad-asym` | 534 | 21 | `geodesic` | 174.914 | 0 | 0 | **1.1587** |
| `organic-humanoid-broad-asym` | 534 | 21 | `voxel` | 65.218 | 0 | 0 | 1.8709 |
| `quadruped-monster` | 394 | 19 | `idw` | 3.064 | 0 | 0 | 1.4131 |
| `quadruped-monster` | 394 | 19 | `geodesic` | 79.290 | 0 | 0 | 1.3581 |
| `quadruped-monster` | 394 | 19 | `voxel` | 18.297 | 0 | 0 | **1.3454** |
| `six-armed-monster` | 506 | 26 | `idw` | 17.446 | 0 | 0 | 1.1835 |
| `six-armed-monster` | 506 | 26 | `geodesic` | 73.329 | 0 | 0 | **1.0636** |
| `six-armed-monster` | 506 | 26 | `voxel` | 22.282 | 0 | 0 | 1.1326 |

### Real defect findings surfaced (no silent masking)

1. **`auto-weights.mjs` `inferBoneSide()` misses `.L_` / `.R_` without `extension.boneMeta.side`:**
   On the raw `spider` fixture (bone IDs like `leg1.L_coxa`, `leg4.R_coxa` with empty `boneMeta`), `geodesic` leaked weights onto **16 body-box vertices** (`leakWeight = 5.371081`). `benchmarkWeightMethods()` also failed to flag it because it shares the same `inferBoneSide()` regex (`/\.L$/i`). Supplying explicit `extension.boneMeta[id].side` in the v5 benchmark reduces leakage to **`0.000000`**. *Recommended follow-up for `binding2`: broaden `inferBoneSide()` to match `/\.L($|_)/i` and `/\.R($|_)/i`.*
2. **`gap5-fixtures.mjs` raw `faceRig` `smoothChainBinding` leaks across the head midline:**
   The baseline IDW-squared binding on the `faceRig` fixture leaks `0.282624` weight across 2 vertices. Switching `makeFacialRigBenchmark()` to `geodesic` with `boneMeta.side` eliminates the leak (`0.000000`).

---

## 5. Constraints (§9 #4) & facial rig (§9 #5) parity

- **Winged & tailed creature (`winged-tailed-creature`):**
  - 10 constraints covering `hinge` (`wing2.L/R`), `swingTwist` (`wing1.L/R`, `tail4/5`), `cone` (`tail1–3`), and `aim` (`head`)
  - Baked at `24 fps` (`37` frames)
  - Bake time: `49.2 ms` (unloaded) / `192.2 ms` (loaded VM)
  - Max bake residual: **`0`**
- **Facial rig (`facial-rig-expressions`):**
  - 7 keyframes (`neutral`, `blink`, `gaze`, `jawOpen`, `smile`, `blended`, `neutralEnd`) across `13` bone tracks
  - Live-vs-baked parity: **`maxPosError = 0`**, **`maxAngleDeg = 0°`**

---

## 6. Retargeted procedural motion clips (§9 #6)

Source `organicHumanoidA` → Target `organicHumanoidB` (tall/broad asymmetric, `17/17` bones mapped), `rootPolicy: 'scaled'`, baked at **`30 Hz`**. Source clip JSON immutability verified for all 8 clips. Cross-archetype sanity verified (`organicHumanoidA → blockyHumanoid` walk, `quadruped` crawl, `spider` unnatural).

| Clip | Dur (s) | Tracks | Retarget (ms) | Max endpoint err | Mean endpoint err | Foot slide | Live/baked pos err | Live/baked angle (°) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `idle` | 2.00 | 17 | 104.826 | 0.0203 | 0.0021 | 0.0000 | 0.00003 | 0.0092 |
| `walk` | 1.00 | 17 | 66.300 | 0.0950 | 0.0094 | 1.7544 | 0.00000 | 0.0000 |
| `run` | 0.65 | 17 | 51.050 | 0.2699 | 0.0227 | 1.0673 | 0.00241 | 1.1831 |
| `crawl` | 1.20 | 17 | 86.960 | 0.2507 | 0.0229 | 0.4518 | 0.00000 | 0.0004 |
| `turn` | 1.00 | 17 | 43.960 | 0.0640 | 0.0113 | 2.5085 | 0.00000 | 0.0000 |
| `hunt` | 1.50 | 17 | 168.184 | 0.1901 | 0.0271 | 2.6921 | 0.00014 | 0.2084 |
| `attack` | 0.90 | 17 | 22.732 | 0.3211 | 0.0334 | 2.5698 | 0.00000 | 0.1161 |
| `unnatural` | 1.20 | 17 | 47.014 | 0.3434 | 0.0358 | 4.8499 | 0.00271 | 2.1674 |

*Sampling-rate note:* At `24 Hz`, `attack`'s piecewise-linear corner hit `2.6693°` and `unnatural` hit `3.3736°`. Baking at `30 Hz` (matching `retarget.mjs` default and standard game rigs) drops `attack` to **`0.1161°`** and `unnatural` to **`2.1674°`**.

*(Foot-slide values reflect pure procedural forward-travel clips without post-retarget foot-locking IK passes.)*

---

## 7. Helio G88 mobile budget metrics (Node VM measurements)

Target hardware: **Tecno Spark 10 Pro** (Android 13, Helio G88, Mali-G52 MC2, 8 GB RAM). Numbers below are measured in Node v22 on the remote Linux VM; CI-safe upper bounds are `512 KiB` JSON (per rigged mesh project), `500 ms` save/reopen, `100 ms` avg skin solve, `256` bones, `4` influences/vertex, and `1000 ms` constraint bake.

| Asset | Bones | Verts | Infl. | JSON bytes | Save/reopen (ms) | Avg LBS/DQS solve (ms) | Geodesic weight (ms) | Constraint bake (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `blocky-humanoid` | 12 | 56 | 4 | 28,850 | 0.881 | 0.083 | — | — |
| `organic-humanoid-standard` | 21 | 534 | 4 | 124,503 | 10.579 | 1.900 | 268.533 | — |
| `organic-humanoid-broad-asym` | 21 | 534 | 4 | 125,610 | 8.480 | 0.224 | 99.996 | — |
| `quadruped-monster` | 19 | 394 | 4 | 107,510 | 2.178 | 0.998 | 176.559 | — |
| `spider-8-leg` | 26 | 480 | 4 | 154,830 | 11.293 | 4.307 | 85.210 | — |
| `six-armed-monster` | 26 | 506 | 4 | 99,984 | 2.158 | 5.322 | 66.889 | — |
| `winged-tailed-creature` | 15 | 334 | 4 | 236,182 | 8.283 | 2.481 | 18.359 | 192.216 |
| `facial-rig-expressions` | 14 | 40 | 4 | 57,236 | 1.287 | 1.051 | 0.882 | — |

---

## 8. Open / blocked items

| Item | Status | Reason |
|---|---|---|
| **§9 #7: Gap 3 creature textured with Gap 4 materials** | `blocked` | Deferred until approved three-gap integration (`integration-gap3-5`). |
| **Blender visual render / turntable video** | `blocked` | Blender binary not installed in this remote Linux VM. |
| **Physical Tecno Spark 10 Pro (Helio G88) profiling** | `blocked` | No physical Android device attached in remote VM; Node VM timings recorded above as proxy only. |
| **Roblox Studio rig/clip import verification** | `blocked` | Roblox Studio unavailable in remote Linux VM. |
| **`auto-weights.mjs` `inferBoneSide()` `.L_` / `.R_` regex fix** | `open` | Outside `benchmarks` ownership; reported above for `binding2`. |
| **`measureDeformationMetrics().invertedFaces` heuristic** | `open` | Outside `benchmarks` ownership; compares posed vs rest normal instead of local Jacobian orientation. |
