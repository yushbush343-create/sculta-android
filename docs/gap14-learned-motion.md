# Gap 14.25: learned text-to-motion, real CPU run

Device: CPU only (4 cores, no GPU). Real pinned neural weights were run. Physical Android was not tested.

## Model and licence

SegerEnd/SprongMotion-14M, ungated. Candidate review: [gap14-sprongmotion-candidate.md](gap14-sprongmotion-candidate.md).

- Weights: Apache-2.0, revision `f1c84bf0819fc408fd27187c3ecfd323e3e9412c`, `SprongMotion-14M-v1.0-Q8_0.gguf`, 33,337,824 bytes, SHA-256 `68fbd311a0d7d75f60508b35254171583c85880e7e124140457b57ac84c5de9d` (downloaded and checked).
- Runtime: sprongmotion-runtime, Apache-2.0, revision `e11fe9ae04cefdf964345670eea0427e4d0049a3`, built with gcc 13.3.0 `make lib`; static library SHA-256 `dade8cec7c3e58805e365b569d3a9415c3dc7be873daa12f11b079c46ed06d56`. Reviewed by source search: no network, process execution or dynamic loading.
- Training data per the model NOTICE: NVIDIA Kimodo outputs (NVIDIA Open Model License, no claim on outputs), 100STYLE and AddBiomechanics (CC BY 4.0), Mesh2Motion, KayKit, FreeMotionPack1 (CC0). Encoder sources: IBM Granite and Qwen (Apache-2.0), CLIP vocabulary (MIT). 22-joint own skeleton, no SMPL body model. These are the publisher's statements; the training data itself was not audited. The publisher asks for no military, warfare, nuclear or espionage use, and requests credit (Seger Endendijk, segerend.nl).
- Not used: Kimodo directly (its text encoder depends on the gated Meta Llama 3 and is far too large for this machine); HumanML3D/AMASS-trained models (MDM, T2M-GPT and similar: AMASS and SMPL terms are non-commercial).

## Generate

```sh
python3 scripts/gap14-generate-sprong.py --runtime <checkout> --model <gguf> \
  --prompt "a person walks forward" --seconds 4 --seed 1 --out walk.bvh
```

The script refuses a wrong model hash or runtime revision and writes `walk.provenance.json`. Then in the editor, Rig & motion: tick "Review external SprongMotion-format BVH", choose the file, "Retarget reference motion". There is no prompt box in the app that runs the model, no worker provider and no on-device inference. The import still labels the file origin-unverified, which is correct: it cannot authenticate a supplied file.

## Runs (4 s, 80 frames, 20 fps)

| Name | Prompt | Seed | BVH SHA-256 (prefix) |
| --- | --- | --- | --- |
| walk | a person walks forward | 1 | 4b30aea57e7c99dd |
| walk repeat | same | 1 | 4b30aea57e7c99dd (byte-identical; the script run matches too) |
| walk_s2 | same | 2 | 988c16055bd62c70 |
| wave | waves with the right hand | 1 | 0881890687b7721d |
| jump | jumps up high | 1 | 2a1f0cdee19041f5 |
| sit | sits down | 1 | 67d9d21817e4b039 |

About 5 to 12 s wall time per clip including model load, peak RSS about 95 MB (other jobs shared the CPU).

Upstream tests: `test_api` and `test_edit` fail here because their test model and golden files are not published, and `test_gen.c` does not compile under `make test` with gcc 13. So upstream numerical parity is not verified.

## Editor pipeline (real app, mobile-size Chromium 390x844, SwiftShader)

Engine and Three.js prepared assets, `Investigator` character (17 bones, light rig), real file input. Harness: `gap14-evidence/motion/editor-harness.py`. For walk, wave, jump, sit:

- Applied as 17 editable tracks, 17 of 17 bones matched; AI-motion undo cleared to 0 tracks and redo restored 17.
- Keyframe edit (elbow, mid-clip) through approved MCP pose and keyframe tools changed the track; MCP rollback restored it exactly (max delta 0).
- `.scultaproject` export and reimport kept the edited tracks exactly (max delta 0). No non-finite values, no page errors.
- Limitation found: after a keyframe edit, the main Undo refuses to undo the AI motion apply ("keys changed since the AI motion edit"), and manual bone keyframes get no viewport undo entry of their own. MCP rollback works. Not changed here.

## Measurements

BVH (`bvh-metrics.txt`; contact = foot within 5 cm of its lowest height, a rough heuristic):

| Clip | Root travel | Foot speed in contact mean / max (m/s) | Max knee / elbow bend | First to last pose |
| --- | --- | --- | --- | --- |
| walk | 2.78 m forward | 0.32 / 3.39 | 71 / 42 deg | 0.08 m |
| wave | 0 | 0.01 / 0.06 | 19 / 87 deg | 0.02 m |
| jump | 0.06 m | 0.14 / 0.44 | 118 / 134 deg | 0.02 m |
| sit | 0.38 m back | no contact samples | 140 / 109 deg | 0.33 m |

Clip length is 3.95 s for all. Clips are not authored as loops. Walk has visible foot-slide risk.

Editor audit (`editor-audit.txt`): skin weights valid; peak collapsed faces 0 (sit 2), compressed faces 13 to 40, stretched edges 0 to 10. The character configures no joint limits, so no limit enforcement was tested. With "Lock feet" on, planted drift fell to at most 0.0086 rig units where contacts were found, but walk found none for the left foot and sit found none, and the floor-drop measure got worse for walk (0.011 to 0.078) and wave (0.005 to 0.058). Keep foot lock optional.

## Does each motion match its prompt? (frames viewed)

- walk: yes. Alternating steps forward; arms swing very little, head slightly down.
- wave: yes. Right arm raised in front (right wrist 1.61 m, left 0.87 m), then lowered. A still-frame check cannot judge how lively the wave is.
- jump: yes. Crouch, airborne, land, stand.
- sit: partly. It sits down, but very low with knees up, closer to sitting on the floor or a low step than a chair, and it leans back.

Frames: `gap14-evidence/motion/frames-walk.jpg`, `frames-wave-jump-sit.jpg`. Four prompts and one seed each (two for walk) say nothing about general quality; the publisher warns many prompts need another seed.

## Reference-motion adapter

The jump BVH converted to editable motion JSON was run through `ReferenceMotion.run` (`ai-worker/providers/motion_reference.py`): 22 bones, 1760 keys, labelled "not neural motion synthesis". Its output imported into the editor and passed the same undo, edit, reload checks (17 tracks, 745 keys, same as direct BVH import).

## Tests

- `node --test` on gap14-sprong-motion, gap14-character-motion, gap14-motion-artifact, bvh-motion, motion, motion-cleanup: 44 pass.
- `tests/gap14-motion-npz.py` 3, `gap14-motion-provider.py` 5, `gap14-sprong-generate.py` 2, `ai-worker-test.py` 17: all pass.

## Open

Physical Android, FBX/GLB export of these specific clips, joint limits, loop authoring, and in-app generation.
