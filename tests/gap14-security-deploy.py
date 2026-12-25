"""Black-box abuse tests against a real local deployment: server.py + TLS proxy.py subprocesses, loopback.

Self-signed certificate from openssl; no model runs. Run: python3 tests/gap14-security-deploy.py -v
"""
import hashlib, http.client, json, os, pathlib, secrets, shutil, signal, socket, ssl, subprocess, sys, tempfile, time, unittest

REPO=pathlib.Path(__file__).resolve().parents[1]
REST={'position':[0,0,0],'quaternion':[0,0,0,1],'scale':[1,1,1]}
MOTION={'version':1,'rig':{'bones':[{'id':'hips','parentId':None,'restTransform':REST}]},'fps':30,'duration':1,
        'tracks':[{'objectId':'hips','keyframes':[{'time':0,'transform':REST},{'time':1,'transform':REST}]}]}

def free_port():
    with socket.socket() as s:s.bind(('127.0.0.1',0));return s.getsockname()[1]

class Deployment(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp=tempfile.TemporaryDirectory();t=pathlib.Path(cls.tmp.name);cls.root=t/'data'
        cls.cert,key=t/'cert.pem',t/'key.pem'
        subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost',
                        '-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cls.cert],check=True,capture_output=True)
        cls.token=secrets.token_urlsafe(32);cls.wport,cls.pport=free_port(),free_port()
        cls.worker=cls.start_worker()
        cls.proxy=subprocess.Popen([sys.executable,str(REPO/'ai-worker/proxy.py'),'--assets',str(REPO/'app/src/main/assets'),
            '--worker-port',str(cls.wport),'--port',str(cls.pport),'--cert',str(cls.cert),'--key',str(key)])
        cls.wait(cls.pport)

    @classmethod
    def start_worker(cls):
        p=subprocess.Popen([sys.executable,str(REPO/'ai-worker/server.py'),'--root',str(cls.root),'--port',str(cls.wport)],
                           env=dict(os.environ,SCULTA_AI_TOKEN=cls.token))
        cls.wait(cls.wport);return p

    @staticmethod
    def wait(port):
        for _ in range(200):
            try:socket.create_connection(('127.0.0.1',port),1).close();return
            except OSError:time.sleep(.1)
        raise RuntimeError('listener did not start')

    @classmethod
    def tearDownClass(cls):
        for p in (cls.proxy,cls.worker):p.kill();p.wait()
        cls.tmp.cleanup()

    def call(self,method,path,body=None,headers=None,token=True,timeout=30):
        c=http.client.HTTPSConnection('127.0.0.1',self.pport,timeout=timeout,context=ssl.create_default_context(cafile=str(self.cert)))
        h={'Authorization':'Bearer '+self.token} if token is True else ({'Authorization':'Bearer '+token} if token else {})
        try:
            c.request(method,path,body=body,headers=h|(headers or {}));r=c.getresponse();return r.status,dict(r.getheaders()),r.read()
        finally:c.close()

    def put(self,data,project='a',sha=None):
        sha=sha or hashlib.sha256(data).hexdigest()
        return self.call('PUT',f'/v1/files/{sha}?project={project}',data)[0],sha

    def job(self,files,provider='reference-motion-json',operation='motion',data=None,project='a',key=None,seed=1):
        request={'provider':provider,'operation':operation,'input':data or {},'files':files,'seed':seed,
                 'project':project,'idempotencyKey':key or secrets.token_hex(8),'consent':True}
        status,_,body=self.call('POST','/v1/jobs',json.dumps(request))
        return status,json.loads(body),request

    def finish(self,jid,project='a'):
        for _ in range(200):
            s=json.loads(self.call('GET',f'/v1/jobs/{jid}?project={project}')[2])
            if s['state'] not in ('queued','running'):return s
            time.sleep(.05)
        self.fail('job did not finish')

    def good_job(self):
        _,sha=self.put(json.dumps(MOTION).encode())
        status,s,request=self.job({'reference':sha})
        self.assertEqual(status,202,s)
        done=self.finish(s['id']);self.assertEqual(done['state'],'succeeded',done)
        return done,request

    def healthy(self):self.assertEqual(self.call('GET','/v1/health')[0],200)

    def test_authentication(self):
        for path in ('/v1/health','/ai-worker/v1/health','/v1/jobs?project=a'):
            self.assertEqual(self.call('GET',path,token=None)[0],401)
            self.assertEqual(self.call('GET',path,token='x'*43)[0],401)
        self.assertEqual(self.call('GET','/v1/health',headers={'Origin':'https://evil.example'})[0],403)
        self.healthy()

    def test_cross_project(self):
        done,_=self.good_job();jid=done['id'];name=done['manifest']['assets'][0]['name']
        sha=done['manifest']['assets'][0]['sha256']
        for method,path in (('GET',f'/v1/jobs/{jid}'),('GET',f'/v1/jobs/{jid}/files/{name}'),('POST',f'/v1/jobs/{jid}/cancel'),('POST',f'/v1/jobs/{jid}/resume')):
            self.assertIn(self.call(method,path+'?project=b')[0],(403,404),path)
        self.assertEqual(json.loads(self.call('GET','/v1/jobs?project=b')[2]),[])
        _,h,_=self.call('HEAD',f'/v1/files/{sha}?project=b');self.assertEqual(h['X-Received-Bytes'],'0')

    def test_path_traversal(self):
        for path in ('/../ai-worker/server.py','/%2e%2e/%2e%2e/ai-worker/server.py','/..%2f..%2fREADME.md','/.git/config',
                     '//etc/passwd','/ai-worker/../v1/health','/v1/jobs/..%2f..%2ftoken','/v1/jobs/../../token?project=a',
                     '/v1/health?project=a&project=b','/v1/jobs?project=../a'):
            status,_,body=self.call('GET',path)
            self.assertIn(status,(400,404),path);self.assertNotIn(b'root:',body)
        self.assertIn(self.put(b'x','..')[0],(400,404))

    def test_range_and_content_range_abuse(self):
        done,_=self.good_job();a=done['manifest']['assets'][0]
        url=f"/v1/jobs/{done['id']}/files/{a['name']}?project=a"
        for value in ('bytes=-5','bytes=5-1','bytes=99999999-','bytes=0-1,3-4','items=0-1','bytes='+'9'*5000+'-'):
            self.assertIn(self.call('GET',url,headers={'Range':value})[0],(400,416,431),value[:20])
        data=secrets.token_bytes(16);path=f'/v1/files/{hashlib.sha256(data).hexdigest()}?project=a'
        for value,want in (('bytes 0-99/100',400),('bytes 0-15/999999999999',400),('bytes 8-23/24',409),('bytes 15-0/16',400),('junk',400)):
            self.assertEqual(self.call('PUT',path,data,{'Content-Range':value})[0],want,value)
        self.healthy()

    def test_oversized_and_hash_mismatch(self):
        sha='0'*64
        for headers in ({'Content-Length':str(1024**2+1)},{'Content-Length':'-1'}):
            self.assertIn(self.call('PUT',f'/v1/files/{sha}?project=a',headers=headers)[0],(400,413))
        self.assertEqual(self.put(b'not that hash',sha=sha)[0],422)
        _,h,_=self.call('HEAD',f'/v1/files/{sha}?project=a');self.assertEqual(h['X-Received-Bytes'],'0')

    def test_malformed_json_glb_png(self):
        for body in (b'{',b'{"a":1,"a":2}',b'{"seed":NaN}',b'['*60000,b'\xff\xfe',b'null'):
            self.assertEqual(self.call('POST','/v1/jobs',body)[0],400,body[:12])
        junk={'glb':b'glTF\x02\x00\x00\x00\xff\xff\xff\xff','png':b'\x89PNG\r\n\x1a\n'+b'\x00'*40,
              'bomb':b'['*100000,'nan':b'{"version":1,"fps":NaN}'}
        for name,data in junk.items():
            _,sha=self.put(data)
            status,s,_=self.job({'reference':sha})
            self.assertEqual(status,202,s);self.assertEqual(self.finish(s['id'])['state'],'failed',name)
        _,sha=self.put(junk['png'])
        status,s,_=self.job({'front':sha},'local-visual-hull','reconstruct',{'views':[{'file':'front','yaw':0}]})
        if status==202:self.assertEqual(self.finish(s['id'])['state'],'failed')
        else:self.assertEqual(status,400,s)
        self.healthy()

    def test_idempotency_replay(self):
        done,request=self.good_job()
        status,_,body=self.call('POST','/v1/jobs',json.dumps(request))
        self.assertEqual((status,json.loads(body)['id']),(202,done['id']))
        self.assertEqual(self.call('POST','/v1/jobs',json.dumps(request|{'seed':2}))[0],409)

    def test_slow_clients_do_not_block_others(self):
        # Silent TCP peers (no TLS ClientHello) must not stall the accept loop.
        for port in (self.pport,self.wport):
            peers=[socket.create_connection(('127.0.0.1',port)) for _ in range(6)]
            try:
                start=time.monotonic()
                self.assertEqual(self.call('GET','/v1/health')[0],200)
                self.assertLess(time.monotonic()-start,4)
            finally:
                for p in peers:p.close()

    def test_full_connection_slots_reject_without_stalling(self):
        peers=[]
        try:
            for _ in range(20):peers.append(socket.create_connection(('127.0.0.1',self.pport)));time.sleep(.05)
            start=time.monotonic()
            # Either a TLS 503 or a dropped connection, depending on how far the handshake got.
            try:self.assertEqual(self.call('GET','/v1/health')[0],503)
            except (OSError,http.client.HTTPException):pass
            self.assertLess(time.monotonic()-start,4)
        finally:
            for p in peers:p.close()
        time.sleep(1);self.healthy()

    def test_symlinked_output_is_not_served(self):
        done,_=self.good_job();a=done['manifest']['assets'][0]
        path=self.root/'jobs'/done['id']/'out'/a['name'];secret=self.root.parent/'secret';shutil.copy(path,secret)
        path.unlink();path.symlink_to(secret)
        self.assertEqual(self.call('GET',f"/v1/jobs/{done['id']}/files/{a['name']}?project=a")[0],404)

    def test_restart_recovery(self):
        done,request=self.good_job();a=done['manifest']['assets'][0]
        broken,_=self.good_job()
        cls=type(self);cls.worker.send_signal(signal.SIGKILL);cls.worker.wait()
        (self.root/'jobs'/broken['id']/'out'/a['name']).write_text('tampered')
        cls.worker=self.start_worker()
        self.assertEqual(self.finish(done['id'])['state'],'succeeded')
        self.assertEqual(self.finish(broken['id'])['state'],'interrupted')
        status,_,body=self.call('GET',f"/v1/jobs/{done['id']}/files/{a['name']}?project=a")
        self.assertEqual((status,hashlib.sha256(body).hexdigest()),(200,a['sha256']))
        self.assertEqual(json.loads(self.call('POST','/v1/jobs',json.dumps(request))[2])['id'],done['id'])

if __name__=='__main__':unittest.main()
