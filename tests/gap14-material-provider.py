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
    def test_input(self):
        self.assertEqual(mod.validate_input({"prompt":"brushed metal","steps":25},{}),("brushed metal","",25))
        for bad in ({"prompt":""},{"prompt":"wood","size":1024},{"prompt":"wood","steps":41},{"prompt":"wood","repo":"other"}):
            with self.assertRaises(ValueError):mod.validate_input(bad,{})
        with self.assertRaises(ValueError):mod.validate_input({"prompt":"wood"},{"image":"untrusted"})
if __name__=="__main__":unittest.main()
