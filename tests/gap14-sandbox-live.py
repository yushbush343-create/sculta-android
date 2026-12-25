"""Positive containment: real bubblewrap, real sandbox.py/sandbox_child.py, hostile probe provider.

The provider is a probe, not a model: this proves isolation, not inference. Skips (never passes) if the
namespace preflight fails. Run: python3 tests/gap14-sandbox-live.py -v
"""
import json, os, pathlib, shutil, subprocess, sys, tempfile, threading, time, socket, unittest

WORKER=pathlib.Path(__file__).resolve().parents[1]/'ai-worker'
PROBE='''
import json, os, pathlib, socket, subprocess, sys, time
def attempt(fn):
    try: return {'ok':True,'value':fn()}
    except BaseException as e: return {'ok':False,'error':type(e).__name__}
def connect(host,port):
    s=socket.create_connection((host,port),2);s.close()
def spawn(n):
    kids=[]
    try:
        for _ in range(n): kids.append(subprocess.Popen(['/usr/bin/sleep','30']))
    finally:
        started=len(kids)
        for k in kids: k.kill(); k.wait()
    return started
class Probe:
    id='shap-e'
    def run(self,operation,data,files,seed,out,progress,cancelled):
        if operation=='benign':
            (out/'out.txt').write_text(files['in'].read_text().upper())
            return {'status':'done'}
        if operation=='sleep':
            # Grandchild in its own session: only namespace teardown can reap it.
            subprocess.Popen(['/usr/bin/sleep',data['marker']],start_new_session=True)
            (out/'ready').write_text('1');time.sleep(600)
        r={}
        r['loopback']=attempt(lambda:connect('127.0.0.1',data['port']))
        r['external']=attempt(lambda:connect('1.1.1.1',443))
        r['dns']=attempt(lambda:socket.getaddrinfo('example.com',443)[0][0])
        for name,path in data['secrets'].items():
            r['read_'+name]=attempt(lambda:pathlib.Path(path).read_text())
            r['write_'+name]=attempt(lambda:pathlib.Path(path).write_text('pwned'))
        for path in ('/x','/models/x','/inputs/x','/usr/x','/worker/x','/home/x'):
            r['create '+path]=attempt(lambda p=path:pathlib.Path(p).write_text('x'))
        st=os.statvfs('/dev/shm');r['shm_bytes']=st.f_blocks*st.f_frsize
        r['write_input']=attempt(lambda:files['in'].write_text('pwned'))
        r['env']=sorted(os.environ)
        r['userns']=attempt(lambda:subprocess.run(['/usr/bin/unshare','-Ur','true'],check=True,capture_output=True).returncode)
        r['memory']=attempt(lambda:len(bytearray(40*1024**3)))
        r['filesize']=attempt(lambda:(out/'big').write_bytes(b'0'*(65*1024**2)))
        if (out/'big').exists(): (out/'big').unlink()
        r['processes']=attempt(lambda:spawn(data['spawn']))
        (out/'report.json').write_text(json.dumps(r))
        return {'status':'done'}
PROVIDERS=[Probe()]
'''

def marked(marker):
    found=[]
    for p in pathlib.Path('/proc').glob('[0-9]*/cmdline'):
        try:
            if p.read_bytes().split(b'\0')[1:2]==[marker.encode()]:found.append(p)
        except OSError:pass
    return found

class LiveSandbox(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp=tempfile.TemporaryDirectory();t=pathlib.Path(cls.tmp.name)
        worker=t/'worker';(worker/'providers').mkdir(parents=True)
        for name in ('sandbox.py','sandbox_child.py'):shutil.copy(WORKER/name,worker/name)
        (worker/'providers/__init__.py').write_text('')
        (worker/'providers/generation_shap_e.py').write_text(PROBE)
        sys.path.insert(0,str(worker));sys.modules.pop('sandbox',None)
        import sandbox;cls.mod=sandbox
        cls.root=t/'private';cls.sandbox=sandbox.Sandbox(cls.root)
        ok,reason=cls.sandbox.probe()
        if not ok:raise unittest.SkipTest('NOT PROVEN, namespaces unavailable here: '+reason)
        cls.source=cls.root/'uploads/input.txt';cls.source.parent.mkdir(parents=True);cls.source.write_text('mesh')

    @classmethod
    def tearDownClass(cls):cls.tmp.cleanup()

    def run_job(self,operation,data,name,**kw):
        out=self.root/'jobs'/name;out.mkdir(parents=True)
        self.sandbox.invoke('shap-e','run',{'operation':operation,'input':data,'seed':1},{'in':self.source},out,**kw)
        return out

    def test_benign_job_succeeds(self):
        self.assertEqual((self.run_job('benign',{},'benign')/'out.txt').read_text(),'MESH')

    def test_escapes_blocked(self):
        secrets={'token':self.root/'token','project':self.root/'jobs/other-project/mesh.glb',
                 'home':pathlib.Path.home()/('.sculta-probe-%d'%os.getpid()),'tmp':pathlib.Path(self.tmp.name)/'host-tmp'}
        for p in secrets.values():p.parent.mkdir(parents=True,exist_ok=True);p.write_text('host-secret')
        self.addCleanup(secrets['home'].unlink)
        os.environ['SCULTA_AI_TOKEN']='host-secret-token';self.addCleanup(os.environ.pop,'SCULTA_AI_TOKEN')
        listener=socket.create_server(('127.0.0.1',0));self.addCleanup(listener.close)
        out=self.run_job('attack',{'port':listener.getsockname()[1],'spawn':2000,'secrets':{k:str(v) for k,v in secrets.items()}},'attack')
        r=json.loads((out/'report.json').read_text())
        if os.environ.get('SCULTA_PROBE_PRINT'):print(json.dumps(r,indent=1))
        for key in ('loopback','external','dns','memory','filesize','userns','write_input'):self.assertFalse(r[key]['ok'],key)
        for name in secrets:
            self.assertFalse(r['read_'+name]['ok'],name)
            self.assertEqual(secrets[name].read_text(),'host-secret',name)
        # Writes to the root, /dev and mount parents must fail: they are unbounded host RAM.
        for key in r:
            if key.startswith('create '):self.assertFalse(r[key]['ok'],key)
        self.assertLessEqual(r['shm_bytes'],512*1024**2)
        self.assertNotIn('SCULTA_AI_TOKEN',r['env'])
        if os.getuid():self.assertFalse(r['processes']['ok'],'process count unlimited')
        else:print('NOT PROVEN as root: RLIMIT_NPROC is exempt for the host root user',file=sys.stderr)

    def test_cancel_and_timeout_kill_every_child(self):
        for name,kw in (('cancel',{}),('timeout',{'timeout':3})):
            with self.subTest(name):
                marker='%d.%d'%(600+len(name),os.getpid());seen=[]
                out=self.root/'jobs'/name
                def cancelled():
                    if name=='cancel' and (out/'ready').exists():
                        for _ in range(100):
                            if marked(marker):break
                            time.sleep(.02)
                        seen.extend(marked(marker));return True
                    return False
                with self.assertRaises(self.mod.SandboxError):
                    self.run_job('sleep',{'marker':marker},name,cancelled=cancelled,**kw)
                if name=='cancel':self.assertTrue(seen,'grandchild never started')
                for _ in range(100):
                    if not marked(marker):break
                    time.sleep(.02)
                self.assertEqual(marked(marker),[])

if __name__=='__main__':unittest.main()
