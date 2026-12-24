"""Test installer and benchmark manifest without installing/downloading models."""
import hashlib,importlib.util,json,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
repo=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(repo/"ai-worker"))
from providers import generation_shap_e as provider
def import_file(name,path):
    spec=importlib.util.spec_from_file_location(name,path)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module
installer=import_file("setup_shap_e",repo/"scripts/gap14-verify-shap-e.py")
manifest=import_file("generation_manifest",repo/"scripts/gap14-generation-manifest.py")
class Setup(unittest.TestCase):
    def test_config_has_exact_hashes(self):
        self.assertEqual(len(provider.CONFIG),8)
        self.assertTrue(all(size>0 and len(digest)==64 for size,digest in provider.CONFIG.values()))
    def test_copy_requires_operator_consent_and_refuses_overwrite(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);source=root/"source";source.mkdir();(source/"sub").mkdir();p=source/"sub/config.json";p.write_bytes(b"trusted");table={"sub/config.json":(7,hashlib.sha256(b"trusted").hexdigest())}
            with patch.object(provider,"CONFIG",table),patch.object(provider,"WEIGHTS",{}):
                with self.assertRaises(ValueError):installer.install_snapshot(source,root/"installed",accepted=False)
                self.assertFalse((root/"installed").exists())
                installer.install_snapshot(source,root/"installed",accepted=True)
                self.assertEqual((root/"installed"/"sub/config.json").read_bytes(),b"trusted")
                with self.assertRaises(ValueError):installer.install_snapshot(source,root/"installed",accepted=True)
                p.write_bytes(b"tamper!")
                with self.assertRaises(ValueError):installer.install_snapshot(source,root/"bad",accepted=True)
                self.assertFalse((root/"bad").exists())
    def test_linked_snapshot_root_is_rejected_before_resolving(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);source=root/"source";source.mkdir();(source/"sub").mkdir()
            (source/"sub/config.json").write_bytes(b"trusted")
            alias=root/"alias";alias.symlink_to(source,target_is_directory=True)
            table={"sub/config.json":(7,hashlib.sha256(b"trusted").hexdigest())}
            with patch.object(provider,"CONFIG",table),patch.object(provider,"WEIGHTS",{}):
                with self.assertRaisesRegex(ValueError,"link"):
                    installer.install_snapshot(alias,root/"installed",accepted=True)
                self.assertFalse((root/"installed").exists())
                with patch.object(sys,"argv",["verify",str(alias)]):
                    with self.assertRaisesRegex(ValueError,"link"):
                        installer.main()
                cached=source/"sub/config.json";cached.unlink();blob=root/"blob";blob.write_bytes(b"trusted");cached.symlink_to(blob)
                with self.assertRaises(ValueError):
                    installer.install_snapshot(source,root/"installed",accepted=True)
                self.assertFalse((root/"installed").exists())
    def test_unverified_optional_config_rejected_for_inference(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);(root/"sub").mkdir()
            (root/"sub/config.json").write_bytes(b"abc")
            (root/"sub/tokenizer.json").write_bytes(b"tamper")
            with patch.object(provider,"CONFIG",{"sub/config.json":(3,hashlib.sha256(b"abc").hexdigest())}),patch.object(provider,"WEIGHTS",{}):
                with self.assertRaisesRegex(ValueError,"Unverified file"):
                    provider._verify_snapshot(root,lambda:False,lambda *x:None,exact=True)
    def test_file_sha_is_reproducible(self):
        with tempfile.TemporaryDirectory() as td:
            p=Path(td)/"fixture";p.write_bytes(b"abc")
            self.assertEqual(manifest.file_record(p),{"file":"fixture","bytes":3,"sha256":hashlib.sha256(b"abc").hexdigest()})
    def test_benchmark_requires_complete_matching_evidence(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);(root/"results.json").write_text("[]");(root/"blender-results.json").write_text("[]")
            with self.assertRaises(ValueError):manifest.build(root)
if __name__=="__main__":unittest.main()
