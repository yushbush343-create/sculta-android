"""Offline operator diagnostic. No installs, downloads, model loads or network requests."""
import argparse, hashlib, importlib.metadata, json, os, pathlib
from providers import generation_shap_e, reconstruction_triposr, texture_sdxl
from sandbox import Sandbox, PATHS

PROVIDERS={'shap-e':generation_shap_e,'triposr':reconstruction_triposr,'sdxl-material':texture_sdxl}
MANIFEST=pathlib.Path(__file__).resolve().parents[1]/'docs/gap14-provenance.json'

def artifact_pins(module):
    if hasattr(module,'FILES'):return module.FILES
    return module.WEIGHTS|module.CONFIG

def audit_manifest(manifest=MANIFEST):
    registry={p['id']:p for p in json.loads(manifest.read_text())['providers']}
    errors=[]
    for ident,module in PROVIDERS.items():
        p=registry.get(ident,{})
        weights=p.get('modelWeights') or {}
        if weights.get('revision')!=module.REVISION:errors.append(ident+':revision')
        if weights.get('bundled') is not False:errors.append(ident+':bundled')
        adapter=module.PROVIDERS[0]
        if weights.get('license')!=adapter.license:errors.append(ident+':license')
        if weights.get('source')!='https://huggingface.co/'+adapter.model:errors.append(ident+':model-source')
        # The audited local manifest has not established training data rights.
        if weights.get('trainingDataRightsVerified') is not False:errors.append(ident+':training-data')
        rows=weights.get('files',[])+weights.get('configFiles',[])
        actual={r['path']:(r['bytes'],r.get('sha256',r.get('gitBlobSha1'))) for r in rows}
        if actual!=artifact_pins(module) or len(rows)!=len(actual):errors.append(ident+':pins')
        if hasattr(module,'DEPENDENCIES') and {d['name']:d['pin'] for d in p.get('dependencies',[])}!=module.DEPENDENCIES:errors.append(ident+':dependencies')
    return errors

def verify_snapshot(root,pins,*,exact_components=False):
    """Hash only the configured, ordinary local files. Does not execute or import weights."""
    root=pathlib.Path(root)
    if root.is_symlink() or not root.is_dir():return {name:'unsafe-or-missing' for name in pins}
    findings={}
    for name,(size,expected) in pins.items():
        file=root/name
        try:
            if any((root.joinpath(*pathlib.Path(name).parts[:i])).is_symlink() for i in range(1,len(pathlib.Path(name).parts)+1)) or not file.is_file() or file.stat().st_nlink!=1:
                findings[name]='unsafe-or-missing';continue
            if file.stat().st_size!=size:
                findings[name]='size-mismatch';continue
            h=hashlib.sha256() if len(expected)==64 else hashlib.sha1()
            if len(expected)==40:h.update(('blob '+str(size)+'\0').encode())
            with file.open('rb') as f:
                for block in iter(lambda:f.read(1024*1024),b''):h.update(block)
            findings[name]='verified' if h.hexdigest()==expected else 'sha256-mismatch' if len(expected)==64 else 'git-blob-sha1-mismatch'
        except OSError:findings[name]='unsafe-or-missing'
    if exact_components:
        for component in {pathlib.Path(name).parts[0] for name in pins if len(pathlib.Path(name).parts)>1}:
            folder=root/component
            try:
                if folder.is_symlink() or not folder.is_dir():continue
                for entry in folder.iterdir():
                    relative=entry.relative_to(root).as_posix()
                    if relative not in pins:findings[relative]='unverified-component-entry'
            except OSError:findings[component]='unsafe-or-missing'
    return findings

def local_report(check_weights=False):
    manifest_errors=audit_manifest()
    sandbox_ok,_=Sandbox().probe()
    manifest={p['id']:p for p in json.loads(MANIFEST.read_text())['providers']}
    reports=[]
    for name,module in PROVIDERS.items():
        dep={}
        for item in manifest[name].get('dependencies',[]):
            key=item['name']
            try:version=importlib.metadata.version('Pillow' if key=='PIL' else key)
            except importlib.metadata.PackageNotFoundError:version=None
            pin=item.get('pin')
            dep[key]={'version':version,'pin':pin,'status':'missing' if version is None else 'unqualified' if pin is None else 'match' if version.split('+')[0]==pin else 'mismatch'}
        # Last declared model path is snapshot; TripoSR separately requires reviewed code.
        configured=os.environ.get(PATHS[name][-1],'')
        pins=artifact_pins(module)
        report={'id':name,'revision':module.REVISION,'snapshotConfigured':bool(configured),'expectedBytes':sum(v[0] for v in pins.values()),'files':len(pins),'dependencies':dep,'namespacePreflight':sandbox_ok,'weights':'not-checked','inferenceVerified':False}
        blockers=[]
        if not sandbox_ok:blockers.append('namespace-not-available')
        if not configured:blockers.append('snapshot-not-configured')
        elif not pathlib.Path(configured).is_dir():blockers.append('snapshot-directory-missing')
        if any(item['status']=='missing' for item in dep.values()):blockers.append('dependency-missing')
        if any(item['status']=='mismatch' for item in dep.values()):blockers.append('dependency-version-mismatch')
        if any(item['status']=='unqualified' for item in dep.values()):blockers.append('dependency-version-unqualified')
        if name=='triposr' and not os.environ.get('SCULTA_TRIPOSR_CODE'):blockers.append('source-checkout-not-configured')
        if name=='sdxl-material' and os.environ.get('SCULTA_SDXL_LICENSE_ACCEPTED')!='1':blockers.append('operator-license-consent-missing')
        if check_weights and configured:
            report['weights']=verify_snapshot(pathlib.Path(configured),pins,exact_components=name in ('shap-e','sdxl-material'))
            if any(state!='verified' for state in report['weights'].values()):blockers.append('snapshot-integrity-failure')
        elif configured:blockers.append('snapshot-hashes-not-checked')
        report['blockers']=blockers
        # This diagnostic does not load torch or qualify GPU or driver support.
        report['gpuQualification']='not-checked'
        reports.append(report)
    return {'manifestConsistent':not manifest_errors,'manifestErrors':manifest_errors,'inferenceVerified':False,'providers':reports}

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--verify-configured-weights',action='store_true',help='Hash operator-configured local snapshots; may take several minutes.')
    args=parser.parse_args()
    report=local_report(args.verify_configured_weights)
    print(json.dumps(report,indent=2))
    raise SystemExit(0 if report['manifestConsistent'] else 1)
