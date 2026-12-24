"""Private loopback operator preflight. No deployment, downloads, model execution or secrets."""
import pathlib,sys,tempfile,threading,urllib.request,urllib.error,json,secrets,unittest
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'ai-worker'))
import deployment_audit
from server import Worker,make_server

class Tests(unittest.TestCase):
    def test_read_only_real_worker_smoke(self):
        with tempfile.TemporaryDirectory() as tmp:
            token=secrets.token_hex(32)
            w=Worker(tmp,token)
            try:
                report=deployment_audit.inspect_worker(w,token)
                self.assertTrue(report['authenticatedHealth'])
                self.assertTrue(report['unauthenticatedDenied'])
                self.assertTrue(report['crossProjectEmpty'])
                self.assertTrue(report['learnedFailsClosed'] or report['namespacePreflight'])
                self.assertEqual(w.states,{})
                self.assertNotIn(token,json.dumps(report))
                self.assertFalse(report['inferenceVerified'])
            finally:w.close()
    def test_missing_learned_registry_does_not_vacuously_pass(self):
        with tempfile.TemporaryDirectory() as tmp:
            token=secrets.token_hex(32);w=Worker(tmp,token,providers=[])
            try:
                report=deployment_audit.inspect_worker(w,token)
                self.assertFalse(report['learnedFailsClosed'])
                self.assertFalse(report['learnedRegistryComplete'])
            finally:w.close()
    def test_insecure_direct_deployment_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            token=secrets.token_hex(32);w=Worker(tmp,token)
            try:
                with self.assertRaises(ValueError):deployment_audit.inspect_worker(w,token,host='0.0.0.0')
            finally:w.close()
if __name__=='__main__':unittest.main()
