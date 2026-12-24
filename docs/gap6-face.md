# Gap 6 face: G6.24 to G6.26

All three phases are **partial**.

## What exists

- `face-performance.mjs`: Rhubarb cues become four coarticulated curves (AA jaw, EE spread, OH round, MBP closure). Each sound has a dominance that decays with distance, after Cohen and Massaro (1993). Rounding leads its cue. Bilabials force closure at mid-cue. Silence is exactly zero. Curves are reduced to sparse points within 0.02 of the dense result. The constants are hand-chosen, not fitted to data.
- Emotion layers (Happy, Sad, Surprised, Angry, Wink) with strength, span and fade. Speech owns the mouth while talking; expression keeps it in pauses. Only fitted face slots change, so body corrective and imported shapes are untouched.
- Hand edits made with Key expression become corrections and survive rebuilds. A removed key comes back on rebuild.
- The result is an ordinary facial clip, so timeline playback and GLB morph export need no new path. Layers are stored in `clip.perf` and saved with the project.
- `face-performance-panel.mjs`: panel under the fitted face controls. Curves are edited by time and value, with a plot. There is no point dragging.
- `voice-guide.mjs`: moving the playhead plays an 80 ms slice of the loaded WAV.

Expression mixing, gaze, blink keys, the 20 wider shapes and the four-channel cue import already existed and are reused.

## Evidence

- `node --test tests/face-performance.test.mjs tests/face-scrub.test.mjs tests/mouth-cues.test.mjs`
- `python3 tests/face-performance-touch.py` (desktop Chromium, 390×844, simulated touch, software GL): closure, silence, emotion layers, curve edit, hand correction, scrub slice call, project reopen, GLB morph targets and animation name. Close-up renders were inspected for closure, open vowel and a pause.

## Open

- **No alignment accuracy is claimed.** No labelled speech with a known licence was available, and neither Rhubarb nor the flite CLI is installed here, so this work ran on hand-written cue timings. No audio was recognised end to end.
- No tongue, teeth-to-lip or separate lip-raise shapes. Rhubarb G and H stay approximations.
- No asymmetric brows or cheeks in the basic set (the wider set has left and right smile). `face-rig.mjs` bone faces are not driven by these layers.
- No multiple speakers, noisy audio, on-device recognition, physical phone, audible-output check, Blender check of the new clip or Studio import.
- No new dependency.

## Round 2

State: **G6.24, G6.25 and G6.26 stay partial.**

### Added

- Three speech shapes in the wider set: `Lip to teeth`, `Tongue up`, `Upper lip up`. Rhubarb G and H now drive their own curves (FV, L) where the set is fitted. Elsewhere the old four-channel stand-in applies.
- The textured mouth's tongue follows the tongue units (its pins identify the tongue vertices), in shape keys and in face-on-bones export. Other mixes move the mouth as before.
- Speech curve points can be dragged by touch. A tap only selects. The numeric fields remain for keyboard use.
- Six one-sided shapes (brow up, brow down, cheek up, left and right) and a `Skeptical` emotion layer. It is refused with a message where the shapes are not fitted.
- `bakeBoneFace(clip, rig)` turns a performance into bone tracks for `face-rig.mjs` faces: jaw, lids, brows, lips. **No editor control calls it**: no rig the editor builds has brow or lip bones beside a fitted face. face-rig has no cheek control and one smile for both sides.

### Evidence (desktop, Node 22, Chromium 390×844 with simulated touch)

- `node --test tests/face-performance.test.mjs tests/person-face.test.mjs` plus the other face and project tests.
- `python3 tests/face-performance-touch.py`, `python3 tests/person-face-touch.py` (43 shapes), `python3 tests/acting-touch.py`.
- `RHUBARB=… python3 tests/face-audio-e2e.py`: espeak-ng speech → Rhubarb → panel on a generated person → scrub audio → GLB. Cues from this take: `XDBCACBCBAEFBCBX` (16 cues).
- `python tests/face-performance-blender.py` and `python tests/person-face-blender.py` with bpy 5.3.1 (from pip). Performance GLB at 9 times: worst shape weight error 1.0e-6, worst vertex 0.0009 mm (body, teeth, lashes, eyes, beard). Face-on-bones GLB and FBX: worst point 3.31 mm (Scream clip).
- Rhubarb Lip Sync built from GitHub at `9b9573cd21b253c9ba58739bbd1aa0b50b991bff` (MIT; bundled dependencies MIT/BSD-style, see its LICENSE.md) with pip CMake and apt libboost-dev. Test tool only; nothing from it is committed or shipped.

### Limits

- **No alignment accuracy is claimed.** The audio is synthetic and unlabelled. The take produced no G cue, so F/V from audio is untested; G is covered by unit tests with hand-written cues.
- In front close-up renders the raised tongue goes behind the upper lip and reads as a dark mouth, not a clear L. `Lip to teeth` and the one-sided brows are subtle. Amplitudes were limited so the tongue does not cut a tooth (checked for Tongue up with AA .45).
- Face-on-bones: between two keys a tongue on bones swings in an arc. A trial clip going from Scream to Tongue up differed by 6.16 mm midway, over the 6 mm the existing bone test allows. From rest it stays under 6 mm.
- One-sided shapes carry up to about 20% of their motion across the midline (the test bound; 14% measured for `Brow up left`).
- A wider set fitted before this change keeps its 24 shapes; the new ones need a fresh fit on a new mesh.
- A generated person with the wider set now uses 43 of the 48 authored shape slots, leaving 5 for custom shapes (was 14).
- No phone, audible-output, multiple-speaker, noisy-audio or Studio check.

## Round 4

State: **G6.24, G6.25 and G6.26 stay partial.**

- `Tongue up` is now TongueUp .4 and TonguePointUp .4 (was .5/.5). Front close-ups at jaw .45 and .7 showed mostly a dark mouth before and show the tongue now. Judged by eye on one generated person. F/V (`Lip to teeth`) is unchanged and still subtle. Sets already fitted keep the old shape.
- Added `tests/face-audio-bench.py`: Rhubarb against flite's own phone times, clean, in white noise and with a second voice. No pass threshold; it only measures.

Measured with the Rhubarb build above (4 flite voices × 3 sentences per row; two runs gave identical numbers). A phone counts as hit when the cue overlaps it within 50 ms, so these are loose upper figures, not alignment accuracy.

| Condition | F/V phones with a G cue | G cues that fall on F/V | P/B/M with an A cue | Pause time shown as X (s) |
|---|---|---|---|---|
| clean | 54/68 | 48/49 | 34/56 | 4.17/5.5 |
| clean, with transcript | 62/68 | 54/54 | 50/56 | 3.72/5.5 |
| white noise, 20 dB SNR | 35/68 | 29/33 | 17/56 | 4.56/5.5 |
| white noise, 10 dB | 10/68 | 8/10 | 8/56 | 4.53/5.5 |
| white noise, 0 dB | 14/68 | 4/5 | 10/56 | 3.25/5.5 |
| second voice, 10 dB | 45/68 | 41/42 | 19/56 | 2.82/5.5 |

- espeak-ng voices gave few G cues (2, 0 and 4 over three takes), so F/V detection depends strongly on the voice. Digital silence gave no mouth movement; 3 s of noise alone gave 0.53 s of it.
- A second voice is animated as speech: there is no speaker separation. Noise above about 20 dB SNR loses most bilabial closures.
- This supersedes "F/V from audio is untested" (flite gives G cues) and the round 2 note on the tongue reading as a dark mouth.

Passed on the final code: `node --test tests/person-face.test.mjs tests/face-performance.test.mjs tests/mouth-cues.test.mjs tests/face-scrub.test.mjs` (24/24); `face-audio-e2e.py`, `person-face-touch.py`, `face-performance-touch.py`, `face-bones-touch.py`. The Blender checks were not rerun (no bpy here). No phone, Studio, audible-output or human-speech check.

## Round 5

State: **G6.24 complete on desktop. G6.25 and G6.26 partial.**

"Complete" needs: G6.24 editor controls for shapes and bones (mixing, gaze, blink, jaw, brows, cheeks, each side) without touching body correctives. G6.25 audio to timed visemes in the app, coarticulation, silence, jaw/lip/tongue, editable curves, a benchmark against aligned speech. G6.26 layers, blending, correction, scrubbing, sync, close-up renders, export paths.

- Open mouths (cinema frames 31, 37, 38): the mesh had all 32 teeth, but the upper row sat behind the upper lip. The fitted upper jaw is now 3 mm lower (average head) and AA and OH raise the upper lip (`UpperLipUp` .5). New test (at least 8 of 1360 front rays hit upper teeth for AA, OH and a half mix on four faces) failed with 0 before. The other teeth tests still pass. Frames 37 and 38 show the upper row; frame 31, a narrow opening, looks much as before. The dark inside at the far mouth corner remains. Characters and faces built earlier keep the old teeth and shapes until rebuilt or refitted.
- `face-bone-panel.mjs` ("Face bones"): sliders and poses for whatever face bones the rig has, per-side smile, brows, cheeks and blinks, key and remove at the timeline time. A generated person has jaw and eyes only; brow, cheek, lid and lip bones are covered by node tests, not by a browser run.

Passed: 100 node tests (human, person, face, original-face, gap5 face/export, `face-bone-panel`); `face-audio-e2e.py`, `person-face-touch.py`, `face-bones-touch.py`, `acting-touch.py`, `original-face-touch.py`, `gap6-cinema-scene.py` (before the panel was added); both face Blender scripts (bpy 5.3.1; worst point 3.31 mm on bones). `face-performance-touch.py` failed once ("EE point moved" drag assertion), then passed twice.

Open:
- **G6.25: no recognition inside the app.** Cues still come from Rhubarb run elsewhere. Building it in means porting Rhubarb to WebAssembly and shipping its speech model (about 54 MB for the phonetic recognizer) in the APK: an owner's decision on size and dependency.
- **User-only gate: lip-sync accuracy needs labelled human speech** (recordings with phone timings under a licence the owner accepts). Synthetic-voice figures in Round 4 predate this round and measure Rhubarb, not these mouth shapes.
- G6.26 depends on that for real speech. Also not done: listening to sync on a device, Studio import, and judging the look of the face in motion.
