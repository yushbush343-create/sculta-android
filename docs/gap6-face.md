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
