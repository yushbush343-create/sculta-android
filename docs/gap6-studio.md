# Gap 6 · studio (round 4)

## Project size of baked takes

Tolerances, set before implementing (saved and reopened against the in-memory take):

* Key count, key times, Bézier handles and the stepped flag: exact.
* Each position, quaternion and scale component: within 1e-8 (absolute, scene units).
* Sampled pose between keys: rotation within 1e-6 radians, position and scale within 1e-6.
* Saving a reopened project again gives identical bytes.
* Fixture: 60 bones × 60 s at 30 fps must pack below 10 MiB. Old projects load to the same values as before.

Result: the fixture packed to 18,432,420 bytes before and 6,448,336 after (6.15 MiB of 25). Each rig track in package metadata stores one array per channel, rounded to 8 decimals, with a constant channel stored once (`rig-key-pack.mjs`). Keys are not reduced or resampled. Plain JSON projects and older packages load as before. A build without this change refuses a new package's rig keys rather than opening it with the motion missing, including packages with short rigs.

Still over budget: the v1 animation file (`animation-document.mjs`, owned by `graph`) caps bone keys at 100,000, and this take has 108,060, so it cannot be saved there.
