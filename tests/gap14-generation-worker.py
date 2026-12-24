import importlib.util
import os
import unittest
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
    def test_input_constrains_dimensions(self):
        prompt,dims=generation._input({"prompt":"a vase","style":"stylized","width":3,"height":2})
        self.assertEqual(prompt,"a vase, stylized")
        self.assertEqual(dims,[3,2,1])
if __name__=="__main__":unittest.main()
