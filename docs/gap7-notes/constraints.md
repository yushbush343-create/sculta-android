# Gap 7 Notes — Constraints (G7.07) & Vehicles (G7.26)

Owned files:
- `app/src/main/assets/js/physics-constraints.mjs`
- `app/src/main/assets/js/physics-vehicle.mjs`
- `tests/gap7-constraints.test.mjs`
- `docs/gap7-notes/constraints.md`

## OSS research comparison

| Engine | Version / Ref | License | Constraint coverage | Vehicle model | Commercial Roblox export | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| **Jolt Physics** (`jrouwe/JoltPhysics`, JS `jolt-physics`) | `1.1.2` (already in repo) | MIT | Fixed, Point, Hinge, Slider, Cone, SwingTwist, Distance, SixDOF, Path, Pulley; motors, limits, warm starting | `VehicleConstraint` (wheeled, tracked, motorcycle) with raycast/shape-cast wheels, suspension, Ackermann, anti-roll | Permissive (MIT) for baking/authoring; Roblox does **not** import native Jolt constraints — export baked transforms/animation | Reference solver architecture; our JS solver mirrors its sequential-impulse row layout, Baumgarte bias, and breakable reaction accounting |
| **Rapier** (`dimforge/rapier`, `rapier3d`) | `0.18+` (crate / WASM) | Apache-2.0 | Fixed, Spherical, Revolute, Prismatic, Generic, Spring; motors, limits | Raycast vehicle controller (`DynamicRayCastVehicleController`) | Permissive (Apache-2.0); baked output only for Roblox | Strong cross-platform determinism; extra WASM bundle overhead not justified alongside bundled Jolt |
| **Bullet3** (`bulletphysics/bullet3`) | `3.25` | zlib | Point2Point, Hinge, Slider, ConeTwist, Generic6DofSpring2; motors, breaking impulse | `btRaycastVehicle` (suspension, steering, slip-based traction) | Permissive (zlib); baked output only for Roblox | Classic `btRaycastVehicle` suspension/traction formulation informed our raycast wheel frame and slip clamp |
| **Project Chrono** (`projectchrono/chrono`) | `9.0` | BSD-3-Clause | Comprehensive multibody joints, bushings, motors | Detailed tire models (Pacejka Magic Formula, Fiala, TMeasy) & full driveline | Permissive (BSD-3-Clause); baked output only for Roblox | Heavy C++ footprint for mobile; Pacejka Magic Formula (`D * sin(C * atan(B * slip))`) adopted as our lightweight `pacejkaLite` curve |

## G7.07 — Constraints (`physics-constraints.mjs`)

- **Conventions:** right-handed, `+Y` up, quaternions `xyzw`, SI units (`m`, `s`, `N`, `N·m`), deterministic (no `Math.random`, no wall clock).
- **7 `CONSTRAINT_KINDS`:** `fixed`, `hinge`, `slider`, `ball`, `coneTwist`, `distance`, `spring`.
- **Solver:** sequential-impulse projected Gauss-Seidel (PGS) with Baumgarte position stabilization (`beta = 0.2`, `maxBiasSpeed = 6 m/s`, default `30` iterations, capped at `256`).
  - `spring` uses implicit-Euler soft constraint regularization: `gamma = 1 / (dt * (damping + dt * stiffness))`, `rhs = -(x - restLength) * dt * stiffness * gamma`.
  - `coneTwist` swing limit uses `+n = normalize(axA × axB)` so the one-sided impulse opposes outward swing (bug caught and fixed by unit test during implementation).
  - `distance` supports exact length lock (`minLength === maxLength`) or one-sided `[minLength, maxLength]` range.
- **Motors:** `velocity` and `position` modes on `hinge` and `slider` with `maxForce`/`maxTorque` impulse clamping (`maxForce * dt`), `gain`, and `maxSpeed`.
- **Limits:** `hinge` (`[-PI, PI]`), `slider` linear limits, `coneTwist` (`coneAngle` in `[0, PI]` + `twist` in `[-PI, PI]`), `distance` (`minLength <= maxLength`).
- **Breakable links:** reaction force (`|lambda_f| / dt`) and torque (`|lambda_t| / dt`) checked against `breakForce` / `breakTorque`. Broken constraints set `broken: true`, `enabled: false`, and append `{ id, step, time, force, torque }` to `world.brokenLog`. `resetBrokenConstraint` restores them.
- **Pure editor ops:** `addConstraint`, `updateConstraint`, `removeConstraint`, `setConstraintMotor`, `setConstraintLimits`, `setConstraintBreak`, `resetBrokenConstraint` return `{ ok, value, issues }` without mutating the input scene.
- **Validation:** rejects `NaN`, `Infinity`, zero-length axes, zero quaternions, duplicate IDs, self-links, missing bodies, unknown kinds, invalid motor/limit ranges.
- **Utilities:** `attachConstraint` (world-to-local anchors/axes/refRotation), `measureConstraints`, `constraintState`, `worldFromScene`, `applyWorldToScene`, `snapshotWorld`, `restoreWorld`, `worldDigest` (FNV-1a), `createChainScene`.

## G7.26 — Vehicles (`physics-vehicle.mjs`)

- **Local frame:** `-Z` forward, `+X` right, `+Y` up (consistent with right-handed `forward × up = right`).
- **Configurable wheels:** `createDefaultWheels(count, opts)` supports `2` (bike), `4` (car/SUV), `6+` (truck/rover), or arbitrary custom wheel arrays (`>= 2` wheels). Supports `fwd`, `rwd`, and `awd` drive layouts.
- **Suspension:** per-wheel raycast along chassis-local `direction` with `restLength`, `maxTravel`, `stiffness`, `damping`, and `wheelRadius`. Spring + damper force is clamped to `>= 0` (no ground adhesion).
- **Steering:** `direct` or `ackermann` geometry (`wheelbase` and `trackWidth` derived from wheel hard points). Inner wheel receives a larger steering angle than outer wheel on turns.
- **Tire traction:** `pacejkaLite(slip, B, C, D) = D * sin(C * atan(B * slip))` with `maxSlipRatio` / `maxSlipAngle` clamps, low-speed lateral holding damping, and combined friction ellipse clamping (`sqrt(fLong^2 + fLat^2) <= fSusp * mu`).
- **Braking & anti-roll:** `brake`, rear `handbrake`, `rollingResistance`, quadratic aerodynamic drag, and paired axle `antiRollStiffness` bars for rollover stability.
- **Ground raycasts:** pluggable `(origin, dir, maxDist) => hit | null` interface plus built-in `createFlatGround`, `createSlopeGround`, and `createHeightfieldGround` (coarse march + 10-step bisection refinement with central-difference normals).
- **Pure editor ops & determinism:** `validateVehicleSpec`, `addVehicle`, `updateVehicle`, `removeVehicle`, `snapshotVehicle`, `restoreVehicle`, `vehicleDigest` (FNV-1a). Rejects `NaN`, `Infinity`, non-positive mass/inertia/radius/stiffness, and `< 2` wheels.

## Verification

- `node --check app/src/main/assets/js/physics-constraints.mjs` — PASS
- `node --check app/src/main/assets/js/physics-vehicle.mjs` — PASS
- `node --check tests/gap7-constraints.test.mjs` — PASS
- `node --test tests/gap7-constraints*.test.mjs` — **18 / 18 pass**, 0 fail, 0 skipped (~734 ms)

Key verified behaviors:
- All 7 `CONSTRAINT_KINDS` validate, attach, and step with finite residuals.
- 5-link hanging ball chain: deterministic FNV-1a digest, linear residual `0.0051 m` (`< 0.05 m`).
- Fixed weld, hinge swinging door limits, hinge velocity & position motors, slider limits + lateral lock, spring equilibrium (`2.1962 m` vs analytical `2.0 + 9.81/50 = 2.1962 m`), distance min/max rope, coneTwist swing limit, deterministic breakable link + reset.
- 2-, 4-, and 6-wheel vehicles settle stably on flat ground without rollover.
- Pacejka-lite curve is odd, bounded, and strictly rejects `NaN`.
- Flat acceleration (`> 6 m/s`), braking distance strictly less than coasting, ~8° slope climb & braked hold, Ackermann inner > outer steering angle, left turn with `upDot > 0.85` (no rollover), uneven sinusoidal heightfield traversal, deterministic `vehicleDigest`, and pure snapshot-safe scene ops.

## Limitations

- Pure JS constraint/vehicle solvers are standalone deterministic references and are not yet swapped onto the Jolt WASM backend (`jolt-physics`).
- Full `npm run check` is deferred to coordinator merge time per swarm instructions.
- Roblox Studio does not import live Sculta constraints or raycast vehicles; export workflows must bake transforms/animations.
- Physical Android device benchmarking (Tecno Spark 10 Pro) is unavailable in this environment.
