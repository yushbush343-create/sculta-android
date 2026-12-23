# Gap 6 · Procedural motion (G6.19–23)

Animate workspace → **Procedural motion**. Select a rigged mesh, set the parameters, bake. The result is ordinary keys on the rig bones, so it saves, reopens and exports like hand keys. The bake replaces the keys on the rig's bones; **Undo bake** restores them (8 levels, this session only).

## How it works

- `procedural-motion.mjs`: the whole clip is planned offline. A gait clock (phase) drives each leg; a step's landing is re-aimed where the body will be mid-stance. A planted foot keeps one world position and heading. Hips drop only as far as the planted legs need. Legs are bent with the Gap 5 solver (`solveChainIK`). Optional Gap 5 constraints run through `evaluateConstraints`.
- Stride length, period and duty factor are tuned heuristics of speed relative to leg height. They are not fitted to mocap.
- `procedural-secondary.mjs`: chains named Tail/Tentacle/Hem/Hair/Skirt/Ear/Antenna/Accessory/Chain trail the baked motion through the Gap 3 spring bake (`bakeSprings`, 30 Hz, collision against the skin).
- `procedural-editor.mjs`: the panel. **Settings as JSON** shows every parameter; JSON also reaches what the form lacks (`segments` list, `legs` with `phase`, `duty`, `accel`, `tail`, `flap`, several `reach`/`aim`, `constraints`). The last baked settings are kept in localStorage, not in the project.

## Tolerances (set before implementation)

Planted-foot drift ≤ 0.5 % of leg height, sampled between keys by independent FK; ground penetration ≤ 0.5 % (flat) and 1 % (slope, stairs); look-at and aim within 2°; reach within 1 % of leg height.

## Evidence

- `node --test tests/procedural-motion.test.mjs`: biped (idle, accelerate, run, stop, turn, slope, stairs), Hound, Demon, Crawler and Spider monsters. Planted drift printed as 0.000 % for all four monsters.
- `python3 tests/procedural-touch.py` (Chromium, 390×844, simulated touch): generated Hound, bake, trail tails, undo twice, bake on stairs, save/reopen with identical key counts, GLB export with root travel.
- Human `full` and `light` rigs: legs found, 9 steps, no unreached planted target (ad hoc run, not a test).
- Rendered frames of the Hound walking flat and on stairs were looked at (still frames, not video).

## Limits

- Feet stay flat: no heel strike, toe roll or toe joint motion. Creatures have no attack or fly clips here (`gait.mjs` keeps those).
- Legs are chains of three or more bones ending well below their hip. Other shapes need `legs` in JSON; one-legged and legless (slithering) bodies are not supported.
- Terrain is flat, a slope or stairs that start ahead of the character. It does not read scene geometry and does not draw the ground.
- Root motion is always in the keys. There is no in-place switch (the motion cleanup in the graph panel works on imported clips only).
- Balance treats bone length as mass. It is a visual correction, not physics.
- Secondary motion needs chains with unrotated rest bones; imported rigs with rotated bones are rejected. Swing and gravity are not in the panel. Wardrobe cloth is not simulated here.
- Behaviour is a parameter list with gestures and seeded variation. There is no behaviour-graph editor and it is not saved in the project. Motion matching was not attempted: there is no licensed motion database to benchmark.
- An imported `Sequence:` clip that is selected in the timeline hides rig keys (existing editor behaviour).
- Not checked: phone, emulator, Blender, Roblox Studio.
