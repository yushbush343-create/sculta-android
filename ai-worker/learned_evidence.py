"""Offline structural comparison of three operator-supplied learned job results.

No requests, model loading or claims of actual inference. A separate observed
execution on a qualified host, visual review and editor import are required.
"""
import argparse, hashlib, json, math, pathlib
from providers.generation_shap_e import REVISION
from server import unique_dict, canonical, safe_file, digest, ident, MAX_FILE, MAX_MANIFEST_JSON

def require(ok,message):
    if not ok:raise ValueError(message)

def read_json(path,budget):
    require(safe_file(path) and 0<path.stat().st_size<=budget,'Unsafe or oversized evidence file.')
    return json.loads(path.read_text(),object_pairs_hook=unique_dict,parse_constant=lambda _:(_ for _ in ()).throw(ValueError('Nonfinite number')))

def inspect(directory):
    folder=pathlib.Path(directory)
    require(folder.is_dir() and not folder.is_symlink(),'Invalid evidence directory.')
    status=read_json(folder/'status.json',MAX_MANIFEST_JSON+8192)
    require(isinstance(status,dict) and status.get('state')=='succeeded' and ident(status.get('id')),'Expected successful job status.')
    manifest=status.get('manifest')
    require(isinstance(manifest,dict) and manifest.get('version')==1,'Invalid job manifest.')
    origin=manifest.get('provenance')
    require(isinstance(origin,dict) and origin.get('provider')=='shap-e' and origin.get('model')=='openai/shap-e' and origin.get('revision')==REVISION and origin.get('license')=='MIT (model card)','Unexpected model provenance.')
    require(type(origin.get('seed')) is int and 0<=origin['seed']<=2147483647 and isinstance(origin.get('prompt'),str) and 0<len(origin['prompt'])<=2000,'Invalid seed or prompt.')
    settings=origin.get('settings')
    require(isinstance(settings,dict) and settings.get('weights')==REVISION and settings.get('device') in ('cuda','cpu') and settings.get('steps')==64 and settings.get('guidance')==15,'Unexpected inference settings.')
    size=settings.get('size')
    require(isinstance(size,list) and len(size)==3 and all(type(x) in (int,float) and .001<=x<=1000 for x in size),'Invalid target dimensions.')
    assets=manifest.get('assets')
    require(isinstance(assets,list) and len(assets)==1 and isinstance(assets[0],dict),'Expected one generated mesh.')
    asset=assets[0]
    require(ident(asset.get('name')) and asset.get('kind')=='mesh' and asset.get('mime')=='application/json' and digest(asset.get('sha256')) and type(asset.get('bytes')) is int and 0<asset['bytes']<=MAX_FILE,'Invalid mesh asset manifest.')
    path=folder/asset['name']
    require(safe_file(path) and path.stat().st_size==asset['bytes'],'Invalid evidence mesh size.')
    raw=path.read_bytes();require(hashlib.sha256(raw).hexdigest()==asset['sha256'],'Evidence checksum mismatch.')
    mesh=json.loads(raw,object_pairs_hook=unique_dict,parse_constant=lambda _:(_ for _ in ()).throw(ValueError('Nonfinite mesh value')))
    require(isinstance(mesh,dict) and mesh.get('version')==1 and isinstance(mesh.get('name'),str) and bool(mesh['name'].strip()) and len(mesh['name'])<=120,'Invalid generated mesh.')
    p=mesh.get('positions'); ix=mesh.get('indices'); colors=mesh.get('colors')
    require(isinstance(p,list) and 9<=len(p)<=1500000 and len(p)%3==0 and all(type(v) in (int,float) and math.isfinite(v) and abs(v)<=1e5 for v in p),'Invalid mesh positions.')
    n=len(p)//3
    require(isinstance(ix,list) and 3<=len(ix)<=3000000 and len(ix)%3==0 and all(type(v) is int and 0<=v<n for v in ix),'Invalid mesh indices.')
    seen=set();referenced=bytearray(n)
    # Match the editor's unordered-face and geometric cross-product checks.
    # The repaired Shap-E conversion also guarantees a compact surface, so
    # unreferenced outliers cannot contribute to acceptance bounds.
    for i in range(0,len(ix),3):
        a,b,c=ix[i:i+3];key=tuple(sorted((a,b,c)))
        require(a!=b and b!=c and a!=c and key not in seen,'Duplicate or degenerate mesh indices.')
        seen.add(key);referenced[a]=referenced[b]=referenced[c]=1
        x=[p[b*3+k]-p[a*3+k] for k in range(3)]
        y=[p[c*3+k]-p[a*3+k] for k in range(3)]
        area=math.hypot(x[1]*y[2]-x[2]*y[1],x[2]*y[0]-x[0]*y[2],x[0]*y[1]-x[1]*y[0])
        require(area>1e-14,'Zero-area generated triangle.')
    require(all(referenced),'Unreferenced learned vertex.')
    require(colors is None or isinstance(colors,list) and len(colors)==len(p) and all(type(v) in (int,float) and 0<=v<=1 for v in colors),'Invalid vertex colors.')
    uvs=mesh.get('uvs')
    require(uvs is None or isinstance(uvs,list) and len(uvs)==n*2 and all(type(v) in (int,float) and math.isfinite(v) and abs(v)<=1e5 for v in uvs),'Invalid UV coordinates.')
    mats=mesh.get('materials')
    if mats is not None:
        color=lambda v:type(v) in (int,float) and 0<=v<=1
        require(isinstance(mats,list) and 0<len(mats)<=8,'Invalid material list.')
        for material in mats:
            require(isinstance(material,dict) and isinstance(material.get('name'),str) and 0<len(material['name'])<=120 and
                isinstance(material.get('color'),list) and len(material['color'])==3 and all(color(v) for v in material['color']) and
                color(material.get('roughness',.8)) and color(material.get('metalness',0)),'Invalid generated material.')
    mi=mesh.get('materialIndices')
    slots=len(mats) if mats is not None else 1
    require(mi is None or isinstance(mi,list) and len(mi)==len(ix)//3 and all(type(v) is int and 0<=v<slots for v in mi),'Invalid face material index.')
    if slots>1:
        require(len(ix)<=300000 and n<=100000 and mi is not None and len(set(mi))==slots,'Multi-material mesh exceeds editor budget or has unused slots.')
    bounds=[max(p[k::3])-min(p[k::3]) for k in range(3)]
    require(all(abs(a-b)<=max(1e-5,b*1e-4) for a,b in zip(bounds,size)),'Mesh dimensions differ from requested size.')
    gh=hashlib.sha256(canonical({'positions':p,'indices':ix,'colors':colors})).hexdigest()
    return {'id':status['id'],'seed':origin['seed'],'prompt':origin['prompt'],'settings':settings,'vertices':n,'triangles':len(ix)//3,'bounds':bounds,'geometrySha256':gh,'assetSha256':asset['sha256']}

def compare(first,repeat,alternate):
    a,b,c=map(inspect,(first,repeat,alternate))
    require(len({a['id'],b['id'],c['id']})==3,'Expected three independent jobs.')
    require(a['seed']==b['seed'] and a['seed']!=c['seed'],'Expected same-seed repeat and different-seed alternate.')
    require(a['prompt']==b['prompt']==c['prompt'] and a['settings']==b['settings']==c['settings'],'Job prompt/settings differ.')
    return {'records':[a,b,c],'sameSeedGeometryExact':a['geometrySha256']==b['geometrySha256'],'differentSeedGeometryDistinct':a['geometrySha256']!=c['geometrySha256'],'structuralValidation':True,'inferenceVerified':False,'scope':'Offline operator-supplied evidence comparison only; execution, visual quality and actual editor import unverified.'}

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('first');parser.add_argument('repeat');parser.add_argument('alternate')
    args=parser.parse_args();report=compare(args.first,args.repeat,args.alternate)
    print(json.dumps(report,indent=2))
    if not report['sameSeedGeometryExact'] or not report['differentSeedGeometryDistinct']:raise SystemExit(1)
