# Gap 6 · G6.23 behaviour graphs

## What "complete" needs (written before the code)

Phase text: parameter-driven locomotion, gestures, reactions, seeded variation, reusable behaviour graphs, and motion matching only where benchmarks justify it. Already built: speed/turn steps, gestures, seeded branching, typed events, behaviours saved in the project. Missing:

1. A runtime state machine that takes time and events as they come. The baker must use the same one.
2. Events raised by the scene, and by the user during playback.
3. A touch graph canvas that edits the behaviour.
4. A motion-matching decision backed by a measurement.

## Tolerances (set before the code)

- Machine stepped at 1/60 s gives the same steps as the baker: same order, each duration within 1e-6 s, seeds 1–20.
- A scene event fires within 0.05 s of the body crossing the volume's face. Keys more than 1.5 s before it are unchanged within 1e-6.
- Motion matching is adopted only if a licensed motion database exists and the generator misses one of these across reactions: planted drift ≤ 0.5 % of leg height; joint turn between 30 Hz keys ≤ 45°; bake time ≤ 1 s per second of clip on this desktop.

## Built

- `procedural-behaviour.mjs`: `behaviourMachine(spec)` with `state`, `raise(event)` and `advance(seconds)`. The baker runs on it.
- Scene events (`procedural-motion.mjs`, `procedural-editor.mjs`): a mesh named `event_door` (hidden ones too) raises `door` when the body centre walks into its box; being turned aside or stopped by an obstacle raises `blocked`. At most 32 per bake. These meshes are not ground or obstacles.
- **Raise at the playhead**: the machine takes a typed event at the current time, the motion is planned again and playback resumes there. The event is added to the Events field.
- **Behaviour graph** (`procedural-canvas.mjs`): drag boxes, connect "Then" and "On event" arrows, delete them, undo (32 graph edits). Box places are saved with the behaviour in the project. Steps are added and their length, speed, turn and gesture set in the list above.

## Motion matching: not adopted

Neither condition for it is met. There is no licensed motion database in the project, and the generator stays inside the three bounds: on a 20 s biped run with four reactions, planted drift 0.000 % of leg height, largest joint turn 22.5° per key, 0.4 s to bake (this desktop, `tests/procedural-runtime.test.mjs`). The bounds do not measure how natural the motion looks; only a person can judge that.

## Limits

- The machine runs in the app's planner. It is not exported as a state machine for a game engine; exports carry the baked keys.
- Raise replans the whole clip, so it takes a moment on a phone (not measured). Events are taken by the step playing at that time.
- Scene events use the body centre against an axis-aligned box. Animated volumes are read where they are when you bake.
- Desktop Chromium with simulated touch only.

## Evidence

- `node --test tests/procedural-runtime.test.mjs`
- `python3 tests/procedural-graph-touch.py`
