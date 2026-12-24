"""Local, read-only deployment smoke test; no installed model is loaded."""
import json, pathlib, secrets, tempfile, threading, urllib.request, urllib.error
from server import Worker, make_server, LEARNED_PROVIDERS

def inspect_worker(worker,token,host='127.0.0.1'):
    """Probe a private ephemeral HTTP listener. Never bind to a public interface."""
    if host!='127.0.0.1':raise ValueError('Smoke checks require loopback only.')
    server=make_server(worker,host,0)
    thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
    base='http://127.0.0.1:'+str(server.server_port)
    project='audit-'+secrets.token_hex(8)
    def request(path,authenticated):
        headers={'Authorization':'Bearer '+token} if authenticated else {}
        req=urllib.request.Request(base+path,headers=headers)
        # Disable proxy discovery: bearer credentials must remain loopback-only.
        opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with opener.open(req,timeout=180) as response:
                body=response.read(1024*1024+1)
                if len(body)>1024*1024:raise ValueError('Smoke response exceeds budget.')
                return response.status,json.loads(body)
        except urllib.error.HTTPError as exc:return exc.code,None
    try:
        deny,_=request('/v1/health',False)
        status,health=request('/v1/health',True)
        empty,jobs=request('/v1/jobs?project='+project,True)
        namespace=worker.sandbox.probe()[0]
        providers=[{'id':p['id'],'available':p['available'],'executionBoundary':p['executionBoundary']} for p in (health or {}).get('providers',[])]
        learned=[p for p in providers if p['id'] in LEARNED_PROVIDERS]
        registry_complete={p['id'] for p in learned}==LEARNED_PROVIDERS and len(learned)==len(LEARNED_PROVIDERS)
        no_fallback=registry_complete and all(p['executionBoundary']=='linux-namespace-required' and not p['available'] for p in learned)
        return {'authenticatedHealth':status==200,'unauthenticatedDenied':deny==401,'crossProjectEmpty':empty==200 and jobs==[],
                'namespacePreflight':namespace,'learnedRegistryComplete':registry_complete,'learnedFailsClosed':not namespace and no_fallback,'providers':providers,'inferenceVerified':False,
                'deploymentVerified':False,'scope':'ephemeral-loopback-control-plane-only; no model/job execution or production deployment'}
    finally:
        server.shutdown();server.server_close();thread.join()

if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='sculta-deployment-audit-') as root:
        token=secrets.token_hex(32);worker=Worker(root,token)
        try:
            report=inspect_worker(worker,token)
            print(json.dumps(report,indent=2))
        finally:worker.close()
    if not all(report[k] for k in ('authenticatedHealth','unauthenticatedDenied','crossProjectEmpty','learnedRegistryComplete')) or not (report['namespacePreflight'] or report['learnedFailsClosed']):raise SystemExit(1)
