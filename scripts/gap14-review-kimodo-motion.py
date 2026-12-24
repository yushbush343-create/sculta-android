#!/usr/bin/env python3
"""Offline checks of external Kimodo claim and bounded numeric motion artifact.

No model download, vendor execution, inference or approval of model use. The
proof is marked unverified learned origin even when metadata/digests match.
"""
import argparse
import json
import pathlib
import sys
ROOT=pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'ai-worker'))
from providers.motion_kimodo import verify_external_run,MODEL,MODEL_URL,CHECKPOINT_REVISION,CHECKPOINT_SHA256,CHECKPOINT_METADATA_URL,CODE_URL,LICENSE_URL,OUTPUT_FORMAT_URL,CLI_URL
from providers.motion_reference import _strict_object,_reject_constant,LIMIT

def read_json(path):
    if path.is_symlink():raise ValueError('Use a materialized local JSON file.')
    with path.open('rb') as f:raw=f.read(LIMIT+1)
    if len(raw)>LIMIT:raise ValueError('JSON exceeds 8 MiB')
    return json.loads(raw,object_pairs_hook=_strict_object,parse_constant=_reject_constant)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--candidate',action='store_true',help='print public candidate metadata, no model access')
    p.add_argument('motion',nargs='?',type=pathlib.Path)
    p.add_argument('skeleton',nargs='?',type=pathlib.Path)
    p.add_argument('claim',nargs='?',type=pathlib.Path)
    p.add_argument('output',nargs='?',type=pathlib.Path)
    a=p.parse_args()
    if a.candidate:
        print(json.dumps({'model':MODEL,'modelUrl':MODEL_URL,'checkpointRevision':CHECKPOINT_REVISION,'checkpointSha256':CHECKPOINT_SHA256,'checkpointMetadataUrl':CHECKPOINT_METADATA_URL,'source':CODE_URL,'license':LICENSE_URL,'outputFormat':OUTPUT_FORMAT_URL,'operatorCLI':CLI_URL,'state':'research-only; no inference executed','requirements':'approved isolated GPU runtime, all source, weights and dependency licenses/revisions reviewed, exact operator provenance'},indent=2));return
    if not all((a.motion,a.skeleton,a.claim,a.output)):p.error('motion, skeleton, claim and output files required')
    motion,proof=verify_external_run(a.motion,read_json(a.skeleton),read_json(a.claim))
    proof_path=a.output.with_suffix(a.output.suffix+'.proof.json')
    if a.output.exists() or proof_path.exists():raise ValueError('Output already exists')
    with a.output.open('x',encoding='utf-8') as f:json.dump(motion,f,separators=(',',':'),sort_keys=True,allow_nan=False)
    with proof_path.open('x',encoding='utf-8') as f:json.dump(proof,f,indent=2,allow_nan=False)
    print(json.dumps(proof,indent=2))
if __name__=='__main__':main()
