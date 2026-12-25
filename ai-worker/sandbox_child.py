"""Child side; private broker protocol. Invoked only within sandbox namespaces."""
import json, os, pathlib, resource, socket, sys
from importlib import import_module

def validate_namespace_evidence(host,child,interfaces,ipv4_routes,ipv6_routes):
    isolated=(len(host)==4 and len(child)==4 and all(type(a) is int and type(b) is int and a!=b for a,b in zip(host,child)))
    # Linux loopback may have ::1 or rejection routes; none may use an external interface.
    no_ipv6_egress=all(route.split() and route.split()[-1]=='lo' for route in ipv6_routes)
    return {'networkBlocked':interfaces=={'lo'} and not ipv4_routes and no_ipv6_egress,'namespacesIsolated':isolated}

def main():
    resource.setrlimit(resource.RLIMIT_CORE,(0,0))
    # CPU seconds add up across threads; the broker sets the opt-in variable.
    seconds=14400 if os.environ.get('SCULTA_AI_ALLOW_CPU')=='1' else 900
    resource.setrlimit(resource.RLIMIT_CPU,(seconds,seconds))
    resource.setrlimit(resource.RLIMIT_FSIZE,(64*1024**2,64*1024**2))
    resource.setrlimit(resource.RLIMIT_NOFILE,(512,512))
    # Processes and threads. The kernel exempts the host root user, so run the worker as non-root.
    resource.setrlimit(resource.RLIMIT_NPROC,(512,512))
    # A finite CPU address-space cap is separate from GPU VRAM and host/cgroup limits.
    resource.setrlimit(resource.RLIMIT_AS,(32*1024**3,32*1024**3))
    sys.path.insert(0,str(pathlib.Path(__file__).resolve().parent))
    from sandbox import ADAPTERS, Sandbox
    ident,mode=sys.argv[1:]
    if mode=='security-test':
        # No external traffic: newly created net namespace must not see host routes or interfaces.
        interfaces={n for _,n in socket.if_nameindex()}
        ipv4_routes=pathlib.Path('/proc/net/route').read_text().splitlines()[1:]
        ipv6=pathlib.Path('/proc/net/ipv6_route')
        ipv6_routes=ipv6.read_text().splitlines() if ipv6.exists() else []
        req=json.loads(pathlib.Path('/control/request.json').read_text())
        host=req.get('hostNamespaces',[])
        result=validate_namespace_evidence(host,Sandbox.namespace_signature(),interfaces,ipv4_routes,ipv6_routes)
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
