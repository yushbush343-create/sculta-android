#!/usr/bin/env python3
"""Convert an authorized external numeric NPZ into editable Sculta motion.

Requires NumPy in a separately managed local environment; does not download
models, execute vendor scripts, load pickle or contact remote services.
"""
import argparse
import json
import pathlib
import sys
ROOT=pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'ai-worker'))
from providers.motion_npz import normalize_npz
from providers.motion_reference import _strict_object, _reject_constant, LIMIT

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('motion',type=pathlib.Path,help='caller-owned numeric NPZ')
    p.add_argument('skeleton',type=pathlib.Path,help='explicit ordered skeleton manifest JSON (version 1)')
    p.add_argument('output',type=pathlib.Path,help='new canonical editable motion JSON')
    a=p.parse_args()
    if a.skeleton.stat().st_size>LIMIT:raise ValueError('Skeleton manifest too large')
    manifest=json.loads(a.skeleton.read_text(encoding='utf-8'),object_pairs_hook=_strict_object,parse_constant=_reject_constant)
    result,proof=normalize_npz(a.motion,manifest)
    proof_file=a.output.with_suffix(a.output.suffix+'.proof.json')
    if a.output.exists() or proof_file.exists():raise ValueError('Output already exists')
    with a.output.open('x',encoding='utf-8') as f:json.dump(result,f,separators=(',',':'),allow_nan=False)
    with proof_file.open('x',encoding='utf-8') as f:json.dump(proof,f,indent=2,allow_nan=False)
    print(json.dumps(proof))
if __name__=='__main__':main()
