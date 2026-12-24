import importlib.util
import os
import unittest
import tempfile
import hashlib
from pathlib import Path
from unittest.mock import patch
source=Path(__file__).resolve().parents[1]/"ai-worker/providers/generation_shap_e.py"
spec=importlib.util.spec_from_file_location("generation_shap_e",source)
generation=importlib.util.module_from_spec(spec)
spec.loader.exec_module(generation)
class GenerationWorkerTest(unittest.TestCase):
    def test_unavailable_does_not_download(self):
        with patch.dict(os.environ,{"SCULTA_SHAPE_E_SNAPSHOT":""}):
            available,reason=generation.PROVIDERS[0].available()
            self.assertFalse(available)
            self.assertIn("never fetched",reason)
    def test_requires_explicit_snapshot(self):
        with patch.dict(os.environ,{"SCULTA_SHAPE_E_SNAPSHOT":"/does-not-exist"}):
            self.assertFalse(generation.PROVIDERS[0].available()[0])
    def test_pins_safe_files(self):
        self.assertTrue(all(f.endswith(".safetensors") and len(x[1])==64 for f,x in generation.WEIGHTS.items()))
        self.assertEqual(len(generation.REVISION),40)
        self.assertEqual(sum(v[0] for v in generation.WEIGHTS.values()),1331358346)
    def test_negative_and_malformed_input_rejected_before_inference(self):
        for bad in [{"prompt":""},{"prompt":"a vase","negativePrompt":"no wheels"},{"prompt":"a vase","width":False},{"prompt":"a vase","height":float("inf")}]:
            with self.assertRaises(ValueError):
                generation._input(bad)
    def test_pinned_snapshot_rejects_symlink_and_hardlink(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory); target=root/'outside';target.write_bytes(b'abc')
            component=root/'prior';component.mkdir();file=component/'file.safetensors'
            pins={'prior/file.safetensors':(3,hashlib.sha256(b'abc').hexdigest())}
            with patch.object(generation,'WEIGHTS',pins),patch.object(generation,'CONFIG',{}):
                for method in (lambda:file.symlink_to(target),lambda:os.link(target,file)):
                    method()
                    with self.assertRaises(ValueError):generation._verify_snapshot(root,lambda:False,lambda *_:None,exact=True)
                    file.unlink()
                file.write_bytes(b'abc')
                generation._verify_snapshot(root,lambda:False,lambda *_:None,exact=True)
                file.unlink();component.rmdir();component.symlink_to(root,target_is_directory=True)
                target.rename(root/'file.safetensors')
                with self.assertRaises(ValueError):generation._verify_snapshot(root,lambda:False,lambda *_:None,exact=True)
    def test_input_constrains_dimensions(self):
        prompt,dims=generation._input({"prompt":"a vase","style":"stylized","width":3,"height":2})
        self.assertEqual(prompt,"a vase, stylized")
        self.assertEqual(dims,[3,2,1])
    def test_decoded_mesh_compacts_orphan_vertices_without_skewing_dimensions_or_colors(self):
        import numpy as np
        # Two valid triangles reference only 0,2,4,5. A huge orphan and
        # a collinear face must not control the dimensions of the surface.
        vertices=np.array([[0,0,0],[10000,10000,10000],[2,0,0],[20000,0,0],[0,1,3],[2,1,3]],dtype=np.float32)
        faces=np.array([[0,2,4],[2,4,5],[4,2,0],[0,2,3],[1,1,1]],dtype=np.int64)
        colors=np.array([[0,.003,.18],[1,0,1],[.5,.25,0],[0,1,1],[1,.5,.003],[.25,0,.18]],dtype=np.float32)
        doc,metrics=generation._normalize_mesh(vertices,faces,colors,[2.,3.,4.],17)
        out=np.array(doc['positions']).reshape(-1,3)
        ix=np.array(doc['indices']).reshape(-1,3)
        self.assertEqual(metrics['vertices'],4)
        self.assertEqual(metrics['triangles'],2)
        self.assertEqual(metrics['rejectedFaces'],3)
        self.assertEqual(metrics['removedVertices'],2)
        self.assertEqual(set(ix.ravel()),set(range(4)))
        self.assertEqual(ix.tolist(),[[0,1,2],[1,2,3]])
        np.testing.assert_allclose(np.ptp(out,axis=0),[2,3,4])
        self.assertEqual(out[:,1].min(),0)
        # Source Z is editor Y; the Y sign flips to preserve handedness.
        np.testing.assert_allclose(out,[[-1,0,2],[1,0,2],[-1,3,-2],[1,3,-2]])
        # Diffusers' vertex channels are already linear RGB.
        np.testing.assert_array_equal(np.array(doc['colors'],dtype=np.float32).reshape(-1,3),colors[[0,2,4,5]])
    def test_decoded_mesh_requires_real_noncollapsed_surface_not_orphan_bounds(self):
        import numpy as np
        vertices=np.array([[0,0,0],[1,0,0],[0,1,0],[1,1,1]],dtype=np.float32)
        with self.assertRaisesRegex(ValueError,'Collapsed'):
            generation._normalize_mesh(vertices,np.array([[0,1,2]],dtype=np.int64),None,[1.,1.,1.],1)
    def test_decoded_mesh_rejects_invalid_channels_and_out_of_range_indices(self):
        import numpy as np
        vertices=np.array([[0,0,0],[1,0,0],[0,1,1]],dtype=np.float32)
        valid=np.array([[0,1,2]],dtype=np.int64)
        for faces,colors in [(np.array([[0,1,3]]),None),(valid,np.array([[.1,.2,.3]])),(valid,np.full((3,3),np.nan)),(valid.astype(float),None)]:
            with self.assertRaises(ValueError):generation._normalize_mesh(vertices,faces,colors,[1.,1.,1.],1)
    def test_effective_prompt_rejects_truncation_including_style_and_special_tokens(self):
        class FixtureTokenizer:
            model_max_length=77
            def __call__(self,prompt,**kwargs):
                assert kwargs=={"padding":False,"truncation":False}
                return {"input_ids":[0]*(len(prompt.split())+2)}
        tokenizer=FixtureTokenizer()
        generation._validate_prompt_tokens(tokenizer,'word '*75)
        with self.assertRaisesRegex(ValueError,'77 tokens'):
            generation._validate_prompt_tokens(tokenizer,'word '*76)
if __name__=="__main__":unittest.main()
