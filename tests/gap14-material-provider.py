"""Validation and fail-closed capability tests without fetching weights."""
import importlib.util
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
path=Path(__file__).resolve().parents[1]/"ai-worker/providers/texture_sdxl.py"
spec=importlib.util.spec_from_file_location("texture_sdxl",path)
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)

class TextureProviderTests(unittest.TestCase):
    def test_model_license_opt_in(self):
        with patch.dict(os.environ,{"SCULTA_SDXL_LICENSE_ACCEPTED":"0"}):
            available,reason=mod.SDXLTextureProvider().available()
            self.assertFalse(available);self.assertIn("terms",reason)
    def test_cpu_requires_operator_opt_in(self):
        from types import SimpleNamespace as N
        no=N(cuda=N(is_available=lambda:False));yes=N(cuda=N(is_available=lambda:True))
        with patch.dict(os.environ,{"SCULTA_AI_ALLOW_CPU":"0"}):
            self.assertIsNone(mod._device(no));self.assertEqual(mod._device(yes),"cuda")
        with patch.dict(os.environ,{"SCULTA_AI_ALLOW_CPU":"1"}):
            self.assertEqual(mod._device(no),"cpu");self.assertEqual(mod._device(yes),"cuda")
    def test_missing_weights(self):
        with tempfile.TemporaryDirectory() as tmp:
            with patch.dict(os.environ,{"SCULTA_SDXL_LICENSE_ACCEPTED":"1","SCULTA_SDXL_SNAPSHOT":tmp}):
                self.assertFalse(mod.SDXLTextureProvider().available()[0])
                with self.assertRaisesRegex(ValueError,"Pinned configuration|Pinned weights"):
                    mod._verify(Path(tmp),lambda:False)
    def test_config_hash_and_symlink(self):
        import hashlib
        with tempfile.TemporaryDirectory() as root:
            directory=Path(root);data=b"sample"
            digest=hashlib.sha1(b"blob 6\0"+data).hexdigest()
            config={"config.json":(len(data),digest)}
            with patch.object(mod,"CONFIG",config),patch.object(mod,"WEIGHTS",{}):
                path=directory/"config.json";path.write_bytes(data);mod._verify(directory,lambda:False)
                path.write_bytes(b"tamper")
                with self.assertRaisesRegex(ValueError,"Git blob mismatch"):mod._verify(directory,lambda:False)
                path.unlink();target=directory/"target";target.write_bytes(data);path.symlink_to(target)
                with self.assertRaisesRegex(ValueError,"unsafe"):mod._verify(directory,lambda:False)
    def test_hardlinked_model_file_rejected_consistently(self):
        import hashlib
        with tempfile.TemporaryDirectory() as root:
            directory=Path(root);data=b"fixture"
            target=directory/"source";target.write_bytes(data)
            model=directory/"model.safetensors";os.link(target,model)
            weights={model.name:(len(data),hashlib.sha256(data).hexdigest())}
            with patch.object(mod,"WEIGHTS",weights),patch.object(mod,"CONFIG",{}):
                self.assertFalse(mod._regular(directory,model.name,len(data)))
                with self.assertRaisesRegex(ValueError,"Pinned weights"):
                    mod._verify(directory,lambda:False)

    def test_unverified_optional_tokenizer_file_rejected(self):
        import hashlib
        with tempfile.TemporaryDirectory() as root:
            directory=Path(root);data=b"fixture"
            component=directory/"tokenizer";component.mkdir()
            (component/"tokenizer_config.json").write_bytes(data)
            pins={"tokenizer/tokenizer_config.json":(len(data),hashlib.sha1(b"blob 7\0"+data).hexdigest())}
            with patch.object(mod,"CONFIG",pins),patch.object(mod,"WEIGHTS",{}):
                mod._verify(directory,lambda:False)
                extra=component/"added_tokens.json";extra.write_text('{"bad":42}')
                with self.assertRaisesRegex(ValueError,"Unverified file"):
                    mod._verify(directory,lambda:False)

    def test_prompt_budget_includes_prefix_special_tokens_and_both_encoders(self):
        # Deterministic stand-ins for pinned CLIPTokenizer, not learned execution.
        from types import SimpleNamespace
        class Tokenizer:
            model_max_length=77
            def __init__(self,positive,negative):
                self.lengths=[positive,negative];self.inputs=[]
            def __call__(self,text,**kwargs):
                self.inputs.append((text,kwargs))
                return SimpleNamespace(input_ids=[0]*self.lengths[len(self.inputs)-1])
        a,b=Tokenizer(77,76),Tokenizer(76,77)
        positive,negative=mod._effective_prompts("nacre","logo",(a,b))
        self.assertIn("evenly lit",positive);self.assertTrue(positive.endswith("nacre"))
        self.assertIn("watermark",negative);self.assertTrue(negative.endswith("logo"))
        for tokenizer in (a,b):
            self.assertEqual([v[0] for v in tokenizer.inputs],[positive,negative])
            self.assertTrue(all(v[1]["add_special_tokens"] and v[1]["truncation"] is False for v in tokenizer.inputs))
        for a,b,label in ((Tokenizer(78,1),Tokenizer(1,1),"positive"),
                          (Tokenizer(1,78),Tokenizer(1,1),"negative"),
                          (Tokenizer(1,1),Tokenizer(78,1),"positive"),
                          (Tokenizer(1,1),Tokenizer(1,78),"negative")):
            with self.assertRaisesRegex(ValueError,label+" prompt"):
                mod._effective_prompts("nacre","logo",(a,b))

    def test_input(self):
        self.assertEqual(mod.validate_input({"prompt":"brushed metal","steps":25},{}),("brushed metal","",25))
        for bad in ({"prompt":""},{"prompt":"wood","size":1024},{"prompt":"wood","steps":41},{"prompt":"wood","repo":"other"}):
            with self.assertRaises(ValueError):mod.validate_input(bad,{})
        with self.assertRaises(ValueError):mod.validate_input({"prompt":"wood"},{"image":"untrusted"})
if __name__=="__main__":unittest.main()
