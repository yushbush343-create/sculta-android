import hashlib,json,pathlib,sys,tempfile,unittest
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'ai-worker'))
import learned_evidence as evidence
from providers import generation_shap_e

class Tests(unittest.TestCase):
    def sample(self,root,job,seed=9,invalid=False):
        d=root/job;d.mkdir();out=d/'asset.mesh.json'
        mesh={'version':1,'name':'fixture','positions':[0,0,0,1,0,0,0,1,1,1,1,0],
              'indices':[0,1,2,0,2,3],'colors':[.5]*12}
        if invalid:mesh['indices'][0]=99
        raw=json.dumps(mesh).encode();out.write_bytes(raw)
        state={'id':job,'state':'succeeded','manifest':{'version':1,
          'provenance':{'provider':'shap-e','model':'openai/shap-e','revision':generation_shap_e.REVISION,'license':'MIT (model card)','seed':seed,'prompt':'fixture','settings':{'weights':generation_shap_e.REVISION,'device':'cuda','size':[1,1,1],'steps':64,'guidance':15}},
          'assets':[{'name':out.name,'sha256':hashlib.sha256(raw).hexdigest(),'bytes':len(raw),'mime':'application/json','kind':'mesh'}]}}
        (d/'status.json').write_text(json.dumps(state));return d
    def test_three_records_same_seed_repeat_and_different_seed_compared_without_inference_claim(self):
        with tempfile.TemporaryDirectory() as d:
            root=pathlib.Path(d);a=self.sample(root,'a');b=self.sample(root,'b');c=self.sample(root,'c',seed=10)
            report=evidence.compare(a,b,c)
            self.assertTrue(report['sameSeedGeometryExact'])
            self.assertFalse(report['differentSeedGeometryDistinct'])
            self.assertFalse(report['inferenceVerified'])
    def test_invalid_geometry_or_seed_or_tampered_file_refused(self):
        with tempfile.TemporaryDirectory() as d:
            root=pathlib.Path(d);a=self.sample(root,'a');b=self.sample(root,'b',invalid=True);c=self.sample(root,'c',seed=10)
            with self.assertRaises(ValueError):evidence.compare(a,b,c)
            x=self.sample(root,'x',seed=9)
            with self.assertRaises(ValueError):evidence.compare(a,x,x)
            (x/'asset.mesh.json').write_bytes(b'{}')
            with self.assertRaises(ValueError):evidence.compare(a,x,c)
    def test_editor_incompatible_topology_rejected_even_with_matching_artifact_hash(self):
        with tempfile.TemporaryDirectory() as d:
            root=pathlib.Path(d)
            mutations=(
                {'indices':[0,1,2,0,2,3,2,1,0]}, # duplicate unordered face
                {'positions':[0,0,0,.5,.5,.5,1,1,1,1,0,1]}, # zero-area triangle
                {'indices':[0,1,2]}, # orphan vertex
                {'positions':[0,0,0,1,0,0,0,1,1,1,1,0,.5,.5,.5],'colors':[.5]*15}, # orphan without skewing bounds
                {'materials':[{'name':'bad','color':[2,0,0]}]}, # editor rejects material
            )
            for n,change in enumerate(mutations):
                job=self.sample(root,str(n))
                path=job/'asset.mesh.json';mesh=json.loads(path.read_text());mesh.update(change)
                raw=json.dumps(mesh).encode();path.write_bytes(raw)
                status_path=job/'status.json';status=json.loads(status_path.read_text())
                status['manifest']['assets'][0].update(sha256=hashlib.sha256(raw).hexdigest(),bytes=len(raw))
                status_path.write_text(json.dumps(status))
                with self.subTest(change=change),self.assertRaises(ValueError):
                    evidence.inspect(job)
    def test_valid_compact_triangle_with_alternate_seed_changes_actual_geometry(self):
        with tempfile.TemporaryDirectory() as d:
            root=pathlib.Path(d);a=self.sample(root,'a');b=self.sample(root,'b');c=self.sample(root,'c',10)
            path=c/'asset.mesh.json';mesh=json.loads(path.read_text());mesh['positions'][3]=.75
            raw=json.dumps(mesh).encode();path.write_bytes(raw)
            status_path=c/'status.json';status=json.loads(status_path.read_text())
            status['manifest']['assets'][0].update(sha256=hashlib.sha256(raw).hexdigest(),bytes=len(raw))
            status_path.write_text(json.dumps(status))
            report=evidence.compare(a,b,c)
            self.assertTrue(report['sameSeedGeometryExact'])
            self.assertTrue(report['differentSeedGeometryDistinct'])
            self.assertFalse(report['inferenceVerified'])
if __name__=='__main__':unittest.main()
