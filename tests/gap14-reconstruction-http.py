"""Run eight original calibrated benchmark fixtures via actual authenticated HTTP.

Usage: python tests/gap14-reconstruction-http.py [output_directory].
No model or unlicensed dataset required. The mesh outputs and mask images are
reproducible and optional; the JSON evidence measures visual-hull limits.
"""
import hashlib
import io
import json
from pathlib import Path
import sys
import tempfile
import threading
import time
import urllib.request
import urllib.error

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ai-worker"))
from providers import reconstruction_visual_hull as rvh
from server import Worker, make_server

def fixtures(n=32):
    x,y,z=(np.indices((n,n,n))+.5)/n*2-1
    return {
        "sphere": x*x+y*y+z*z < .65**2,
        "arch": ((x*x+(y+.05)**2<.8**2)&(x*x+(y+.05)**2>.4**2)&(y>-.12)&(abs(z)<.35)) | ((abs(abs(x)-.6)<.17)&(y<.05)&(y>-.8)&(abs(z)<.35)),
        "stepped": ((abs(x)<.72)&(abs(z)<.5)&(y<.02)&(y>-.8)) | ((abs(x+.24)<.42)&(abs(z-.1)<.32)&(y>=.02)&(y<.65)),
        "vase": ((x*x+z*z < (.28+.32*np.cos(2.4*(y+.2)))**2)&(abs(y)<.78)),
    }

def masks(voxels):
    n=voxels.shape[0]
    coords=np.argwhere(voxels).T
    result={}
    for d in rvh.DIRECTIONS:
        row,col=rvh._get_pixel(coords,d,n)
        image=np.zeros((n,n,4),dtype=np.uint8)
        image[row,col,0]=(70+row*5).astype(np.uint8)
        image[row,col,1]=(80+col*4).astype(np.uint8)
        image[row,col,2]=180
        image[row,col,3]=255
        b=io.BytesIO(); Image.fromarray(image).save(b,format='PNG')
        result[d]=b.getvalue()
    return result

def run(output):
    output.mkdir(parents=True,exist_ok=True)
    token='fixture-token-'+'a'*32
    projects='reconstruction-qa'
    with tempfile.TemporaryDirectory() as temp:
        w=Worker(Path(temp), token, rvh.PROVIDERS)
        server=make_server(w,'127.0.0.1',0)
        thread=threading.Thread(target=server.serve_forever,daemon=True); thread.start()
        base=f'http://127.0.0.1:{server.server_port}'
        def call(method,path,data=None,auth=token,headers=None):
            if isinstance(data,dict): data=json.dumps(data).encode()
            req=urllib.request.Request(base+path,data=data,method=method,headers={'Authorization':'Bearer '+auth,**(headers or {})})
            with urllib.request.urlopen(req,timeout=30) as r:return r.status,r.read(),r.headers
        evidence=[]
        try:
            health=json.loads(call('GET','/v1/health')[1])
            assert health['providers'][0]['available']
            for name,truth in fixtures().items():
                refs=masks(truth); hashes={}
                for d,raw in refs.items():
                    (output/f'{name}-{d}.png').write_bytes(raw)
                    h=hashlib.sha256(raw).hexdigest()
                    code,*_=call('PUT',f'/v1/files/{h}?project={projects}',raw)
                    assert code in (200,201),code
                    hashes[d]=h
                for mode,directions in [('single',['front']),('multi',list(rvh.DIRECTIONS))]:
                    request={'provider':'local-visual-hull','operation':'image-to-3d' if mode=='single' else 'multiview-to-3d',
                             'files':{d:hashes[d] for d in directions},'seed':23,'project':projects,
                             'idempotencyKey':f'{name}-{mode}','consent':True,
                             'input':{'views':[{'file':d,'direction':d} for d in directions],
                                      'bounds':[2,2,2],'resolution':32}}
                    start=time.monotonic()
                    code,raw,_=call('POST','/v1/jobs',request);assert code==202
                    jid=json.loads(raw)['id']
                    for _ in range(600):
                        status=json.loads(call('GET',f'/v1/jobs/{jid}?project={projects}')[1])
                        if status['state'] not in ('queued','running'): break
                        time.sleep(.05)
                    assert status['state']=='succeeded',status
                    seconds=time.monotonic()-start
                    manifest=status['manifest']; asset=manifest['assets'][0]
                    parts=[]
                    for offset in range(0,asset["bytes"],1024*1024):
                        end=min(asset["bytes"],offset+1024*1024)-1
                        c,part,_=call('GET',f'/v1/jobs/{jid}/files/{asset["name"]}?project={projects}',headers={'Range':f'bytes={offset}-{end}'})
                        assert c==206 and len(part)==end-offset+1
                        parts.append(part)
                    raw=b''.join(parts)
                    assert len(raw)==asset['bytes'] and hashlib.sha256(raw).hexdigest()==asset['sha256']
                    mesh=json.loads(raw)
                    conf_asset=next(a for a in manifest['assets'] if a['name']=='confidence.json')
                    _,conf_raw,_=call('GET',f'/v1/jobs/{jid}/files/confidence.json?project={projects}')
                    assert hashlib.sha256(conf_raw).hexdigest()==conf_asset['sha256']
                    conf=json.loads(conf_raw);assert len(conf["observedVertexFraction"])==len(mesh["positions"])//3
                    (output/f'{name}-{mode}.confidence.json').write_bytes(conf_raw)
                    (output/f'{name}-{mode}.mesh.json').write_bytes(raw)
                    assert len(mesh['indices'])>0 and len(mesh['colors'])==len(mesh['positions'])
                    metrics=manifest['metrics']
                    # Silhouette carving never removes a true voxel for these exactly
                    # calibrated binary fixtures; predicted occupied count includes all truth.
                    occupancy_iou=int(truth.sum())/metrics['occupiedVoxels']
                    assert 0<occupancy_iou<=1
                    assert all(v>.999 for v in metrics['silhouetteIoU'].values())
                    evidence.append({'fixture':name,'mode':mode,'views':directions,'truthVoxels':int(truth.sum()),'occupancyIoU':occupancy_iou,'secondsHTTP':seconds,
                                     'sha256':asset['sha256'],'bytes':len(raw),**metrics})
                assert evidence[-1]['occupancyIoU']>=evidence[-2]['occupancyIoU']
            assert len(evidence)==8
            (output/'evidence.json').write_text(json.dumps(evidence,indent=2))
            print(json.dumps(evidence,indent=2))
        finally:
            server.shutdown();server.server_close();thread.join();w.close()

if __name__=='__main__':
    if len(sys.argv)>1:run(Path(sys.argv[1]))
    else:
        with tempfile.TemporaryDirectory() as tmp:run(Path(tmp))
