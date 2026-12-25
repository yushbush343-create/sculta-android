"""Single-owner, authenticated Gap 14 worker. Providers are trusted local Python modules.
Run: SCULTA_AI_TOKEN=<random secret> python ai-worker/server.py --root /private/jobs
For remote clients use a configured TLS reverse proxy; never expose plaintext credentials.
"""
import argparse, contextlib, hashlib, hmac, importlib, json, math, os, pathlib, platform, queue, re, threading, time, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qs
from sandbox import Sandbox, SandboxError
MAX_FILE=64*1024*1024
MAX_JSON=1024*1024
MAX_DISK=1024*1024*1024
MAX_JOBS=256
MAX_PROJECT_JOBS=32
MAX_PROJECT_BYTES=256*1024*1024
MAX_TRANSFER=1024*1024
MAX_CONNECTIONS=12
MAX_PROJECT_FILES=128
MAX_PROJECTS=128
MAX_MANIFEST_JSON=32*1024
ID=re.compile(r'[A-Za-z0-9][A-Za-z0-9._-]{0,63}\Z')
SHA=re.compile(r'[0-9a-f]{64}\Z')
OPERATIONS={'text-to-3d','text-to-image','image-to-3d','multiview-to-3d','texture','motion','text-to-motion','critique','retopo'}
KINDS={'mesh','splat','image','motion','report'}

class ApiError(Exception):
    def __init__(self,status,message):self.status=status;super().__init__(message)
def require(ok,status,message):
    if not ok:raise ApiError(status,message)
def ident(v):return isinstance(v,str) and ID.fullmatch(v) is not None
def digest(v):return isinstance(v,str) and SHA.fullmatch(v) is not None
def canonical(v):
    return json.dumps(v,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False).encode()
def hash_file(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        while data:=f.read(1024*1024):h.update(data)
    return h.hexdigest()
def safe_file(path):
    return path.is_file() and not path.is_symlink() and path.stat().st_nlink==1
def text_field(x,limit):
    return isinstance(x,str) and 0<len(x)<=limit and all(ord(c)>=32 for c in x)
def safe_folder(path):
    return not path.is_symlink() and (not path.exists() or path.is_dir())
def private_directory(path):
    try:
        return safe_folder(path) and path.is_dir() and path.stat().st_uid==os.geteuid() and path.stat().st_mode&0o077==0
    except OSError:return False

def bounded_json(x,depth=0):
    if depth>32:return False
    if isinstance(x,dict):return all(isinstance(k,str) and k not in ('__proto__','constructor','prototype') and bounded_json(v,depth+1) for k,v in x.items())
    if isinstance(x,list):return all(bounded_json(v,depth+1) for v in x)
    return x is None or isinstance(x,(str,bool,int)) or isinstance(x,float) and math.isfinite(x)
def unique_dict(pairs):
    result={}
    for k,v in pairs:
        if k in result:raise ValueError('Duplicate JSON property.')
        result[k]=v
    return result
def atomic_json(path,obj):
    tmp=path.with_suffix('.tmp')
    if tmp.exists() or tmp.is_symlink():tmp.unlink()
    with tmp.open('xb') as f:
        f.write(canonical(obj));f.flush();os.fsync(f.fileno())
    os.replace(tmp,path)

def request_contract(x):
    require(isinstance(x,dict) and set(x)<= {'provider','operation','input','files','seed','project','idempotencyKey','consent'},400,'Invalid job request.')
    require(ident(x.get('provider')) and isinstance(x.get('operation'),str) and x['operation'] in OPERATIONS,400,'Invalid provider or operation.')
    require(isinstance(x.get('input'),dict) and bounded_json(x['input']) and len(canonical(x['input']))<=65536,400,'Invalid job input.')
    require(type(x.get('seed')) is int and 0<=x['seed']<=2147483647,400,'Invalid seed.')
    require(ident(x.get('project')) and ident(x.get('idempotencyKey')),400,'Invalid project or idempotency key.')
    require(x.get('consent') is True,400,'Allow remote processing before sending this job.')
    files=x.get('files',{})
    require(isinstance(files,dict) and len(files)<=64 and all(ident(k) and digest(v) for k,v in files.items()),400,'Invalid job files.')
    return {k:x[k] for k in ('provider','operation','input','seed','project','idempotencyKey','consent')}|{'files':files}

class QuietProviderIO:
    """Discard provider diagnostic chatter without accumulating unbounded buffers."""
    def write(self,data):return len(data)
    def flush(self):pass
# Imports/availability checks may print dependency internals. Never publish raw
# exceptions or tracebacks; stdout/stderr redirection is process-global, so serialize
# the availability checks and keep provider run out of this short critical section.
PROBE_LOCK=threading.RLock()
def quiet_probe(fn):
    with PROBE_LOCK,contextlib.redirect_stdout(QuietProviderIO()),contextlib.redirect_stderr(QuietProviderIO()):
        return fn()

KNOWN_PROVIDERS={'local-calibrated-stereo','local-visual-hull','reference-motion-json','shap-e','triposr','sdxl-material','sprong-motion'}
LEARNED_PROVIDERS={'shap-e','triposr','sdxl-material','sprong-motion'}
def discover():
    providers=[];unavailable=[]
    for path in sorted((pathlib.Path(__file__).parent/'providers').glob('*.py')):
        if path.name.startswith('_') or not ident(path.stem):continue
        # Installed provider modules are trusted code, but optional dependency
        # failures must not prevent unrelated local providers from loading.
        try:
            m=quiet_probe(lambda:importlib.import_module('providers.'+path.stem))
            entries=getattr(m,'PROVIDERS',None)
            if not isinstance(entries,(list,tuple)) or not entries or len(entries)>32:raise ValueError('Invalid provider list')
            providers.extend(entries)
        except (Exception,SystemExit):
            unavailable.append({'module':path.stem,'reason':'Provider import or registration failed.'})
    return providers,unavailable

class Worker:
    def __init__(self,root,token,providers=None):
        require(isinstance(token,str) and len(token)>=32,400,'Set a worker token of at least 32 characters.')
        self.root=pathlib.Path(root).resolve();self.root.mkdir(mode=0o700,parents=True,exist_ok=True)
        require(private_directory(self.root),400,'Worker data root must be private and owned by the service user (0700).')
        self.files=self.root/'files';self.jobs=self.root/'jobs'
        for folder in (self.files,self.jobs):
            require(safe_folder(folder),400,'Worker storage directory is unsafe.');folder.mkdir(mode=0o700,exist_ok=True)
            require(private_directory(folder),400,'Worker storage must be private and owned by the service user (0700).')
        self.token=token;self.lock=threading.RLock();self.stopping=False;self.states={};self.running=None;self.cancelled=set()
        self.providers={};self.unavailable_modules=[];self.sandbox=Sandbox(self.root)
        entries,self.unavailable_modules=discover() if providers is None else (providers,[])
        for p in entries:
            try:
                require(ident(p.id) and p.id not in self.providers and isinstance(p.operations,(list,tuple)) and 0<len(p.operations)<=len(OPERATIONS) and all(o in OPERATIONS for o in p.operations) and text_field(p.model,200) and text_field(p.revision,100) and text_field(p.license,300),400,'Invalid or duplicate provider.')
                self.providers[p.id]=p
            except Exception:
                self.unavailable_modules.append({'module':'registry','reason':'Invalid or duplicate provider registration.'})
        self.ignored_job_records=0
        # A malformed or truncated durable record cannot deny service to all
        # other jobs; leave corrupt records on disk for operator investigation.
        for state in self.jobs.glob('*/state.json'):
            try:
                jid=state.parent.name
                require(ident(jid) and safe_folder(state.parent) and safe_file(state) and state.stat().st_size<=MAX_JSON,400,'Unsafe job state.')
                require(len(self.states)<MAX_JOBS,400,'Retained job limit.')
                record=json.loads(state.read_text(),object_pairs_hook=unique_dict,parse_constant=lambda _: (_ for _ in ()).throw(ValueError('Nonfinite JSON')))
                require(isinstance(record,dict) and set(record)=={'request','status'},400,'Invalid job state.')
                request=request_contract(record['request']);status=record['status']
                require(request==record['request'] and isinstance(status,dict) and bounded_json(status) and status.get('id')==jid and status.get('state') in ('queued','running','interrupted','cancelled','failed','succeeded'),400,'Invalid job state.')
                if status['state']=='succeeded' and not self.recover_manifest(state.parent,request,status.get('manifest')):
                    status.update(state='interrupted',message='Stored result failed integrity validation. Resume to rerun from saved request.',manifest=None)
                    atomic_json(state,record)
                if status['state'] in ('queued','running'):
                    status.update(state='interrupted',message='Worker restarted. Resume to rerun from the saved request.',manifest=None)
                    atomic_json(state,record)
                self.states[jid]=record
            except (ApiError,OSError,ValueError,TypeError,KeyError,RecursionError):
                self.ignored_job_records+=1
        self.pending=set();self.queue=queue.Queue(maxsize=MAX_JOBS+1); self.thread=threading.Thread(target=self.run,daemon=True);self.thread.start()
    @staticmethod
    def recover_manifest(folder,request,manifest):
        # A durable successful record is not authority to expose unvalidated
        # files or provenance after interrupted writes/restores.
        try:
            require(isinstance(manifest,dict) and bounded_json(manifest) and len(canonical(manifest))<=MAX_MANIFEST_JSON,422,'Invalid stored manifest.')
            require(manifest.get('version')==1,422,'Invalid stored manifest.')
            provenance=manifest.get('provenance')
            require(isinstance(provenance,dict) and provenance.get('provider')==request['provider'] and type(provenance.get('seed')) is int and provenance['seed']==request['seed'],422,'Stored provenance mismatch.')
            prompt=request['input'].get('prompt')
            require(provenance.get('prompt')==(prompt[:2000] if isinstance(prompt,str) else None),422,'Stored prompt mismatch.')
            assets=manifest.get('assets')
            require(isinstance(assets,list) and 1<=len(assets)<=64,422,'Invalid stored assets.')
            out=folder/'out'
            require(safe_folder(out) and out.is_dir(),422,'Invalid stored output.')
            names=set();total=0
            for a in assets:
                require(isinstance(a,dict) and ident(a.get('name')) and a['name'] not in names and digest(a.get('sha256')) and type(a.get('bytes')) is int and 0<a['bytes']<=MAX_FILE and a.get('kind') in KINDS and text_field(a.get('mime'),100),422,'Invalid stored asset.')
                names.add(a['name']);total+=a['bytes'];path=out/a['name']
                require(total<=128*1024*1024 and safe_file(path) and path.stat().st_size==a['bytes'] and hmac.compare_digest(hash_file(path),a['sha256']),422,'Stored output integrity failed.')
            require({q.name for q in out.iterdir()}==names,422,'Unexpected stored output.')
            return True
        except (ApiError,OSError,ValueError,TypeError,KeyError,RecursionError):return False
    def available(self,p):
        try:
            if p.id in LEARNED_PROVIDERS:
                ready,reason=self.sandbox.probe()
                if not ready:return False,reason
                reply=self.sandbox.invoke(p.id,'probe',{},timeout=60)
                state=(reply.get('available'),reply.get('reason'))
            else:state=quiet_probe(p.available)
            if not isinstance(state,(tuple,list)) or len(state)!=2 or type(state[0]) is not bool or not isinstance(state[1],str):
                return False,'Invalid provider availability result.'
            available,reason=state
            # Only our built-in, reviewed adapters have user-facing literal
            # availability reasons. Other modules cannot disclose custom probes.
            if p.id not in KNOWN_PROVIDERS or len(reason)>500 or not all(ord(c)>=32 for c in reason) or self.token in reason:
                reason='Provider preflight ready.' if available else 'Provider preflight failed.'
            return available,reason
        except (Exception,SystemExit):return False,'Provider availability check failed.'
    def health(self):
        providers=[]
        for p in self.providers.values():
            available,reason=self.available(p)
            requirements=str(getattr(p,'hardware','CPU; custom provider')) if p.id in KNOWN_PROVIDERS else 'Custom provider; requirements unqualified.'
            providers.append(dict(id=p.id,operations=list(p.operations),license=str(p.license),model=str(p.model),revision=str(p.revision),
                                  available=available,reason=reason,hardware=requirements,declaredRequirements=requirements,
                                  preflightOnly=True,inferenceVerified=False,learned=p.id in LEARNED_PROVIDERS,
                                  executionBoundary='linux-namespace-required' if p.id in LEARNED_PROVIDERS else 'trusted-local-provider'))
        return dict(version=1,providers=providers,unavailableModules=self.unavailable_modules,ignoredJobRecords=self.ignored_job_records,
                    host={'architecture':platform.machine(),'logicalCpuCount':os.cpu_count(),'pythonVersion':platform.python_version()},
                    readiness='Availability is current local preflight, not model inference or production verification.')
    def size(self):
        return self.folder_size(self.root)
    @staticmethod
    def folder_size(root):
        return sum(p.stat().st_size for p in root.rglob('*') if safe_file(p))
    def check_project_budget(self,project):
        projects={r['request']['project'] for r in self.states.values()}|{folder.name for folder in self.files.iterdir() if ident(folder.name)}
        require(project in projects or len(projects)<MAX_PROJECTS,429,'Worker project count limit.')
    def project_size(self,project):
        folder=self.files/project
        require(safe_folder(folder),400,'Unsafe project storage.')
        return self.folder_size(folder)+sum(self.folder_size(self.jobs/jid) for jid,r in self.states.items() if r['request']['project']==project)
    def enqueue(self,jid):
        if jid not in self.pending:self.pending.add(jid);self.queue.put_nowait(jid)
    def file_ready(self,project,sha):
        folder=self.files/project
        file=folder/sha
        try:return safe_folder(folder) and safe_file(file) and file.stat().st_size<=MAX_FILE and hmac.compare_digest(hash_file(file),sha)
        except OSError:return False
    def save(self,jid):
        atomic_json(self.jobs/jid/'state.json',self.states[jid])
    def status(self,jid,project):
        require(ident(jid) and ident(project),404,'Job not found.')
        with self.lock:
            r=self.states.get(jid)
            require(r is not None and r['request']['project']==project,404,'Job not found.')
            return dict(r['status'])
    def list(self,project):
        require(ident(project),400,'Project required.')
        with self.lock:return [dict(r['status']) for r in self.states.values() if r['request']['project']==project]
    def submit(self,x):
        request=request_contract(x)
        with self.lock:
            for r in self.states.values():
                old=r['request']
                if (old['project'],old['idempotencyKey'])==(request['project'],request['idempotencyKey']):
                    require(canonical(old)==canonical(request),409,'Idempotency key already belongs to a different request.')
                    return dict(r['status'])
            self.check_project_budget(request['project'])
            require(not self.stopping and len(self.states)<MAX_JOBS and self.size()<MAX_DISK,429,'Worker job or storage limit reached.')
            require(sum(r['request']['project']==request['project'] for r in self.states.values())<MAX_PROJECT_JOBS and self.project_size(request['project'])<MAX_PROJECT_BYTES,429,'Project job or storage limit reached.')
            p=self.providers.get(request['provider'])
            require(p is not None and request['operation'] in p.operations,422,'Unknown provider or unsupported operation.')
            yes,reason=self.available(p);require(yes,422,str(reason)[:300])
            require(all(self.file_ready(request['project'],v) for v in set(request['files'].values())),422,'Missing or corrupted uploaded files.')
            jid=uuid.uuid4().hex;(self.jobs/jid).mkdir(mode=0o700)
            status=dict(id=jid,state='queued',progress=0,message='Queued',error=None,manifest=None)
            self.states[jid]=dict(request=request,status=status);self.save(jid);self.enqueue(jid)
            return dict(status)
    def cancel(self,jid,project):
        with self.lock:
            s=self.status(jid,project)
            if s['state']=='queued':
                self.states[jid]['status'].update(state='cancelled',message='Cancelled')
                self.save(jid)
            elif s['state']=='running':
                self.cancelled.add(jid)
                self.states[jid]['status'].update(message='Cancellation requested')
                self.save(jid)
            return self.status(jid,project)
    def resume(self,jid,project):
        with self.lock:
            s=self.status(jid,project)
            if s['state'] in ('queued','running','succeeded'):return s
            require(not self.stopping and self.size()<MAX_DISK,429,'Worker unavailable or storage limit reached.')
            request=self.states[jid]['request']
            require(all(self.file_ready(project,sha) for sha in set(request['files'].values())),422,'Missing or corrupted uploaded files.')
            self.cancelled.discard(jid)
            self.states[jid]['status'].update(state='queued',progress=0,message='Queued (restart from saved request)',error=None,manifest=None)
            self.save(jid);self.enqueue(jid);return self.status(jid,project)
    def run(self):
        import shutil
        while True:
            jid=self.queue.get()
            if jid is None:return
            with self.lock:
                self.pending.discard(jid)
                r=self.states[jid];s=r['status'];x=r['request']
                if self.stopping or s['state']!='queued':continue
                self.running=jid;s.update(state='running',message='Running');self.save(jid)
            out=self.jobs/jid/'out';start=time.monotonic()
            def cancelled():
                with self.lock:return self.stopping or jid in self.cancelled
            def progress(fraction,message):
                with self.lock:
                    if cancelled():return
                    f=float(fraction)
                    if math.isfinite(f):
                        s.update(progress=max(s['progress'],min(1.,max(0.,f))),message=str(message)[:300])
                        self.save(jid)
            try:
                if out.is_symlink():out.unlink()
                elif out.exists():shutil.rmtree(out)
                out.mkdir(mode=0o700)
                p=self.providers[x['provider']]
                yes,reason=self.available(p);require(yes,422,str(reason)[:300])
                require(all(self.file_ready(x['project'],v) for v in set(x['files'].values())),422,'Missing or corrupted uploaded files.')
                files={k:self.files/x['project']/v for k,v in x['files'].items()}
                if p.id in LEARNED_PROVIDERS:
                    progress(.01,'Executing isolated local provider')
                    result=self.sandbox.invoke(p.id,'run',{'operation':x['operation'],'input':x['input'],'seed':x['seed']},files,out,cancelled)
                else:result=p.run(x['operation'],x['input'],files,x['seed'],out,progress,cancelled)
                require(isinstance(result,dict) and set(result)<= {'assets','metrics','warnings','settings'} and isinstance(result.get('assets'),list) and 0<len(result['assets'])<=64,422,'Invalid provider result.')
                require(all(isinstance(result.get(k,{}),dict) and bounded_json(result.get(k,{})) for k in ('metrics','settings')),422,'Invalid provider metadata.')
                warnings=result.get('warnings',[])
                require(isinstance(warnings,list) and len(warnings)<=32 and all(isinstance(w,str) and len(w)<=2000 for w in warnings),422,'Invalid provider warnings.')
                assets=[];names=set();total=0
                for a in result['assets']:
                    require(isinstance(a,dict) and set(a)=={'name','kind','mime'} and ident(a.get('name')) and a['name'] not in names and a.get('kind') in KINDS and text_field(a.get('mime'),100) and re.fullmatch(r'[A-Za-z0-9.+_-]+/[A-Za-z0-9.+_-]+',a['mime']),422,'Invalid provider asset.')
                    names.add(a['name']);path=out/a['name']
                    require(safe_folder(out) and safe_file(path),422,'Provider asset missing or unsafe.')
                    size=path.stat().st_size;total+=size
                    require(0<size<=MAX_FILE and total<=128*1024*1024,422,'Asset size limit exceeded.')
                    assets.append(dict(name=a['name'],kind=a['kind'],mime=str(a.get('mime','application/octet-stream'))[:100],sha256=hash_file(path),bytes=size))
                require(safe_folder(out) and {p.name for p in out.iterdir()}==names,422,'Unlisted provider outputs are not allowed.')
                manifest=dict(version=1,assets=assets,metrics=result.get('metrics',{}),warnings=warnings,
                    provenance=dict(provider=p.id,model=p.model,revision=p.revision,license=p.license,seed=x['seed'],settings=result.get('settings',{}),
                    prompt=x['input'].get('prompt')[:2000] if isinstance(x['input'].get('prompt'),str) else None,createdAt=time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),hardware=str(getattr(p,'hardware',platform.machine())),seconds=time.monotonic()-start))
                require(bounded_json(manifest) and len(canonical(manifest))<=MAX_MANIFEST_JSON,422,'Manifest exceeds size limit.')
                with self.lock:
                    require(self.size()<=MAX_DISK and self.project_size(x['project'])<=MAX_PROJECT_BYTES,422,'Storage limit exceeded.')
                    if not cancelled():
                        s.update(state='succeeded',progress=1,message='Complete',manifest=manifest)
                        self.save(jid)
            except Exception as e:
                with self.lock:
                    if not cancelled():
                        if out.is_symlink():out.unlink()
                        elif out.exists():shutil.rmtree(out)
                        s.update(state='failed',message='Provider failed',manifest=None,error=str(e)[:500] if isinstance(e,ApiError) else 'Provider execution failed.')
            finally:
                with self.lock:
                    if self.stopping and s['state']!='succeeded':s.update(state='interrupted',message='Worker stopped. Resume to rerun from the saved request.',manifest=None)
                    elif jid in self.cancelled:s.update(state='cancelled',message='Cancelled',manifest=None)
                    self.cancelled.discard(jid);self.running=None;self.save(jid)
                    if s['state']!='succeeded':
                        if out.is_symlink():out.unlink()
                        elif out.exists():shutil.rmtree(out)
    def close(self):
        with self.lock:
            self.stopping=True
            for jid,r in self.states.items():
                if r['status']['state'] in ('queued','running'):
                    r['status'].update(state='interrupted',message='Worker stopped. Resume to rerun from the saved request.')
                    self.save(jid)
            self.queue.put(None)
        self.thread.join(timeout=10)
    def uploaded(self,sha,project):
        require(ident(project),400,'Project required.')
        require(digest(sha),404,'File not found.')
        with self.lock:
            folder=self.files/project;f=folder/sha;p=folder/(sha+'.part')
            require(safe_folder(folder) and all(not q.is_symlink() and (not q.exists() or safe_file(q)) for q in (f,p)),400,'Unsafe project file.')
            return (f.stat().st_size,True) if safe_file(f) else ((p.stat().st_size,False) if safe_file(p) else (0,False))
    def upload(self,sha,project,data,range_header):
        require(ident(project),400,'Project required.')
        require(digest(sha),404,'File not found.')
        match=re.fullmatch(r'bytes (\d+)-(\d+)/(\d+)',range_header or '')
        if range_header:
            require(match is not None,400,'Invalid Content-Range.')
            start,end,total=map(int,match.groups())
            require(end-start+1==len(data) and 0<=start<=end<total<=MAX_FILE,400,'Invalid upload range.')
        else:start=0;total=len(data)
        require(0<total<=MAX_FILE,413,'File size limit.')
        with self.lock:
            self.check_project_budget(project)
            have,done=self.uploaded(sha,project)
            if done:
                require(have==total,409,'Upload size mismatch.')
                return 201,have
            require(have==start,409,'Unexpected upload offset.')
            require(self.size()+len(data)<=MAX_DISK and self.project_size(project)+len(data)<=MAX_PROJECT_BYTES,413,'Worker or project storage limit.')
            folder=self.files/project;folder.mkdir(mode=0o700,exist_ok=True)
            part=folder/(sha+'.part')
            require(part.exists() or len(list(folder.iterdir()))<MAX_PROJECT_FILES,413,'Project file count limit.')
            require(len(data)<=MAX_TRANSFER,413,'Transfer chunk limit.')
            with os.fdopen(os.open(part,os.O_WRONLY|os.O_CREAT|os.O_APPEND|getattr(os,'O_NOFOLLOW',0),0o600),'ab') as f:f.write(data);f.flush();os.fsync(f.fileno())
            have+=len(data)
            if have==total:
                if hash_file(part)!=sha:
                    part.unlink();raise ApiError(422,'File hash mismatch.')
                os.replace(part,folder/sha);return 201,have
            return 202,have
    def download(self,jid,project,name):
        require(ident(name),404,'Asset not found.')
        with self.lock:
            s=self.status(jid,project)
            require(s['state']=='succeeded',409,'Job is not complete.')
            a=next((a for a in s['manifest']['assets'] if a['name']==name),None)
            require(a is not None,404,'Asset not found.')
            path=self.jobs/jid/'out'/name
            require(safe_folder(path.parent) and safe_folder(path.parent.parent) and safe_file(path) and path.stat().st_size==a['bytes'],404,'Asset missing.')
            require(path.stat().st_size<=MAX_FILE and hmac.compare_digest(hash_file(path),a['sha256']),409,'Asset integrity check failed.')
            return path,a

class Handler(BaseHTTPRequestHandler):
    protocol_version='HTTP/1.0'
    def log_message(self,*args):pass # Never log bearer headers or user prompts.
    def setup(self):
        super().setup();self.connection.settimeout(30)
    def do_GET(self):self.handle_api()
    def do_HEAD(self):self.handle_api()
    def do_POST(self):self.handle_api()
    def do_PUT(self):self.handle_api()
    def reply(self,code,data=b'',headers=None):
        self.send_response(code)
        self.send_header('Content-Type','application/json')
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Content-Length',str(len(data)))
        for k,v in (headers or {}).items():self.send_header(k,str(v))
        self.end_headers()
        if self.command!='HEAD' and data:self.wfile.write(data)
    def body(self,max_bytes):
        require(not self.headers.get('Transfer-Encoding'),400,'Chunked encoding unsupported.')
        lengths=self.headers.get_all('Content-Length',[])
        require(len(lengths)<=1,400,'Ambiguous body length.')
        n=int(lengths[0] if lengths else '0')
        require(0<=n<=max_bytes,413,'Request exceeds size limit.')
        data=self.rfile.read(n);require(len(data)==n,400,'Incomplete request.');return data
    def json(self):
        return json.loads(self.body(MAX_JSON),object_pairs_hook=unique_dict,parse_constant=lambda _: (_ for _ in ()).throw(ValueError('Nonfinite JSON')))
    def handle_api(self):
        try:
            w=self.server.worker
            provided=self.headers.get('Authorization','')
            require(hmac.compare_digest(provided.encode(),('Bearer '+w.token).encode()),401,'Authentication required.')
            require(len(self.path)<=512,400,'Request path exceeds limit.')
            u=urlsplit(self.path);path=u.path;params=parse_qs(u.query,max_num_fields=1,strict_parsing=True)
            require(not u.scheme and not u.netloc and not u.fragment and (not u.query or set(params)=={'project'}),400,'Invalid query.')
            project=params.get('project',[''])[0];method=self.command
            if method=='GET' and path=='/v1/health':return self.reply(200,canonical(w.health()))
            match=re.fullmatch(r'/v1/files/([a-f0-9]{64})',path)
            if match:
                sha=match[1]
                if method=='HEAD':
                    n,done=w.uploaded(sha,project);return self.reply(200,headers={'X-Received-Bytes':n,'X-Upload-Complete':str(done).lower()})
                if method=='PUT':
                    code,n=w.upload(sha,project,self.body(MAX_TRANSFER),self.headers.get('Content-Range'))
                    return self.reply(code,canonical({'received':n}))
            if path=='/v1/jobs':
                if method=='POST':return self.reply(202,canonical(w.submit(self.json())))
                if method=='GET':return self.reply(200,canonical(w.list(project)))
            match=re.fullmatch(r'/v1/jobs/([A-Za-z0-9._-]+)(?:/(cancel|resume|files/([A-Za-z0-9._-]+)))?',path)
            if match:
                jid,action,name=match.groups()
                if method=='GET' and not action:return self.reply(200,canonical(w.status(jid,project)))
                if method=='POST' and action in ('cancel','resume'):
                    self.body(MAX_JSON);return self.reply(200,canonical(getattr(w,action)(jid,project)))
                if method=='GET' and name:
                    file,a=w.download(jid,project,name);size=a['bytes'];start,end=0,size-1;code=200;headers={'Accept-Ranges':'bytes'}
                    range_h=self.headers.get('Range')
                    if range_h:
                        m=re.fullmatch(r'bytes=(\d+)-(\d*)',range_h)
                        require(m is not None,416,'Invalid range.')
                        start=int(m[1]);end=min(size-1,int(m[2])) if m[2] else size-1
                        require(0<=start<=end<size,416,'Invalid range.')
                        code=206;headers['Content-Range']=f'bytes {start}-{end}/{size}'
                    require(end-start+1<=MAX_TRANSFER,416,'Request a range of at most 1 MiB.')
                    with file.open('rb') as f:f.seek(start);data=f.read(end-start+1)
                    return self.reply(code,data,headers)
            raise ApiError(404,'Unknown route.')
        except ApiError as e:self.reply(e.status,canonical({'error':{'code':str(e.status),'message':str(e)}}))
        except (ValueError,TypeError,KeyError,OverflowError,RecursionError):self.reply(400,canonical({'error':{'code':'400','message':'Invalid request.'}}))
        except (BrokenPipeError,ConnectionResetError,TimeoutError):pass
        except Exception:self.reply(500,canonical({'error':{'code':'500','message':'Worker error.'}}))

class LimitedHttpServer(ThreadingHTTPServer):
    request_queue_size=MAX_CONNECTIONS
    def __init__(self,*args):
        self.slots=threading.BoundedSemaphore(MAX_CONNECTIONS);super().__init__(*args)
    def process_request(self,request,address):
        if not self.slots.acquire(blocking=False):
            try:request.settimeout(0);request.sendall(b'HTTP/1.0 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
            except OSError:pass
            self.shutdown_request(request);return
        try:super().process_request(request,address)
        except BaseException:self.slots.release();raise
    def process_request_thread(self,request,address):
        try:super().process_request_thread(request,address)
        finally:self.slots.release()

def make_server(worker,host='127.0.0.1',port=8765):
    # The underlying HTTP worker accepts bearer tokens; require the literal
    # loopback address and expose only the separately configured TLS proxy.
    require(host=='127.0.0.1',400,'Plaintext AI worker must bind to 127.0.0.1; use the TLS proxy for remote clients.')
    server=LimitedHttpServer((host,port),Handler);server.worker=worker;return server

if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--root',required=True);ap.add_argument('--host',default='127.0.0.1');ap.add_argument('--port',type=int,default=8765)
    args=ap.parse_args();w=Worker(args.root,os.environ.get('SCULTA_AI_TOKEN',''))
    server=make_server(w,args.host,args.port)
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:server.server_close();w.close()
