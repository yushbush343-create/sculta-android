# G14.05: learned text-to-3D on CPU

Real Shap-E inference with the pinned weights on CPU (device=cpu). No GPU and no phone. Work was stopped at the owner's request before all planned runs finished.

## Setup
- Weights: `openai/shap-e` at `7bd337afdea1c17842e1c3cc45c4e268356dba40`, MIT (model card), hashes checked by the provider before loading.
- `SCULTA_AI_ALLOW_CPU=1` is needed without CUDA. Jobs went through the worker HTTP API and the bubblewrap sandbox, 64 steps, guidance 15, 4 CPU cores.

## Runs
| prompt | seed | provider commit | time | vertices / triangles | mesh SHA-256 |
|---|---|---|---|---|---|
| a wooden chair | 7 | 70cf5d4b | 1302 s | 23866 / 47728 | 9a68c5c3... |
| a red mushroom | 7 | 70cf5d4b | 603 s | 61378 / 122692 | a658e61d... |
| a red mushroom | 7 | 24d2355b | 562 s | 61378 / 122692 | 3cc649c8... |

`docs/gap14-evidence/shape/` holds renders and job records. Both shapes match their prompts. The renders show the 70cf5d4b output lying on its side; 24d2355b removed that axis rotation. The two mushroom hashes differ because of that axis change, so they do not test repeatability.

## Not done
- Same-seed repeat and different-seed comparison through the worker.
- The chair on the final commit, and a third prompt.
- Import of a real result through the editor's Create from text panel (`editor-import.py` is written, its result was not recorded).
