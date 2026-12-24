"""Offline review of a caller-owned external Kimodo result and metadata.

Pinned public candidate identity does NOT authenticate the origin of an external
archive. This validates an operator's claim, exact artifact/skeleton digests
and numerical interchange only; it cannot award learned-inference acceptance.
No vendor dependencies, model loading, network access or remote execution.
"""
import hashlib
import json
import re
from .motion_npz import normalize_npz

MODEL = 'nvidia/Kimodo-SOMA-RP-v1.2'
CHECKPOINT_REVISION = 'e9312641d25d2458a0441475b10adb09eb8b32d1'
CHECKPOINT_SHA256 = 'fdcef624140a12c0a4840192ce0b75cafb4e73228a893da3864b4a990d3e919e'
MODEL_URL = 'https://huggingface.co/nvidia/Kimodo-SOMA-RP-v1.2/commit/' + CHECKPOINT_REVISION
CHECKPOINT_METADATA_URL = 'https://huggingface.co/nvidia/Kimodo-SOMA-RP-v1.2/blob/main/model.safetensors'
CODE_URL = 'https://github.com/nv-tlabs/kimodo'
LICENSE_URL = 'https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license/'
OUTPUT_FORMAT_URL = CODE_URL + '/blob/main/docs/source/user_guide/output_formats.md'
CLI_URL = CODE_URL + '/blob/main/docs/source/user_guide/cli.md'
HEX = re.compile(r'[0-9a-f]+\Z')
FIELDS = {'version','model','checkpointRevision','checkpointSha256','sourceRevision','runtimeLockSha256','inputRightsConfirmed','licenseReviewed','prompt','seed','diffusionSteps','frames','artifactSha256','skeletonSha256'}

def _digest(v,n):
    return isinstance(v,str) and len(v)==n and HEX.fullmatch(v) is not None

def _canonical_sha(value):
    return hashlib.sha256(json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=True,allow_nan=False).encode()).hexdigest()

def verify_external_run(path,manifest,claim,cancelled=lambda:False):
    if not isinstance(claim,dict) or set(claim)!=FIELDS or type(claim['version'])!=int or claim['version']!=1:
        raise ValueError('Expected complete versioned operator claim')
    if claim['model']!=MODEL or claim['checkpointRevision']!=CHECKPOINT_REVISION or claim['checkpointSha256']!=CHECKPOINT_SHA256:
        raise ValueError('External result must name the pinned Kimodo candidate checkpoint')
    if not _digest(claim['sourceRevision'],40) or not _digest(claim['runtimeLockSha256'],64) or not _digest(claim['artifactSha256'],64) or not _digest(claim['skeletonSha256'],64):
        raise ValueError('Require exact source/runtime/artifact/skeleton digests')
    if claim['inputRightsConfirmed'] is not True or claim['licenseReviewed'] is not True:
        raise ValueError('Operator must review licenses and confirm input rights')
    if not isinstance(claim['prompt'],str) or not claim['prompt'].strip() or len(claim['prompt'])>300 or any(ord(c)<32 for c in claim['prompt']):
        raise ValueError('Expected bounded human motion prompt')
    if (type(claim['seed'])!=int or not 0<=claim['seed']<=2147483647 or
        type(claim['diffusionSteps'])!=int or not 1<=claim['diffusionSteps']<=1000 or
        type(claim['frames'])!=int or not 2<=claim['frames']<=300):
        raise ValueError('Invalid seed, diffusion step or frame count')
    if not isinstance(manifest,dict) or manifest.get('fps')!=30 or not isinstance(manifest.get('rig'),dict) or not isinstance(manifest['rig'].get('bones'),list) or len(manifest['rig']['bones'])!=77:
        raise ValueError('Kimodo SOMA exported standard T-pose requires 77 explicitly ordered joints at 30 fps')
    if claim['skeletonSha256']!=_canonical_sha(manifest):
        raise ValueError('Skeleton manifest hash differs from operator claim')
    motion,proof=normalize_npz(path,manifest,cancelled)
    if proof['sha256']!=claim['artifactSha256'] or proof['frames']!=claim['frames']:
        raise ValueError('External artifact hash or frame count differs from operator claim')
    proof.update({'status':'external-claim-not-inference-verified','learnedInferenceVerified':False,
       'model':MODEL,'checkpointRevision':CHECKPOINT_REVISION,'checkpointMetadataSha256':CHECKPOINT_SHA256,
       'sourceRevisionClaimed':claim['sourceRevision'],'runtimeLockSha256Claimed':claim['runtimeLockSha256'],
       'skeletonSha256':claim['skeletonSha256'],'promptSha256':hashlib.sha256(claim['prompt'].encode()).hexdigest(),
       'seedClaimed':claim['seed'],'diffusionStepsClaimed':claim['diffusionSteps'],
       'motionSha256':_canonical_sha(motion),
       'limitations':'Claim integrity and numeric compatibility only. Source code, checkpoint bytes, runtime and generation not executed or authenticated by this adapter.'})
    return motion,proof
