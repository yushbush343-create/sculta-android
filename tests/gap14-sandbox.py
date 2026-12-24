import os, pathlib, sys, tempfile, unittest, time
from unittest.mock import patch
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'ai-worker'))
from sandbox import Sandbox, SandboxError
from server import Worker, ApiError
from sandbox_child import validate_namespace_evidence

class SandboxTests(unittest.TestCase):
    def test_missing_namespace_runtime_fails_closed(self):
        with patch('sandbox.shutil.which',return_value=None):
            self.assertFalse(Sandbox().probe()[0])
            with self.assertRaises(SandboxError): Sandbox().invoke('shap-e','probe',{})
    def test_host_token_and_other_env_not_inherited(self):
        with patch.dict('os.environ',{'SCULTA_AI_TOKEN':'secret','AWS_SECRET_ACCESS_KEY':'secret','HTTP_PROXY':'http://private','SCULTA_SDXL_LICENSE_ACCEPTED':'1'}):
            env=Sandbox().environment('sdxl-material')
            self.assertNotIn('SCULTA_AI_TOKEN',env)
            self.assertNotIn('AWS_SECRET_ACCESS_KEY',env)
            self.assertNotIn('HTTP_PROXY',env)
            self.assertEqual(env['HF_HUB_OFFLINE'],'1')
    def test_unsafe_mounts_and_dedicated_model_paths(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp); real=root/'data';real.write_text('fixture')
            link=root/'link';link.symlink_to(real)
            hard=root/'hard';os.link(real,hard)
            for bad in (link,hard,real):
                with self.assertRaises(SandboxError): Sandbox().command('shap-e','run',root,{'file':bad},None)
            with patch.dict('os.environ',{'SCULTA_SHAPE_E_SNAPSHOT':str(pathlib.Path.home())}):
                with self.assertRaises(SandboxError): Sandbox().command('shap-e','probe',root,{},None)
    def test_subprocess_lifecycle_and_metadata(self):
        # Real harmless subprocesses, deliberately without bwrap; only exercising broker lifecycle.
        sandbox=Sandbox()
        def factory(source):
            return lambda provider,mode,control,files,out:[sys.executable,'-c',source,str(control)]
        for source in ('import time;time.sleep(90)',):
            with patch.object(sandbox,'command',side_effect=factory(source)):
                start=time.monotonic()
                with self.assertRaises(SandboxError):sandbox.invoke('shap-e','run',{},timeout=.1)
                self.assertLess(time.monotonic()-start,3)
                with self.assertRaises(SandboxError):sandbox.invoke('shap-e','run',{},cancelled=lambda:True)
        for source in ('import pathlib,sys; (pathlib.Path(sys.argv[1])/"result.json").write_bytes(b"x"*32769)',
                       'import pathlib,sys; (pathlib.Path(sys.argv[1])/"result.json").symlink_to("/etc/passwd")',
                       'import pathlib,sys; (pathlib.Path(sys.argv[1])/"result.json").write_text("[]")'):
            with patch.object(sandbox,'command',side_effect=factory(source)):
                with self.assertRaises(SandboxError):sandbox.invoke('shap-e','run',{})
    def test_worker_learned_provider_never_falls_back(self):
        class Trap:
            id='shap-e';operations=['text-to-3d'];model='fixture';revision='1';license='fixture'
            def available(self):raise AssertionError('Unsafe native probe')
            def run(self,*args):raise AssertionError('Unsafe native execution')
        with tempfile.TemporaryDirectory() as directory:
            worker=Worker(directory,'a'*32,[Trap()])
            try:
                with patch.object(worker.sandbox,'probe',return_value=(False,'Namespace unavailable')), patch.object(worker.sandbox,'invoke') as invoke:
                    self.assertFalse(worker.health()['providers'][0]['available'])
                    with self.assertRaises(ApiError) as exc:
                        worker.submit(dict(provider='shap-e',operation='text-to-3d',input={'prompt':'x'},files={},seed=1,project='p',idempotencyKey='x',consent=True))
                    self.assertEqual(exc.exception.status,422)
                    self.assertEqual(worker.states,{})
                    invoke.assert_not_called()
            finally:worker.close()
    def test_private_tree_and_output_quota_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            private=pathlib.Path(directory)/'private';private.mkdir()
            models=private/'models';models.mkdir()
            with patch.dict('os.environ',{'SCULTA_SHAPE_E_SNAPSHOT':str(models)}):
                with self.assertRaises(SandboxError):Sandbox(private).command('shap-e','probe',private,{},None)
            out=private/'output';out.mkdir()
            for i in range(73):
                (out/str(i)).write_text('x')
            with self.assertRaises(SandboxError):Sandbox.check_live_output(out,None)
    def test_namespace_evidence_requires_actual_loopback_and_no_ipv6_egress(self):
        host=[1,2,3,4];child=[11,12,13,14]
        self.assertTrue(validate_namespace_evidence(host,child,{'lo'},[],[])['networkBlocked'])
        self.assertFalse(validate_namespace_evidence(host,child,{'lo','eth0'},[],[])['networkBlocked'])
        self.assertFalse(validate_namespace_evidence(host,child,{'lo'},['eth0 00000000'],[])['networkBlocked'])
        self.assertFalse(validate_namespace_evidence(host,child,{'lo'},[],['00000000000000000000000000000000 00 00000000000000000000000000000000 00 00000000000000000000000000000000 00000000 00000000 00000000 00000000 eth0'])['networkBlocked'])
        self.assertFalse(validate_namespace_evidence(host,[1,12,13,14],{'lo'},[],[])['namespacesIsolated'])
    def test_system_and_worker_mount_cannot_contain_private_root(self):
        with tempfile.TemporaryDirectory() as directory:
            control=pathlib.Path(directory)
            for private in (pathlib.Path('/usr/local/private-sculta'),pathlib.Path(__file__).resolve().parents[1]/'ai-worker/private'):
                with self.assertRaises(SandboxError):
                    Sandbox(private).command('shap-e','security-test',control,{},None)
    def test_live_namespace_or_explicit_denial(self):
        sandbox=Sandbox(); ok, reason=sandbox.probe()
        if not ok:
            with self.assertRaises(SandboxError): sandbox.invoke('shap-e','probe',{})
            print('OS namespace unavailable; enforced fail-closed verified, containment not demonstrated:',reason)
        else:
            reply=sandbox.invoke('shap-e','security-test',{'hostNamespaces':sandbox.namespace_signature()})
            self.assertTrue(reply['networkBlocked'])
            self.assertTrue(reply['namespacesIsolated'])

if __name__=='__main__':unittest.main()
