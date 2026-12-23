# Gap 6 review

## Round 3

Review of `1d1d516..b2d77d7`, concentrating on save/load, shared channels, CSP and Android. Not every new module was read line by line.

Fixed:

* Motion capture and procedural Undo restored the pre-bake keys even after other keys had been added, discarding them. Both now refuse (`tests/gap6-review-undo-touch.py`).
* The v1 animation file capped all tracks at 10,000 keys, so a project's baked rig motion could not be saved to it. Rig keys now have their own 100,000 budget and the file limit is 25 MiB (`tests/gap6-review.test.mjs`).
* Project packages stored indented metadata, so a 30 s take on 60 bones passed the 25 MiB limit and the project could not be saved. Metadata is now compact (same test file). A 60 s take on 60 bones is still about 20 MiB of the 25.
