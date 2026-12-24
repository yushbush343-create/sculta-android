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
