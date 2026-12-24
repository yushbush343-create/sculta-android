#!/usr/bin/env python3
"""Offline verification/installation of an operator-supplied pinned Shap-E snapshot.

Never initiates network or installs packages. Only copies exact allowlisted files.
"""
import argparse,json,shutil,sys,tempfile
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"ai-worker"))
from providers import generation_shap_e as provider

def snapshot_source(source):
    if source.is_symlink():
        raise ValueError("Source snapshot must not be a symbolic link.")
    return source.resolve()

def install_snapshot(source,dest,*,accepted=False):
    if not accepted:
        raise ValueError("Explicit operator consent is required to copy the pinned model.")
    source=snapshot_source(source);dest=dest.absolute()
    if dest.exists() or dest.is_symlink():
        raise ValueError("Destination already exists; choose a new empty destination.")
    if not source.is_dir():
        raise ValueError("Source snapshot does not exist.")
    table={**provider.WEIGHTS,**provider.CONFIG}
    # Verify source before creating the destination. No source content is executed.
    provider._verify_snapshot(source,lambda:False,lambda p,m:None)
    if not dest.parent.is_dir():
        raise ValueError("Destination parent must already exist.")
    required=sum(size for size,digest in table.values())
    if shutil.disk_usage(dest.parent).free<required:
        raise ValueError("Insufficient free space for the pinned files.")
    temporary=Path(tempfile.mkdtemp(prefix=".shape-e-verified-",dir=dest.parent))
    try:
        for relative in table:
            item=temporary/relative
            item.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(source/relative,item)
        # Confirm copied bytes too; protects against mutable source between check/copy.
        provider._verify_snapshot(temporary,lambda:False,lambda p,m:None,exact=True)
        if dest.exists() or dest.is_symlink():
            raise ValueError("Destination appeared during copy; refusing replacement.")
        temporary.rename(dest)
    finally:
        if temporary.exists():shutil.rmtree(temporary)
    return dest

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source",type=Path,help="Operator-supplied local pinned snapshot directory")
    parser.add_argument("--install-to",type=Path,help="Copy only exact approved files to a fresh directory")
    parser.add_argument("--accept-model-license",action="store_true",help="Confirm owner reviewed model terms and authorizes copying")
    args=parser.parse_args()
    if args.install_to:
        verified=install_snapshot(args.source,args.install_to,accepted=args.accept_model_license)
    else:
        verified=snapshot_source(args.source)
        provider._verify_snapshot(verified,lambda:False,lambda _,m:print(m,file=sys.stderr))
    table={**provider.WEIGHTS,**provider.CONFIG}
    print(json.dumps({"verified":True,"provider":provider.ShapEProvider.id,"revision":provider.REVISION,"path":str(verified),"files":{k:{"size":size,"sha256":digest} for k,(size,digest) in table.items()},"inferenceRun":False}))
if __name__=="__main__":
    try:main()
    except (OSError,ValueError,RuntimeError) as error:
        print(str(error),file=sys.stderr);sys.exit(2)
