# Gap 3 completion plan — original 30 phases

**Goal:** finish the original 30 Gap 3 phases and the creature checklist to the point where only Roblox Studio and the physical phone are left to confirm.

**Architecture:** keep MakeHuman's hm08 base, because the audit shows skinning and missing parts were the problem, not topology. Take the skeleton, textures, hair, teeth and clothes from CC0 sources made for that base. Sculta adds what they lack: bones that carry dual-quaternion-like bending through ordinary skinning, touch controls, damage, motion and Roblox export.

**Spec:** the owner's "Full roadmap and open-source development master prompt" (22 December 2026) and the acceptance plan in `gap3.md`. Sources and licences are in `THIRD_PARTY.md`.

## Constraints

- Branch `gap3` only. No force-push. Commit small verified milestones and confirm the remote head.
- Roblox: at most 4 bones per vertex, 20,000 triangles per mesh, one material per mesh, no weight on the root bone, bone rotation 0 and scale 1 at rest, one clip per import, under 50 face joints, textures up to 1024 for a character.
- Target phone: Tecno Spark 10 Pro, Android 13, Helio G88, 8 GB.
- Assets people export must stay free of copyleft terms, so only CC0 art goes into generated characters. App code is GPL-3.0-or-later and may combine with GPL, MIT and Apache code.
- Every generated body keeps a painted base layer. No bare-body texture ships in the app.
- Old projects open with their stored geometry and motion.
- Report Node, WASM, Chromium, Blender, APK, emulator, phone and Studio separately.

## Audit result (G3.01, G3.03)

| Question | Test | Answer |
|---|---|---|
| Is the mesh at fault? | Same mesh and weights, ordinary against dual-quaternion skinning, elbow, knee and hip to 150° | No. Dual quaternion keeps the volume, ordinary skinning loses it. |
| Would other weights fix it? | MPFB2 game rig against the current weights | No for limbs, they are identical. The missing collarbone is what drags the chest when an arm rises. |
| Can Roblox use dual quaternion? | Roblox and glTF rules | No. Both use ordinary skinning with 4 influences. |
| Is there a portable equivalent? | Half-angle bones after Kavan, Collins and O'Sullivan, *Automatic Linearization of Nonlinear Skinning* (2009) | Yes. Close to dual quaternion at every tested angle, with ordinary bones. |

## Files

| File | Responsibility |
|---|---|
| `scripts/bake-human.py`, `scripts/human/*.py` | Base mesh, shapes, skeleton, weights, lighter bodies, hair, clothes, teeth, brows, lashes, textures |
| `assets/human/base.bin`, `human/wear/*.bin`, `human/tex/*.webp` | Baked data |
| `js/human.mjs` | Shape a body and its parts |
| `js/followers.mjs` | Bones that follow other bones: live pose and baked tracks |
| `js/human-skin.mjs` | Skin, eye, hair and cloth textures |
| `js/human-wear.mjs` | Fit pinned assets to a body, hide covered skin, damage |
| `js/chains.mjs`, `js/springs.mjs`, `js/contact.mjs` | Bones for hair and skirts, their motion, and the soft surface they rest on |
| `js/gait.mjs` | Creature clips and the human walk with planted feet |

## Order and exit checks

1. **Skeleton (6, 14, 22, 23).** 55 posable bones and 20 followers. Exit: followers match their definition live, after reopen and in GLB/FBX; volume at 90–150° no worse than dual quaternion minus one point; neutral pose restores exactly; IK reaches with a moving collarbone; light 17-joint skeleton still available.
2. **Surface (10, 12, 13, 16, 17, 19).** Textured skin at 512 and 1024, eyes, individual teeth, tongue, brows, lashes, ten hairstyles. Exit: no texture seam visible in a lit close-up; blink covers the eye; jaw opens without skin or teeth crossing; texture cost recorded.
3. **Wardrobe (24, 25).** Shirt, T-shirt, trousers, shorts, jacket, skirt, dress, overalls, shoes, hat. Exit: closed cloth with thickness, under 2% of sampled cloth points inside the skin on six body types and four poses, damage works.
4. **Controls (3, 4, 5, 8, 9, 11).** Done 2026-12-22. Local shape, skull and asymmetry sliders, seeded identities, 1,866 and 3,634 triangle bodies. Exit: requested against achieved lengths within 1%, all extremes closed, two subdivision levels on the light body.
5. **Face (12, 15, 28).** Done 2026-12-22. Gaze with limits, more expressions, bone-driven export for Roblox. Exit: bone face matches the morph face within 1 mm on average.
6. **Muscle (7, 21).** Done 2026-12-22. Named muscles with origin, insertion and flex, as follower bones. Exit: measured bulge and stretch at five joints.
7. **Grooming (17, 18, 19).** Done 2026-12-22. Strands on the new scalp, beard, moustache, sideburns, body hair. Exit: roots on the skin, exact replay, save and reopen.
8. **Motion (20, 26, creatures).** Done 2026-12-23. Spring bones, cloth comparison, creature clips. Exit: loops close, planted feet slide under 1% of body length, penetration measured.
9. **Editor (27).** Done 2026-12-23. One organised panel at phone size, touch-tested.
10. **Review and validation (1, 2, 28, 29, 30).** Benchmark library, matched renders, all suites, debug and release APK, status of every phase.

## Handover (2026-12-23): what is left

- **G3.29.** Author several clothed characters and two creatures in the app; matched front, side, rear, wireframe, face, hair, fit and joint views plus clips. `scripts/render-human.py`, `scripts/render-creatures.py` and `scripts/film.py` make them; no picture of an unclothed textured body goes into the repository.
- Known flaws to fix there: Night nurse has a patchy painted scalp behind the ear under the ponytail and a spot of skin through the tee at the back of the shoulder; Student's knee comes through the skirt hem in a few walking frames; T-shirt shoulders look padded in the T-pose.
- **G3.28.** One table of what GLB, FBX and Roblox keep and what has to be baked. Facts so far: Roblox plays bones only, one clip per import; "Face on bones" bakes expressions; hair and skirts on bones export as motion; a live cape exports as it hangs; custom shape keys do not play in Roblox; three mapped meshes export without tangents.
- **G3.30.** All suites once, debug and release build, signer, alignment, launcher and assets. Emulator, phone and Roblox Studio have never been run.
- Smaller open points: no control brings covered skin back after undressing; the voxel quad cage refuses generated people; forearms touch past about 120 degrees on heavy bodies; creature tails and tentacles do not swing while posing by hand.
- Suites: `npm run check`; `python3 tests/<name>-touch.py` with `CHROMIUM` set, or with the Chromium that Playwright installs; `tests/person-blender.py`, `tests/person-face-blender.py` and `tests/monster-blender.py` read what the person-generator, walk, person-face and monster touch suites leave in `SCULTA_OUT`.

## What to watch

- A project saved before this plan, opened and exported without edits, must keep its mesh, clip and materials.
- Expressions fitted before or after unwrapping, dressing or adding detail.
- Extreme sliders with clothes on.
- Low memory: a 1024 character with clothes and hair on an 8 GB phone.
- Imported clips that already move the collarbone or fingers.
