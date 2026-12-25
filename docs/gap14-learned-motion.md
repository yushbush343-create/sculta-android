# Gap 14.25: learned text-to-motion, real CPU run

Device: CPU only (4 cores, no GPU). Real pinned neural weights were run. Physical Android was not tested.

## Model and licence

SegerEnd/SprongMotion-14M, ungated. Candidate review: [gap14-sprongmotion-candidate.md](gap14-sprongmotion-candidate.md).

- Weights: Apache-2.0, revision `f1c84bf0819fc408fd27187c3ecfd323e3e9412c`, `SprongMotion-14M-v1.0-Q8_0.gguf`, 33,337,824 bytes, SHA-256 `68fbd311a0d7d75f60508b35254171583c85880e7e124140457b57ac84c5de9d` (downloaded and checked).
- Runtime: sprongmotion-runtime, Apache-2.0, revision `e11fe9ae04cefdf964345670eea0427e4d0049a3`, built with gcc 13.3.0 `make lib`; static library SHA-256 `dade8cec7c3e58805e365b569d3a9415c3dc7be873daa12f11b079c46ed06d56`. Reviewed by source search: no network, process execution or dynamic loading.
- Training data per the model NOTICE: NVIDIA Kimodo outputs (NVIDIA Open Model License, no claim on outputs), 100STYLE and AddBiomechanics (CC BY 4.0), Mesh2Motion, KayKit, FreeMotionPack1 (CC0). Encoder sources: IBM Granite and Qwen (Apache-2.0), CLIP vocabulary (MIT). 22-joint own skeleton, no SMPL body model. These are the publisher's statements; the training data itself was not audited. The publisher asks for no military, warfare, nuclear or espionage use, and requests credit (Seger Endendijk, segerend.nl).
- Not used: Kimodo directly (its text encoder depends on the gated Meta Llama 3 and is far too large for this machine); HumanML3D/AMASS-trained models (MDM, T2M-GPT and similar: AMASS and SMPL terms are non-commercial).

## In the app (worker provider `sprong-motion`, operation `text-to-motion`)

Operator setup, once, on the worker host (Linux with bubblewrap):

```sh
make -C <runtime checkout at e11fe9ae> lib
cc -O2 -ffp-contract=off -I<runtime>/include ai-worker/providers/motion_sprong.c \
  <runtime>/build/libsprongmotion.a -lm -pthread -o <dir>/generate
cp SprongMotion-14M-v1.0-Q8_0.gguf <dir>/
export SCULTA_SPRONG_DIR=<dir> SCULTA_SPRONG_BINARY_SHA256=$(sha256sum <dir>/generate | cut -d' ' -f1)
```

The provider refuses a model or binary whose SHA-256 differs, runs only inside the learned-provider bubblewrap boundary (no network) and returns `motion.bvh`. The model digest is pinned in code; the binary digest is the one the operator recorded, so it proves the file did not change, not where it came from.

In the editor: connect the worker (Worker & automation), then Rig & motion: prompt, "Worker motion seed", "Worker motion seconds", "Generate motion on worker", confirm the key replacement. The bytes pass the same BVH review and retarget path as a chosen file. A user can still import a BVH by file with the SprongMotion review box.

End-to-end run (`e2e-result.txt`, `e2e.sh`): real `server.py`, real bubblewrap 0.9.0 sandbox, mobile-size Chromium, UI buttons. walk and wave with seed 1 returned SHA-256 identical to the direct runs below (4b30aea5..., 08818906...), 17 tracks each. A small same-origin forwarder in the harness stood in for the TLS proxy; the Android native bridge was not exercised. The worker ran as root with Python under /usr/local; with /usr/bin/python3 on this host the existing namespace preflight failed and the provider stayed disabled.

## Runs (4 s, 80 frames, 20 fps)

| Name | Prompt | Seed | BVH SHA-256 (prefix) |
| --- | --- | --- | --- |
| walk | a person walks forward | 1 | 4b30aea57e7c99dd |
| walk repeat | same | 1 | 4b30aea57e7c99dd (byte-identical) |
| walk_s2 | same | 2 | 988c16055bd62c70 |
| wave | waves with the right hand | 1 | 0881890687b7721d |
| jump | jumps up high | 1 | 2a1f0cdee19041f5 |
| sit | sits down | 1 | 67d9d21817e4b039 |

Direct runs: about 5 to 12 s wall time per clip including model load, peak RSS about 95 MB (other jobs shared the CPU).

Upstream tests: `test_api` and `test_edit` fail here because their test model and golden files are not published, and `test_gen.c` does not compile under `make test` with gcc 13. So upstream numerical parity is not verified.

## Editor pipeline (real app, mobile-size Chromium 390x844, SwiftShader)

Engine and Three.js prepared assets, `Investigator` character (17 bones, light rig), real file input. First pass used BVH file import, for walk, wave, jump, sit:

- Applied as 17 editable tracks, 17 of 17 bones matched; AI-motion undo cleared to 0 tracks and redo restored 17.
- Keyframe edit (elbow, mid-clip) through approved MCP pose and keyframe tools changed the track; MCP rollback restored it exactly (max delta 0).
- `.scultaproject` export and reimport kept the edited tracks exactly (max delta 0). No non-finite values, no page errors.
- After a manual keyframe edit, the main Undo refuses to undo the AI motion apply ("keys changed since the AI motion edit"). This is existing editor-wide behaviour, not specific to AI motion: manual bone keyframes (`setRigBoneKeyframe`) record no history entry, and history entries refuse to overwrite keys changed since (the same guard is in `animation-file.mjs` for loaded clips and `channel-ownership.mjs` for bakes). So it is left as is. MCP rollback restores the keyframe edit.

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

- walk: yes, but a modest walk: short stride, forward lean, head down, little arm swing. An earlier strip of 8 frames spread over the clip seemed to show one frozen pose with one leg always back. That was sampling: the spacing (about 11 frames) is close to half of the roughly 24-frame gait cycle, and the near and far legs look alike from the side. `frames-walk.jpg` now shows 12 consecutive-cycle frames (6 to 28, every 2nd) with both legs swinging. `walk-gait-raw-vs-editor.txt` shows the retargeted ankle positions track the raw model output (correlation 0.999 or better, both legs, no swap), so there is no retarget or leg-mapping fault.
- wave: yes. Right arm raised in front (right wrist 1.61 m, left 0.87 m), then lowered. A still-frame check cannot judge how lively the wave is.
- jump: yes. Crouch, airborne, land, stand.
- sit: partly. It sits down, but very low with knees up, closer to sitting on the floor or a low step than a chair, and it leans back.

Frames: `gap14-evidence/motion/frames-walk.jpg`, `frames-wave-jump-sit.jpg` (the latter from the file-import pass). Four prompts and one seed each (two for walk) say nothing about general quality; the publisher warns many prompts need another seed.

## Reference-motion adapter

The jump BVH converted to editable motion JSON was run through `ReferenceMotion.run` (`ai-worker/providers/motion_reference.py`): 22 bones, 1760 keys, labelled "not neural motion synthesis". Its output imported into the editor and passed the same undo, edit, reload checks (17 tracks, 745 keys, same as direct BVH import).

## Tests

- `node --test` over sprong, character-motion, motion-artifact, bvh, motion, cleanup, ai-contract, ai-jobs, ai-mcp-automation and gap14-*: 10 failures in this environment, all also failing on the merged base ac108dc2 (none new). The 4 sprong tests, including the new worker-generation one, pass.
- Python: motion-npz 3, motion-provider 5, sprong-provider 2, ai-worker 17, security-deploy 11, generation-worker 10, proxy 2: pass. sandbox-live 3 pass, process limit not proven as root. `deployment_audit.py`: namespace preflight and learned registry complete.

## Training-data chain and what an operator must review

From the model NOTICE at the pinned revision:

1. Most training motions were generated with NVIDIA Kimodo (`nvidia/Kimodo-SOMA-RP-v1.1`) under the NVIDIA Open Model License, under which NVIDIA claims no ownership of outputs. No Kimodo weights or code are included. Kimodo's own training data is not described in this NOTICE.
2. 100STYLE, Ian Mason, Sebastian Starke, Taku Komura. CC BY 4.0. https://zenodo.org/records/8127870
3. AddBiomechanics Dataset 1.0, Werling et al. CC BY 4.0. https://addbiomechanics.org/download_data.html
4. Mesh2Motion human animation library (Scott Petrovic and contributors, base set from the Quaternius Universal Animation Library). CC0 1.0.
5. KayKit Character Pack: Adventurers 1.0 and Skeletons 1.0, Kay Lousberg (www.kaylousberg.com). CC0 1.0.
6. FreeMotionPack1, J-Beardmore. CC0 1.0.
7. Text side: granite-embedding-small-english-r2 (IBM, Apache-2.0), Qwen3-Embedding-4B and Qwen3-8B (Apache-2.0), CLIP BPE vocabulary (Copyright (c) 2021 OpenAI, MIT).

The training data is not included and is not covered by the Apache-2.0 licence. Before shipping or redistributing, an operator must: keep the upstream LICENSE and NOTICE with any copy of the weights; decide whether CC BY 4.0 attribution (items 2 and 3, names and links above) should also appear in product credits, which is the safe choice; check the NVIDIA Open Model License terms current at that time; credit Seger Endendijk (requested); accept the publisher's request of no military, warfare, nuclear or espionage use. This is not legal clearance.

## Open

Physical Android and the native bridge path, FBX/GLB export of these clips, joint limits, loop authoring, on-device inference.
