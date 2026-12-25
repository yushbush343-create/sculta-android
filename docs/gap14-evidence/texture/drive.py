import os,sys,json,time,secrets,subprocess,threading,urllib.request,hashlib,pathlib
S=pathlib.Path('/path/to/scratch'); wt=pathlib.Path('/path/to/checkout')
root=S/'data';root.mkdir(mode=0o700,exist_ok=True)
token=secrets.token_urlsafe(32)
env=dict(os.environ,SCULTA_AI_TOKEN=token,SCULTA_SDXL_LICENSE_ACCEPTED='1',SCULTA_SDXL_SNAPSHOT=str(S/'dl/snapshot'),SCULTA_AI_ALLOW_CPU='1')
srv=subprocess.Popen([str(S/'venv/bin/python'),str(wt/'ai-worker/server.py'),'--root',str(root),'--port','8791'],env=env,cwd=str(wt),stdout=open(S/'server.log','w'),stderr=subprocess.STDOUT)
def call(method,path,body=None):
    r=urllib.request.Request('http://127.0.0.1:8791'+path,method=method,data=None if body is None else json.dumps(body).encode(),headers={'Authorization':'Bearer '+token,'Content-Type':'application/json'})
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(r,timeout=120) as x:return x.read()
low=[10**9]
def mem():
    while srv.poll() is None:
        a=int([l for l in open('/proc/meminfo') if l.startswith('MemAvailable')][0].split()[1]);low[0]=min(low[0],a);time.sleep(1)
try:
    for _ in range(60):
        try:h=json.loads(call('GET','/v1/health'));break
        except OSError:time.sleep(1)
    p=[p for p in h['providers'] if p['id']=='sdxl-material'][0];print('health',json.dumps(p),flush=True)
    (S/'out/health.json').write_text(json.dumps(p,indent=1))
    assert p['available']
    threading.Thread(target=mem,daemon=True).start()
    for name,prompt,seed in [a.split(':') for a in sys.argv[1:]]:
        low[0]=10**9;t=time.time()
        s=json.loads(call('POST','/v1/jobs',{'provider':'sdxl-material','operation':'texture','input':{'prompt':prompt,'size':512,'steps':25},'files':{},'seed':int(seed),'project':'texture-evidence','idempotencyKey':'tex-'+name+'-'+str(int(t)),'consent':True}))
        last=None
        while s['state'] in('queued','running'):
            time.sleep(3);s=json.loads(call('GET',f"/v1/jobs/{s['id']}?project=texture-evidence"))
            m=(s.get('message'),round(s.get('progress',0),2))
            if m!=last:print(name,round(time.time()-t),m,flush=True);last=m
        d=S/'out'/name;d.mkdir(exist_ok=True)
        (d/'status.json').write_text(json.dumps(s,indent=1))
        print(name,s['state'],s.get('error'),'seconds',round(time.time()-t),'minAvailGiB',round(low[0]/1048576,1),flush=True)
        if s['state']=='succeeded':
            b=call('GET',f"/v1/jobs/{s['id']}/files/basecolor.png?project=texture-evidence");(d/'basecolor.png').write_bytes(b)
            print(name,'sha256',hashlib.sha256(b).hexdigest(),len(b),flush=True)
        else:break
finally:srv.terminate();srv.wait(timeout=30)
