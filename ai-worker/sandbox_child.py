"""Child side; private broker protocol. Invoked only within sandbox namespaces."""
import json, os, pathlib, resource, socket, sys
from importlib import import_module

def main():
    resource.setrlimit(resource.RLIMIT_CORE,(0,0))
    resource.setrlimit(resource.RLIMIT_CPU,(900,900))
    resource.setrlimit(resource.RLIMIT_FSIZE,(64*1024**2,64*1024**2))
    resource.setrlimit(resource.RLIMIT_NOFILE,(512,512))
    # A finite CPU address-space cap is separate from GPU VRAM and host/cgroup limits.
    resource.setrlimit(resource.RLIMIT_AS,(32*1024**3,32*1024**3))
    sys.path.insert(0,str(pathlib.Path(__file__).resolve().parent))
    from sandbox import ADAPTERS, Sandbox
    ident,mode=sys.argv[1:]
    if mode=='security-test':
        # No external traffic: newly created net namespace must not see host routes or interfaces.
        interfaces={n for _,n in socket.if_nameindex()}
        routes=pathlib.Path('/proc/net/route').read_text().splitlines()
        req=json.loads(pathlib.Path('/control/request.json').read_text())
        host=req.get('hostNamespaces',[])
        isolated=len(host)==4 and all(a!=b for a,b in zip(host,Sandbox.namespace_signature()))
        result={'networkBlocked':interfaces<= {'lo'} and len(routes)<=1,'namespacesIsolated':isolated}
    else:
        p=next(p for p in import_module('providers.'+ADAPTERS[ident]).PROVIDERS if p.id==ident)
        if mode=='probe':
            available,reason=p.available();result={'available':available,'reason':reason}
        elif mode=='run':
            req=json.loads(pathlib.Path('/control/request.json').read_text());result=p.run(req['operation'],req['input'],
                {k:pathlib.Path(v) for k,v in req['files'].items()},req['seed'],pathlib.Path('/output'),lambda *_:None,lambda:False)
        else:raise ValueError('Invalid mode')
    data=json.dumps(result,allow_nan=False).encode()
    if len(data)>32768:raise ValueError('Oversize response')
    pathlib.Path('/control/result.json').write_bytes(data)

if __name__=='__main__':main()
