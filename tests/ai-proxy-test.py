"""Actual HTTPS reverse proxy + authenticated worker, no public networking."""
import hashlib, http.client, json, pathlib, ssl, subprocess, sys, tempfile, threading, unittest
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'ai-worker'))
from proxy import make_proxy
from server import Worker,make_server
TOKEN='private-test-token-'*3
class Fixture:
    id='fixture';operations=['text-to-3d'];license='test';model='fixture';revision='1'
    def available(self):return True,''
    def run(self,op,input,files,seed,out,progress,cancelled):
        (out/'mesh.json').write_text(json.dumps({'seed':seed,'value':files['ref'].read_text()}))
        return {'assets':[{'name':'mesh.json','kind':'mesh','mime':'application/json'}]}

class ProxyTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();d=pathlib.Path(self.tmp.name)
        self.assets=d/'public';self.assets.mkdir();(self.assets/'index.html').write_text('<h1>Sculta</h1>')
        (d/'private.txt').write_text('must not be served');(self.assets/'alias.txt').symlink_to(d/'private.txt')
        cert=d/'cert.pem';key=d/'key.pem'
        subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1','-keyout',str(key),'-out',str(cert)],check=True,capture_output=True)
        self.ctx=ssl.create_default_context(cafile=str(cert))
        self.w=Worker(d/'jobs',TOKEN,[Fixture()]);self.worker=make_server(self.w,'127.0.0.1',0)
        self.wt=threading.Thread(target=self.worker.serve_forever,daemon=True);self.wt.start()
        self.proxy=make_proxy(self.assets,self.worker.server_port,'127.0.0.1',0,cert,key)
        self.pt=threading.Thread(target=self.proxy.serve_forever,daemon=True);self.pt.start()
    def tearDown(self):
        self.proxy.shutdown();self.proxy.server_close();self.pt.join()
        self.worker.shutdown();self.worker.server_close();self.wt.join();self.w.close();self.tmp.cleanup()
    def call(self,method,path,body=None,headers={}):
        c=http.client.HTTPSConnection('127.0.0.1',self.proxy.server_port,context=self.ctx,timeout=5)
        try:
            c.request(method,path,body,headers);r=c.getresponse();return r.status,r.read(),dict(r.getheaders())
        finally:c.close()
    @property
    def auth(self):return {'Authorization':'Bearer '+TOKEN}
    def test_tls_static_scope_and_proxy_auth(self):
        code,data,headers=self.call('GET','/');self.assertEqual(code,200);self.assertIn(b'Sculta',data)
        self.assertIn("connect-src 'self'",headers['Content-Security-Policy'])
        self.assertEqual(self.call('GET','/alias.txt')[0],404)
        self.assertEqual(self.call('GET','/../private.txt')[0],404)
        self.assertEqual(self.call('GET','/%2e%2e/private.txt')[0],404)
        for bad in ['/ai-worker/../v1/health','/ai-worker/http://other.example/v1/health','http://other.example/ai-worker/v1/health','/ai-worker/v1/health?target=https://other.example','/ai-worker/v1/jobs?project=p&project=q']:
            self.assertIn(self.call('GET',bad,headers=self.auth)[0],(400,404))
        self.assertEqual(self.call('GET','/ai-worker/v1/health')[0],401)
        self.assertEqual(self.call('GET','/ai-worker/v1/health',headers={'Authorization':'Bearer wrong'})[0],401)
        self.assertEqual(self.call('GET','/ai-worker/v1/health',headers={**self.auth,'Origin':'https://foreign.example'})[0],403)
        self.assertEqual(self.call('GET','/ai-worker/v1/health',headers={**self.auth,'Sec-Fetch-Site':'cross-site'})[0],403)
        self.assertEqual(self.call('GET','/v1/health',headers=self.auth)[0],200)
        self.assertEqual(self.call('GET','/',headers=self.auth)[0],400)
        code,data,headers=self.call('GET','/ai-worker/v1/health',headers={**self.auth,'Cookie':'secret','X-Forwarded-Host':'remote.invalid'})
        self.assertEqual(code,200);self.assertEqual(json.loads(data)['providers'][0]['id'],'fixture')
        self.assertNotIn('Set-Cookie',headers);self.assertEqual(headers['Cache-Control'],'no-store')
    def test_ranges_project_isolation_and_reconnect(self):
        raw=b'hello from proxy';sha=hashlib.sha256(raw).hexdigest();f='/ai-worker/v1/files/'+sha
        self.assertEqual(self.call('PUT',f+'?project=p',raw[:5],{**self.auth,'Content-Range':f'bytes 0-4/{len(raw)}'})[0],202)
        self.assertEqual(self.call('HEAD',f+'?project=p',headers=self.auth)[2]['X-Received-Bytes'],'5')
        self.assertEqual(self.call('HEAD',f+'?project=q',headers=self.auth)[2]['X-Received-Bytes'],'0')
        self.assertEqual(self.call('PUT',f+'?project=p',raw[5:],{**self.auth,'Content-Range':f'bytes 5-{len(raw)-1}/{len(raw)}'})[0],201)
        req=dict(provider='fixture',operation='text-to-3d',input={},files={'ref':sha},seed=19,project='p',idempotencyKey='k',consent=True)
        code,data,_=self.call('POST','/ai-worker/v1/jobs',json.dumps(req),{**self.auth,'Content-Type':'application/json'});self.assertEqual(code,202)
        jid=json.loads(data)['id']
        import time
        for _ in range(50):
            code,data,_=self.call('GET',f'/ai-worker/v1/jobs/{jid}?project=p',headers=self.auth);self.assertEqual(code,200)
            status=json.loads(data)
            if status['state']=='succeeded':break
            time.sleep(.05)
        self.assertEqual(status['state'],'succeeded')
        endpoint=f'/ai-worker/v1/jobs/{jid}/files/mesh.json?project=p'
        code,asset,_=self.call('GET',endpoint,headers=self.auth);self.assertEqual(code,200)
        self.assertEqual(json.loads(asset)['value'],raw.decode())
        self.assertEqual(hashlib.sha256(asset).hexdigest(),status['manifest']['assets'][0]['sha256'])
        code,part,h=self.call('GET',endpoint,headers={**self.auth,'Range':'bytes=2-6'});self.assertEqual(code,206);self.assertEqual(part,asset[2:7]);self.assertEqual(h['Content-Range'],f'bytes 2-6/{len(asset)}')
        self.assertEqual(self.call('GET',endpoint.replace('project=p','project=q'),headers=self.auth)[0],404)
        self.assertEqual(json.loads(self.call('GET','/ai-worker/v1/jobs?project=q',headers=self.auth)[1]),[])
        # Fresh TLS connection and recreated proxy still sees durable worker job.
        self.proxy.shutdown();self.proxy.server_close();self.pt.join()
        d=pathlib.Path(self.tmp.name);self.proxy=make_proxy(self.assets,self.worker.server_port,'127.0.0.1',0,d/'cert.pem',d/'key.pem')
        self.pt=threading.Thread(target=self.proxy.serve_forever,daemon=True);self.pt.start()
        self.assertEqual(json.loads(self.call('GET','/ai-worker/v1/jobs?project=p',headers=self.auth)[1])[0]['id'],jid)
if __name__=='__main__':unittest.main()
