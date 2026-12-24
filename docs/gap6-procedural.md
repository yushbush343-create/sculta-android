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

## Round 2

Where this section and the text above differ, this one is current.

### G6.19, G6.20: rendered motion

`python3 tests/procedural-video.py OUT` bakes start, walk, run, turning walk, stop and turn in place (12 s) in the app and writes a real-time and a quarter-speed video per character: the generated human, Hound, Demon with bat wings, Spider and Crawler. `PROCEDURAL_GROUND=scene` walks a ramp and a block built of ordinary meshes (run for the human and the Hound). The videos are not committed. They were reviewed as contact sheets of their frames (every 12th, and every 2nd or 4th through the run); no video player was used, so smoothness at playback speed is judged from frame steps and the joint-jump test, not by eye.

Found and fixed:

- A character that walked about 3 m from where it was made disappeared, clothes first: skinned meshes kept their first bounds and were culled (`viewport.mjs`, wiring commit). This affects any root motion, not only procedural.
- A change from walk to run moved a foot half a metre in one key (the gait clock jumped, and the swing followed it).
- The tail whipped round at every start and stop (two phases many turns apart were blended).
- The human ran in a crouch with no rise in flight, with straight elbows.

Seen and left:

- Feet stay flat (no heel strike or toe roll). The human's walking arm swing is small.
- A hind or trailing leg can stay planted far behind for a moment while speeding up, before it takes its step.
- The Demon's arms keep their raised claws' bend, so the hands are held out in front.
- Spider and Crawler hardly move their bodies; running looks like a fast walk. Creatures have no galloping gait or spine flex.
- On the scene ramp and block, feet land on the surfaces. Shins and toes are not kept out of edges while swinging.

### G6.21: terrain from the scene

Ground → Scene meshes reads visible, unskinned meshes (not parts riding on the character): the highest face turned up no more than 60° from level, below half the character's height; elsewhere the floor the character stands on (`procedural-terrain.mjs`, at most 300,000 triangles). A step of more than 0.6 leg heights is baked but warned about. Walls do not stop the character, and another skinned character is not ground.

### G6.22: secondary motion

Swing and gravity are in the panel. Gravity only acts where the body tilts away from its modelled shape. Turned rest bones are supported (`springs.mjs` keeps each loose bone's rest turn instead of zero). Cloth is still not simulated here.

### G6.23: behaviours

A behaviour is a list of steps (length, speed, turn, gesture) that can be added, removed and reordered, with presets. The last bake and up to 16 named behaviours are saved in the project (`project.procedural`), not in localStorage; older localStorage settings are not imported. Settings the form cannot show (legs, constraints, several targets) are kept when a behaviour is loaded and are edited as JSON. There is still no branching behaviour graph, reaction trigger or motion matching. Saving settings has no undo.

## Round 3

Where this section and the text above differ, this one is current.

### G6.19, G6.20: the listed defects

- Feet roll: a bipedal foot with a toe joint lands on its heel (toe up, at most 17°), lies flat, then lifts its heel over planted toes (at most 34°). `report.plants` now lists each contact point with its `local` offset (heel, ankle or toe joint); all are drift-tested. Creature paws have no toe joint and stay flat.
- Edges: a foot does not land across a step (it shifts along its heading by up to 0.3 leg heights), and a swing is raised where its heel, toes or shin line would enter the ground. Measured penetration of shin, ankle and toe points went from 14 % (stairs) and 25 % (0.22 m block) of leg height to under 1 %. These are bone points, not the mesh surface.
- Setting off: a planted foot left more than 0.34 leg heights behind steps early. Worst planted lag went from 0.58 to 0.42 leg heights setting off; during run-to-turn it is still 0.54.
- Arms swing about twice as far and the elbow folds coming forward.

Tolerances: 2 % penetration, 35° arm swing and −8°/+20° foot pitch were chosen before the change; the 0.45 planted-lag bound was read off the new result. The existing drift helper now follows each contact's `local` point.

`tests/procedural-video.py` was rerun (human flat and on the scene ramp and block, Hound, Demon, Spider, Crawler) and reviewed as contact sheets of frames, not played.

### G6.23: branching behaviours and reactions

`procedural-behaviour.mjs`: a step may have a name, **Then** (`walk:3, look:1`, weighted by the seed; `end`, `back`) and **On event** (`hit=flinch`). The clip has a list of events (`hit@3, noise@6`) and a length. Without any of these, a behaviour is the plain list it was. It compiles to segments before planning, so it bakes, saves and loads as before. The preset **Wander and react** shows it. Events are timed by hand: nothing in the scene raises them, and it is not a runtime state machine for a game engine. The editor is the step list, not a node canvas. Motion matching not attempted (no licensed motion database).

### G6.21: obstacle avoidance

**Obstacles → Walk round scene meshes**: meshes rising above a quarter of the character's height are boxes seen from above. The body steers to the clear heading nearest the asked one, slows, stops if there is none, and returns to its asked heading. Limits: axis-aligned boxes; local steering, not path finding, so it stops in dead ends; a mesh the character starts inside is ignored; a ramp taller than the limit is walked round, not up, while avoidance is on; moving characters are not avoided; arms and tail are not checked.

### G6.22: cloth

No new simulation. Checked with `tests/procedural-cloth.py`: a generated person's skirt and hair chains follow a baked walk (and the skirt is in the GLB), and the wardrobe cape, stepped at 30 keys a second, trails 5–12 cm behind the hips. The cape is simulated live only: it is not baked or exported. Seen in headless Chromium at about 1–2 fps: playback time runs on while the cape steps at most 50 ms a frame (`wardrobe.mjs` `advance`), so the cape streams far behind. A phone below 20 fps would show the same; not measured.

## Round 4

Round 3 was rechecked on `e156d1c`. Rendered motion, reviewed as contact sheets (not played): generated human flat and on the scene ramp and block, Hound, and a one-off panel bake of "Wander and react" with obstacle avoidance round two boxes. On the generated human's skinned mesh, a start–walk–run–stop bake goes at most 0.9 % of leg height below its rest sole height (one-off run, not a test). A 300-case random-box run kept the body at least 0.27 m clear (body half-width 0.26 m).

Fixed: a step named `end` or `back` was accepted but could never be reached; it is now refused.

Still open:

- G6.19: no playback-speed review by eye; planted foot up to 0.54 leg heights behind during run-to-turn (round 3 figure); walking and running keep visibly bent knees and the run shows little flight; no phone.
- G6.20: paws have no toe roll; no gallop, spine flex, attack or flight; legless and one-legged bodies unsupported; Spider and Crawler barely move their bodies.
- G6.21: look-at, aim, reach and balance have no rendered check; obstacle boxes are axis-aligned, steering is local (stops in dead ends), arms and tail are unchecked, moving characters are ignored; creature terrain not rendered.
- G6.22: closed in round 5, below.
- G6.23: list-based editor, not a graph canvas; events are typed times, not raised by the scene; no runtime state machine or motion matching.

## Round 5: G6.19 and G6.20

Where this section and the text above differ, this one is current.

What "complete" needs, from the phase text: idle, walk, run, turn, start and stop with stride adapting to speed and planted feet (19); quadrupeds, many legs, tails, wings and nonstandard limbs with selectable gaits and phases (20); panel integration; measured and rendered evidence. Judging whether the motion looks right at playback speed, and a phone run, need the user.

- Walking passes over a nearly straight knee: the hips follow the legs' reach, a trailing heel rises as far as it must, and the foot lands a little shorter. A run lifts the swinging heel early, so both feet leave the ground.
- A planted foot steps before it trails more than 0.4 leg heights.
- **Gait** in the panel (and `gait` in JSON): auto, walk, trot, pace, bound, gallop, slither. Auto takes a quadruped from walk through trot to gallop; the back flexes. The quadruped walk order was wrong (diagonal); it is now lateral (hind, fore of the same side, other hind, other fore).
- Paws roll over their front edge (`procedural-feet.mjs` reads it from the skin).
- One leg hops. A rig without legs and with a chain of four or more bones slithers, every joint following the head's track.

Evidence: `tests/procedural-gait.test.mjs` (tolerances in its header, set first; 6 of 8 failed before the change). Rendered contact sheets (not played): generated human and Hound, through start, walk, run, turn, stop and turn in place. Demon, Spider, Crawler, hopping and slithering were measured only.

Limits: no attack or flight clips (not in these phases); the slither chain is level and its wave is fixed; gaits are heuristics, not fitted to capture data.

## G6.23 completion

See [behaviour graphs](gap6-behaviour.md); it replaces the G6.23 limits above.

## Round 5: completing G6.22

Complete needs: spring chains (hair, skirt, tails, accessories) with a fixed time step, contact and a deterministic bake (exists); chains found by more than their name; cloth that looks the same at any frame rate and leaves in the file.

Limits fixed before the code:
- Two cloth bakes of one clip are identical.
- The cape shown at a time does not depend on how many frames were drawn before it (1e-6 m).
- The cape in the exported GLB, reloaded in three.js, is within 1e-4 m of the editor's bake at the key times.
- A looping clip's cloth ends where it starts (1e-6 m).
- Custom-named loose chains are found; no body bone of a humanoid or creature rig is ever taken.

Built:
- Cloth (`cloth-bake.mjs`): the wardrobe cape and hair strips are baked over the rig's clip at 30 keys a second, settled first, and cross-faded when the clip loops. Playback and the playhead show the bake, so the frame rate no longer matters. It is made again after an edit.
- GLB: each part leaves as a mesh with one morph target per key, baked separately for every clip in the file as that clip plays it.
- Chains: by name as before; by shape on rigs with a recognised trunk (two or more skinned bones ending free, none named as body); or from the selected bone, with any names.

Evidence (Node 22 and headless Chromium with software drawing; no phone):
- `node --test tests/gap6-cloth-bake.test.mjs tests/gap6-loose-chains.test.mjs`
- `python3 tests/procedural-cloth.py`: what playback leaves equals the playhead exactly, cape 9 cm behind the hips, reloaded GLB within 2.4e-7 m of the editor.
- `python3 tests/procedural-touch.py` (tail picked by hand) and `tests/wardrobe-touch.py`, whose check of the exported hair now reads morph targets; same 0.1 degree limit.

Limits:
- The first Play after an edit freezes the interface while baking: 9.5 s for a 6 s walk here. Not measured on a phone.
- Cloth stays skinned without sway in Roblox export, FBX, and GLB files whose clips add up to more than 30 s.
- Cloth touches the body only: not itself across parts, hair chains or scenery.
- How the motion looks has been judged from stills only.
