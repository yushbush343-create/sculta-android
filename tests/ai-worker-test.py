"""Actual loopback HTTP lifecycle; deterministic fixture provider (not model inference)."""
import concurrent.futures, hashlib, json, os, pathlib, sys, tempfile, threading, time, unittest, urllib.request, urllib.error
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'ai-worker'))
import server as worker_module
from server import Worker, make_server
from unittest.mock import patch

TOKEN='z'*40
class Fixture:
    id='fixture'; operations=['text-to-3d']; license='test-only'; model='fixture'; revision='1'
    def available(self): return True,''
    def run(self,op,input,files,seed,out,progress,cancelled):
        progress(.3,'working')
        if input.get('delay'):
            for _ in range(100):
                if cancelled(): raise RuntimeError('cancelled')
                time.sleep(.005)
        (out/'mesh.json').write_text(json.dumps({'seed':seed,'data':files['ref'].read_text() if 'ref' in files else ''}))
        result={'assets':[{'name':'mesh.json','kind':'mesh','mime':'application/json'}], 'metrics':{'faces':1}}
        bad=input.get('bad')
        if bad=='metrics':result['metrics']=['not an object']
        elif bad=='warnings':result['warnings']='not a list'
        elif bad=='settings':
            result['settings']={}
            for _ in range(40):result['settings']={'nested':result['settings']}
        elif bad=='mime':result['assets'][0]['mime']={'malformed':True}
        elif bad=='symlink':
            (out/'mesh.json').unlink();(out/'mesh.json').symlink_to(files['ref'])
        elif bad=='extra':
            (out/'hidden.dat').write_bytes(b'not a declared asset')
        elif bad=='provenance':result['provenance']={'provider':'forged'}
        return result

class WorkerTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.root=pathlib.Path(self.tmp.name)
        self.w=Worker(self.root,TOKEN,[Fixture()]); self.start()
    def start(self):
        self.server=make_server(self.w,'127.0.0.1',0)
        self.base=f'http://127.0.0.1:{self.server.server_port}'
        self.thread=threading.Thread(target=self.server.serve_forever,daemon=True);self.thread.start()
    def stop(self): self.server.shutdown();self.server.server_close();self.thread.join();self.w.close()
    def tearDown(self): self.stop();self.tmp.cleanup()
    def call(self,method,path,data=None,auth=TOKEN,headers={}):
        if isinstance(data,dict): data=json.dumps(data).encode()
        request=urllib.request.Request(self.base+path,data=data,method=method,headers={'Authorization':'Bearer '+auth,**headers})
        try:
            with urllib.request.urlopen(request,timeout=3) as r: return r.status,r.read(),r.headers
        except urllib.error.HTTPError as e: return e.code,e.read(),e.headers
    def job(self,key='k',**extra): return dict(provider='fixture',operation='text-to-3d',input={},files={},seed=1,project='p',idempotencyKey=key,consent=True,**{}) | extra
    def submit(self,**extra):
        code,data,_=self.call('POST','/v1/jobs',self.job(**extra)); self.assertEqual(code,202,data);return json.loads(data)
    def wait(self,jid,state='succeeded'):
        for _ in range(250):
            code,data,_=self.call('GET',f'/v1/jobs/{jid}?project=p');self.assertEqual(code,200,data);data=json.loads(data)
            if data['state']==state:return data
            time.sleep(.01)
        self.fail(data)
    def test_plaintext_worker_refuses_nonloopback_bind(self):
        for host in ('0.0.0.0','192.0.2.1','example.invalid'):
            with self.assertRaises(worker_module.ApiError) as failure:
                make_server(self.w,host,0)
            self.assertEqual(failure.exception.status,400)
    def test_existing_world_readable_storage_is_refused(self):
        root=self.root/'unsafe-storage';root.mkdir(mode=0o755)
        with self.assertRaises(worker_module.ApiError):
            Worker(root,TOKEN,[Fixture()])
        root.chmod(0o700)
        (root/'files').mkdir(mode=0o755)
        with self.assertRaises(worker_module.ApiError):
            Worker(root,TOKEN,[Fixture()])
    def test_auth_and_invalid_payload(self):
        self.assertEqual(self.call('GET','/v1/health',auth='wrong')[0],401)
        self.assertEqual(self.call('POST','/v1/jobs',self.job(consent=False))[0],400)
        self.assertEqual(self.call('POST','/v1/jobs',self.job(project='../outside'))[0],400)
        self.assertEqual(self.call('POST','/v1/jobs',self.job(seed=True))[0],400)
        self.assertEqual(self.call('POST','/v1/jobs',self.job(provider='missing'))[0],422)
        self.assertEqual(self.call('POST','/v1/jobs',self.job(files={'ref':'a'*64}))[0],422)
    def test_upload_resume_hash_and_range_lifecycle(self):
        b=b'hello world'; s=hashlib.sha256(b).hexdigest(); path='/v1/files/'+s+'?project=p'
        self.assertEqual(self.call('PUT',path,b[:5],headers={'Content-Range':'bytes 0-4/11'})[0],202)
        self.assertEqual(self.call('HEAD',path)[2]['X-Received-Bytes'],'5')
        self.assertEqual(self.call('PUT',path,b[5:],headers={'Content-Range':'bytes 4-9/11'})[0],409)
        self.assertEqual(self.call('PUT',path,b[5:],headers={'Content-Range':'bytes 5-10/11'})[0],201)
        self.assertEqual(self.call('PUT','/v1/files/'+'b'*64+'?project=p',b)[0],422)
        self.assertEqual(self.call('HEAD',path.replace('project=p','project=q'))[2]['X-Received-Bytes'],'0')
        self.assertEqual(self.call('POST','/v1/jobs',self.job(project='q',files={'ref':s}))[0],422)
        j=self.submit(files={'ref':s}); status=self.wait(j['id']); m=status['manifest'];a=m['assets'][0]
        self.assertEqual(m['provenance']['seed'],1); self.assertEqual(m['provenance']['revision'],'1')
        path=f"/v1/jobs/{j['id']}/files/{a['name']}?project=p"
        code,data,_=self.call('GET',path);self.assertEqual(code,200);self.assertEqual(hashlib.sha256(data).hexdigest(),a['sha256'])
        self.assertEqual(json.loads(data)['data'],'hello world')
        code,part,_=self.call('GET',path,headers={'Range':'bytes=2-5'});self.assertEqual(code,206);self.assertEqual(part,data[2:6])
        self.assertEqual(self.call('GET',path.replace('project=p','project=q'))[0],404)
        self.assertEqual(self.call('GET',path.replace('mesh.json','../state.json'))[0],404)
        self.assertEqual(self.call('HEAD','/v1/files/'+s)[0],400)
    def test_retries_cancellation_and_restart(self):
        j=self.submit(input={'delay':True}); jid=j['id'];self.assertEqual(self.submit(input={'delay':True})['id'],jid)
        self.assertEqual(self.call('POST','/v1/jobs',self.job(input={'different':1}))[0],409)
        self.assertEqual(self.call('POST',f'/v1/jobs/{jid}/cancel?project=p',{})[0],200);self.wait(jid,'cancelled')
        self.assertEqual(self.call('POST',f'/v1/jobs/{jid}/resume?project=p',{})[0],200);self.wait(jid)
        j2=self.submit(key='second',input={'delay':True});self.stop()
        self.w=Worker(self.root,TOKEN,[Fixture()]);self.start()
        self.wait(j2['id'],'interrupted')
        self.assertEqual(self.call('POST',f"/v1/jobs/{j2['id']}/resume?project=p",{})[0],200);self.wait(j2['id'])
        self.assertEqual(self.submit(key='second',input={'delay':True})['id'],j2['id'])

    def test_malformed_and_oversized_requests(self):
        self.assertEqual(self.call('POST','/v1/jobs',b'{"seed":1,"seed":2}')[0],400)
        self.assertEqual(self.call('POST','/v1/jobs',self.job(input={'nested':None}) | {'unexpected':'ignored'})[0],400)
        d=self.job()
        d['input']={'x': [[[[[[]]]]]]}
        for _ in range(40): d['input']={'deep':d['input']}
        self.assertEqual(self.call('POST','/v1/jobs',d)[0],400)
        sha='a'*64
        # Reject oversized advertised length before reading body. Sending no bytes
        # avoids a transport-specific broken pipe when the server closes early.
        self.assertEqual(self.call('PUT',f'/v1/files/{sha}?project=p',b'',headers={'Content-Length':str(1024*1024+1)})[0],413)
        self.assertEqual(self.call('HEAD',f'/v1/files/{sha}?project=p&project=q')[0],400)
    def test_symlink_file_and_directory_are_refused(self):
        outside=self.root/'external';outside.mkdir();asset=outside/'protected';asset.write_bytes(b'private')
        sha=hashlib.sha256(asset.read_bytes()).hexdigest()
        (self.w.files/'p').symlink_to(outside,target_is_directory=True)
        self.assertEqual(self.call('PUT',f'/v1/files/{sha}?project=p',b'private')[0],400)
        self.assertFalse((outside/sha).exists())
        (self.w.files/'p').unlink();(self.w.files/'p').mkdir()
        (self.w.files/'p'/sha).symlink_to(asset)
        self.assertEqual(self.call('HEAD',f'/v1/files/{sha}?project=p')[0],400)
        self.assertEqual(self.call('POST','/v1/jobs',self.job(files={'ref':sha}))[0],422)
        self.assertEqual(asset.read_bytes(),b'private')
    def test_resume_rejects_changed_content_addressed_input(self):
        original=b'original asset';sha=hashlib.sha256(original).hexdigest()
        self.assertEqual(self.call('PUT',f'/v1/files/{sha}?project=p',original)[0],201)
        j=self.submit(files={'ref':sha},input={'delay':True})
        self.assertEqual(self.call('POST',f"/v1/jobs/{j['id']}/cancel?project=p",{})[0],200)
        self.wait(j['id'],'cancelled')
        (self.w.files/'p'/sha).write_bytes(b'modified asset')
        self.assertEqual(self.call('POST',f"/v1/jobs/{j['id']}/resume?project=p",{})[0],422)
        self.assertEqual(self.call('POST','/v1/jobs',self.job(key='new',files={'ref':sha}))[0],422)
    def test_corrupted_published_asset_not_served(self):
        j=self.submit(key='published');result=self.wait(j['id'])
        asset=result['manifest']['assets'][0]
        file=self.w.jobs/j['id']/'out'/asset['name']
        original=file.read_bytes()
        file.write_bytes(b'x'*len(original))
        self.assertEqual(self.call('GET',f"/v1/jobs/{j['id']}/files/{asset['name']}?project=p")[0],409)
    def test_concurrent_duplicate_upload_and_submit_are_idempotent(self):
        data=b'parallel upload';sha=hashlib.sha256(data).hexdigest()
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as e:
            statuses=list(e.map(lambda _:self.call('PUT',f'/v1/files/{sha}?project=p',data)[0],range(4)))
            self.assertEqual(statuses,[201]*4)
            ids=list(e.map(lambda _: self.submit(files={'ref':sha})['id'],range(4)))
        self.assertEqual(len(set(ids)),1); self.wait(ids[0])
    def test_project_quota_and_retry_queue_are_bounded(self):
        with patch.object(worker_module,'MAX_PROJECT_JOBS',1,create=True):
            self.submit(input={'delay':True})
            self.assertEqual(self.call('POST','/v1/jobs',self.job(key='second'))[0],429)
            self.assertEqual(self.call('POST','/v1/jobs',self.job(key='second',project='q'))[0],202)
        data=b'1234';sha=hashlib.sha256(data).hexdigest()
        with patch.object(worker_module,'MAX_PROJECT_BYTES',3,create=True):
            self.assertEqual(self.call('PUT',f'/v1/files/{sha}?project=r',data)[0],413)


    def test_worker_rejects_excess_projects(self):
        with patch.object(worker_module,'MAX_PROJECTS',1,create=True):
            self.submit()
            self.assertEqual(self.call('POST','/v1/jobs',self.job(project='q'))[0],429)
            data=b'x'; sha=hashlib.sha256(data).hexdigest()
            self.assertEqual(self.call('PUT',f'/v1/files/{sha}?project=r',data)[0],429)


    def test_malformed_provider_results_never_succeed_or_publish_assets(self):
        for case in ('metrics','warnings','settings','mime','symlink','extra','provenance'):
            data=b'private image';sha=hashlib.sha256(data).hexdigest()
            self.assertEqual(self.call('PUT',f'/v1/files/{sha}?project=p',data)[0],201)
            j=self.submit(key=case,input={'bad':case},files={'ref':sha})
            failed=self.wait(j['id'],'failed')
            self.assertIsNone(failed['manifest'])
            self.assertEqual(self.call('GET',f"/v1/jobs/{j['id']}/files/mesh.json?project=p")[0],409)
            self.assertFalse((self.w.jobs/j['id']/'out').exists())


    def test_recovery_rejects_forged_published_manifest(self):
        j=self.submit(key='forged-manifest');s=self.wait(j['id'])
        state=self.root/'jobs'/j['id']/'state.json'
        forged=json.loads(state.read_text())
        forged['status']['manifest']['provenance']['seed']=99
        state.write_text(json.dumps(forged))
        recovered=Worker(self.root,TOKEN,[Fixture()])
        try:
            self.assertEqual(recovered.status(j['id'],'p')['state'],'interrupted')
            self.assertIsNone(recovered.status(j['id'],'p')['manifest'])
        finally:recovered.close()
    def test_corrupt_durable_record_does_not_prevent_recovery_of_valid_jobs(self):
        j=self.submit(key='valid'); self.wait(j['id'])
        corrupt=self.root/'jobs'/'bad-json';corrupt.mkdir()
        (corrupt/'state.json').write_text('{truncated')
        mismatched=self.root/'jobs'/'wrong-id';mismatched.mkdir()
        valid=json.loads((self.root/'jobs'/j['id']/'state.json').read_text())
        (mismatched/'state.json').write_text(json.dumps(valid))
        recovered=Worker(self.root,TOKEN,[Fixture()])
        try:
            self.assertEqual(recovered.status(j['id'],'p')['state'],'succeeded')
            self.assertEqual(set(recovered.states),{j['id']})
            self.assertEqual(recovered.health()['ignoredJobRecords'],2)
        finally:recovered.close()

    def test_provider_discovery_isolates_import_and_registration_failures(self):
        import types,io,contextlib
        from unittest.mock import patch
        class Invalid:
            id='invalid';operations=['unknown'];model='bad';revision='1';license='x'
        class Broken(Fixture):
            id='broken'
            def available(self):
                print('secret-token-from-dependency')
                raise RuntimeError('private-path-or-token')
        def importer(name):
            if name.endswith('generation_shap_e'):raise ImportError('private-path-or-token')
            if name.endswith('motion_reference'):return types.SimpleNamespace(PROVIDERS=[Invalid(),Fixture()])
            if name.endswith('texture_sdxl'):return types.SimpleNamespace(PROVIDERS=[Broken()])
            return types.SimpleNamespace(PROVIDERS=[])
        stream=io.StringIO()
        with patch.object(worker_module.importlib,'import_module',side_effect=importer),contextlib.redirect_stdout(stream),contextlib.redirect_stderr(stream):
            w=Worker(self.root/'isolation',TOKEN)
            try:
                health=w.health();providers={x['id']:x for x in health['providers']}
                self.assertTrue(providers['fixture']['available'])
                self.assertFalse(providers['broken']['available'])
                self.assertTrue(health['unavailableModules'])
                self.assertTrue(health['host']['architecture'])
                self.assertNotIn('private-path-or-token',json.dumps(health))
                self.assertNotIn('secret-token-from-dependency',stream.getvalue())
            finally:w.close()
    def test_optional_models_missing_or_unconsented_never_ready(self):
        import contextlib,io
        with patch.dict(os.environ,{'SCULTA_SHAPE_E_SNAPSHOT':'','SCULTA_TRIPOSR_CODE':'','SCULTA_TRIPOSR_SNAPSHOT':'','SCULTA_SDXL_LICENSE_ACCEPTED':'0','SCULTA_SDXL_SNAPSHOT':''}):
            w=Worker(self.root/'realregistry',TOKEN)
            try:
                providers={p['id']:p for p in w.health()['providers']}
                for name in ('shap-e','triposr','sdxl-material','sprong-motion'):
                    self.assertFalse(providers[name]['available'],name)
                    self.assertEqual(providers[name]['inferenceVerified'],False)
                    self.assertIn('declaredRequirements',providers[name])
                self.assertTrue(providers['reference-motion-json']['available'])
                self.assertEqual(providers['reference-motion-json']['inferenceVerified'],False)
                with self.assertRaises(worker_module.ApiError) as e:w.submit(self.job(provider='shap-e'))
                self.assertEqual(e.exception.status,422)
            finally:w.close()

if __name__=='__main__':unittest.main()
