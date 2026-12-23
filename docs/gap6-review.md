# Gap 6 review

## Round 3

Review of `1d1d516..b2d77d7`, concentrating on save/load, shared channels, CSP and Android. Not every new module was read line by line.

Fixed:

* Motion capture and procedural Undo restored the pre-bake keys even after other keys had been added, discarding them. Both now refuse (`tests/gap6-review-undo-touch.py`).
* The v1 animation file capped all tracks at 10,000 keys, so a project's baked rig motion could not be saved to it. Rig keys now have their own 100,000 budget and the file limit is 25 MiB (`tests/gap6-review.test.mjs`).
* Project packages stored indented metadata, so a 30 s take on 60 bones passed the 25 MiB limit and the project could not be saved. Metadata is now compact (same test file). A 60 s take on 60 bones is still about 20 MiB of the 25.

## Round 4

Review of `b2d77d7..e156d1c`: the Java import change, the FBXLoader patch, the export worker, the other source diffs and the changed tests. Parts of long diffs were skimmed.

Fixed:

* Foot-plant detection took "two joints above the foot" as the leg. With two-bone legs that is the hips, so one foot's timing retimed the spine and the other leg (`tests/gap6-review-legs.test.mjs`).

Checked, no change:

* `.c3d` only reaches the page's rejection message; no new read limit or parser.
* `fbx-align-curves.js` runs on a freshly installed loader each time, and `prepare-engine.sh` stops if its anchor line disappears.
* The export worker is same-origin (`script-src 'self'` covers it). Not run on an Android WebView.
* No changed test was found loosened. The new FBX-in-Blender limit of 1e-3 between keys is a new check, and the foot-blend misses are marked todo.

Open: a rig with more than 16 detected feet or 64 bones in one leg makes "Detect foot plants" fail with an error.
