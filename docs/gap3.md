# Gap 3 — Professional character creation

Development stays on `gap3`. Base and last verified Gap 2 commit is `dd86dcd634031c170ef0da55048c80be91ee90bc`. Use `git log -1 --format=%H -- docs/gap3.md` for the latest verified batch including this file.

## Current scope — the original 30 phases (adopted again 2026-12-22)

The owner's full roadmap brings back the original 30 phases and their acceptance criteria ("Acceptance plan" below), plus a separate creature and stylized checklist. The 15-phase table further down is history: nothing here counts as done because an entry there was. The working order is in [gap3-plan.md](gap3-plan.md) and every outside source is in [THIRD_PARTY.md](THIRD_PARTY.md).

Statuses: **verified** (criteria met by the named evidence), **partial** (built, some criteria open), **failed**, **blocked**, **untested**. No phase has been run on a phone or in Roblox Studio, so "verified" always means software evidence only.

| Phase | Status | What stands, what is open |
|---|---|---|
| G3.01 Integration baseline | verified | Audit and matched comparisons in gap3-plan.md; full suites below |
| G3.02 Character architecture | verified | One control table drives recipe, editor and presets; replay, undo and old recipes tested |
| G3.03 Base mesh | verified | One closed skin per body; regions and UVs; two smooth levels on the light body equal the seamless body exactly |
| G3.04 Proportions | verified | All nine size sliders land within 0.5% of the request on six body types, alone and with the others at their ends |
| G3.05 Body morphs | verified | 60 people with 70% of all sliders at their ends: at most 0.3% of the skin folds; clothes stay under 2% below the skin on 32 of them |
| G3.06 Skeleton | verified | 55 bones, 20 followers, exact neutral, IK with a moving collarbone |
| G3.07 Muscle anatomy | verified | 14 muscles with origin, insertion, length and thickness; lengths within 2% of the bone of two published OpenSim models |
| G3.08 Soft tissue | verified | Ten girths follow the ANSUR II survey from thin to very heavy, wrists and ankles within 1%; no step in the limb profiles |
| G3.09 Skull | verified | Default heads near the middle of the survey, presets and 80 random people inside it |
| G3.10 Facial geometry | verified | Alae, lids, lips, ears, folds from the artist base; close-ups reviewed |
| G3.11 Facial morphs | verified | Each of 35 two-way sliders moves its own part both ways, mirrored; 18 uneven ones do not mirror; the body stays still |
| G3.12 Eyes | verified | Iris, pupil, cornea, lids; blink closes on 240 random and extreme eyes; gaze stops at 26° sideways, 15° up, 20° down and the lids follow |
| G3.13 Oral anatomy | verified | 32 separate teeth, gums, palate, tongue, jaw; eleven mouth poses on four faces show no tooth through a lip and no tongue through a tooth |
| G3.14 Extremities | verified | Every finger joint and the toes bend; nails and creases in the maps |
| G3.15 Expressions | verified | Ten base shapes, 20 more and four for the lids, plus gaze, all keyed and exported ([sheet](gap3-evidence/people/expressions.jpg)) |
| G3.16 Skin | verified | Tone, pores, wrinkles, flush, stubble, freckles, grime, roughness and normals at 512 and 1024 |
| G3.17 Hair | verified | Seeded follicles on scalp zones, density, length, taper, curl, wave and five combings; roots on the skin, counts and length tested |
| G3.18 Grooming | verified | Twelve brushes, sixteen buttons, used by touch at 390 px; live, replayed, saved and reopened strokes give the same points ([sheet](gap3-evidence/people/brushes.jpg)) |
| G3.19 Regional hair | verified | Moustache, beard, sideburns, forearms and shins grow and follow the jaw and limbs; 12 brows and 3 lash sets from the artist base ([sheet](gap3-evidence/people/beard.jpg)) |
| G3.20 Hair motion | verified | Long hair, skirts and dresses on their own bones, moved in the app and baked into clips; penetration, drift, cost and detail levels measured ([film](gap3-evidence/motion/people.mp4)) |
| G3.21 Muscle motion | verified | Girth and volume measured over elbow, shoulder, hip, knee, ankle and trunk; exported as sliding bones |
| G3.22 Skin deformation | verified | Ordinary, dual quaternion and half bones compared in gap3-plan.md; shoulder crush cut from 0.98% to 0.16% |
| G3.23 Correctives | verified | Half, twist, roll and collarbone bones in the app, GLB and FBX |
| G3.24 Garment construction | verified | 24 pieces, all closed, about 5 mm thick, seams that stay together; sizes and ease in the garment report below |
| G3.25 Fitting | verified | Under 0.8% of cloth points below visible skin on six bodies; layers, looseness, damage |
| G3.26 Cloth | verified | PBD and XPBD compared over passes, substeps and step length, hanging and walking; the cape now uses XPBD in small steps and rests on clothes and skin |
| G3.27 Mobile interface | verified | Every character setting moved by touch at 390 px with undo, redo and project reopening; all visible controls of all workspaces reachable; 829 controls used once in four states without an error (section "Every tool under a thumb") |
| G3.28 Interoperability | verified | [One table](interop.md) of what GLB, FBX and Roblox keep and what has to be baked, checked in Blender 5.3.1 and the Khronos validator. Outfit-panel hair and capes follow the clip in GLB and binary FBX; Roblox behaviour comes from its documentation, not from Studio |
| G3.29 Production review | partial | Clothed [presets](gap3-evidence/people/production.jpg) and [two creatures](gap3-evidence/creatures/production.jpg) reviewed and faults fixed; open flaws listed under "Production review and final run" |
| G3.30 Final validation | partial | Full software run passes; debug and unsigned release APKs built and checked; emulator, phone and Roblox Studio never run |

**Creature and stylized checklist** (no phase of its own)

| Requirement | Status | What stands, what is open |
|---|---|---|
| Blocky and stylized characters, custom humanoids | verified | Four R15 styles at three sizes pass the R15 rules; auto rig and custom joints for imported bodies |
| Monsters, ghosts, demons, quadrupeds, spider | verified | Six kinds, nine presets, one closed skin each |
| Asymmetry, extra limbs, wings, tentacles, claws, horns, tails | verified | Options per creature, repeatable by seed |
| Articulation and intersections throughout motion | verified | Idle, Walk, Run, Attack, Glide and Fly clips; planted feet slide under 0.9% of body length; at most 1.5% of the skin inside another part in the worst moment ([film](gap3-evidence/motion/creatures.mp4)) |
| Scars, wounds, wrinkles, damaged and aged clothes, groomed strands, hair cards, presets | verified | Maps for creatures and people, damage and dirt per garment, grown hair as cards |
| Detailed sculpt to an optimized Roblox mesh, source kept | verified | Voxel and quad retopology with weight transfer; the voxel quad cage still refuses generated people |
| Benchmark set in Roblox Studio and on the phone | blocked | No Studio or phone here |

### Production review and final run (2026-12-22)

What changed for the artist: skin no longer comes through the clothes of the ready-made people, the scalp behind the ear is even, feet stay inside shoes, knees stay behind a skirt's hem when walking, exported files carry tangents for every mapped mesh, and binary FBX keeps glowing eyes.

A second round fixed the flaws the first one left open: the T-pose shoulder no longer stands up like a pad, the Janitor's shirt stays under the overalls, worn hairstyles lose their dark patches and ragged pixels, shoes stand on the floor, a silk cape keeps the swinging hand behind it, skirts and dresses hold together while walking, and Outfit-panel hair and capes follow the clip in exported files.

A third round took on what was still open: the shoulder shelf is out of muscular builds, a skirt's lining stays under the sweater over it, trouser hems go round the shoes, shoes keep their shape with the sock inside them and their toes on the floor, the `thick` hairstyle lost its black triangles, and Outfit hair and capes are in ASCII FBX and follow creature, R15 and Mixamo bones.

Two faults were made and fixed during the work: the tangent export also reached the meshes the app builds for itself, so a dressed body refused smooth levels (`tests/character-refine-touch.py` caught it); and with the shoulder pad gone, long hair drapes far enough out to reach the point where `tests/strands-touch.py` starts its turning drag, so that point moved to an empty corner. Its assertions are unchanged.

| Check | Result |
|---|---|
| `npm run check` | 1,123/1,123 |
| `tests/*-touch.py`, Chromium at 390 x 844, software rendering | all 57 pass |
| Blender 5.3.1: person, person-face, monster, vessel, export, outfit-export, wardrobe | pass |
| Rust (core, lang, CLI, MCP, server, print), unchanged code | 458/458 in the first round, not run again |
| Android unit tests | 6/6 |
| Debug APK | built, Android debug certificate, 16 KB alignment passes, launcher `MainActivity`, assets identical to the tree |
| Release APK | built, **unsigned** (no release keystore), 16 KB alignment passes, not debuggable, assets identical to the tree |
| Projects saved by `490a73d` (Student, Janitor, Night nurse, Grandmother), reopened and saved again | same meshes, materials, clips and rigs; skin weights differ by less than 0.00000001, exactly as when the old app reopens them |
| Making a ready-made person, Node on the build machine | 0.23 to 0.34 s, best of 15 runs, up to about 0.05 s more than before the third round; peak memory about 280 MB. Cleaning a worn hairstyle's picture adds up to about 0.25 s in the app; phones not measured |

The APKs hold no `cloudflared` binary, as in the CI build. Images were reviewed by eye; no pixel comparison with earlier sheets was made.

A project saved earlier keeps its mesh, clip and materials. Its skirt bones and named-fabric capes are moved again at playback and export, so they swing somewhat differently.

Open flaws:

- `scripts/measure-springs.mjs` reads more covered skin coming through a skirt on a heavy build (1.66% against 0.78% at `3c27542`) and a shift dress (1.26% against 0.77%). It counts skin that is never drawn and reads past the hem: a check of visible pixels on the heavy build showed no more skin than before, and a walking render of the shift dress showed none at the shoulders. Cloth sinking under the skin did rise on the heavy build, from 0.73% to 0.94%.
- Walking: Grandmother's skirt hem shows a sharp notch on the stride and one of its points goes up to 8 mm into a leg; a small fold of The drowned's dress passes the swinging hand for a few frames.
- Hair: dark dashes at Grandmother's crown (undersides of the hair cards), small notches on the Investigator's hairline, and a small gap above the ear in the pixie style.
- Muscular builds: with muscle, arm muscle and V shape all at full, the shoulder still rises 10 mm; under overalls the shirt has facets and a small spike at the armpit; a tee shows darker patches at the waist.
- Night nurse: a small notch at the back of the trouser hem shows the shoe at close zoom. The Executive's jacket and trousers cross at one walk frame.
- In exported files an Outfit cape or hair has no cloth sway, and a long cape does not avoid a leg swinging back. A rig with no head or chest bone keeps them still.

Not run: emulator, phone, Roblox Studio.

### People with skin, clothes and a full skeleton (2026-12-22)

What changed for the artist: the character panel is now one person generator with eight presets, random people, a live preview, 15 hairstyles, 24 clothes, 1K skin and a skeleton with fingers, toes, collarbones, jaw and eyes.

Faults found by running every suite, and fixed with a test first:

- Clothes, hair and skin textures were encoded again at every autosave. On a phone that would stall each edit. Encoded pictures are now kept until they are painted, and pictures from a file are written back byte for byte, so JPEG skin no longer degrades with each save.
- The smooth brush tore textured skin open along UV seams, by 41 mm in the test. Brushes, shading and subdivision now treat both sides of a seam as one point. Saved subdivision levels from earlier versions keep their shape.
- Teeth and lashes ignored fitted expressions on the full skeleton.
- Hair in front of an eye caught the tap when placing face landmarks.
- Scars and scales were refused on skin that already had relief. They now add to it.
- Two community pieces were removed because their own file header contradicts the CC0 in the pack index. One dress was removed because its halves do not meet.

Evidence: `npm run check` 1,070/1,070, 48 touch suites in Chromium at 390 × 844 with software rendering (`glb-import` needs a fixture path and was not part of the run), Blender 5.3.1 `tests/person-blender.py`, Khronos validator 0 errors, Android unit tests 6/6 and `assembleDebug`. Rust suites were not repeated because no Rust changed. Not run: emulator, phone, Roblox Studio.

### Faces that act, and that Roblox can play (2026-12-22)

What changed for the artist: "Add 20 more expressions" on a generated person, two sliders for where the eyes look, and a "Face on bones" switch in the export panel. Roblox plays bones and ignores shape keys, so with that switch every expression is baked onto up to 48 small bones below the head.

[All expressions and gaze directions](gap3-evidence/people/expressions.jpg), rendered with the app's own three.js.

| Check | Result |
|---|---|
| Face on bones against shape keys, Blender 5.3.1, GLB and FBX | mean distance at most 0.30 mm on a key and 0.60 mm between keys, worst single point 3.2 mm |
| Shape-key FBX against the app | 0.001 mm |
| Teeth against lips, four faces, eleven mouth poses | none through a lip (test allows two of about 1,360 rays) |
| Tongue against teeth, three faces, seven poses | no crossing |
| Roblox GLB | 4.6 MB, four bones per point, Khronos validator 0 errors |

Faults fixed on the way:

- The smile was a pout with raised corners, and while speaking the upper teeth came 2 to 6 mm through the lip. It now widens both lips along the teeth. The dental arch is 9% narrower and sits 3 mm further back.
- The back of the mouth was painted as lit skin.
- Fair skin turned green in highlights, because the colour channels clipped one by one.
- An export made while a pose was on screen froze that pose into every bone without keys. Exports now always rest in the bind pose.
- A few points deep in the mouth followed the neck by under 1%.

Saved projects keep the shapes they were saved with. "Face on bones" is computed from the current mixes, so a face fitted before this change exports the new smile. MakeHuman's ready-made expression files carry an AGPL header and were not used. The mixes are our own, from the CC0 face units.

Evidence: `npm run check` 1,076/1,076, 49 touch suites in Chromium at 390 × 844 with software rendering, `tests/person-face-blender.py` and `tests/person-blender.py` in Blender 5.3.1, Khronos validator 0 errors, Android unit tests 6/6 and `assembleDebug`. No Rust changed. Not run: emulator, phone, Roblox Studio.

Open: custom shape keys do not play in Roblox and the export says so. The tongue has no expressions of its own. Roblox Studio import is untested.

### Bodies measured against real people, and muscles that move (2026-12-22)

What changed for the artist: thin and heavy bodies keep believable wrists, ankles, hands and necks, extreme sliders no longer fold the skin, seams in the skin maps are gone, and "Moving muscles" lets the biceps, calf and twelve other muscles swell as joints bend.

[Builds from thin to very heavy](gap3-evidence/people/builds.jpg), [six random faces, front and side](gap3-evidence/people/faces.jpg), [a bent arm with muscles off, on and exaggerated](gap3-evidence/people/muscles.jpg).

Bodies were compared with the US Army's public ANSUR II survey (6,068 people, public domain) and muscle lengths with two published OpenSim models (CC BY 3.0). Both were only measured against. Nothing from them ships except summary numbers in the bake script.

| Check | Before | After |
|---|---|---|
| Wrist girth against the survey | 12 to 18% thin on lean bodies, 12 to 14% thick on heavy ones | within 1% |
| Ankle, calf, knee, thigh, waist, hips, upper arm, neck | not measured | 1, 6, −3, −6, 4, 7, −7, 11% at worst from thin to heavy |
| Women's hands, forearms, feet | 11, 10 and 15% short | in the survey's middle range |
| Skull width, default man | 141 mm | 152 mm, the survey's median |
| Sizes of presets and 80 random people outside the middle 99% of real people | not measured | 22 of 880 |
| Size sliders, request against result | waist off by 8.1%, head by 3.7% at opposing extremes | at most 0.5% |
| Folded skin, 60 people with 70% of all sliders at their ends | 0.102% on average, 1.08% at worst | 0.023% and 0.28% |
| Colour step across a skin map seam | 8% | 1% |
| Corner of a bent elbow, game mesh | 0.33 | 0.49 |
| Athletic arm girth at 90° and 120° | −5.4%, −7.0% | +1.0%, +4.2% with muscles at 100% |

Living arms gain 6 to 10% at full tension in the literature. At 100% Sculta stays below that because the pose alone does not say how hard a muscle works; the slider goes to 200%.

Faults found and fixed: the forearm still reads 14% under the survey, which measured it flexed. The denim shorts had a salmon-pink button that looked like bare skin from a distance; it is brass now. `tests/render-touch.py` read a status line while an autosave was still holding the tap back, so it failed on a busy machine; it now waits for the same text.

Cost: shaping an ordinary person went from 2.4 to 4.4 ms in Node here, an extreme one takes about 68 ms. Muscles add 27 bones on the full skeleton and are off by default.

Evidence: `npm run check` 1,085/1,085, 49 touch suites in Chromium at 390 × 844 with software rendering, `tests/person-blender.py` (103 bones, 0.001 mm) and `tests/person-face-blender.py` in Blender 5.3.1, Khronos validator 0 errors, Android unit tests 6/6 and `assembleDebug` (12.1 MB). No Rust changed. Not run: emulator, phone, Roblox Studio.

### Hair that grows and can be combed (2026-12-22)

What changed for the artist: "Grown hair" in the person generator, with a "Comb and cut" panel in the preview. Drag on the hair to comb, brush, smooth, clump, cut, lengthen, shorten, curl, straighten, part, turn the growth, thicken, thin out, shave, grow back, or pull one lock. Beards, moustaches, sideburns and hair on forearms and shins have their own sliders. Some presets and random people use them.

[Twelve grooms, front and side](gap3-evidence/people/hair.jpg), [every brush on the same head](gap3-evidence/people/brushes.jpg), [beard and body hair while posing](gap3-evidence/people/beard.jpg).

How it works: follicles come in a fixed seeded order, each new one in the emptiest of six random spots, so more density adds hair without moving any. Guides grow along a direction field, fall under gravity and rest on the head, shoulders and clothes. Each guide becomes one card with a clump of hairs from a texture Sculta paints itself. Brush strokes are stored in the recipe, 200 at most.

| Check | Result |
|---|---|
| Roots | on the skin of their region within 0.001 mm |
| Density | 40% holds the first 40% of the same follicles, point for point |
| Median length against the slider, seven cases with clothes and other bodies | within 16% (hair is cut at the brows, and lengths vary by 12% on purpose) |
| Points more than 2 mm inside skin or clothes | under 0.4% |
| 40 mixed strokes: live, from the recipe, minus one, after JSON, after project reopen | identical |
| Beard with an open jaw | roots stay within 1.2 mm of their skin, cards stretch by 2.4% at most |
| Beard on Roblox face bones against shape keys, Blender 5.3.1 | mean 0.30 mm at keys, 0.85 mm between, worst point 3.3 mm |
| Triangles | at most 20,000 per mesh at every detail level; a default head has 700 cards and 8,400 triangles in game detail |
| Time in Node here | 40 to 120 ms to grow a head, about 4 ms per comb step |

Faults found on the way and fixed:

- With skin maps off, hair and clothes were plain white. They now use the colour per point that the files already carried.
- The painted scalp stopped 3 cm above the ear, because the limit that keeps hair off the ears was older than the wider skull.
- Beards slid with the skin but did not turn with the jaw in shape-key exports.

Evidence: `npm run check` 1,093/1,093, 50 touch suites in Chromium at 390 × 844 with software rendering (new: `tests/strands-touch.py`), `tests/person-blender.py` and `tests/person-face-blender.py` in Blender 5.3.1 with a bearded person, Khronos validator 0 errors. No Rust changed. Not run: emulator, phone, Roblox Studio.

Open: in three.js a card seen from behind is lit from behind, so short hair on the crown looks dark from low angles; how Roblox lights it is unknown.

### Every tool under a thumb (2026-12-23)

Three new touch suites at 390 × 844 for phase 27:

- `tests/person-tools-touch.py` moves all 156 settings of the person generator, each with undo and redo, then presets, random people, preview, hair guides, joints, creating, saving, reopening and loading the settings back.
- `tests/character-tools-touch.py` does the same for what no suite had moved before: creature proportions, R15 colours, the loose outfit, clothing colour and tears, joint preview, limb goal, skeleton edits, shape keys, clip and curve edits and the pose library.
- `tests/tool-reach-touch.py` measures every visible control in every workspace, and `tests/every-control-touch.py` uses each one once in four states (a box, single faces, sculpting, a rigged character) and fails on any error, freeze or raw engine message. 829 controls, no failure.

Faults found and fixed: 35 buttons, lists and headings were under 32 px high, one list was 22 px wide, and the slider for loose hair and skirts had no width at all. Beard length and curl showed although they do nothing without a beard.

Open: about 70 controls outside the character tools have no touch run of their own yet. They appear only inside the remesh dialog, UV painting, sculpt layers and regions, and the MCP review.

Evidence: `npm run check` 1,103/1,103, these four suites and 15 others that use the changed files, Android unit tests 6/6 and `assembleDebug` (12.3 MB). The last run of all 51 older suites was before the four garments were baked again and the control sizes changed. Not run: emulator, phone, Roblox Studio.

### Loose parts, walks, creature clips and cloth (2026-12-23)

What changed for the artist:

- **Loose hair and skirts** (Skeleton & motion): long hair, ponytails, braids, skirts and dresses hang on bones of their own, lag behind the body and rest on skin and clothes. They follow the sample clips and keys set by hand, and export as ordinary bone motion.
- **Walk** as a sample animation for people. The timeline names the WalkSpeed at which the feet do not slide in Roblox.
- **Every creature comes with clips**: Idle, Walk, Run and Attack, Glide for ghosts, Fly for bat wings. Tails, tentacles and torn hems trail behind.
- **Capes** fit dressed people. Before, points of the cape caught on scraps of skin that the clothes left uncovered and stretched to more than four times their length.

Films: [people](gap3-evidence/motion/people.mp4), [creatures](gap3-evidence/motion/creatures.mp4). The floor moves at the clip's own speed, so a sliding foot would show. `scripts/film.py` makes them from the JSON beside them.

How it works: loose parts are chains of up to four bones. Each chain is a Verlet chain whose balance under gravity is the modelled shape, so a body at rest is exactly as made. Links are kept off a soft surface built from the moving skin and clothes, and in a skirt the cloth between two chains is kept off too. The motion is worked out for the whole clip and stored as bone turns. Clips for creatures and the human walk are solved with two-bone inverse kinematics: a foot on the ground moves back exactly as fast as the body travels.

| Hair and skirts, `scripts/measure-springs.mjs` | Stiff | Loose |
|---|---|---|
| Hair points more than 5 mm deeper than modelled, head shaken ±40° in 1.2 s, seven styles | 0.0 to 16.4% | 0.4 to 1.9% |
| The same while nodding | 0.1 to 24.1% | 0.0 to 1.4% |
| The same while walking | 0.0 to 5.9% | 0.1 to 1.8% |
| Covered skin that comes through a skirt or dress while walking, five cases | 6.8 to 17.6% | 0.9 to 1.6%, worst moment 3.6% |
| Drift: one cycle against the next | — | under 4 mm, 16 mm for long loose hair; clips close exactly |
| Cost in Node here | — | 15 to 180 ms per clip once, 8 µs per frame |
| Detail levels playing the same clip | — | within 6 mm of each other |

Clips worked out separately per detail level can put a lock on the other side of a shoulder, up to 20 cm apart. Use one clip for all levels.

| Clips, `tests/gait.test.mjs` and `scripts/measure-creatures.mjs` | Result |
|---|---|
| Slide of a planted foot, four kinds at two sizes, all clips | at most 0.9% of body length |
| The same, human walk on four bodies | at most 0.6% of height, head bobs under 4 cm |
| Skin inside another part of the body, 15 creatures, worst moment of any clip | at most 1.5% of points |
| GLB and FBX in Blender 5.3.1 against the app: a walking person with loose hair and dress, six creatures | 0.001 mm |

| Cape of 323 points, `scripts/measure-cloth.mjs` | Old solver (PBD, 4 passes) | New solver (XPBD, 4 small steps) |
|---|---|---|
| Average stretch while hanging, cotton | 2.9% | 0.9% |
| The same with 1 and 16 passes or steps | 6.7% and 0.9% | 5.2% and 0.1% |
| At 30 and 120 steps a second, same work per second for XPBD | 6.5% and 0.9% | 0.9% and 0.3% |
| Average stretch while walking, cotton, silk, denim, leather | 3.3, 4.2, 2.5, 2.3% | 1.1, 1.2, 0.9, 0.7% |
| Change of speed from frame to frame, a measure of jitter | 1.1 mm | 0.7 mm |
| Time per frame in Node here, contact included | 2.5 ms | 2.6 to 3.4 ms |

XPBD is the default for every named fabric. Capes saved with the Legacy fabric keep the old solver and look.

Faults found on the way and fixed, each with a test:

- Binary FBX lost the motion of hips that stand exactly above the root when opened in Blender, because Blender ties such a bone to its parent. Upright creatures now keep a millimetre of distance.
- FBX rotations near a right angle about Y were up to a degree off between keys. Extra keys are added where 30 a second are too few.
- Three collars and the wool trousers were open inside the cloth. The earlier test only asked whether an edge had any opposite, and at a collar three sheets share a line. It now counts both sides, and the four pieces were baked again.

Evidence: `npm run check` 1,103/1,103, 51 touch suites in Chromium at 390 × 844 with software rendering (new: `tests/walk-touch.py`), Blender 5.3.1 `person-blender.py`, `person-face-blender.py` and `monster-blender.py`, Khronos validator 0 errors on eight files. No Rust changed. Not run: emulator, phone, Roblox Studio.

**Garment report** (phase 24), `scripts/measure-garments.mjs`, on the average man or woman. Seam pairs are points that the texture map splits in two; they share their weights, so no pose can part them. Ease is the room between cloth and body.

| Piece | Triangles | Length cm (soles for shoes) | Chest / waist / hips or thigh cm | Ease cm | Thickness mm | Seam pairs, widest gap when bent | Open edges |
|---|---|---|---|---|---|---|---|
| tee | 2330 | 57 | 119 / 91 / – | 8 / 13 / – | 4.9 | 106, 0.0 mm | 0 |
| tucked-tee | 2804 | 45 | 98 / – / – | 1 / – / – | 4.8 | 207, 0.0 mm | 0 |
| striped-shirt | 4682 | 61 | 119 / 93 / – | 7 / 15 / – | 4.9 | 231, 0.0 mm | 0 |
| sweater | 3776 | 55 | 99 / 80 / – | 2 / 2 / – | 4.9 | 298, 0.0 mm | 0 |
| jacket | 5578 | 67 | 124 / 112 / 113 | 12 / 33 / 21 | 4.6 | 582, 0.0 mm | 0 |
| suit-jacket | 5386 | 68 | 120 / 95 / 107 | 8 / 17 / 14 | 4.7 | 447, 0.0 mm | 0 |
| blouse | 3950 | 51 | 100 / 85 / – | 3 / 7 / – | 5.1 | 209, 0.0 mm | 0 |
| crop-top | 2616 | 28 | 102 / – / – | 6 / – / – | 5.1 | 104, 0.0 mm | 0 |
| jeans | 2520 | 96 | – / – / 62 | – / – / 9 | 4.9 | 87, 0.0 mm | 0 |
| slim-jeans | 2520 | 86 | – / – / 58 | – / – / 7 | 5.0 | 87, 0.0 mm | 0 |
| shorts | 2514 | 23 | – / – / 59 | – / – / 8 | 4.6 | 163, 0.0 mm | 0 |
| skirt | 1142 | 44 | – / 82 / 69 | – / 5 / 18 | 4.9 | 28, 0.0 mm | 0 |
| suit-trousers | 2780 | 99 | – / – / 67 | – / – / 13 | 4.9 | 147, 0.0 mm | 0 |
| wool-trousers | 3890 | 97 | – / 82 / 67 | – / 5 / 16 | 4.8 | 226, 0.0 mm | 0 |
| leggings | 2520 | 86 | – / – / 58 | – / – / 7 | 5.0 | 87, 0.0 mm | 0 |
| overalls | 6738 | 148 | 119 / 88 / 71 | 8 / 10 / 18 | 4.7 | 388, 0.0 mm | 0 |
| shift-dress | 3672 | 88 | 97 / 87 / 100 | 0 / 9 / 8 | 5.0 | 457, 0.0 mm | 0 |
| halter-dress | 4154 | 90 | – / 83 / 101 | – / 6 / 8 | 5.0 | 138, 0.0 mm | 0 |
| leather-brown | 4888 | 28 | – | – | 4.9 | 184, 0.0 mm | 0 |
| leather-black | 4888 | 29 | – | – | 4.5 | 184, 0.0 mm | 0 |
| trainers | 4528 | 28 | – | – | 5.2 | 156, 0.0 mm | 0 |
| trainers-worn | 4528 | 28 | – | – | 5.2 | 156, 0.0 mm | 0 |
| fedora | 1784 | 11 | – | – | 4.9 | 70, 0.0 mm | 0 |
| fedora-cocked | 1784 | 12 | – | – | 4.8 | 70, 0.0 mm | 0 |

Every piece can be made looser, damaged by seed, dirtied, and recoloured where the cloth is plain. All follow the body's size sliders.

Open: the live cape is for the editor. It exports as it hangs at that moment; for moving cloth in a game use a skirt or dress. Creatures' tails and tentacles do not swing live while posing, because those bones are the user's to pose.

## History — Roblox-focused 15 phases (2026-12-21, superseded)

The owner's revised master prompt narrows Sculta to Roblox asset production. Gap 3 now has 15 phases. The 30-phase plan below stays as the historical record; its evidence is kept and nothing is marked done by being remapped. Gaps 4–12 are planning only on this branch.

Baseline at adoption: `672074d`, `npm run check` 1,087/1,087 pass, 0 skipped, with the pinned Rust-fork WASM (SHA-256 `ffbb284c…b800b`) built by `scripts/prepare-engine.sh` in this container. No APK, emulator, phone or Studio run for this entry.

| # | Revised phase | Old phases mapped | Status |
|---|---|---|---|
| 1 | High-quality base mesh generation | 3 | software criteria met; phone review open (see "Partial phases") |
| 2 | Blocky and stylized characters | — (R15 work in `r15.mjs`) | partial — four styles built, integrated and verified in software; Studio import and phone run open (see "Revised Phase 2") |
| 3 | Game-ready humanoid anatomy | 1, 2, 6, 7 (surface form only), 8 | software criteria met, skeleton landmarks measured; phone review open (see "Partial phases") |
| 4 | Realistic monster generation | — (`creature` quadruped base in `base-editor.mjs`) | partial — Crawler and Hound generated, rigged and verified in software; Studio and phone open (see "Revised Phase 4") |
| 5 | Horror creature and ghost generation | — | partial — Demon, Faceless and Spectre generated, rigged and verified in software; Studio and phone open (see "Revised Phase 5") |
| 6 | Nonhuman anatomical structures | — | implemented: spider, wings, tentacles; Studio and phone open (see "Creature parts") |
| 7 | Asymmetrical and distorted anatomy | 5 (asymmetric controls) | implemented for monsters, not for humans; Studio and phone open |
| 8 | Custom limbs, claws, horns and tails | 14 (extremities, partial) | implemented for monsters; Studio and phone open |
| 9 | Detailed faces, eyes and mouths | 9, 10, 11, 12, 13, 15 | software criteria met, modelled teeth, gums and tongue; phone review open (see "Partial phases") |
| 10 | Customizable body proportions | 4, 5 | software criteria met on the new body, whose segments are resized to the asked length; phone review open |
| 11 | Scars, wrinkles and surface details | 16 (geometry part; texture part moves to Gap 4) | implemented as baked maps for monsters and humans; Studio and phone open |
| 12 | Basic clothing and damaged clothing | 24, 25 | software criteria met, shirt and trousers with damage; Studio and phone open (see "Partial phases") |
| 13 | Optimized hair and hair cards (optional) | 17, 18, 19 (cards only) | implemented: sculpted human hair, long hair and manes for monsters; Studio and phone open |
| 14 | Creature presets and mesh optimization | — | implemented: nine presets, mobile budget; phone timing open |
| 15 | Complete asset and Roblox validation | 28, 29, 30 | file checks pass; blocked on a real Studio import |

Old phases outside the revised Gap 3 scope (kept, not deleted, not claimed):

- 20 hair motion, 21 muscle motion, 26 cloth simulation — deferred (cinematic simulation; prompt §4).
- 22 skin deformation and 23 correctives — move to Gap 5 (rigging: skin weights, practical corrective deformation). Existing bend correctives, the bony point and their tests stay as regression coverage.
- 27 mobile interface — moves to Gap 11.
- 7 muscle anatomy as simulation — deferred; only visible surface form stays in revised Phase 3.

Joint deformation scope (prompt §4): medically exact elbow/knee deformation is no longer a release gate. Recorded supported range: elbow and knee to 150° on the tested presets (see bony-point section). Recorded limit: overbend past about 153–158°, now classified as out of scope (extreme bending) unless a required asset needs it. No test was loosened; the historical bend tests still run. Blocky assets use rigid segmented rigs; organic characters use skeletal skinning.

Revised progress: all 15 phases have software behind them, 0/15 are complete. Every one still waits on Roblox Studio, a phone, or both.

### Revised Phase 1 — unweighted Root bone for Studio (fix; not a phase completion)

- Defect: the generated character's root bone was `hips`, at hip height, carrying skin weight on 185 of 1,778 body vertices (average preset). Roblox's rigging guide ([rig a humanoid model](https://create.roblox.com/docs/art/modeling/rig-a-humanoid-model)) says the Root and HumanoidRootNode parent bones "should not have any influences applied to them. Any added influences are dropped when importing into Studio." Sculta's own Studio preflight already warned "Root pivot is off the origin" and "Root has skin influence".
- Fix: `buildCharacterExport` (used by the editor's Create button and by the headless GLB/FBX export) adds an empty `Root` bone at the origin and parents `hips` under it. It is appended last in the skeleton, so the existing skin indices and animation tracks are unchanged.
- Test first: `tests/character-studio-root.test.mjs` (average and child) failed before the change and passes after. It checks for a single top bone named `Root` at the origin, no weight on it, and no root warning from the Studio preflight. `tests/character-binary-fbx.test.mjs` now expects 18 bones (17 rig bones plus Root).
- Regression: `npm run check` 1,089/1,089 pass, 0 skipped, with the pinned fork WASM.
- Independent check: a GLB written by three's GLTFExporter was parsed by a stand-alone Python reader that doesn't use three.js. It has 18 skin joints, the only top joint is `Root` with translation (0, 0, 0), and 0 of 1,778 body vertices carry `Root` weight.
- Not verified: Roblox Studio import and playback (no Studio here); Blender reopen (not installed in this container). Projects saved before this change keep the old hierarchy until the character is generated again.
- Other Studio preflight warnings on the generated character, recorded as open Phase 1 items rather than fixed here:
  - "No UV coordinates" on Body and the face parts, because the skin UVs are opt-in;
  - "open or non-manifold edges" on Body and the face parts, from the eye and mouth openings and the separate eye/mouth shells;
  - Studio morph playback unverified (96 shapes).
  Each needs a decision about what a game-ready default is before it is changed.
- Owner decision (2026-12-21): skin UVs stay opt-in. The "No UV coordinates" Studio warning on a default character is expected and is not a defect; turn on the skin atlas for textured Roblox exports.

### Revised Phase 1 — open-edge audit of the generated character (audit plus warning fix; not a phase completion)

- Measured on the average and child presets with the editor's export (`buildCharacterExport`), merging vertices by position as the Studio preflight does:

  | part | open boundary loops | non-manifold edges | reason |
  |---|---|---|---|
  | Body | 3 (mouth 26 vertices, each eye 22) | 0 | intended eye and mouth openings |
  | Sclera, Iris, Pupil, Cornea | 2 each (one per eye) | 0 | open eye shells |
  | Mouth | 1 | 0 | mouth interior shell |
  | Teeth | 6 | 0 | separate tooth pieces |
  | Hair | 81 | 0 | open strand/card ends |

- No accidental holes. `auditCharacterSkin` already rejects any body opening other than the two eye rims and the mouth at generation time (`tests/character-base-gate.test.mjs`).
- Defect fixed: the Studio preflight showed one vague warning, "Open or non-manifold edges. Check watertightness.", for both cases. It now reports open boundary loops and non-manifold edges separately, with counts (for example "Body — 3 open boundary loops"), so intended openings can be told apart from real faults. Test first: a new case in `tests/preflight.test.mjs` failed before the change and passes after.
- Regression: `npm run check` 1,090/1,090 pass, 0 skipped.
- Not verified: whether Roblox Studio treats the open shells differently, for example in collision fidelity. No Studio here.

### Revised Phase 2 — blocky and stylized R15 characters (implemented; not a phase completion)

Gap found: the only R15 starters were two rounded robots, so Sculta had no true block character. `blocky.mjs` adds Classic, Slim, Brute and Toon. It reuses the skeleton, 19 markers and validator in `r15.mjs`; the shared rig code moved from `starter` to `assemble` with the robot tests unchanged. Original Sculta geometry, no external assets or code.

Acceptance criteria and results:

- [x] Four distinct silhouettes pass `inspectR15` with no errors at 85, 100 and 125%. The size and triangle limits in that check were compared with the current [Roblox body specifications](https://create.roblox.com/docs/avatar/character-bodies/specifications) on 2026-12-22 and match.
- [x] Every part is made of closed, flat-shaded boxes with outward faces, weighted rigidly to its own bone. The Studio preflight reports no open edges, non-manifold edges, missing UVs or root weight.
- [x] No two overlapping faces share a plane at rest (0.004 stud tolerance). This test found several real flicker spots during development (hip, brow/eye, hair), all fixed.
- [x] Elbows, knees and hips stay filled at every 15° step from 0 to 90°. The lower segment carries a hidden plug past its hinge.
- [x] Each box face has its own UV rectangle at one texel density per part, upright on the sides, ready for pixel textures. Painting those textures is Gap 4.
- [x] Skin, shirt, trousers and hair colors are editable and stored in `scultaBlocky` scene data.
- [x] Editor, project reopen, keyed animation, GLB and FBX export, and the reviewed MCP tool `sculta_blocky_character` with rollback.
- [ ] Roblox Studio import and playback.
- [ ] Physical Tecno Spark 10 Pro run.

| Style | Triangles | Height at 100% (studs) |
|---|---|---|
| Classic | 468 | 5.42 |
| Slim | 468 | 5.85 |
| Brute | 516 | 5.72 |
| Toon | 540 | 5.29 |

Evidence, by environment:

- Node 22: `npm run check` 1,098/1,098 pass, 0 skipped, on top of `164d3dc` (baseline there was 1,090/1,090).
- WASM: pinned fork engine rebuilt by `scripts/prepare-engine.sh`, SHA-256 `ffbb284c…b800b`. The native Rust suites were not run; no Rust changed.
- Browser: `tests/blocky-touch.py` and the earlier `tests/r15-touch.py` pass in Chromium at 390 × 844 with touch (software rendering).
- Blender 5.3.1: `tests/blocky-blender.py` reopened all four GLB and four FBX exports. Each has one 17-bone armature, 15 parts, UVs and vertex colors, a rigid 90° elbow key and a still opposite hand.
- Khronos glTF validator: 0 errors and 0 warnings on all four GLBs.
- Android: `testDebugUnitTest` 6/6 and `assembleDebug` pass with Gradle 8.9 and SDK 35. Debug signature and alignment verified. This local APK has no `cloudflared` binary, so remote MCP access is not available in it.
- Not run: emulator, physical phone, Roblox Studio.

Renders: [all styles, front, three-quarter, rear and bent](gap3-evidence/blocky/styles.png) from `scripts/render-blocky.py`, and the [editor viewport](gap3-evidence/blocky/editor-toon.png).

Known limits: colors are vertex colors, so check that Studio keeps them on import. Heads are static: no facial poses and no cages, so these suit NPCs and custom characters rather than Marketplace avatars. The small gold cubes are the attachment markers; Roblox only converts them automatically when caging data is present, so remove or convert them in Studio.

### Revised Phase 4 — organic monster generator (implemented; not a phase completion)

`monster.mjs` grows a monster from anatomy volumes along a skeleton: trunk masses, shoulder blades, pelvis crest, spinous processes, muscle bellies, skull, brow, eye sockets, nostrils, cheeks and a separate jaw. A signed distance field blends them, surface nets turn the field into one skin, and the bundled meshoptimizer (MIT, already shipped) reduces it to a triangle budget. Teeth, claws, horns and eyes are separate closed parts on the same skeleton. No external assets.

Kinds: Crawler (gaunt, four long limbs, 19 bones; the "four-legged crawling monster" benchmark) and Hound (horned beast with a tail, 22 bones). Controls: size 50–200%, bulk 75–130%, skin color, game or high detail.

- [x] Body is one closed, outward, manifold piece. `tests/monster.test.mjs` samples eight builds. A one-off sweep of every bulk value (75–130) at both details gave 224/224 clean builds.
- [x] Studio preflight reports no errors, open edges, non-manifold edges or root weight.
- [x] Triangles: game 8,428 (Crawler) and 8,668 (Hound); high 17,428 and 17,668.
- [x] Unweighted Root at the ground, one shared skeleton, four normalized influences or fewer.
- [x] Teeth, claws and horns start under the skin; eyes touch their sockets.
- [x] Thirteen poses per kind at up to about 34° keep inverted and overstretched triangles at or below 0.2%. Larger ranges are not tested.
- [x] Editor, cancel, project reopen, keyed animation, GLB and FBX export, and the reviewed MCP tool `sculta_monster`.
- [x] UVs and a base color texture, through the UV tools below. A new monster still starts with vertex colors until you tap **Unwrap all parts**.
- [ ] Normal and roughness detail (Gap 4).
- [ ] Roblox Studio import and playback.
- [ ] Physical Tecno Spark 10 Pro run, including build time.

Evidence, by environment:

- Node 22: `npm run check` 1,106/1,106 pass, 0 skipped.
- Browser: `tests/monster-touch.py`, `tests/blocky-touch.py`, `tests/r15-touch.py` and `tests/bases-touch.py` pass in Chromium at phone size with touch and software rendering. Build time there was 1.3 s (Crawler) and 1.8 s (Hound) at game detail. The work runs on the main thread, so expect a visible pause on the Helio G88; not measured.
- Blender 5.3.1: `tests/monster-blender.py` reopened both GLB and both FBX exports. One armature, all parts manifold, and the keyed forearm moves only its own side.
- Khronos glTF validator: 0 errors, 0 warnings.
- Android: unit tests and `assembleDebug` pass; signature, alignment and packaged modules checked.
- Not run: emulator, physical phone, Roblox Studio, native Rust suites (no Rust changed).

Renders from `scripts/render-monster.py`: [high](gap3-evidence/monster/high.png), [game](gap3-evidence/monster/game.png), [editor](gap3-evidence/monster/editor-hound.png). Visual review: silhouettes, faces and ribs read well. Weak points are the smooth, slightly clay-like skin (needs normal and color maps, Gap 4), rounded elbow and knee tops on the Crawler, and rib and nostril detail softening at game budget.

### UV tools for rigged and static models (owner request, 2026-12-22)

UV work belongs to Gap 4. The owner asked for this tool now, so only this slice of Gap 4 was started. The existing UV and paint panel refuses rigged meshes, and its unwrapper gave the Crawler's three parts 820 islands with about 20% body coverage and four overlapping pairs.

`atlas.mjs` merges faces into nearly flat islands (cheapest merge first, never across a right-angle edge), flattens each on its own plane, splits any overlap, and packs all parts onto one map with the existing skin atlas packer. `uv-tools.mjs` adds the panel in the UV and Paint workspaces.

- [x] One tap for all visible parts or the selected mesh. Rigged parts keep their weights, normals and animation.
- [x] Material color, vertex colors and any existing base color texture are baked into the new map, so the model looks the same. Vertex colors are then removed, because importers would multiply them again.
- [x] Checker on the model. It is applied only while drawing, so it cannot reach an export.
- [x] Layout preview, overlap check, layout PNG, texture PNG, and loading a painted PNG back onto every part that shares the map.
- [x] Undo and redo, project reopen, GLB, FBX and the reviewed MCP tool `sculta_unwrap`.

| Model | Islands | Map used |
|---|---|---|
| Crawler, game | 329 | 44% |
| Hound, high | 289 | 44% |
| Brute, 15 parts | 258 | 85% |

The island limit in `tests/atlas.test.mjs` was first guessed at 260 and raised to 350 for monsters after tuning showed fewer islands cost map coverage.

Evidence: `npm run check` 1,114/1,114, 0 skipped. `tests/uv-tools-touch.py` passes in Chromium at phone size, and the monster, blocky, R15, PBR, history and workspace touch tests still pass. `tests/uv-tools-blender.py` in Blender 5.3.1 confirms UVs in range, an intact rig and one embedded picture in each of two GLB and two FBX files. [Screens](gap3-evidence/uv-tools/overview.png).

Not verified: Roblox Studio, physical phone, unwrap time on the Helio G88 (0.7–0.9 s here, on the main thread).

Limits: up to 40,000 triangles at a time. Meshes with shape keys, multiple materials, PBR maps, modifiers, sculpt levels, layers, masks or face sets are skipped with a reason. No manual seams on rigged meshes. Sculta's painter still works on static meshes only; paint rigged textures in another app and load them back.

### Revised Phase 5 — horror creatures and ghosts (implemented; not a phase completion)

The monster generator now builds upright bodies, extra arm pairs, free hands with curled fingers, robes with torn hems, hoods and translucent skin. Three kinds cover three production benchmarks:

| Kind | Benchmark | Bones | Triangles, game / high |
|---|---|---|---|
| Demon | six-armed demon | 34 | 8,956 / 17,956 |
| Faceless | faceless humanoid ghost | 16 | 7,692 / 16,692 |
| Spectre | spectral ghost | 16 | 7,852 / 16,852 |

- [x] All Phase 4 checks now run on five kinds: closed single manifold skin, clean preflight, unweighted Root, buried claws and horns, symmetric outline, exact scaling.
- [x] Ghosts hover just above the ground. Four hem bones let the robe sway. Each Demon arm pair has its own joints.
- [x] Up to 17 poses per kind keep inverted and overstretched triangles at or below 0.2%. The Demon first failed this between its stacked shoulders. The limit was kept; the shoulders were spread and sibling bones may now share weight.
- [x] Bulk sweep: every value from 75 to 130 at both details for Demon, Faceless and Spectre (336 builds), and every fifth value for Crawler and Hound (48 builds), all clean. Lean Demons first lost their lower arms; the extra shoulders are now rooted in the trunk at any bulk.
- [x] The generator drops grid-scale crumbs and sealed bubbles, and stops with an error if a piece larger than 1% comes loose.
- [x] Editor, reopen, keyed animation, UV unwrap, GLB, FBX and MCP.
- [ ] Roblox Studio import. The Spectre uses material opacity 0.72; check whether Studio keeps it, or set MeshPart.Transparency by hand.
- [ ] Physical Tecno Spark 10 Pro run. The Demon is the slowest build: about 4 s here at game detail, on the main thread.

Evidence: `npm run check` 1,115/1,115, 0 skipped. `tests/monster-touch.py` and `tests/uv-tools-touch.py` pass in Chromium at phone size. Blender 5.3.1 reopened ten GLB and FBX files. Khronos validator: 0 errors, 0 warnings on five GLBs. Android unit tests, debug build, signature and alignment pass. Emulator, phone and Studio not run.

Renders: [Demon and Faceless](gap3-evidence/horror/demon-faceless.png), [Spectre and Crawler](gap3-evidence/horror/spectre-crawler.png), [editor](gap3-evidence/horror/editor.png). Visual review: the silhouettes, Demon pose, blank skull and hood read clearly. Weak points are the plain torso cloth, a visible ring where the tatters join the skirt, and smooth skin that still needs normal maps.

### Partial phases — 1, 3, 9, 10 and 12 finished in software (2026-12-22)

Phase 10 is complete. The others meet their software criteria but stay open for the checks that need Roblox Studio or the phone. Phases 2, 4 and 5 were already in that state.

- **Phase 1, regression fixed.** Since `8a11674` added the `Root` bone, new humans opened with "NO RIG" and could not be posed, because the loader compared 18 bones with the 17 saved ones. `matchesOriginalRig` in `rigging-core.mjs` now ignores `Root`.
- **Phase 1, export fixed.** GLB skins named the hips as the skeleton root although `Root` sits above them, which the glTF validator reports as `SKIN_SKELETON_INVALID`. The optional field is now left out (`rootlessSkins`). The dressed human went from 3 errors to 0.
- **Phase 3.** `tests/character-landmarks.test.mjs` measures how far each spine and limb joint sits from the centre of its limb: at most 21% of the limb radius on six body types and proportion variants (limit 25%). `centerArms` moves an elbow or hand joint only when it is more than 24% off.
- **Phase 9.** `character-mouth-interior.mjs` replaces the flat teeth with a dark cavity, 10 upper and 10 lower teeth, two gums and a tongue. The lower parts follow the AA jaw shape. Nothing pokes through at rest, AA, OH, MBP or Grin.
- **Phase 10.** `scripts/check-proportions.mjs` reports 0 mm target error on every preset. The worst elbow residual is 13.32 mm, 0.75% of stature (limit 1%).
- **Phase 12.** `garments.mjs` cuts a shirt or trousers from the wearer's own skin, so they share its weights. Damage from 0 to 100 tears the hems, then the cloth. Works on humans and monsters, replaces a garment of the same type, and supports undo, projects, GLB, FBX and the `sculta_clothing` MCP tool.
  - A 100° elbow or knee pushed skin through the cloth, because the body has bend shapes and the cloth did not. Garments now carry the matching 48 shapes, driven live and in exported clips. See `docs/gap3-evidence/partials/bends.png`.
- **Phase 5 polish.** The ring where the ghosts' tatters joined the skirt is softer. Claws are anchored along their finger, so they stay rooted when the mesh around them shifts.
- **Speed.** The UV packer gives identical layouts on 240 of 240 cases; unwrapping a dressed Demon fell from 5.6 s to 1.1 s.

Checks:

- `npm run check`: 1,130/1,130, none skipped.
- Chromium touch suites: 46 of 47 pass. `glb-import-touch.py` was not verified; it needs an animated GLB fixture passed as an argument. `library-touch.py` first failed on an unlabelled hidden file input, now labelled.
- Bulk sweep of Faceless and Spectre, 75–130% at both budgets: 224 builds, 0 failed.
- Blender 5.3.1: `tests/garments-blender.py` reopens dressed Human and Demon GLB and FBX with closed cloth on one rig. Seven older character runs pass after their bone count went from 17 to 18 for `Root`; weight groups stay at 17.
- glTF validator: 0 errors on the dressed human and Demon, and on all five monsters. The human still gives 2,374 warnings (skinned mesh below another node, joints with zero weight).
- Debug APK: 6 JVM tests, v2 signature and 16 KB alignment pass. SHA-256 `a194fa2c…6a6bef`.

Limits:

- Not run: Roblox Studio, a physical phone, an emulator, the native Rust suites.
- Overbend past about 153–158 degrees is unchanged.
- A garment is fitted when it is made. After reshaping the body, add it again. Its 48 bend shapes add memory on the phone, not yet measured there.

### Human base replaced with an artist-made mesh (owner request, 2026-12-22)

The lofted body looked wrong however well it passed its tests, so the owner asked for a new base. **Original character** now builds from MakeHuman's CC0 mesh, shape targets, rig weights and face pose units (commit `a8bc2d5`). None of MakeHuman's AGPL program code is used.

- `scripts/bake-human.py` writes `assets/human/base.bin` (1.9 MB): T-pose, two detail levels (9,920 and 18,182 triangles), 11 body and 20 face shapes, joints, weights on the same 17 joints, 42 face bones, texture coordinates and shading masks.
- `human.mjs` blends the shapes, resizes limbs along their bones and scales to the requested height. `human-hair.mjs` grows sculpted locks over the skull.
- New controls: masculine to feminine, muscle, weight, detail and base layer color. The thumbs switch is gone because the hands are modelled.
- Every body is a smoothed mannequin with a painted tank top and shorts.
- Projects saved with the old body still open, because their geometry is stored. **Load settings** from an old body creates the new one; its hair-guide edits are dropped.
- The old generator was deleted in the next entry.

Evidence: `docs/gap3-evidence/human-base/bodies.png` and `faces.png`, old body at the left. Render again with `scripts/render-human.py`.

Checks:

- `npm run check`: 1,141/1,141, none skipped.
- Chromium touch suites: 46 of 46 run passed, before the final data-file fix below. Five that use the human most were run again after it and pass. Expectations tied to the old mesh (eye patches, alpha hair cards, arm-span formula, triangle counts, two subdivision levels) were rewritten for the new one. `glb-import-touch.py` needs a fixture and was not run.
- Blender 5.3.1 reopens the animated, expression and dressed exports. glTF validator: 0 errors, 1 warning on the expression export.
- Debug APK: v2 signature and 16 KB alignment pass.
- A render caught a chin tear when the mouth opened that the suite had missed. The baked face weights counted one bone more than once. `expressions never tear the skin` now covers it.

Limits:

- Phases 1, 3, 9 and 10 were accepted on the old body. Their joint-centre, lid-crease and proportion measurements have not been repeated on this one.
- One subdivision level in the editor instead of two, because the base is denser.
- Fingers and toes are modelled but move with the hand and foot. Teeth are plain strips.
- Trousers can show a sliver of skin at the knee beyond about 100 degrees on heavy bodies.
- Not run: Roblox Studio, a phone, an emulator, the native Rust suites.

### Old human generator and its bend correctives deleted (owner request, 2026-12-22)

The owner reported that arm bending still looked broken. The cause was mine: the 96 baked elbow and knee correction shapes, made for the old tube limbs, turned the new body's joints into bent hoses. The artist's own weights bend better without them.

- Removed: the lofted head, eye, mouth and body generator, the baked bend shapes, 18 scripts and the tests that measured only that mesh. Git history keeps them.
- Kept: playback of bend shapes, face shapes and hair stored in older projects. `tests/elbow-bend-touch.py` opens one and checks that they still move.
- New humans export 96 fewer shapes. Clothing no longer copies them. Clothing added to an old-body project gets none either.
- Bends render cleanly at 90 and 130 degrees: [elbow point and kneecap, average and heavy](gap3-evidence/human-base/bends.png).
- `joint-bends.test.mjs` checks how much of the joint's thickness survives at 60, 100 and 130 degrees.

Checks: `npm run check` 1,029/1,029 (112 fewer tests, all for deleted code). Chromium touch suites pass. Blender 5.3.1 reopens the bent, animated, expression and dressed exports; bent skin lands in the same place in GLB and FBX. glTF validator: 0 errors. Debug APK builds.

Limits:

- Past about 120 degrees the forearm presses into the upper arm, and heavy bodies show a small dark speck in the elbow crease.
- Joints sit where the artist placed them: the spine toward the back and elbows a little off center. `character-landmarks.test.mjs` therefore allows 45% of the limb radius (85% for the chest) instead of 25%.
- The voxel quad cage refuses this body because its fingers and toes are too fine. Use **Pair existing triangles**. The old tube body hid this.
- Imported arms-down humans whose thighs touch keep the template leg joints; adjust them before binding.

### Creature parts, surface detail and presets — phases 6, 7, 8, 11, 13, 14 and 15 (2026-12-22)

**Foundations checked first.** creature-kit (MIT) and anyCreature (MIT) are complete creature engines with their own recipe formats, rigs and looks. eidoverse is AGPL and Procedural-Creature-Generator has no license. None offers a part that slots into the existing generator, which already gives one closed skin, so `monster.mjs` was extended. No outside code was used.

- **6.** New kind Spider (eight legs, six eyes, 31 bones). Any kind can take bat wings (three bones a side) and up to six tentacles (three bones each).
- **7.** Asymmetry 0–100% with a pattern number: uneven limbs, swellings, one larger eye, a tilted head. Feet stay on the ground.
- **8.** Horns, tails (whip, spiked club), claw length, up to two extra arm pairs on upright kinds, and leg, arm and head size.
- **9, for monsters.** 0, 2, 4 or 6 eyes, round or slit pupils, and a tongue that follows the jaw.
- **11.** **Add detail to selected** in UV tools bakes wrinkles, scars or scales into a normal map and tints the color map. The relief follows positions in space, so it crosses seams. MCP: `sculta_surface_detail`.
- **13.** Long hair and manes from opaque tapering cards, 1,170 triangles, no alpha sorting.
- **14.** Nine presets in **Start from**. The mobile level gives a 3,400-triangle skin.
- **Speed.** Growing a skin is about eight times faster (Demon 6.1 s to 0.7 s in Node here). All eleven compared bodies kept identical vertices.

Renders: [presets](gap3-evidence/creatures/presets.png) and [surface detail and pupils](gap3-evidence/creatures/detail.png), made by `scripts/render-creatures.py` from the JSON beside them.

Checks:

- `npm run check`: 1,040/1,040, none skipped.
- 1,400 random option mixes: 900 built, each with closed skin, wings, teeth and tongue and feet on the ground; 500 were refused by the rules below.
- Chromium touch suites: 47 of 47 run pass, including the new `monster-options-touch.py`. `glb-import-touch.py` needs a fixture and was not run.
- Blender 5.3.1 reopens all six kinds and a scarred Gargoyle, GLB and FBX, on one rig. glTF validator: 0 errors.
- Debug APK: unit tests, v2 signature and 16 KB alignment pass.

Limits:

- Not run: Roblox Studio, a phone, an emulator, the native Rust suites. A clean file is not a proven import.
- Ghosts have no legs to resize, only upright kinds take extra arms, and the hooded Spectre cannot grow hair. The app says so instead of ignoring the setting.
- Wings and tentacles have bones but no ready-made flapping or curling clip.
- Humans: add detail before **Fit expressions**. A body with shape keys cannot be unwrapped. Asymmetry is for monsters only.
- Combining options can cross parts, such as long tentacles through wings.

## Original requirements

- [ ] Realistic human anatomy generation
- [ ] Detailed facial feature generation
- [ ] Advanced character customization
- [ ] Realistic eyes, teeth, tongue and mouth interiors
- [ ] Procedural hair grooming and individual hair strands
- [ ] Muscle and skin deformation simulation
- [ ] Character base mesh quality
- [ ] Clothing generation and fitting
- [ ] Character proportions and anatomical accuracy

## Acceptance plan

Work in order. Before each implementation record phase-specific research, risks, reference cases and thresholds. Each phase requires editor access, automated regression, independent inspection and history/project checks wherever applicable. Preserve earlier fixtures and record timing, storage and known tradeoffs. Use the same lighting, focal length and poses for visual comparisons. Review silhouettes and landmarks at full size. A technically valid mesh can fail visual review.

- [x] 1. ~~Integration baseline~~ — reproduce the 25-phase head, run regression, measure six templates and inspect actual sculpt, rig, timeline, cage and export workflows.
- [x] 2. ~~Character architecture~~ — version recipes, separate anatomy, face, hair, wardrobe and deformation ownership, bound history and seed randomness. Repeated builds, undo/redo and legacy/current reload must reproduce authored data exactly.
- [ ] 3. Base mesh — audit each opening and weld, design continuous skin with facial and joint loops, unwrap UVs and assign regions. Reject accidental boundaries, inverted or degenerate triangles, pinches and intersections. Compare wireframes, animated bends and two levels of refinement.
- [x] 4. ~~Proportions — link stature, head ratio, shoulders, trunk, limbs, pelvis, neck, hands, feet and joint landmarks. Measure requested versus achieved lengths across presets and extremes.~~
- [ ] 5. Body morphs — combine mass, local fat, muscularity, skeletal and asymmetric controls with bounded presets and seeded identities. Check compatible topology, repeatability and extreme combinations.
- [ ] 6. Skeleton — locate jaw, skull, spine, ribs, shoulder girdle, pelvis, limb and extremity joints. Check landmark offsets, IK reach, FK and neutral restoration.
- [ ] 7. Muscle anatomy — model origins, insertions and volumes for neck, face, shoulders, trunk, hips and limbs. Compare surface sections and visible form at multiple contractions.
- [ ] 8. Soft tissue — blend local fat pads, bony prominences and muscle transitions. Inspect profile continuity and landmark retention across body compositions.
- [ ] 9. Skull — parameterize cranium, forehead, orbit, zygoma, jaw, chin and neck transition. Compare frontal and profile landmarks across distinct identities.
- [ ] 10. Facial geometry — construct nostrils and alae, nasal bridge, lip borders, commissures, eyelid folds, brows, cheek and nasolabial transitions, ears and chin. Inspect close-ups and expression loops.
- [ ] 11. Facial morphs — coordinate bilateral and asymmetric controls. Sweep combinations and verify identity, UV and rig correspondence.
- [ ] 12. Eyes — fit sclera, iris, pupil, cornea, ducts and lids to orbit. Verify gaze limits, iris controls, blink closure and clearance after head edits.
- [ ] 13. Oral anatomy — fit individual teeth in both arches, gums, cheeks, palate, tongue and articulated jaw. Check speech poses for exposed holes or penetration.
- [ ] 14. Extremities — connect fingers, knuckles, nails, toes, feet and refined ears. Inspect joint loops and articulation from multiple views.
- [ ] 15. Expressions — coordinate FACS-inspired brows, eyelids, gaze, smile, frown, lips and jaw. Test blended timeline keys and independently sample exported shapes.
- [ ] 16. Skin — generate adjustable pigment, pores, wrinkles, creases, roughness and normals. Compare lit and untextured geometry at multiple resolutions and measure texture costs.
- [ ] 17. Hair — distribute follicles and guides by scalp region with reproducible density, direction, length, taper, curl and wave. Check root attachment and strand counts.
- [ ] 18. Grooming — expose comb, brush, smooth, clump, cut, lengthen, curl, part, direction, density, scalp masks and guide editing. Verify exact replay and save/reopen.
- [ ] 19. Regional hair — grow brows, lashes, mustache, beard, sideburns and optional fine body hair. Inspect regional direction and attachment while posing.
- [ ] 20. Hair motion — simulate guide stiffness, damping and gravity with scalp and body contacts. Measure penetration, drift, frame cost and LOD transitions during playback.
- [ ] 21. Muscle motion — drive length, contraction, stretch and bulge from attachments. Measure volume and form across shoulder, elbow, hip, knee and torso movements.
- [ ] 22. Skin deformation — compare linear and dual-quaternion skinning, surface attachment, pose offsets, collisions and volume constraints. Quantify strain and intersections over pose sweeps.
- [ ] 23. Correctives — handle elbow, knee, shoulder, hip, wrist, neck and face. Check combinations under morphing and keyframes against uncorrected poses.
- [ ] 24. Garment construction — generate editable shirt, trousers, shorts, jacket, dress, skirt and footwear panels. Verify seam pairing, thickness, dimensions and mesh validity.
- [ ] 25. Fitting — project garments, preserve seams, control clearance, layering and local fit. Measure clipping and stretch after changing bodies.
- [ ] 26. Cloth — compare PBD and XPBD stretch, bend, damping, gravity, pins and body/self contacts. Test animated stability and convergence against time-step and iteration changes.
- [ ] 27. Mobile interface — organize anatomy, face, materials, hair, wardrobe, presets, seed and preview. Exercise every tool with touch, history and project restoration at phone size.
- [ ] 28. Interoperability — verify rig, IK/FK, weights, expressions, correctives, clips, hair and cloth. Reopen GLB/FBX in Blender and validate supported Roblox conversion. List unsupported channels and required baking.
- [ ] 29. Production review — author multiple distinct clothed characters in Sculta. Capture matched front, side, rear, wireframe, face, hair, fit, joint comparisons and animation videos. Inspect and revise generic or distorted results.
- [ ] 30. Final validation — rerun unit, integration, touch, morphology, deformation, simulation, history, persistence and export suites. Compare timings, memory and images. Build debug and release, check signer, alignment, launcher and assets. Resolve critical regressions.

## Research and reuse boundaries

- [MakeHuman](https://github.com/makehumancommunity/makehuman), [MPFB](https://static.makehumancommunity.org/mpfb/docs/index.html) and [MB-Lab](https://github.com/animate1978/MB-Lab) are workflow references for a shared base, targets, helpers and garment fitting. Use original Sculta topology and data. Review code and individual art licenses separately before any reuse.
- [Blender relative keys](https://github.com/blender/blender/blob/main/source/blender/blenkernel/intern/key.cc) and [SMPL](https://smpl.is.tue.mpg.de/) motivate separating body identity from pose residuals on consistent vertex indices. Maintain a neutral reference through subdivision and sculpt edits. No model weights, scans, targets or Blender source imported.
- [Visible Human](https://www.nlm.nih.gov/research/visible/visible_human.html) provides sectional reference. Two subjects cannot define a distribution of body proportions. [FACS](https://www.paulekman.com/facial-action-coding-system/) describes observable actions. Author our own controls and keep manual content out of the app.
- [glTF 2.0](https://github.com/KhronosGroup/glTF/blob/main/specification/2.0/Specification.adoc) defines the linear skinning and morph exchange baseline. [Dual quaternions](https://www.cs.utah.edu/~ladislav/dq/index.html) merit a twist comparison. Test pose-dependent residuals explicitly because an importer cannot infer Sculta drivers.
- [XPBD](https://mmacklin.com/xpbd.pdf) describes compliance and accumulated constraint multipliers. Evaluate timestep sensitivity against ordinary PBD for cloth and tissue. Simulate a limited guide set for hair and interpolate render strands. Collision cost and contact stability require separate measurement.

No external assets, datasets, source code or runtime dependencies added. References are for research. Review provenance, redistribution rights and attribution before importing any future resource.

## Phase 1 — audit and verification

The complete Gap 2 record contains 25 checked phases. Existing systems include character-workflow.mjs (generation and snapshot), anatomy.mjs (landmarks), character-head and face/aperture modules, original-groom and hair, autorig and weights, limb corrections, multires and sculpt layers, cage-editor and voxel-quad-cage, character-workflow-export and the editable timeline. Preserve authored geometry on reload. Parameter edits must never silently regenerate over later sculpt or animation work.

- `npm run check` with prepared Gap 2 assets passed 1,013 tests with no skips. Node 22, cached pinned engine and vendor trees, no generated files committed.
- `node scripts/profile-character-baseline.mjs` measured seven warm generations per preset, seed 42, 64 strands and modeled thumbs. Exact mesh repetition and saved body positions/indices checked. Median ms in average, slim, athletic, heavy, petite and child order were 64.57, 65.57, 52.21, 80.87, 57.95 and 53.28. Mesh typed arrays retained 129,712 bytes each, excluding JS objects and GPU allocations. Detailed Body has 1,555 vertices, 3,042 triangles and 70 boundary edges. Base without facial detail is a single positive Euler-2 shell. Trace the eye and mouth openings before changing connectivity in Phase 3.
- `SCULTA_HAND_THUMBS=1 SCULTA_ANATOMY_GUIDE=1 SCULTA_HEAD_GUIDE=1 SCULTA_BODY_PROFILE_SCREENSHOT=/tmp/3body.png SCULTA_TEST_FBX=/tmp/3body.fbx python tests/character-pipeline-touch.py` passed creation, fitting, IK/FK, playback, reopen and export. The actual isometric editor image shows a stiff silhouette, narrow limb forms and poorly resolved hands. Selection overlays and framing obscure detail. This baseline fails production visual expectations. No close-up realism conclusion.
- `SCULTA_CAGE_STRESS_MODES=1 SCULTA_RETOPO_RIG=1 python tests/guided-cage-touch.py` passed cage stress, promotion, rigging, keys, project reopen and animated GLB/FBX. Blender 4.3.2 `tests/character-deform-fbx-blender.py` confirmed evaluated motion in both the 17-bone character and three-bone cage FBX. `python tests/sculpt-layers-touch.py` passed masked rotation, layer history, baking and project recovery.
- Android Gradle 8.9 offline debug, release and six JVM tests passed. Debug signature, alignment, MainActivity and 156 source assets checked. Physical Tecno testing deferred.

## Phase 2 verification

Starting revision `2abbb9dc81ab0f706677c6f20ff70c5a584fc8ca`. Following the separation of authoring controls from evaluated geometry in MPFB and Blender, store version 1 inputs on Body as project metadata. glTF extras allow application-specific data. Other readers need only the evaluated scene. No recipe round trip promised via FBX. Anatomy, face, material and seeded groom settings plus sample motion belong to the recipe. Fitted garments, bind corrections, deformation and user animation remain in their scene systems. Older projects retain saved geometry without inventing settings.

- [x] ~~Isolate generation and preserve edit history.~~ Reproduced aliased face, proportion and groom data changing after creation. Clone at generation and before asynchronous work. Bound guide edits to 64 and undo to 30 steps, with redo discarded on branching. Seed affects hair. Recall validates controls and invalidates stale previews. Rebuilding a scene still requires explicit replacement. Settings undo does not revert independent scene edits.
- [x] ~~Verify deterministic ownership and persistence.~~ `node --test tests/character-recipe.test.mjs` passed 3/3. `npm run check` passed 1,016/1,016 with zero skips including geometry, weights, animation and legacy saves.
- [x] ~~Exercise editor and export.~~ Repeat Phase 1 character command with seed 42 set by the test. Chromium verified seed undo/redo, project reopen, recall over seed 99, density 28, undo and redo, authored rig, playback and FBX. Blender 4.3.2 verified 17 bones and evaluated motion. `python tests/wardrobe-touch.py` passed. One concurrent pipeline run missed the cape playback label. Both isolated pipeline runs passed with the assertion intact. Cause unconfirmed. No visual anatomy change claimed.
- Gradle 8.9 offline testDebugUnitTest (six cached passes), assembleDebug and assembleRelease succeeded. Debug signature, alignment, launcher and all 157 assets verified.

## Phase 3 — facial opening audit

[Triangle subdivision](https://graphics.stanford.edu/~mdfisher/subdivision.html) uses the local one-ring, so stable boundary connectivity matters before refining. [CGAL parameterization](https://doc.cgal.org/latest/Surface_mesh_parameterization/index.html) describes virtual seams for disk charts. Plan to retain welded skin indices for weights and separate texture corners as needed. No library or assets imported.

- [x] ~~Trace the neutral skin openings and fix eye-size-only loss of indexed lids.~~ The 70 edges comprise two rings of 22 and one of 26. Normalizing the radial displacement near zero folded the transition. Scale with distance instead. The failing -1 fixture now retains both rings. Five eye sizes from -1 to 1 each give 44 outward projected triangles per side. Extreme combinations still fall back, including all controls at -1.
- [x] ~~Check blink clearance after the change.~~ Sclera centroid at spacing -1 protruded by 2.55 mm despite vertex checks. Fit each detail patch to its worst sampled closed centroid in addition to corners. This is a sampling check, not continuous collision detection. Existing 0.15 mm clearance assertions pass. `npm run check` passed 1,017/1,017, zero skipped.
- Run `SCULTA_TEST_FACE_FBX=/tmp/3lid.fbx SCULTA_FACE_SCREENSHOT=/tmp/3lid.png python tests/original-face-touch.py` and repeat with `SCULTA_LEGACY_LIPS=1`. Chromium passed project reopen, GLB channels and binary FBX for connected and separate lip fixtures. Blender 4.3.2 `tests/original-face-fbx-blender.py` verified sampled expression weights on the connected export. Inspected the actual editor at 0.5 s. The left blink closes but the surface pinches, open eye looks pasted on, mouth has sharp radial folds and hair cards protrude. Visual review fails.

Progress 2/30. Next improve the transition from head grid to facial loops, test compound settings and audit intersections, UVs, regions, bends and refinement.

### Phase 3 — restore supporting skin rows

- [x] ~~Reduce the long facial transition edges.~~ Reproduced a projected span of 19.53% of head height at an eye. Sample two welded rows along each transition from the source cheek and brow. Tested eye and lip aperture neighbors stay below 13% for neutral and the compound blink fixture. The lip aperture already had its own vermilion row.
- [x] ~~Check nonadjacent triangle intersections on 24 rest skins.~~ `node scripts/character-skin-samples.mjs >/tmp/3skins` then `blender -b -t 2 --python-exit-code 1 --python tests/character-skin-blender.py -- /tmp/3skins` passed in Blender 4.3.2. Six body presets with neutral, all negative, all positive and compound eye settings. Excludes shared vertices, animated poses, accessories and separate face layers.
- `npm run check` passed 1,018/1,018 without skips. Repeat the connected Chromium and Blender commands above. Project reopen, GLB and animated FBX passed. Same camera at 0.5 s shows fewer radial folds on the cheek and below the mouth. Pinched lid, crude eye and hair remain. Phase 3 stays open.
- `node scripts/profile-character-baseline.mjs` measured 1,695 vertices, 3,322 triangles, 70 boundary edges and 136,432 retained typed bytes (+6,720). Seven warm median times in Phase 1 order were 61.82, 46.83, 64.84, 74.79, 40.03 and 28.91 ms. Host load varied. No speedup inferred.

Next measure animated eyelid folds, then verify compound transitions, UVs, regions, joint bends and refinement.

### Phase 3 — blink orientation checkpoint

- [x] ~~Verify projected lid orientation across eye-size and spacing controls.~~ Baseline `04c8297` flipped a corner during closure. Switching the corner diagonal alone still inverted support triangles on the wider grid. Preserve support IDs through landmark editing. Keep rim closure fixed and project vertical support displacements onto signed-area constraints for up to 16 iterations. With fixed X, projected area varies linearly during an isolated blink. This does not prove safety for arbitrary combined expressions or hand-picked landmarks.
- `node --test tests/{original-mouth-topology,original-blink-clearance}.test.mjs` passed 6/6 including ten settings, two sides and five closure weights. `npm run check` passed 1,019/1,019 with zero skips.
- `SCULTA_TEST_FACE_FBX=/tmp/reslid.fbx SCULTA_FACE_SCREENSHOT=/tmp/reslid.png python tests/original-face-touch.py` passed Chromium touch editing, reopening and GLB/FBX. `blender -b -t 2 --python-exit-code 1 --python tests/original-face-fbx-blender.py -- /tmp/reslid.fbx --check-lids` independently traced boundaries. Previous export failed Blink R face 3169. New export passed both 132-face patches at rest and closure. Same camera still shows an angular crease and flat eye. No visual acceptance or device claim.

Progress 2/30. Continue Phase 3 with compound facial transitions, skin UV charts and material regions, subdivision and joint bends. Keep the welded topology for weights and sculpting.

### Phase 3 — compound facial controls

- [x] ~~Keep indexed apertures through compound edits in the regression set.~~ At `277fd5e`, all-negative controls lost the eye openings. Accepting a connected rest surface alone still inverted blink triangles in five of twelve compound cases. The generator now runs the animation solver on the candidate mesh before binding. It tries six bisections of in-plane grid displacement if needed. It keeps requested controls, depth, aperture dimensions and neck geometry. The editor reports reduced movement. The search finds a safe sampled value without claiming a global maximum. Explicit separate-lip input and old saved shapes remain supported.
- `npm run check` passed 1,020/1,020 without skips. The blink regression now covers 22 configurations, both sides and five weights. Repeated the 24-skin Blender intersection check successfully. Rust release tests for core, lang, CLI, MCP, server and print passed 458/458 with locked offline dependencies and one test thread.
- Chromium `SCULTA_LEGACY_LIPS=1 SCULTA_TEST_FACE_FBX=/tmp/cf.fbx SCULTA_FACE_SCREENSHOT=/tmp/cf.png python tests/original-face-touch.py` exercised the previously disconnected chin combination. The resulting project reopened with connected skin and animated GLB/FBX. Blender 4.3.2 passed `tests/original-face-fbx-blender.py -- /tmp/cf.fbx --check-lids`. Also passed `SCULTA_LEGACY_PROJECT=/tmp/legacy3.scultaproject python tests/original-face-touch.py` using an actual separate-lip project exported from the preceding revision. Fixtures are local. The editor close-up at 0.5 s shows a dark mouth crease and angular lid. Visual acceptance remains open.
- `node scripts/check-character-apertures.mjs` tested all 1,024 endpoint combinations, default adult preset, one strand. All retained connected lips, identical rim IDs and finite positions. 770 required adjustment, minimum grid influence 31.25%. Median 126.85 ms, p95 336.53 ms with other verification jobs running. This checks extreme settings only. Reducing the global influence can mute unrelated edits. Localize it before accepting the base.
- Gradle 8.9 offline debug and unsigned release builds passed with six cached JVM passes. Repeated with `-Pgap2QaVersionCode=44`. The inherited QA label is 0.4.3-gap2-qa44. Debug v2 certificate matches QA 43. Verified alignment, MainActivity, 159 assets and SHA-256 `dbe8827545c6b15760b23b505eacf0fd1a81e39b5963e11ed738f2b61b6aaca0` for Sculta-gap3-v44-debug.apk.
- [ ] Deferred device checklist — on Tecno Spark 10 Pro verify upgrade, compound control notice, both blinks, mouth, project reopen and animated export. Added after `35668b5`: install the APK built from that commit or later; bend an arm and a leg past 90 and then past 135 degrees and look for pinching, crossing skin and jumps; close one eye with the mouth open and look along the lid line from below; tap wardrobe Fit right after an edit (autosave); note frame rate with the 96 bend shapes. No physical testing performed; only this checklist on the phone counts as device evidence.

Progress 2/30. Next localize facial fitting, inspect the mouth crease and continue skin UVs, material regions, bends and refinement.

### Phase 3 — independent horizontal and vertical limits

- [x] ~~Preserve jaw width when a vertical correction suffices.~~ The preceding fitter changed both jaw rings when limiting brow or chin displacement. Test one axis at a time before using the combined fallback. Exact requested X coordinates now survive in both regression fixtures. A limit still affects the entire selected axis.
- `npm run check` passed 1,021/1,021, no skips. Blender passed the 24 rest skins again. `SCULTA_JAW_FIT=1 SCULTA_TEST_FACE_FBX=/tmp/ax.fbx SCULTA_FACE_SCREENSHOT=/tmp/ax.png python tests/original-face-touch.py` verified the vertical limit notice, touch editing, reopen, GLB and FBX. Blender passed `--check-lids`. The close-up still has severe brow shading, an angular nose and protruding hair. QA 44 predates this change.
- Repeated `node scripts/check-character-apertures.mjs` on the same 1,024 endpoint combinations. All retained openings. 737 limited vertical movement only, eight horizontal only and 25 both. One axis now retains as little as 7.8125% when preserving the other. Median 104.59 ms, p95 362.98 ms under concurrent load. Further local fitting is needed.

Progress 2/30. Next address overlapping UV projections and low texture utilization. Still open are material regions, visual anatomy, deformation and refinement.

### Phase 3 — opt-in skin UV export

- [x] ~~Export nonoverlapping UVs on the six base presets while retaining welded editing.~~ Enable *Generate skin UVs on GLB and binary FBX export* when creating a character. Original projects and existing UVs stay unchanged. The atlas is generated at export, not a paintable skinned texture in the editor. GLB uses temporary seam copies including normals, weights, colors and morph deltas. FBX uses polygon corners. Index and position limits are 10,000 triangles and 10,000 vertices with at most 256 packed charts.
- Sculta's existing projections had two to four overlaps and filled 10.2–15.4% per detailed-hand preset. Split overlapping and sparse projections, rotate by quarter turns and fit maximal free rectangles with two pixels per side at 1024. Based on [Jylänki's packing survey](https://raw.githubusercontent.com/juj/RectangleBinPack/master/RectangleBinPack.pdf), independently implemented. No external code or assets. The six fixtures now have zero reported overlaps and 32.76–44.26% occupancy. `npm run check` passed 1,024/1,024, zero skips.
- `SCULTA_SKIN_GLB=/tmp/skin.glb SCULTA_TEST_FACE_FBX=/tmp/skin.fbx python tests/original-face-touch.py` exercised mobile touch, project reopening, animation and both formats. `blender -b -t 2 --python-exit-code 1 --python tests/character-atlas-blender.py -- /tmp/skin.glb /tmp/skin.fbx` caught glTF's reversed texture origin before correction. Both imports now have matching UV corner coordinates, 3,198 triangles, 31.48% coverage, weights and blink targets. GLB uses 2,613 vertices versus 1,633 for FBX. Inspected a wireframe plotted from the actual GLB accessor. Numerous small islands and unused space remain. This layout still needs better anatomical seams and facial texel density.
- Gradle 8.9 offline `-Pgap2QaVersionCode=45` debug and unsigned release passed. Six cached JVM tests, debug signature, alignment, MainActivity and all 160 assets checked. Sculta-gap3-v45-debug.apk SHA-256 `7c2e5d840a2d0d136b67fbc7ee24c4e17bc5ef9104e1d410f6f1541127006e9d`. Inherited version name 0.4.3-gap2-qa45. Device verification deferred.

Progress 2/30. Continue Phase 3 with material regions, anatomical seams, visual quality, joint bends and refinement.

### Phase 3 — skin color regions

- [x] ~~Control lip, palm and sole tint independently on connected skin.~~ Sculta restores multi-material groups only on static meshes. Use linear RGB multipliers on shared skin vertices, with a soft wrist and ankle transition in the rest pose. White keeps the default colors. One shader remains shared. These controls cannot lighten skin or assign separate roughness maps.
- `npm run check` passed 1,025/1,025 with zero skips. Six presets retained indices, positions, bilateral placement and exact colors on reload. Repeat the atlas browser and Blender commands with `SCULTA_SKIN_TINTS=1` set in both environments. Touch recall, undo, redo, saved project and both exported color attributes passed. Inspected the cyan lip diagnostic in Chromium. The color stays on the connected lip rings. Diagnostic colors do not represent realistic skin. QA 45 predates this batch.

Progress 2/30. Next verify the two requested levels of smooth refinement on a rest copy while protecting its rigged source.

### Phase 3 — two smooth sculpt levels

- [x] ~~Refine the detailed character twice without modifying the original rig.~~ Reproduced the 40,000-triangle rejection. Make rest-pose copy in Sculpt, select the copy and choose Smooth. Only the second subdivision of an original character rest copy can reach 54,000 triangles. Retain existing ordinary mesh and project limits, including 60,000 multires triangles across the project. Live subdivision on the skinned original remains unsupported.
- `npm run check` passed 1,026/1,026, no skips. `SCULTA_LEVEL_PICS=/tmp SCULTA_REFINED_GLB=/tmp/ref.glb python tests/character-refine-touch.py` passed creation with thumbs, smooth levels, undo/redo, project reopening, switching and GLB export. At 3,322 / 13,288 / 53,152 triangles the three levels together retained 3,605,228 bytes of geometry, stencil and level typed arrays after reopening. Excludes JS objects, GPU allocations and temporary buffers.
- Blender 4.3.2 `tests/character-refine-blender.py -- /tmp/ref.glb` found 17 weighted source groups, wave animation, 26,715 refined vertices and zero nonadjacent intersections on either mesh. Inspected same-camera Chromium screenshots on all levels. The static copy contains the skin only. Empty eye openings are expected without the independent face parts. A crown notch appears on smoothing. The nose, cheek and sockets remain angular.

Progress 2/30. Next investigate the crown fan and joint bends. QA 45 predates this batch.

### Phase 3 — rounded scalp through smooth refinement

- [x] ~~Remove the asymmetric flat crown cap from newly generated characters.~~ The regression reproduced 32 maximum-height points and a perimeter fan. Use a short rounded scalp taper with one centered apex and sample the same upper profile for the groom. The face grid below 85% of head height, neck bridge, requested stature and saved geometry are unchanged. The fix is in the live JavaScript generator, not a Rust port. See [Blender-to-Rust research and provenance](blender-porting.md).
- `npm run check` with the pinned Rust WASM passed 1,027/1,027, zero skipped. `SCULTA_LEVEL_PICS=/tmp/levels SCULTA_REFINED_GLB=/tmp/rounded.glb python tests/character-refine-touch.py` exercised both smooth levels, undo/redo, project reopening and GLB export. `blender -b -t 2 --python-exit-code 1 --python tests/character-refine-blender.py -- /tmp/rounded.glb` verified the 17-bone rig and zero nonadjacent intersections on the source and level-two rest copy. Matched editor views show the notch is gone; facial forms remain angular.
- The two levels now use 13,296 and 53,184 faces; retained typed buffers increase from 3,605,228 to 3,607,388 bytes (2,160 bytes). No limits were raised. Updated exact counts for retopology fixtures derived from the changed head; manifold, winding, immutability and over-budget assertions remain. A 36-cell cage exported by the editor reopened as 684 manifold quads in Blender.
- Chromium touch also verified facial animation and binary FBX; Blender independently checked outward lids and the 17-bone skin. Desktop/simulated results only. The APK build attempt stopped before compilation: Gradle could not resolve Android Gradle Plugin 8.7.3 in the cloud runner. No new physical-device test.

Progress 2/30. Continue Phase 3 with matched joint-bend geometry checks and local facial transitions; assess whether a bounded Rust fairing kernel improves those transitions without muting unaffected controls. Live rigged subdivision remains unsupported.

### Phase 3 — sampled joint-bend checkpoint

- Reproduce with `SCULTA_BEND_MESH_JSON=/tmp/bends.json node scripts/profile-humanoid-deformation.mjs --deep-spread --suggest`, then `blender -b -t 2 --python-exit-code 1 --python tests/character-bends-blender.py -- /tmp/bends.json`. Blender 4.3.2 independently found no nonadjacent intersections in 36 uncorrected poses (left elbow and knee at 100°, 110° and 120° on six presets). The case set and neutral geometry are asserted. Sculta's collapsed-face count stayed at zero. Compressed-face peaks ranged from 8 to 17, and the four strain counts matched the pre-crown baseline in each pose.
- No editor behavior changed in this checkpoint. The fixture excludes adjacent faces, compound motions, facial detail, clothing and hair. It does not claim production deformation, visual bend quality or device verification.
- Next Phase 3 action: isolate the remaining visible lid and mouth transition creases with matched close-ups and write a landmark-preserving regression before selecting a fairing kernel. Progress remains 2/30.

### Phase 3 — ease depth into the lid and lip borders

- [x] ~~Remove the abrupt rest-depth step on the last support edge.~~ The old builder sampled both support rows from the untouched head, then added the requested relief at the rim only. Distribute that signed relief over both support rows with a cubic Hermite step. Keep rim and perimeter positions, triangle order, blink support IDs and the rest of the body unchanged. This is a local editor-generator fix; no Blender code or new Rust/WASM interface is used.
- `node --test tests/character-face-transition.test.mjs tests/original-mouth-topology.test.mjs tests/original-blink-clearance.test.mjs` passed 9/9. The new test failed before the fix and tests raised/recessed rims plus unchanged fixed inputs. The 24 rest-skin Blender checks passed. Matched editor close-ups at 0.5 s show a small shading improvement near the mouth and closed lid; angular creases, the flat-looking eye and protruding hair remain.
- `SCULTA_FACE_SCREENSHOT=/tmp/face.png SCULTA_TEST_FACE_FBX=/tmp/face.fbx python tests/original-face-touch.py` passed touch, project reopen, GLB and animated FBX. Blender 4.3.2 verified sampled blend shapes and 132 outward lid faces per side. `node scripts/profile-character-baseline.mjs` showed identical topology and 136,480 retained typed bytes for all six presets; warm desktop medians were 27.68–31.14 ms versus 24.36–30.25 ms in the adjacent baseline run. No speedup claimed. APK and physical-device verification were not run for this batch.

- Full `npm run check` passed 1,028/1,028, none skipped, using the pinned Android Rust WASM build.
Progress 2/30. Continue Phase 3 with region-local protection during extreme compound controls; keep unsupported live rigged subdivision and visual anatomy gates open.

### Phase 3 — protect unrelated chin controls during brow fitting

- [x] ~~Keep an independently requested chin in the raised-brow regression.~~ At `88bed97` a raised brow with chin length 0.6 shortened the first two head rings by up to 5.76 mm. Try a tapered eyelid or mouth band, one axis at a time, before the existing whole-head fit. The regression now preserves both chin rings exactly while keeping the two indexed eyelid rims and the vertical correction notice. Depth and requested settings remain unchanged. Conflicting compound edits may still fall back to global correction.
- Full `npm run check` with the pinned Rust WASM passed 1,029/1,029, zero skips. The 24 rest-skin Blender checks passed. `SCULTA_JAW_FIT=1 SCULTA_TEST_FACE_FBX=/tmp/local.fbx SCULTA_FACE_SCREENSHOT=/tmp/local.png python tests/original-face-touch.py` passed editor touch, reopen and both exports. Blender verified animated FBX aperture winding at closure. Matched close-ups still show angular nose and brow shading. No new runtime dependency, Android build, or device claim.

- All 1,024 endpoint combinations retained the indexed openings. Nine fewer used the two-axis fallback (16 versus 25). Median generation was 97.57 ms versus 91.21 ms and p95 216.39 ms versus 181.02 ms in separate desktop runs with concurrent verification; measure again on-device before judging the cost.
Progress 2/30. Continue with the remaining Phase 3 visual anatomy and attribute-safe subdivision checks. A bounded local path preserves unrelated edits in the tested case but is not a general mesh fairing solver or a Rust port.

### Phase 3 — preserve four UV channels in static subdivision

- [x] ~~Keep UV2 and UV3 during static subdivision and project replay.~~ The editor previously rejected a rest mesh with a supported third or fourth imported UV channel. Keep the old face-varying vertex splits, preserve original UV values, interpolate shared edge UVs, and retain all four channels in version 7 snapshots. Snapshots with no extended channels keep their old version; gaps in the channel sequence and mismatched attributes remain errors. No changes to triangle/project limits or live rigged subdivision.
- `npm run check` with the pinned Android Rust WASM passed 1,030/1,030, zero skips. The new test reproduces the earlier rejection, checks two smooth levels and exact pack/reopen. Existing mask, material grouping, sculpt-layer and older snapshot tests pass.
- `SCULTA_MULTIRES_UV3=1 SCULTA_MULTIRES_UV_GLB=/tmp/uv.glb node tests/sculpt-adaptive-touch.cjs` passed editor refinement with all four channels, sculpt undo/redo, project reopening, and GLB export. `blender -b -t 2 --python-exit-code 1 --python tests/multires-uv-blender.py -- /tmp/uv.glb` independently verified all four channels and the base-color map on UV3. Extra render-level UV data scales at eight bytes per vertex per additional channel, plus project and GPU copies. No physical-device or APK run in this batch.

Progress 2/30. Next verify topology and attributes for a refined rigged copy before enabling any supported deformation workflow. The existing rest-copy workflow remains safe; live skinned subdivision and overall visual anatomy are still open.

### Phase 3 — two-level refined rig reference fixture

- Build an off-editor copy with the existing Loop stencils and propagate one scalar weight field per joint. Pack the four strongest influences only at the final level, normalize, and leave source weights untouched. The fixture has 26,731 vertices, 53,184 triangles, and 641,544 bytes of packed skin attributes. One desktop run spent 48 ms in the weight evaluator, excluding subdivision and export. This is a verification fixture, not a new editor feature or Rust port.
- Run `node scripts/refined-rig-fbx.mjs /tmp/refined.fbx`, then `blender -b -t 2 --python-exit-code 1 --python tests/character-refined-rig-blender.py -- /tmp/refined.fbx`. Blender 4.3.2 found 17 bones, normalized nonnegative weights and 7,973 evaluated vertices moving more than 3 mm in the wave. `npm run check` passed 1,031/1,031 with packaged Sculta 0.4.6 WASM; the Android pinned rebuild and APK were not run in this batch.
- Still unverified: compounded facial morphs, visual quality at deep bends, disagreement against a dense reference, and editor persistence of a refined rig. Do not enable live skinned subdivision from this result. See the [port research](blender-porting.md).

Progress 2/30. Next compare the bounded fixture against dense deformation, including opposing joints and extreme bends, before selecting a Rust stencil and enabling a refined copy workflow.

### Phase 3 — measure refined-rig weight truncation

- `node scripts/compare-refined-rig-weights.mjs` now makes the shoulder error reproducible against all stencil-propagated influences, with a normalized dense reference. It checks 12 single-joint bends on the detailed default character. At 120°, four-slot peak errors were 9.40 mm elbow, 13.91 mm knee, 35.76 mm shoulder and 28.23 mm hip. Eight slots matched the dense reference within 0.0001 mm across those rows. The reference uses the same geometry and bind space, so this isolates packing error, not overall anatomical quality.
- Eight slots are audit-only. They double the packed skin buffers for this fixture from 641,544 to 1,283,088 bytes. Existing renderer, FBX export and project behavior continue to use four; no eight-slot interchange, GPU support, or live rigged subdivision is claimed. Comparing against the reference does not prove the pose itself looks natural.
- `npm run check` passed 1,031/1,031 with packaged Sculta 0.4.6 WASM. The four-slot FBX remains covered by the existing 17-bone Blender check. No new APK or device run.

Progress 2/30. Next verify multi-joint and mirrored poses on more presets and evaluate whether a four-slot approximation can meet a pose-error budget before any editor integration.

### Phase 3 — scope the refined rig weight error across six presets

- The offline dense comparison now checks 96 poses: six presets, 12 single-joint bends per preset, and left/right compound reaches and crouches. Four-slot error peaked at 47.62 mm (heavy shoulder, 120°); the heavy compound reach peaked at 42.12 mm on the left and 41.16 mm on the right. Eight slots stayed within 0.0001 mm of the dense reference across these samples.
- Reproduce with `node scripts/compare-refined-rig-weights.mjs`. The test retains an explicit failure gate for eight-slot parity. The numerical comparison does not establish visual deformation quality or eight-slot runtime/interchange support. Full npm run check passed 1,031/1,031 with the packaged WASM. No editor or APK change in this batch.

Progress 2/30. Next test whether reducing four-weight truncation by fitting to representative poses meets a held-out deformation budget; keep live skinned subdivision disabled meanwhile.

### Phase 3 — reject lossy multi-weight GLB imports

- Sculta's Three.js skinning and binary FBX paths currently use four weights per vertex. The [glTF specification](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#skinned-mesh-attributes) permits additional sets, but Sculta was accepting such GLBs without preserving their real deformation. Reject the extra set before the loader runs; the open scene stays intact. Ordinary four-weight files use the same loader path as before.
- `npm run check` passed 1,032/1,032 with packaged Sculta 0.4.6 WASM. `python tests/import-skin-limits-touch.py` uses a real Sculta export with an extra skin set and verifies a clear error and the unchanged open character. No Rust integration, APK or physical device test.
- Offline candidate: fitting weights on the same four retained bones against isolated ±90° training rotations improved median per-pose p95 error from 0.372 mm to 0.023 mm, but the 47.62 mm peak persisted. Redistributing omitted weights to the closest retained bone also left the peak unchanged. Neither experimental approximation is shipped.

Progress 2/30. Next test a different four-bone selection strategy or a full second-weight-set pipeline; do not change renderer or interchange behavior based only on the offline audit.

### Phase 3 — audit pose-aware four-weight selection

- `node scripts/compare-refined-rig-weights.mjs --fit-four` fits nonnegative normalized weights for each supported four-bone subset against isolated ±90° training poses, then checks the separate 96-pose set. Peak error fell from 47.62 mm to 20.24 mm across the held-out set; 78 poses improved by at least 0.01 mm and six worsened by that threshold. On the heavy 120° shoulder case the peak vertex originally omitted a shoulder influence of 9.54% because a nearby hip narrowly outranked it.
- An offline prototype only: the worst result remains about 2 cm, the exhaustive search is not a mobile runtime algorithm, and visual quality under general animations is unverified. The renderer continues to use its existing four-weight path. Evaluate eight-weight rendering and matching file support independently, or select a limited safe fallback. No APK or Rust change.

Progress 2/30. Next implement a bounded, independently tested route for additional influences, preserving old assets and refusing unverified export combinations.

### Phase 3 — independently verify additional GLB weight sets

- `node scripts/refined-rig-fbx.mjs /tmp/refined-eight.glb` writes a **headless interoperability fixture** with normalized `JOINTS_0/1` and `WEIGHTS_0/1`. Blender checks it with `blender -b -t 2 --python-exit-code 1 --python tests/character-refined-rig-blender.py -- /tmp/refined-eight.glb`. Blender 4.3.2 preserved seven nonzero influences on the most blended vertex, all 17 bones, 53,184 triangles, and evaluated 8,175 moving vertices in the wave. The four-weight FBX path continues to pass the same independent check.
- This uses the existing GLB exporter and original stencils, not Blender source or a Rust port. No change to Sculta import, shaders, undo, Android builds or public export UI. Sculta still explicitly refuses additional weight sets rather than degrading them. Roblox support is not verified.

Progress 2/30. Next prove a bounded editor representation and matching scene persistence for the second weight set, without weakening the import guard.

### Phase 3 — preserve a second skin set in binary FBX clusters

- Accept complete paired secondary attributes in the FBX writer, validate joint IDs and both sets' combined normalization, and write each influence into its own existing joint cluster. The ordinary four-weight path is unchanged. Do not split normalization across sets or silently drop one. This does not enable importing or editing eight weights in Sculta.
- `npm run check` passed 1,034/1,034 with packaged Sculta 0.4.6 WASM. `node scripts/refined-rig-fbx.mjs /tmp/extended.fbx --eight` plus `blender -b -t 2 --python-exit-code 1 --python tests/character-refined-rig-blender.py -- /tmp/extended.fbx --eight` preserved 17 bones, up to seven influences and 8,175 moving vertices, matching the eight-slot GLB fixture. The ordinary four-slot FBX also passed. Matched wave views look broadly similar; visible limb transitions still need anatomical review.
- No new external code, Rust port, APK or physical device test. Next prove import and rendering without renormalizing only the primary set, and keep the safety guard enabled until project reopening and exports pass together.

Progress 2/30; Phase 3 remains open.

### Phase 3 — repeat base-mesh acceptance checks on the current branch

- The topology audit verifies one welded, consistently wound surface, exact indexed eyelid boundary loops, the separate mouth boundary and Euler characteristic −1. It distinguishes a missing face, reversed face, or disconnected shell from the three authored openings. Verified on all six presets at minimum, neutral and maximum compound face controls; the independent 24-case Blender rest check also passed. This is a verification tool, not a geometry repair or Rust port.
- `npm run check` passed 1,036/1,036 with packaged WASM. Repeated the live editor's two smooth levels with undo/redo and project reopen; Blender independently found zero nonadjacent intersections in the 3,324-face source and 53,184-face rest copy. Repeated the live UV and tint export; Blender confirmed 31.42% coverage, matching GLB/FBX corner coordinates, 17 skin groups and blink targets.
- Do not close Phase 3 from these checks alone. Visible facial pinches in extreme expressions and atlas fragmentation are still open. Live rigged subdivision is not an original requirement of the safe rest-copy workflow and is not claimed as supported. Next verify facial normal continuity and replace any high-distortion charts without changing the welded edit mesh.

Progress 2/30. No APK or device test in this verification batch.

### Phase 3 — improve space usage without changing UV seams

- Try three deterministic packing orders (largest dimension, area, perimeter) and select the largest valid scale. The prior order remains a candidate. The six detailed-hand fixtures all gained atlas coverage: the slim preset increased from 32.92% to 33.83%, and athletic from 34.96% to 35.80%. The slim threshold fails on the old packer. Island count, per-chart shape, corner attributes and welded topology are unchanged. This does not fix chart fragmentation or distortion.
- `npm run check` passed 1,036/1,036. Repeated the editor's project reopen, tint, GLB and animated FBX workflow and independent Blender UV comparison. The separately configured facial export stayed at 31.42% with exactly matching corners across both formats. No new APK, device, Rust or performance claim.

Progress 2/30. Next isolate the visible skin transition artifacts and continue reducing atlas seams; Phase 3 has not met its visual bar.

### Phase 3 — taper lid depth across the closing support rows

- Previously the lid rim moved backward during closure while both welded support rows stayed at their rest depth. The regression now checks that the rows follow 22% and 57% of their associated rim depth displacement. The signed-area correction still controls XY and the rim closes at its original Y/Z targets. Procedural eye-detail clearance and fitted face tests remain green. This is a local morph change, not general fairing, more realistic eye geometry, or a Rust port.
- Test with `node --test tests/character-lid-depth.test.mjs tests/original-blink-clearance.test.mjs tests/original-mouth-topology.test.mjs` and repeat the editor facial export with Blender `--check-lids`. Full npm run check passed 1,037/1,037; Chromium touch and Blender FBX kept both eyelids outward. Matched close-ups show only a subtle change. The updated geometry does not remove every crease or solve atlas fragmentation.

Progress stays 2/30 until visual review passes. No new APK or physical-device check.

### Phase 3 — rejected expression-normal experiment

- Tested recomputing bind-space normal deltas for the ten facial morphs and preserving the deltas in the editor project and GLB. The experiment passed its geometry and GLB round-trip checks; Blender still independently verified the position-only FBX blink. In the matched compound-expression close-up, recalculating normals made the raised crease next to the closed lid darker and sharper. The experiment exposed the underlying steep surface rather than fixing it.
- Do not enable those normal deltas by default. No implementation from the experiment is shipped. Next improve the local triangle geometry and support-row motion at the nose-side lid corner first. Judge the result under matched lighting as well as the outward-face and eye-clearance checks. Atlas fragmentation remains open.
- A second experiment interpolated the inner support depth between the outer row and the rim. Eye clearance and editor exports passed, but the matched close-up did not show a meaningful improvement. No change from either experiment shipped.

Progress is 2/30; Phase 3 remains open.

### Phase 3 — reduce tiny UV islands at projection switches

- On character export only, a triangle with no same-axis neighbor can adopt a projection shared by two neighbors when it keeps at least 70% of its dominant projected area. The subsequent overlap and winding checks still apply. Ordinary UV editing uses its existing projection path. This changes neither skin vertices nor weights/morphs.
- `node scripts/check-character-atlas-fragments.mjs` measures the six detailed-hand presets. The average preset went from 97 to 79 islands and from 37 to 20 islands of four triangles or fewer. All six have fewer tiny islands. The slim preset keeps 33.60% coverage (previously 33.83% with the earlier packer). Coverage and layout trade off; chart count alone is not a visual quality claim.

- Full npm run check passed 1,037/1,037. Simulated touch save/reopen and export passed. Blender independently matched GLB and FBX corner UVs, skin and blink shapes. The detailed facial-clip export needed 100 fewer seam vertices in GLB (2,562 to 2,462) with 31.31% coverage.
Progress 2/30. Major seams and extreme facial creases still need visual validation; no new Rust, APK or device claim.

### Phase 3 — follow the rest rim when the lids close

- [x] ~~Remove the dive into the nose-side lid corner.~~ The blink pulled every rim vertex to one depth plane through the eye centre. At the nasal canthus that moved the rim back 10.15 mm while its support rows followed by only 22% and 57%, which folded the surface into the corner. The closed rims now meet on one curve: constant height, with depth equal to the rest rim averaged across the upper and lower lid at each X (`closingDepth` in `character-lid-fit.mjs`, used by `deltas` in `performance-face.mjs`). Support-row eases, the closing height, eye clearance, rest geometry and saved projects are unchanged. If a lid has fewer than two vertices the old plane is used.
- Measured with `node scripts/character-lid-crease.mjs` (six body presets × four face settings, both eyes, 48 closures; the face is almost body-independent, so this is effectively four distinct faces). Fold = angle between the normals of the two triangles on an edge, edges touching the eye patch.

  | metric (degrees) | before `d176932` | after |
  |---|---|---|
  | nose corner fold, closed, mean / max | 91.8 / 135.0 | 44.6 / 69.5 |
  | worst fold added by the blink, mean / max | 98.4 / 132.7 | 66.2 / 104.3 |
  | p95 fold added by the blink, mean | 53.1 | 28.8 |
  | rest nose corner fold, max | 29.5 | 29.5 |

- New `tests/character-lid-crease.test.mjs` failed before the change and bounds the table. Two assertions encoded the old single plane and were replaced, not loosened: `original-mouth-topology` now checks the closed rims meet with under 0.1 mm gap instead of equal depth, and the nontrivial-depth guard in `character-lid-depth` went from 1 mm to 0.3 mm because neutral rim motion fell from about 10 mm to 0.44–0.70 mm (its 1e-7 ratio checks are untouched).
- Verification, desktop only. `npm run check` 1,041/1,041, zero skipped, with the packaged Sculta 0.4.6 WASM (the pinned fork could not be built here: the Rust wasm target download was blocked). Chromium 390×844 touch emulation of `tests/original-face-touch.py` passed project reopen, GLB channels and animated binary FBX for the connected, `SCULTA_LEGACY_LIPS=1` and `SCULTA_JAW_FIT=1` paths. Blender 5.3.1 as the `bpy` module (the earlier records used 4.3.2) ran `tests/character-lid-blender.py` and reproduced the table exactly; the same script fails the old generator. The existing 24 rest-skin intersection check, `original-face-fbx-blender.py` and its `--check-lids` mode (132 outward lid triangles per side) passed. `deltas()` median 1.10 ms before and 0.99 ms after on this desktop.
- Reproduce: `node scripts/character-lid-crease.mjs`; `node scripts/character-lid-crease.mjs --blender-samples > /tmp/lids.jsonl`, then `blender -b --python-exit-code 1 --python tests/character-lid-blender.py -- /tmp/lids.jsonl`.
- Visual: matched orthographic renders of the exported closed-lid geometry (front, wireframe and both three-quarter views, neutral and extreme faces) show a much shallower trench, no dark wedge at the nasal canthus and no pointed temporal corners in the extreme face. Radial sliver facets still fan out from both corners, and the closed eye still sits in a shallow groove. These renders came from a separate rasteriser, not the editor viewport; the default editor screenshot at 0.5 s is too small to judge the crease, and a zoomed editor capture did not work (Front reset the camera). Pinched lid, crude eye and hair remain.
- Still open in Phase 3: the support-row Y motion is uneven at some settings (all features at -1 adds up to 104° at a rim edge; one neutral edge has 6.27 mm of Y beside 0.00 mm), the sliver fans, mouth-corner creases, joint-bend visuals and live rigged subdivision. No APK, emulator or physical-device check was run for this batch.

Progress 2/30. Phase 3 stays open.

### Phase 3 — open-item audit (not a completion)

- Tried and rejected: pulling the two support rows 30% toward the rim's vertical motion. It lowered the mean worst added eyelid fold from 66.2 to 59.9 degrees, but it also made some face settings fail the generation-time blink check, so the generator fell back to different rest geometry (`character-lid-crease` rest checks caught it). Reverted; nothing shipped. The 104-degree worst case at all features -1 is unchanged by it.
- Mouth, measured not fixed: `node scripts/character-mouth-crease.mjs` reports the worst fold each mouth expression adds. Per face setting (0, -1, +1, blink fixture): Grin 73/18/143/113, Frown 35/11/131/32, AA 96/62/126/40, EE 24/32/132/53, OH 22/33/143/24, MBP 92/82/121/85, Smile jaw correction 23/7/113/15 degrees. At +1 every expression adds over 110 degrees, which points at a few specific triangles in that face's mouth area; no cause was found yet.
- Android: `gradle help` in this session fails to resolve plugin `com.android.application` 8.7.3 because `plugins.gradle.org`, `repo.maven.apache.org` and `dl.google.com` are refused by the session's network settings, and no Android SDK is installed. No APK, emulator or device result exists for Phase 3.
- Phase 3 therefore stays open: mouth folds above, eyelid slivers and the 104-degree all -1 case, joint-bend visual quality, live rigged subdivision (unsupported), and the Android build and device checks. Progress 2/30.

### Phase 4 — proportion-to-mesh and rig checkpoint (still open)

- Added independent 75–125% Hand length and Foot length controls. Every preset uses 100%, preserving the existing rest geometry. `fingertip`/`toe` landmarks now scale hand and foot mesh extension; imported or legacy marks fall back to the previous fixed dimensions. Older recipes without these keys recall at their preset defaults.
- Generated T-pose rigs use anatomy marks for pelvis, knees, trunk, neck and head; the arm chain retains mesh-fit bend distribution while shoulder width and hand length use the requested landmarks. Elbow fit residuals above 1% of stature are replaced with the requested landmark; smaller residuals stay within that bound. Explicit custom joints still take priority; imported meshes without marks still use silhouette inference. Head-joint height now follows the chin-to-crown ratio.
- `tests/character-proportions.test.mjs` covers six presets, each control's low/high endpoint, the 0.51 m and 2.59 m stature limits, independent hand/foot motion, leg/neck/head joints, legacy defaults, recipe history and save/reopen. `scripts/check-proportions.mjs` measures mesh stature/head height, padded shoulder/trunk/pelvis widths, arm and elbow spans, hand tips, foot length, and hip/knee landmarks across 26 cases. Worst errors: 0.00 mm stature, head, torso widths, arm span, tip, foot, hip and knee; elbow 13.32 mm (0.75% of stature). Full `npm run check` passed 1,045/1,045 with zero skips.
- Test-environment caveat: the sandbox has no Cargo, Chromium, Blender, Gradle or adb. The Rust-fork engine build and APK were not run. For the full Node suite, vendor assets were prepared locally and the WASM came from npm `sculta-3d@0.4.6`; that is not evidence for the pinned Android Rust-fork build. Generated assets are not committed. No browser touch, independent Blender inspection or physical-device claim this checkpoint.
- Phase 4 remains open pending matched editor/visual inspection and independent runtime verification. Phase 3 remains open as recorded above.

### Phase 3 — mouth and brow triangle-flip guard (partial, not a completion)

- Cause found: the base mesh has hundreds of sliver triangles per skin (259–381 with a minimum angle under 10 degrees; mouth-transition slivers have 0.4–8 degree angles). At the +1 face the Grin, Frown, AA, EE, OH and Smile jaw correction targets inverted 4–6 of them (63 flip cases over all settings and targets at weight .5 or 1).
- Change: `keepOrientation` in `performance-face.mjs` damps the deltas (x0.85 per pass, at most 80 passes) of any vertex on a triangle whose normal would drop below 10% of its rest alignment at weight .5 or 1. It runs on the brow and mouth targets only; the two blink targets are skipped so the lid closure is unchanged. Result: 63 flip cases to 0, removing a mean 6.5% (max 16.5%) of motion in the 13 touched targets; 27 of 40 targets are untouched.
- Tests: `tests/character-morph-flips.test.mjs` (no flipped triangle on 4 settings x slots 2..9; damping only shortens motion). It failed before the change. `npm run check` 1,043/1,043 on the packaged 0.4.6 WASM. Chromium touch flows (connected, legacy lips, jaw fit), the Blender 5.3.1 FBX blend-shape and eyelid checks, and the lid metrics are unchanged.
- Not fixed: sharp folds. After the guard the +1 face still shows Grin 139, Frown 133, AA 154 (was 126), EE 85, OH 108 degrees (`node scripts/character-mouth-crease.mjs`). A real fix needs re-meshing or fairing the base grid; a single edge flip repairs only about a quarter of the slivers.
- Phase 3 stays open. Progress 2/30.

### Phase 3 — relax the mouth transition diagonals (partial, not a completion)

- [x] ~~Remove the sliver triangles that shred the mouth under expression.~~ Building on `8bae65b` (which only stopped triangle inversions), the real cause is the connectivity of the three bands between the cheek grid and the vermilion border: its diagonals produce thin triangles that a morph tilts from near flat to 100–160 degrees. `relaxTransition` in `character-face-transition.mjs` flips diagonals in front view (Delaunay criterion) across edges shared by two transition triangles only, keeping both halves front-facing and refusing a duplicate edge. No vertex moves, the triangle count is unchanged (3,200 in the checked fixture), and the perimeter, the lip loops and the eyes are untouched. `connectMouth` calls it once.
- Measured with `node scripts/character-mouth-slivers.mjs` over the 24 rest skins (six presets x faces 0, -1, +1 and the blink fixture; effectively four distinct faces). Thin triangle = smallest 3D angle under 5 degrees, among triangles touching a mouth-moved vertex. Worst fold = largest angle gained across an edge under one expression at full weight.

  | | before | after |
  |---|---|---|
  | thin triangles at face 0 / +1 / -1 / fixture | 7 / 40 / 14 / 8 | 0 / 16 / 8 / 0 |
  | +1 face worst fold: Grin, Frown, AA | 139, 133, 154 | 43, 44, 32 |
  | +1 face worst fold: EE, OH, MBP, Smile jaw | 85, 108, 121, 106 | 23, 20, 20, 22 |
  | default face worst fold: Grin, AA | 73, 65 | 12, 40 |

- Not improved: MBP (lips pressed closed) still adds 92, 73 and 85 degrees at faces 0, -1 and the fixture, and AA reaches 40–51 degrees; closing the lip loop folds the skin at the lip line itself, which this change does not touch. The renders are still faceted.
- Tests: `tests/character-mouth-slivers.test.mjs` (failed on the previous generator, passes now; also asserts no other face folds more than before). `npm run check` passed 1,054/1,054, zero skipped, on the packaged 0.4.6 WASM (the pinned fork was not built here).
- Independent checks. Blender 5.3.1 (`bpy` module) via `tests/character-mouth-blender.py` recomputed all 24 skins x 7 targets with its own face angles and agreed with the JS folds to under 0.1 degrees; it accepts the new generator and rejects the previous one. The 24 rest-skin intersection check, `original-face-fbx-blender.py` with `--check-lids` (132 outward lid triangles per side) passed for the connected, legacy-lips and jaw-fit exports. Chromium 390x844 touch emulation of `tests/original-face-touch.py` passed project reopen, GLB channels and animated binary FBX for those three paths.
- Existing saves: a character saved with the previous generator reopened with this one with byte-identical positions and triangles (saves keep their stored geometry). A freshly generated character has identical vertex positions and the same triangle count; only diagonals differ.
- Visual: matched renders of the exported geometry (+1 face, Grin and AA, solid and wireframe) go from overlapping shards around the opening to a continuous ring. Rasteriser is a separate matplotlib script, not the editor viewport; no editor close-up was captured.
- Reproduce: `node scripts/character-mouth-slivers.mjs`; `node scripts/character-mouth-slivers.mjs --blender-samples > /tmp/mouth.jsonl` then `blender -b --python-exit-code 1 --python tests/character-mouth-blender.py -- /tmp/mouth.jsonl`.
- Still open in Phase 3: MBP and lip-line folds, eyelid corner slivers and the 104 degree all -1 lid case, joint-bend visual quality, live rigged subdivision (unsupported), and the Android build and device checks (the Gradle plugin hosts are refused in this session, so no APK exists). Desktop and Chromium only; no emulator, APK or physical-device result. Progress 2/30; Phase 3 stays open.

### Phase 3 — Android build recheck (desktop build only)

- The earlier block was the session's network allowlist, not the project: after `plugins.gradle.org`, `repo.maven.apache.org` and `dl.google.com` were allowed, `gradle help` resolved `com.android.application` 8.7.3 with Gradle 8.14.3 and JDK 21. The Android SDK (platform 35, build-tools 35.0.0, platform-tools) was installed from Google's command-line tools outside the repo, with the SDK licenses accepted on the owner's behalf for this build machine.
- `gradle --no-daemon testDebugUnitTest assembleDebug` at `644ce27` succeeded in 23 s. Unit-test reports: 2 classes, 6 tests, 0 skipped, 0 failures, 0 errors. APK `app/build/outputs/apk/debug/app-debug.apk`, 3,203,435 bytes, SHA-256 `4f77928f143798f7658caaa1f4061c0081b2b003355982b213affb70aeaf42cc`. `apksigner verify` passes with the v2 scheme (debug key; not a release signature). The package contains `assets/engine/sculta.wasm`, `sculta-edge.mjs`, vendored three.js and manifold, and the new `relaxTransition` code. The APK is not committed.
- Limits: the engine inside this APK is the packaged `sculta-3d@0.4.6` WASM, not the pinned Rust fork (that build still needs `static.rust-lang.org` and the fork repository, which this session cannot reach). No emulator or physical-device run happened, so nothing here says how the face looks or behaves on a phone. No lint, release-signing or installability check was run.
- Phase 3 stays open for the visual, lip-line, eyelid-corner, joint-bend and subdivision items above. Progress 2/30.

## Phase 4 — proportions verified

Verified independently at `3ca80a82cda786480c10ead4a8f809006ebf18a8`, after the Phase 4 merge `60e8507` and the later face-topology changes. Progress: **3/30** (Phases 1, 2 and 4). Phase 3 and the broader anatomical realism requirement remain open.

- Regression: `npm run check` passed 1,054/1,054, with zero failures or skips, using packaged `sculta-3d@0.4.6` WASM. This is not a new Android build or physical-device test.
- Proportions: used the measurements in `scripts/check-proportions.mjs` over six body presets, three compound slider sets, and editor statures 0.51, 1.75 and 2.59 m (54 cases, with the editor's `height:100` override). Largest measured elbow offset was 15.34 mm, 0.59% of height, below the documented 1% bound. Other measured offsets rounded to 0.00 mm.
- Compound presets, in slider order shoulders/waist/hips/legs/arms/neck/head/hands/feet: low = 75/75/75/75/75/75/85/75/75; high = 125/125/125/122/113/125/135/125/125; mixed = 125/125/75/75/75/75/135/125/125.
- Deformation: used the pose sampler in `scripts/profile-humanoid-deformation.mjs --deep-spread` with those 18 preset/slider combinations at 1.75 m. For each, sampled the left elbow and knee at 100°, 110° and 120°. No collapsed faces in 108 poses. Blender 4.3.2 independently found no nonadjacent triangle intersections in neutral or posed samples using the BVH overlap check from `tests/character-bends-blender.py`. Some faces still compress during deep bends; this is not a sign-off on Phase 3 joint appearance.
- Editor: in Chromium at 390×844, generated Heavy/low, Athletic/high and Petite/mixed at 1.75 m. Reviewed front and side views, checked all nine slider values after project save/reopen and recipe recall, and exported GLB and binary FBX. For each editor FBX, `blender -b -t 2 --python-exit-code 1 --python tests/character-deform-fbx-blender.py -- <file.fbx>` confirmed 17 bones and evaluated wave deformation. The silhouettes remain stylized; this verifies editor proportions, not realistic character appearance or every pose.
### Phase 3 — press the lips together without folding them (partial, not a completion)

- [x] ~~Remove the lip-line fold under MBP.~~ MBP squashed the whole mouth vertically (`dy = -.88 y w`), so the outer lip border, further from the centre, travelled further than the inner rim and the red lip band collapsed onto itself. `deltas` now reads the mouth opening from the mesh's own boundary edges near the mouth (`mouthOpening` in `performance-face.mjs`). Beyond the opening each point travels only as far as the rim above or below it; past a corner it follows the corner, and the existing radial weight fades the motion. Inner-rim motion is the same formula as before. Meshes without an opening and legacy separate-lip parts keep the old squash. No other target changes (checked bit-for-bit on four faces).
- `node scripts/character-mouth-slivers.mjs`, worst MBP fold at faces 0 / +1 / -1 / blink fixture: 92 / 121 / 82 / 85 degrees at `8bae65b`; 92 / 20 / 73 / 85 at `644ce27`; now 57 / 33 / 46 / 52. The +1 face is 13 degrees worse than after the diagonal fix alone, still well below the original 121.
- Known limit: on the smallest mouth (-1 face) one triangle spanning the left corner collapses to 3% of its rest area as the lips meet, so the existing triangle-flip guard shortens that corner's closure by up to 0.21 mm (1.075 to 0.914 mm and 1.372 to 1.166 mm); the right corner is unchanged. A blend back to the plain squash past the corners did not remove it and made +1 worse, so it was not kept.
- Tests: `tests/character-mouth-slivers.test.mjs` adds an MBP bound (failed at 91.7 degrees before the change) and a rim-closure check on every mouth rim vertex of four faces (within 0.25 mm of the authored formula). `npm run check` 1,056/1,056, zero skipped, packaged 0.4.6 WASM. Blender 5.3.1 `tests/character-mouth-blender.py` reproduced every fold within 0.1 degrees; the 24 rest-skin intersection check passed. Chromium touch (connected, legacy lips, jaw fit) passed reopen, GLB and FBX, and Blender passed each FBX's blend shapes and lid winding.
- Visual: matched renders of the exported geometry (face 0 and the blink fixture, solid and wireframe) change from a dark folded crease along the lip line to two intact lips meeting on a line; the authored 88% closure still leaves the same thin slit. Separate rasteriser, not the editor viewport. Still faceted.
- Phase 3 stays open: eyelid corner slivers and the 104-degree all -1 lid case, joint-bend visual review, live rigged subdivision (unsupported; owner decision pending), editor-viewport and device visual review. Progress 3/30 (Phases 1, 2 and 4).

### Phase 3 — relax the outer eyelid bands (partial, not a completion)

- [x] ~~Remove the long sliver fans around the closed eye.~~ `relaxTransition` now takes an optional predicate, and `eyeApertures` relaxes each eye transition with it. Triangles touching the lid rim are never flipped, because their diagonals are the ones the blink's closure rule depends on, and every triangle must keep a support-row vertex so the lid-area fit still has its 6 × 22 constraints. A first attempt that flipped all three bands made every face fail the generator's blink check and was reverted. No vertex moves; the triangle count is unchanged.
- `node scripts/character-lid-crease.mjs`, 48 closures: worst fold added by the blink, mean 66.2 → 58.2 degrees, p95 mean 28.8 → 20.8. The single worst case (all controls at -1, a rim to inner-support edge at the canthus) is 104.3 → 103.5, essentially unchanged because that band is protected. The nose-corner fold mean rose 44.6 → 45.6 (max 69.5 unchanged).
- Tests: `tests/character-lid-crease.test.mjs` now bounds the mean worst added fold below 62 and the mean p95 below 24 (both fail on `33cb8f4`). `tests/original-face-fbx-blender.py --check-lids` previously required exactly 132 triangles within three rings of each rim; relaxed diagonals give 127–132 depending on the face, so it now requires 120–140 and keeps the per-face outward check, open and closed, unchanged. The old `33cb8f4` export still passes it.
- Verification: `npm run check` 1,056/1,056, zero skipped (packaged 0.4.6 WASM). Blender 5.3.1 reproduced the lid table; the 24 rest-skin intersection check passed. Chromium touch (connected, legacy lips, jaw fit) passed reopen, GLB and FBX; Blender found every lid triangle outward on those exports (127, 127 and 131 per side).
- Visual: matched closed-eye renders (faces 0 and -1, solid and wireframe) lose the long slivers below the lid and the long diagonals around the -1 eye. The tight radial fan along the lid line remains. Separate rasteriser, not the editor viewport.
- Phase 3 stays open: the protected lid-line band and the 103.5-degree -1 canthus case, joint-bend visual review, live rigged subdivision (owner decision pending), editor-viewport and device visual review. Progress 3/30 (Phases 1, 2 and 4).

### Phase 3 — joint-bend visual review (fails; recorded, not fixed)

- Reproduce: `SCULTA_BEND_MESH_JSON=/tmp/bends.json node scripts/profile-humanoid-deformation.mjs --deep-spread --suggest` writes 36 posed skins (six presets; left elbow and knee at 100, 110 and 120 degrees; `facialDetails:false`). Rendered the 120-degree elbow and knee of the average and child presets from front, side and top, framed on the moved limb (separate matplotlib rasteriser of the actual posed geometry, not the editor viewport).
- Result: every one pinches. The inner elbow and the back of the knee collapse to a sharp V rather than folding with volume, and the outer side turns a hard corner. Profiler counts of compressed faces at 120 degrees: elbow 6 (average/athletic/petite), 9 (heavy), 17 (child); knee 7–9. No collapsed faces; Blender's earlier BVH check found no intersections.
- Existing mitigation: the editor's opt-in per-joint volume corrective (`limb.mjs` `setVolume`/`suggestVolumeCorrection`) cuts those counts to 1–2 (child elbow 5–9). It is manual and per joint, and `setVolume` refuses a mesh that already carries other morph targets. It applies to a freshly generated body, but it is unverified on a body after facial performance targets are attached.
- Phase 3's "reject pinches" is therefore not met under deep bends. A fix needs either automatic corrective shapes that coexist with the facial morph targets, or more joint loops and better weights at elbows and knees, and it overlaps the later deformation phase. Not attempted in this batch.
- Live rigged subdivision: earlier batches compared two refinement levels on a rest copy and an offline refined-rig fixture; the four-weight limit gives 35–47 mm error after refinement, so the roadmap keeps live skinned subdivision unsupported. Recording it as an explicit limitation needs the owner's approval before Phase 3 can close on it.
- Progress 3/30 (Phases 1, 2 and 4). Phase 3 stays open.

### Phase 3 — editor close-up review and rigid face skin

- Editor viewport close-ups (first in this phase): `tests/original-face-touch.py` in Chromium 390×844 with real two-finger touch gestures (Chrome DevTools `Input.dispatchTouchEvent`: pan, pinch) to frame the face, then captures at 0 s and 0.5 s (Blink L 100% + AA 60%, the test's own keys) on the blink-fixture face. The same gesture script was run on `d176932` and on later commits in separate worktrees, so the views match.
- Finding: at 0.5 s, `5965f4e` showed a pink shard through the lower lip and a dark nick at the inner corner of the closed eye; neutral was clean. Switching off each of this phase's face changes did not remove them. Bisecting found `fc34cfe` (Phase 4, rig joints from anatomy landmarks) as the first commit showing them; its parent `d176932` is clean. Cause: eyes, teeth, tongue and hair are attached rigidly to the head bone, while the face skin was only 37–57% head weighted (the rest neck and even chest). Moving the head pivot 4.7 cm back and 3.6 cm down widened the existing mismatch until the inner parts came through the skin during body motion.
- [x] ~~Make the face skin follow the skull.~~ `rigidHead` in `character-workflow.mjs` runs on the final smoothed weights of generated characters: above the chin plus 15% of chin-to-crown height the skin is 100% head, blending with a smoothstep down to 10% below the chin. It changes only vertices that the head and neck already own at least half of, so T-pose hands at chin height (child preset) and shoulders keep their weights. The widest changed vertex is 8 cm from the midline.
- Tests: `tests/character-head-rigid.test.mjs` (12 preset/face cases plus a neck-blend check) failed before (vertex 4.4 cm above the chin at 46.6% head). `npm run check` 1,069/1,069, zero skipped, on the pinned Rust fork WASM. Chromium flows (connected, legacy lips, jaw fit, body pipeline) passed save/reopen and exports; Blender 5.3.1 passed the face blend shapes, outward lid triangles and the full-body deform check (17 bones). The child-elbow corrective tests still give their recorded counts.
- Visual: matched editor close-ups at 0.5 s lose the lip shard and the canthus nick; the closed lid has no hard horizontal crease (present on `d176932`). Saved projects keep their stored weights, so a character saved before this fix keeps the drift until it is re-rigged.

### Phase 3 — eyelid rim band: three rejected attempts

- The remaining worst blink fold (103.5 degrees, +1 face, left eye, every preset) is a triangle spanning the upper rim, the lower rim and a support vertex at the outer corner; closing both rims onto one line flattens it.
- Rejected, all reverted: (1) diagonal flips including rim triangles: every face failed the generator's blink check; (2) support vertices never moving away from the closing line: nose-corner fold max 69.5 -> 93.2, mean worst 58.2 -> 64.6; (3) snapping one rim vertex per corner onto the closing line: mean worst 58.2 -> 83.4. Laplacian fairing of the blink motion was also rejected (see `docs/blender-porting.md`). Recorded as a known limitation of the current lid topology.

### Phase 3 — live rigged subdivision: unsupported (owner approved)

- Static two-level refinement of a rest copy is supported and verified (earlier sections); an offline refined-rig fixture is checked in Blender. Live subdivision of a skinned character stays unsupported because packing refined weights into four influences per vertex gives 35–47 mm error at the shoulder (dense audit above). The owner approved recording this as an explicit limitation on 2026-12-21 rather than enabling it.

### Phase 3 — status after this batch

- Met with evidence: openings and welds audited; continuous skin with facial loops; UVs and regions; no inverted or degenerate triangles under the tested expressions (flip guard plus tests); no rest-skin intersections (Blender); mouth and lip folds reduced; wireframe, two refinement levels and animated bends compared; face skin follows the skull.
- Not met: deep joint bends pinch at 120 degrees (correctives belong to Phases 21–23 per the master prompt); the eyelid rim band limitation above; no physical-device review. Phase 3 is not marked complete. Progress 3/30 (Phases 1, 2 and 4).

### Phase 3 — automatic elbow and knee bend correctives (owner chose to build them in Phase 3)

- Wider weight smoothing was measured first and rejected: compressed faces at 120 degrees rose at every step (average elbow 6 -> 12, child elbow 17 -> 22 from smoothing 2 to 16), so the pinch is linear skinning losing volume, not weight painting.
- [x] ~~Correct deep bends automatically.~~ `addAutoVolumes` (`limb.mjs`) gives a skinned body one named radial shape per elbow and knee (`Joint_volume_elbow.L` and so on, spread 1.25), each driven by its own joint's bend through the existing `driveVolume`. A freshly generated body gets them when the viewport prepares its rig; re-imported files keep whatever shapes they carry, plain GLB imports drop the config, and project reopen validates it (`viewport.mjs`). The facial fit and face editor now accept a body whose only shapes are correctives, append expressions after them, give corrective slots a protected `corrective` recipe (`morph.mjs` validation), and refuse to replace them. The manual single-joint corrective refuses a body that has the automatic ones.
- Export (`morph.mjs`): an imported motion clip (a generated character's wave) gets one track per corrective shape derived from its own bone rotations, so it does not reset facial shapes; a facial clip on a corrective body gets one combined track (facial values with the corrective slots replaced by bend weights) over the union of key times; editable bone keys without a facial clip get a corrective-only track. Shortcut recorded in code: per-bone rotation limits are not applied in the export sample.
- Measured, six presets x left/right elbow and knee x 30, 60, 90, 100, 110, 120 degrees: strain warnings 152 -> 37 with no pose worse in any category (spread 1 had one worse pose and was not used). At 120 degrees compressed faces: elbows 6–9 -> 1, knees 7–9 -> 2, child elbow 17 -> 6.
- Tests: `tests/auto-volume.test.mjs` (strain bound with no worse category on all six presets and both sides, rest-pose neutrality and per-joint driving, appending after existing shapes, both export sources). `tests/original-face-touch.py` now also requires the four corrective shapes in the editor's GLB. `tests/original-face-fbx-blender.py`: with correctives the body's shapes are animated by two takes and Blender activates only one, so the check now selects the `Expression` take by name before sampling AA (same tolerance), and additionally requires the `wave` take to drive the elbow corrective (peak 0.318) and leave the knee at 0. A pre-corrective export still passes it.
- Verification: `npm run check` 1,073/1,073, zero skipped, pinned Rust fork WASM. Chromium editor flows (connected, legacy lips, jaw fit; body pipeline with IK/FK, reopen and rebuild) passed; Blender 5.3.1 passed every face and body FBX check. Visual: matched renders of the posed geometry (average and child, 120-degree elbow and knee) keep volume through the bend instead of collapsing into a thin inner V; outer corners stay angular on this low-poly limb and the child elbow keeps 6 compressed faces.
- Limits: not in the headless `buildCharacterExport` path (editor only); right-side joints are corrected but the stock wave only bends the left elbow; no device check.

### Phase 3 — bend correctives: stop the deep-bend self-intersection

- Found after `400f847`: Blender's BVH check on posed skins showed the shipped radial correctives make forearm and upper arm (calf and thigh) intersect from 135 degrees on every preset (elbow 8–28, knee 28 triangle pairs), while uncorrected skin stays clean until about 145 degrees. Strain counts could not see it.
- Rejected on the way: (1) letting the shape grow past 90 degrees intersected already at 120; (2) four directional shapes per joint were intersection-free but 16 correctives plus 10 facial shapes exceed the facial tools' 16-shape cap; (3) one shape aimed at anatomical flexion fit the cap and was intersection-free, but the app's own motions do not flex anatomically (the stock wave swings the forearm about local z; IK bends toward any pole), so it would almost never fire.
- [x] ~~Keep correctives from pushing skin through itself.~~ `autoVolumeWeight` (`limb.mjs`) keeps the direction-independent radial shape and eases its weight out past 120 degrees as ((135 − angle)/15)², reaching 0 at 135. A Blender scan of six presets, two bend directions and 120/125/130 degrees found the largest intersection-free weights 1, 0.5, 0.25; the curve gives 1, 0.44, 0.11. It applies to every automatic corrective, including projects saved since `400f847`; the export uses the same weight.
- Tests: `tests/auto-volume.test.mjs` now covers both bend directions on both sides up to 135 degrees with no worse strain category (warnings 1,055 → 662 over 336 poses; adults ≤ 2 compressed faces at 120 degrees) and checks the easing curve. New `scripts/auto-volume-poses.mjs` + `tests/auto-volume-blender.py`: 48 corrected posed skins must add no self-intersection over uncorrected ones; it passes 48/48 and fails the `400f847` version. `npm run check` 1,073/1,073 on the pinned Rust WASM; Chromium face (three paths) and body flows pass; Blender face, lid, wave-corrective (0.318) and 17-bone deform checks pass.
- Limits: past 120 degrees the pinch returns as the corrective eases out (at 135 degrees the skin matches uncorrected: 8–20 compressed faces); the child elbow keeps 6 compressed faces at 120 degrees (mesh resolution at that joint; no weight did better); uncorrected skin itself intersects from about 145 degrees.

### Phase 3 — eyelid band: cause found, fix needs a blink rework

- The remaining worst closed-lid fold (103.5 degrees) occurs only on the +1 face (every control at maximum, largest eyes); other faces peak at 50–58 degrees. It sits between a triangle that collapses to 8.6% of its rest area and a healthy one (76%), so it is a real crease, not a measuring artifact. Close renders of the +1 left eye show why: the opening nearly fills its fixed grid patch (rows 9–14, six columns), so the lower-lid bands are squeezed into long slivers that read as dark lines when the eye closes, and the cheek below is a few large triangles. The blink-fixture face (also maximum eye size, different neighbours) has room and closes cleanly.
- Tried: extending the patch one row down (rows 8–14, all faces, keeping topology identical across sliders; ring 22 -> 24). **Correction (2026-12-21):** the first measurement of this (worst 103.5 -> 54.6 degrees) was wrong. `deltas` builds the exact lid closure only for 22- or (after a fix) 24-vertex rims; with 24 it had silently fallen back to the generic blink, which does not close the lids (2.3 mm gap), so the folds looked smaller. With the exact closure enabled for 24-vertex rims the folds are unchanged (worst 100.3, mean worst added 57.8, nose corner mean 45.5 degrees) and three eye-size and jaw-limit tests fail. The larger patch does not fix the crease; reverted.
- Remaining eyelid limitation of Phase 3: on the +1 face the outer-corner triangle spanning both lids collapses to about 9% of its area at closure (worst fold 103.5 degrees); other faces peak at 50–58 degrees.

### Phase 3 — eyelid corners: choose rim diagonals by the closed lid

- The rim-band quad diagonal rule only switched when the two support vertices lay on opposite sides of the closing line in one ring direction, so several corner quads tied an upper rim vertex to a support below the line (or the reverse). `faceTransition` now keeps, for every rim quad, the diagonal whose smaller triangle stays larger once both rims are on the closing line (front view), falling back to the old rule on ties. No vertex moves; triangle count unchanged.
- `node scripts/character-lid-crease.mjs`, 48 closures: nose-corner fold mean 45.6 -> 39.8, max 69.5 -> 56.2 degrees; mean worst added fold 58.2 -> 55.5; p95 20.8 -> 19.9; worst single case 103.5 -> 105.3 (both eyes now symmetric at the +1 outer corner, previously 103.6 and 85.5). Blender 5.3.1 reproduces it. `tests/character-lid-crease.test.mjs` now bounds the nose corner below 60 (each) and 42 (mean) and the mean worst added fold below 57; these fail on the previous rule.
- Why the +1 outer corner stays: the rim edge between the last upper and first lower rim vertex shrinks from about 4.6 mm to 0.8 mm as both land on the closing line, so any triangle containing it collapses regardless of diagonal. Changing that needs a different rim layout at the corner (snapping a rim vertex onto the line was tried earlier and broke the blink tuning). Recorded as the remaining eyelid limitation; it occurs only with every control at maximum.
- Verification: `npm run check` 1,073/1,073 on the pinned Rust WASM; Blender lid table and 24 rest-skin intersection checks pass; Chromium face flows (three paths) pass with outward lid triangles in each FBX. Editor close-up at Blink L 100%: no visible regression; the faint seam at the nose end of the closed lid is softer.

### Phase 3 — bend correctives in the headless export

- `buildCharacterExport(character, {correctives: true})` adds the elbow and knee correctives and bakes one per-shape weight track from each joint's sampled pose (same `autoVolumeWeight` as the editor); `exportCharacterBinaryFbx` uses it. The default stays off, because the editor's creation flow calls the same builder and adds the correctives itself once the viewport rig exists.
- Tests: `tests/auto-volume.test.mjs` checks the four named shapes, the wave's elbow weight (0.318, the 0.5-radian swing over 90 degrees), no knee track, and the channel name in the FBX bytes. `npm run check` 1,074/1,074. Blender 5.3.1 on a headless FBX: four corrective shape keys, elbow peak 0.318, others 0, and the 17-bone deform check passes.

### Phase 3 — child elbow at 120 degrees: cause recorded

- With correctives the child preset keeps 6 compressed faces at a 120-degree local-z elbow bend (3 in anatomical flexion); adults keep 1. All of them lie in the band between the ring of vertices at the elbow joint and the next ring about 30 mm down the forearm, on the fold side. Widening the corrective (spread 1.5, the validated maximum) only reaches 5. On the short child arm that single band spans the whole inner crease, so it folds below 35% of its rest area. Fixing it needs an extra edge loop at elbows (and likely knees) in the body generator, which changes every character's vertex count, weights, UV atlas and test fingerprints; not done without the owner's approval.

### Phase 3 — outer eye corner on the closing line

- `character-eye-aperture.mjs` now puts the outer corner's rim vertex on the closing line (on the eye ellipse, at the skin depth there). The upper and lower lids then meet at a shared outer corner instead of collapsing a triangle across it. The nose-side corner already closed well and keeps its rim. This supersedes the "+1 outer corner" limitation recorded in the two sections above; the earlier failed snap moved both corners.
- `node scripts/character-lid-crease.mjs`, 48 closures: worst single fold 105.3 -> 59.7 degrees; mean worst added fold 55.5 -> 48.8; p95 19.9 -> 20.3; nose corner unchanged (mean 39.8, max 56.2); rim gap at closure 0. `tests/character-lid-crease.test.mjs` and `tests/character-lid-blender.py` now bound every closure's worst fold below 70 and the mean below 52; both fail on the previous code.
- Side effect, wanted: fewer faces need the blink-safety backoff of head-grid edits. Kept grid influence for a fully raised brow 0.66 -> 0.77, and for the jaw-fit face with raised brow 0.69 -> 0.88 (other backoff cases unchanged). A new test pins both.
- Bug found and fixed on the way: keeping more of the raised brow let the generic blink lift the nose-bridge skin until one triangle turned over (Blender lid check on the jaw-fit editor FBX: Blink L, triangle 2946). The blinks now run the same flip guard as brow and mouth shapes, with the eye rims and support rows exempt so the exact closure is untouched. On the default face it changes no vertex.
- Visual (Chromium editor viewport, 344x301 capture, Blink L at the 0.5 s frame): the open eye gets a pointed outer corner on the lid line; on the closed default face one thin dark sliver replaces the earlier light wedge below the outer corner. Neither is visible at normal editor zoom, and the hard line across the closed lid is slightly softer.
- Verification: `npm run check` 1,075/1,075 on the pinned Rust WASM; Blender lid table, 24 rest-skin intersection checks, mouth folds, and the 48 posed auto-volume skins pass; Chromium face flows (jaw-fit, connected, legacy) pass with outward lid triangles in each FBX and the wave elbow corrective at 0.318; body pipeline and 17-bone deform pass.

### Phase 3 — child elbow: extra joint loops rejected, contact limit recorded

- Extra edge loops at elbows and knees (one more arm station at the elbow, the thumb row moved to match, leg spans [4,2,3]) made bends worse: child elbow compressed faces at 120 degrees 6 -> 11, knees 2 -> 5–6. Reverted; the body mesh is unchanged.
- A stronger corrective (1.3x and 1.6x strength) makes limbs intersect themselves at 120 degrees, including the child's own elbow at 1.3x (Blender BVH check). So the 6 compressed faces on the child elbow are where forearm meets upper arm on a short limb, not a missing correction. Recorded as a Phase 3 limit; anatomical contact handling belongs with the roadmap's corrective and collision work (Phases 21–23).

### Phase 3 — status after this batch

- Not complete. Open: the child-elbow contact limit above, bends past 135 degrees deform as uncorrected skin (by design, to stay intersection-free), and no emulator or physical-device review has happened.

### Phase 3 — joint loops, bend shapes, sparse morphs and eyelid seam (`35668b5`; not a completion)

Code and tests landed in `35668b5` on top of `0d7aa58`. This section records that batch. Research and licenses: [gap3-joint-research.md](gap3-joint-research.md); porting record: `gap3-joint-deformation` in [blender-porting.md](blender-porting.md) and `blender-porting.json`.

**Joint loops.** `jointLoops` in `character-workflow.mjs` adds four edge loops at ±0.6 and ±1.2 joint radii around each elbow and knee. Radii are interpolated on the existing spans, so the rest silhouette is unchanged. The base mesh grows from 1,466 to 1,610 vertices without facial detail (+144); the detailed body has 3,612 triangles. The thumb row follows the new arm stations. This differs from the rejected loops recorded above (one extra arm station, leg spans [4,2,3]), which made the child elbow worse under the old radial correctives.

**Bend shapes.** `joint-bends.mjs` bakes 24 shapes per elbow and knee (8 directions around the bone × 60, 105 and 150 degrees; 96 per character). Each target is a slice bend about the joint centre (cross-sections turn as dual-quaternion skinning would with ideal weights) plus a contact layer at the bisector plane of the two bones, relaxed four Jacobi steps in that plane. The difference from linear skinning is stored in rest space, so the viewport, GLB and FBX keep plain skinning plus morph targets. At run time the joint's swing picks the two nearest direction sectors and the bracketing angle samples, with C1-smoothed angle weights (20-degree window). Bake time is about 1–14 ms per joint in desktop Node. Generated bodies get them through `addAutoVolumes` (`limb.mjs`); the headless FBX path and editor exports bake per-shape weight tracks, sampled every 1/30 s because bend weights are not linear between keys.

**Metric replacements and history.**
- Up to `0d7aa58`, joints were judged by profiler counts (`compressedFaces`, `collapsedFaces`, `compressedEdges`, `stretchedEdges`). With the radial correctives, `tests/auto-volume.test.mjs` required no worse count per pose and fewer warnings overall (1,055 → 662 over 336 poses).
- That count test flagged the outer elbow skin stretching over the joint, which is what keeps volume, and it counted flexor-side shortening as a defect. `35668b5` removes it and adds `tests/joint-bends.test.mjs`, which counts geometric defects instead: limb skin crossing itself, faces turned over or folded flat, faces under 5% of rest area, new slivers under 5 degrees, and any compression on the extensor half of the joint. It requires zero of these on six presets × four joints in anatomical flexion from 30 to 150 degrees, and in 16 directions around the bone at 90, 120, 135 and 150 degrees (child and average). It also bounds volume against linear skinning (at most 50% of LBS loss at 90 and 120 degrees, 75% at 150), sweep smoothness (largest second difference under 3.5 mm, where the radial shapes jumped 9–13 mm) and edge stretch at 150 degrees (under 2.5×).
- Other changed assertions in the same commit, listed here so they are not mistaken for silent loosening: `tests/limb.test.mjs` compares the manual wide corrective at 108 degrees instead of 100 (counts 6 and 3 instead of 3 and 1), because with the loops the manual shape clears 100 degrees outright; `tests/character-rest-refine.test.mjs` expects 14,448 and 57,792 faces at levels one and two (was 13,296 and 53,184); `tests/character-skin-uv.test.mjs` lowers the slim atlas occupancy floor from 0.335 to 0.33 (see UV below). The UV floor is a lower bound and is now looser; the owner may prefer to recover the area instead.

**Child elbow: root cause and resolution.** The earlier records show 6 compressed faces on the child elbow at 120 degrees with correctives, all in the single band between the elbow ring and the next ring about 30 mm down the forearm, on the fold side. On the short child arm forearm and upper arm meet there, and stronger correctives made the limb intersect itself. With the loops and the contact layer, `35668b5` treats compression on the flexor side as natural contact rather than a defect. The child-elbow test requires zero extensor-side compression and zero intersections, turned, collapsed and sliver faces at 120 degrees in both anatomical flexion and local-z, and every face at 0.1 or more of its rest area. It passes. **Owner ruling (2026-12-21):** bounded compression on the inside of the bend is allowed, but not all of it counts as natural contact. At 120 degrees five child-elbow faces still compress below 35% of their rest area in each tested direction (anatomical flexion and local z); none flips or collapses, but the contact check (`contactFaces` in `scripts/joint-deformation.mjs`) classes only some of them as contact (0 of 5 in flexion, 2 of 5 about local z). Those faces are an open Phase 3 defect, not accepted contact.

**Past 150 degrees.** The angle weights hold the 150-degree shape beyond 150; nothing is measured there. Generated rigs carry no per-bone rotation limits (the export comment in `morph.mjs` records this shortcut), so the editor, IK and imported motion can bend past 150 degrees. Uncorrected skin crosses itself from about 145 degrees.

**Sparse morph accessors.** The vendored GLTFExporter (r180) writes every morph target densely. `sparse-morphs.mjs` (a 42-line exporter plugin) writes mostly-zero targets as core-glTF sparse accessors in GLB exports, project snapshots and shape previews. Measured sizes: the default character's project 460,502 → 641,762 bytes with the 96 shapes (3,144,794 bytes if dense); the editor atlas GLB of a face-fit character 724,244 bytes; the refined-rest GLB 4,196,540 → 2,247,852 bytes. A reopened project's 96 shapes match the dense ones exactly. The FBX writer already stored shapes sparsely. `tests/sparse-morphs.test.mjs` covers export and reload.

**Eyelid seam closure.** Each rim vertex used to close at its own X, and the two lids have different X sets (10–14 per lid), so straight edges of one lid cut the other's corners: a slit 0.03 mm (default face) to 0.58 mm deep at closure, seen from below as a dashed line in editor close-ups. `seamClosure` in `character-lid-fit.mjs` now uses the sparser lid's vertices and both canthi as seam nodes, pairs each with the other lid's nearest vertex (monotone, least X travel), places the node a quarter of the way to its partner and spaces unpaired vertices along the straight edges. `spreadAngles` in `character-eye-aperture.mjs` keeps every rim gap at 40% or more of the mean spacing (three +1-face lower-lid vertices had bunched within 0.08 mm). Result: slit 0 on every face; folds unchanged (nose corner max 56.2 degrees, worst added max 60.0). Rejected rim layouts:
1. Shared X on both lids with both canthi on the closing line: nose-corner fold max 108 degrees, worst added fold 125.
2. Shared X with the nasal canthus left in place: worst fold 101 degrees, and only 11% of brow edits kept.
3. Snapping one rim vertex per corner onto the closing line (recorded earlier in this phase): mean worst added fold 58.2 → 83.4.

`tests/character-eye-corner.test.mjs` checks rim spacing, the zero-gap seam and that combined blink, brow and mouth shapes turn no face over and touch only at the closed lid line (≤ 0.022 mm). Matched eye-corner close-ups with identical cameras before and after the seam change are not recorded in this repository, so the eyelid item is not declared resolved.

**Wardrobe autosave race.** Pre-existing, reproduced at `0d7aa58`: a local autosave exports the scene for a moment, and a wardrobe Fit tap during it failed. `wardrobe-editor.mjs` now waits (up to 200 × 50 ms) instead of refusing the tap. `tests/character-pipeline-touch.py` sets `savingWardrobe` during the tap as a deterministic Chromium regression.

**Limits and compatibility changed in this batch.**
- Shape cap: 128 shapes per mesh, of which at most 16 are authored or facial (`MAX_SHAPES`, `MAX_AUTHORED_SHAPES` in `limb.mjs`; enforced in `acting.mjs` and `face-editor.mjs`). The one-million shape-vertex budget is unchanged.
- Refinement: the character rest copy's level-two limit rises from 54,000 to 58,000 triangles so the loop-carrying detailed body (57,792 at level two) keeps two levels. The 60,000 project and vertex limits are unchanged.
- UVs: packing, overlap and orientation are unchanged, but the 144 limb vertices shift occupancy: slim 0.3353 → 0.3313, average 0.401 → 0.375, petite 0.341 → 0.358.
- Export channel check: GLTFExporter merges one mesh's per-shape weight tracks into a single `weights` channel, so the viewport's "Animation channels missing" check now counts one channel per mesh for morph tracks instead of one per track. Before this it rejected valid exports with bend shapes.
- Legacy projects: correctives without `sectors` are the old radial shapes and keep their eased weight (`autoVolumeWeight`); project reopen validates both kinds and rejects duplicate joint ids. Saved projects keep their stored geometry, so a body saved before `35668b5` has no joint loops or bend shapes until it is regenerated.

**Evidence, by kind.** Counts below are those recorded for `35668b5` in its handover; this documentation batch did not rerun them unless stated in its own verification line.
- Node: `npm run check` 1,084/1,084, zero skipped.
- Simulated Chromium (390×844 touch emulation, desktop): face flows passed; the wardrobe Fit regression in `tests/character-pipeline-touch.py` was reported verified.
- Blender 5.3.1 (`bpy`): 108/108 corrected posed skins keep the limb free of self-intersection (`tests/auto-volume-blender.py`); the wave take drives the elbow shapes at 0.477 in FBX import; GLB and FBX bend shapes agree (`tests/character-atlas-blender.py`).
- Visual: the porting record lists matched three.js renders (same camera and light) of the child and average elbows and the child knee at 60, 90, 120 and 150 degrees, before and after. The images are not committed, and no editor-viewport capture of the bends is recorded.
- APK: not built for `35668b5` (see the verification line below).
- No emulator or physical-device run.

**Known limits.**
- Twist is ignored: the weights use swing only, so forearm or shin twist adds no corrective.
- Morph deltas are applied with rest normals; shading of a deep bend is not re-derived from the bent surface.
- Volume still drops at 150 degrees where the two sides press together (bounded at 75% of linear-skinning loss).
- Keeping the joint thick stretches the extensor skin: worst edge up to about 2.3× at 150 degrees (test bound 2.5×); 1.6× after the wider bend zone below.
- GPU cost of 97 morph targets on the 1,840-vertex body (about 180,000 skipped shader iterations per frame) is not measured on a device. Shape memory: about 2.1 MB in JS and 2.8 MB GPU morph texture for the 1,840-vertex body.

- Verification for this documentation batch (no code changed): leftover experiment code (`process.env`, `DBG`, `LAMBDA`, `NASAL`, `SEAM`) was already absent from `character-lid-fit.mjs`, `performance-face.mjs` and `character-eye-aperture.mjs` at `35668b5`. `npm run check` at `35668b5` plus these docs passed 1,084/1,084, zero skipped, in about 43 s, using the packaged `sculta-3d@0.4.6` WASM (SHA-256 `ecc2059dc9b40a2a5a0be4de0147a12227dbd45405714ecfccac6bb23f4513d3`), not the pinned Rust fork. No Chromium or Blender run in this batch. APK not built: this session's network settings refuse `dl.google.com`, so neither the Android SDK nor the Android Gradle plugin can be fetched, and no SDK is installed. No emulator or physical-device run.

### Phase 3 — status after `35668b5`

- Met with evidence (desktop only): openings and welds audited; continuous skin with facial loops and now elbow and knee loops; UVs and regions; no inverted, collapsed or sliver faces and no limb self-intersection in the tested bends up to 150 degrees; closed eyelids meet with no slit; two refinement levels kept for the detailed body.
- Not met or pending: the five compressed child-elbow faces at 120 degrees that are not contact (owner ruling above); matched eye-corner close-ups for the seam closure; nothing measured past 150 degrees; GPU cost of the bend shapes on a phone; no APK for this commit; no emulator or physical-device review.
- Phase 3 is not marked complete. Progress 3/30 (Phases 1, 2 and 4).

### Phase 3 — owner's independent check of `6fe62d4`

The owner tested `6fe62d4` (docs only on top of `35668b5`) on their own machine and reported, 2026-12-21:
- Node: `npm run check` 1,084/1,084, none skipped, packaged Sculta 0.4.6 WASM.
- Chromium: face animation, save/reopen, export, and wardrobe Fit during autosave passed.
- Blender: all 108 corrected posed skins free of self-intersection within the tested limb; both eyelids close; all 96 bend shapes match between GLB and FBX.
- Android: debug APK built; 6 JVM tests passed; signature, alignment and launcher checks passed. Fresh debug key, so an installed Sculta should have its projects backed up before trying it. The optional bundled tunnel binary is not included.
- No emulator or phone run.

Ruling on the child elbow: see the Phase 3 section for `35668b5`. Phase 3 stays open at 3/30 until the deep bend looks right on the Tecno.

### Phase 3 — child elbow: spread the bend over a wider zone (fix; not a completion)

- Cause: `bakeBendShapes` (`joint-bends.mjs`) turns each cross-section by a profile across a zone of `width` × the joint's thickest nearby skin. At 1.35 the whole turn was packed into the band just above the elbow, so the flexor skin there had to shorten too fast. The five child-elbow faces at 120 degrees are that band (upper-arm side, 8–14 mm above the joint centre, at 0.29–0.34 of rest area). The average elbow had six. They were not contact: the two sides of the bend were still apart.
- [x] ~~Remove the non-contact compression in the geometry.~~ Default `width` 1.35 → 3.2. No vertex count, weight, shape count, name, threshold or rotation limit changes, and no test was loosened. Swept over six presets, four joints (16 bend directions on the left joints, 4 on the right) at 90, 120, 135 and 150 degrees: 2.5 cleared every pose up to 120 degrees, 2.8 left 25 faces and 3.0 left 4 at 135, 3.6 left 2 at 150, and 3.2 left none. A thicker contact layer (`layer` 0.35) or longer reach (0.95) at 3.2 was not better.

  | over that sweep | width 1.35 (`403a9a4`) | width 3.2 |
  |---|---|---|
  | faces under 35% of rest area, poses to 120 / 135 / 150 degrees | 353 / 737 / 1,334 | 0 / 0 / 0 |
  | smallest area ratio, poses to 135 degrees | 0.191 | 0.363 |
  | intersections, turned, collapsed, sliver or extensor-compressed faces | 0 | 0 |
  | child elbow volume at 150 degrees (linear skinning −83.2%) | −51.7% | −25.1% |
  | average elbow / child knee volume at 150 degrees | −34.0% / −40.2% | −23.8% / −15.4% |
  | worst edge stretch at 150 degrees (child, average, heavy) | 1.96–2.26× | 1.50–1.60× |
  | largest sweep second difference, elbows / knees | 1.70–2.33 / 2.22–2.82 mm | 1.12–1.83 / 1.99–2.51 mm |

- New test in `tests/joint-bends.test.mjs`: no joint face under 35% of rest area on six presets × four joints, flexion and local z, 90–150 degrees. It fails on `403a9a4` (first at the average elbow, 105 degrees, 0.349) and passes now. All earlier joint tests keep their bounds and pass.
- Cost: bake time unchanged (median 10–15 ms for four joints per preset, desktop Node 22, before and after); shape count, memory and file sizes unchanged.
- Trade-off to check by eye: the turn now starts further up the upper arm and further down the forearm (the region radius `reach` is unchanged), so a deep bend reads as a rounder curve rather than a tight fold. Node's count of contacts with other body parts, mostly a hand reaching the head in non-anatomical directions, went 7,780 → 7,792 pairs over the sweep; Blender's check below finds no pose worse than before.
- Verification, this batch: `npm run check` 1,085/1,085, zero skipped, packaged Sculta 0.4.6 WASM. Blender 5.3.1 (`bpy` from PyPI): `tests/auto-volume-blender.py` passed 108/108 corrected poses intersection-free within the limb, 2 corrected poses touching another part, none more than before; `tests/character-deform-fbx-blender.py` passed 17 bones and evaluated deformation on a headless child FBX; that FBX imports with all 96 bend shape keys, and the child elbow 105-degree flexion key moves the same 117 vertices by the same maximum (21.79 mm) as the JS target. Not run: the Chromium touch flows and the editor GLB/FBX comparison (`tests/character-atlas-blender.py` needs the editor exports), because this session cannot download a browser for Playwright. No APK, emulator or physical-device run.

### Phase 3 — status after the wider bend zone

- The child-elbow defect from the owner's ruling is fixed in the geometry: no non-contact compression below 35% on any preset, joint or tested direction up to 150 degrees.
- Past 150 degrees, measured on `a331643` (child and average, left elbow and knee, flexion and local z): at 165 degrees every case has 2–4 turned faces and 27–45 limb self-intersection pairs; at 180 degrees 3–6 turned faces, 60–105 pairs, extensor compression, and one collapsed face on the average elbow about local z. Elbows and knees do not flex that far, but generated rigs have no rotation limits, so the editor can pose it. A 180-degree sample would add 32 shapes and exceed the 128-shape cap with facial shapes; limiting rotation is ruled out for hiding defects. Recorded as a Phase 3 limit.
- Still open: the Tecno Spark 10 Pro review of deep bends and the face (deferred checklist above); matched eye-corner close-ups for the seam closure; the behaviour past 150 degrees above; GPU cost of the bend shapes on a phone; Chromium flows and the editor GLB/FBX bend comparison need rerunning on this commit.
- Phase 3 is not marked complete. Progress 3/30 (Phases 1, 2 and 4).

### Phase 3 — deep elbow and knee bends: outer bony point (`fd183b2`; fix, not a completion)

- Problem on `450c9a8`: at 135–150 degrees the wide zone rounded the outside of the bend into an even U, so the elbow read as a bent hose. Measured with the support-function silhouette (`scripts/bend-silhouette.mjs`): elbow outer radius at 135/150 degrees was 1.75–3.12 joint radii, and the outer reach at 135|150 degrees was only 0.895–1.129 of its value at 105 degrees.
- Change (`joint-bends.mjs`, `BEND_APEX`): during the 150-degree bake only, extensor-side vertices are pushed outwards along the bisector of the two bones. The push is a Gaussian across the joint plane (σ 0.9 × joint radius) and grows smoothly from 105 to 150 degrees: `point = apex × ring × clamp((deg − 105) / 45)`. Elbows use 0.6 × joint radius and knees 0.2. The flexor half and the inside crease are left alone. The 60- and 105-degree shapes are unchanged bit for bit, which the tests check. Nothing else changes: vertex count, weights, shape count and names, bend zone, angle weights, rotation limits and project format. Old projects keep the shapes they were saved with; only newly generated bodies get the point.
- Rejected on the way:
  - narrowing the outer zone: volume at 150 degrees fell to between −69% and −85%;
  - σ 0.6: a single-vertex kink at 135 degrees, with a 67–72 degree turn;
  - knee apex 0.3 or 0.6: sweep jerk 3.8–5.0 mm, over the 3.5 mm bound.

  | 135–150 degrees, child / average / heavy, both elbows and knees, flexion and local z | `450c9a8` | `fd183b2` |
  |---|---|---|
  | elbow outer radius at 135/150 degrees, joint radii | 1.75–3.12 | 0.01–2.49 |
  | outer reach at 135\|150 vs 105 degrees: elbows / knees | 0.895–1.129 / 0.914–1.129 | 1.270–1.614 / 1.060–1.291 |
  | worst single-vertex silhouette turn, 120–150 degrees | ≤ 52° | ≤ 60° (test bound 65°) |
  | volume at 150 degrees, flexion: child / average / heavy elbow | −25.1% / −23.8% / −24.4% | −10.0% / −11.3% / −11.7% |
  | faces under 35% of rest area; intersecting, turned, collapsed or sliver faces, up to 150 degrees | 0 | 0 |
  | largest sweep second difference (bound 3.5 mm): child / average / heavy, elbow \| knee | — | 2.11 \| 2.60 / 2.66 \| 3.35 / 2.68 \| 3.29 mm |

- Tests added in `tests/joint-bends.test.mjs`. Both fail on `450c9a8` and pass on `fd183b2`.
  - **Bony point without a kink.** Six presets × four joints, flexion and local z. At 135 and 150 degrees the outer reach must be at least 1.2× its 105-degree value for elbows and at least 1.0× for knees. The worst vertex turn must stay at or under 65° at 120, 135 and 150 degrees.
  - **Change confined to the 150-degree targets.** The 60- and 105-degree targets must equal the bake with the point turned off, and the 150-degree target may move only extensor-side vertices.
- Visual evidence, all in `docs/gap3-evidence/deep-bend/`, rendered from actual Sculta geometry with the same camera, scale and lighting before and after:
  - **Sheets:** `child-elbow.L-flex.png`, `child-elbow.L-z.png`, `heavy-elbow.R-flex.png` and `average-knee.L-flex.png`. Top row is `450c9a8` and bottom row is `fd183b2`. Columns: profile at 120, 135 and 150 degrees (with wireframe), three-quarter at 135 and 150 degrees, then the whole limb at 150 degrees.
  - **Scrub:** `scrub.mp4` steps the child left elbow in flexion from 90 to 160 degrees in 2-degree steps. `450c9a8` is on the left and `fd183b2` on the right, each in profile and three-quarter view. Reproduce the images with `node scripts/bend-silhouette.mjs --dump DIR --deg 90,92,…,160 child`, then `node scripts/render-bends.mjs DIR OUT child elbow.L flex 120,135,150` (Playwright Chromium; set `CHROMIUM_EXECUTABLE_PATH` if needed).
  - **What changes by eye:** the profile now shows a rounded olecranon point where it was an even U, and the forearm and upper arm meet the point at different slopes. Knees change only slightly. The inside crease is the same shallow fold as before. At 160 degrees both versions show the forearm crossing the upper arm (next item).
- Overbend past 150 degrees, measured separately (`node scripts/bend-silhouette.mjs --over child average heavy`, 1-degree steps to 180):
  - **First limb self-intersection, unchanged by this fix:**
    - child elbow.L: local z 154°, flexion 158°
    - child elbow.R: flexion 158°, local z 157°
    - average elbows: flexion 157°; elbow.L local z 158°; elbow.R local z 153°
    - heavy elbows: 154–155°
    - all knees: 154–155°
  - **Other first defects:**
    - first turned faces at 161–164°, unchanged;
    - extensor compression now starts 1–5° later (164–170°);
    - the collapsed faces the average elbows had at 174–176° are gone, except the average elbow.L about local z, which still has one at 178°.
  - **At 165 degrees:** 24–46 intersecting pairs and 0–4 turned faces per case.
  - **Cause:** the angle weights hold the 150-degree shape past 150, so the correction stops following the joint there. A shape baked exactly at the overbent angle keeps the limb intersection-free to 165–170°, but costs volume (child elbow at 165°: −48% in flexion, −71% about local z).
  - **Rejected fixes:**
    - a budget-neutral layout of 6 sectors × 4 angles (60, 105, 150, 170) moved the first intersection to 163–171° but broke the 35% area floor and raised the child knee jerk to 3.65 mm;
    - a fourth angle on 8 sectors needs 128 correctives, over the 128-shape cap once facial shapes are added;
    - a rotation cap is ruled out.
  - **Status:** recorded as a remaining Phase 3 limit, not fixed.
- Editor round trip in Chromium: run `python3 tests/elbow-bend-touch.py` at a 390×844 touch viewport. It creates a fresh child preset, selects `elbow.L`, and keys flexion as `rig-rotate-y` = −deg.
  - **Timeline keys:** t = 0 s at 0°, t = 1 s at 120°, t = 2 s at 135° and t = 3 s at 150°.
  - **Rotation check:** compares the evaluated quaternion against rest by angle and axis, not Euler fields. Measured 0, 120.00, 135.00 and 150.00° at the keys, and 60, 127.5 and 142.5° at 0.5, 1.5 and 2.5 s.
  - **Weight check:** live corrective weights equal `bendWeights`. `Joint_bend_elbow.L_0_150` reads 0, 0.333, 0.667 and 0.944 at the keys.
  - **Save and reopen:** identical rotations and weights to 1e-6.
  - **Exports:** GLB and binary FBX from the editor. Set `SCULTA_ELBOW_PROJECT`, `SCULTA_ELBOW_GLB`, `SCULTA_ELBOW_FBX` and `SCULTA_ELBOW_JSON` to keep the outputs.
  - **Editable QA project:** `docs/gap3-evidence/deep-bend/child-elbow-bends.scultaproject`, with the keys above.
- Blender 5.3.1 reimport: `python3 tests/elbow-bend-blender.py -- child-elbow.glb child-elbow.fbx child-elbow.json` passes.
  - Each file has 96 bend shape keys.
  - The elbow angle is within 0.05° of 120, 135 and 150 at the keyed frames.
  - Shape key values match the editor within 2e-3.
  - Per-shape peak ratios match between the two files.
  - The evaluated world-space skin differs by 0 µm between GLB and FBX at all three poses.
  - There are no non-adjacent self-intersections on the whole body.
- Regressions rechecked on `fd183b2`:
  - `npm run check` passes 1,087/1,087 with none skipped. The WASM is the pinned Rust-fork engine from `scripts/prepare-engine.sh` (SHA-256 `ffbb284c…b800b`, 1,687,683 bytes); the baseline on `450c9a8` was 1,085/1,085.
  - Chromium flows pass: `tests/original-face-touch.py` (facial animation, reopen, GLB and FBX) and `tests/character-pipeline-touch.py` (rig, IK/FK, playback, reopen and FBX).
  - Blender checks pass:
    - `original-face-fbx-blender.py`, including the wave elbow correctives and both lids closing;
    - `character-deform-fbx-blender.py`, with 17 bones;
    - `auto-volume-blender.py`: 108/108 corrected poses are free of self-intersection, while linear blending crosses in 61/108. Two corrected poses touch another part, no more than before.
- Android QA APK, a debug build of this commit (the APK is not committed):
  - `gradle testDebugUnitTest assembleDebug` passes 6/6 JVM tests.
  - Signature: `apksigner verify` succeeds with APK Signature Scheme v2, using a fresh debug key, so back up installed projects first.
  - Alignment: `zipalign -c -P 16 4` passes.
  - Packaged assets: 165 assets, including `engine/sculta.wasm` (the same SHA as above) and `js/joint-bends.mjs` with `BEND_APEX`.
  - Package `dev.sculta.mobile` 0.4.3 (code 7); SHA-256 `e01a0b4f…4bae87`.
- **Not done:** no emulator or Tecno run. The phone review of deep bends uses the QA project above.

### Phase 3 — status after the bony point

- Met with evidence: deep elbow and knee bends to 150 degrees keep an outer point and a shallow crease without kinks, compression, intersection or pops on the tested presets, joints and directions. Editor keys, save and reopen, and GLB/FBX export of the deep poses are verified.
- Not met or pending:
  - overbend past about 153–158 degrees (recorded above);
  - matched eye-corner close-ups for the seam closure;
  - GPU cost of the bend shapes on a phone;
  - the Tecno review of deep bends and the face.
- Phase 3 is not marked complete. Progress 3/30 (Phases 1, 2 and 4).

### Phase 3 — matched eye-corner close-ups for the seam closure

- The seam closure from `35668b5` (`seamClosure` in `character-lid-fit.mjs`, `spreadAngles` in `character-eye-aperture.mjs`) had test evidence but no matched close-ups. To isolate it, a detached worktree of `2b06497` was patched so both functions return their input unchanged. That restores the pre-`35668b5` closure: each rim vertex closes at its own X, at depth `depth(x)`. The patched tree fails `tests/character-eye-corner.test.mjs` (average default face: lids 0.033 mm apart), as the code before the change did.
- `node scripts/eye-seam-closeups.mjs REPO OUT [CAMDIR]` measures the slit and renders the left eye at Blink L 0, 50 and 100%. It uses the vendored three.js in Chromium, the same orthographic camera and light for before and after (taken from the "before" rest rim), and draws no eyeball, so a slit reads as a dark line. Run it on the patched worktree first, then on the branch with `CAMDIR` set to the first output.

  | slit between the closed lids, left eye | seam change off | `2b06497` |
  |---|---|---|
  | average: default / +1 / −1 / blink fixture | 0.033 / 0.464 / 0.073 / 0.144 mm | 0 / 0 / 0 / 0 |
  | child: default / +1 / −1 / blink fixture | 0.036 / 0.499 / 0.079 / 0.155 mm | 0 / 0 / 0 / 0 |

- Evidence in `docs/gap3-evidence/eye-seam/`: `sheet-average-1.png`, `sheet-child-1.png` and `sheet-average-0.png`. In each sheet the top row has the seam change off and the bottom row is `2b06497`, all at Blink L 100%. Columns:
  1. front, with wireframe;
  2. tight oblique view along the middle of the seam;
  3. the same view at the outer third;
  4. tight view from below.
- What changes by eye: with the seam change off, the +1 faces show a dashed dark line along the closed lid in all three seam views. At `2b06497` the line is gone and the lids meet on one edge. At the default face the 0.03 mm slit is under a pixel at this scale, so the two rows look the same. The soft shading crease along the closed lid line is in both rows; it is the steep closing fold recorded earlier, not the slit.
- Limits:
  - These are renders of the exported skin with the editor's material colours, not editor viewport captures.
  - Eyeballs are not drawn. The eye meshes are children of the head bone, and this offline render does not pose them. Lid clearance over the eye is covered by `tests/original-blink-clearance.test.mjs` and Blender `--check-lids`.
  - Only the left eye is shown; the right eye is covered by the same tests.
- The seam-closure item now has matched visual evidence. The eyelid rim band limitation and the closing-fold shading recorded above stay open.

### Phase 3 — checkpoint after `189b334` (blocked on the phone; not a completion)

- Done in this session, with evidence above: the deep-bend bony point (`fd183b2`), its editor, Blender, regression and APK verification (`2b06497`), and the matched eye-seam close-ups (`189b334`).
- Blocked on the device:
  - the Tecno Spark 10 Pro review in the deferred checklist (deep bends and face);
  - frame rate and GPU cost with the 96 bend shapes. This container has no KVM, so there is no emulator run, and a desktop software-renderer timing would not stand in for the phone's GPU.
- Recorded limit, not fixed: overbend past about 153–158 degrees (see the bony-point section). A fix needs either more corrective slots than the 128-shape cap allows with facial shapes, or a different corrective layout. Both are owner decisions.
- Exact next action for the phone review:
  1. Build or take the debug APK from `189b334` or later (`gradle testDebugUnitTest assembleDebug` with `ANDROID_HOME` set). Back up projects first, because the debug key is new.
  2. Install it and open `docs/gap3-evidence/deep-bend/child-elbow-bends.scultaproject`.
  3. Scrub 0–3 s: the keys are at 1 s (120°), 2 s (135°) and 3 s (150°). Look at the elbow from the side and from three-quarter for pinching, crossing skin and jumps.
  4. Then run the rest of the deferred checklist, noting the frame rate during playback.
- Phase 3 is not marked complete. Progress 3/30 (Phases 1, 2 and 4).
