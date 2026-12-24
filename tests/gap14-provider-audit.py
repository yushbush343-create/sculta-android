"""Offline provenance agreement and local provider installation diagnostics."""
import pathlib,sys,tempfile,unittest
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'ai-worker'))
import provider_audit
from unittest.mock import patch

class TestProviderAudit(unittest.TestCase):
    def test_manifest_matches_adapter_contract(self):
        self.assertEqual(provider_audit.audit_manifest(),[])
    def test_pinned_folder_refuses_wrong_hash_and_links(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp); (root/'payload').write_bytes(b'bad')
            findings=provider_audit.verify_snapshot(root,{'payload':(3,'0'*64)})
            self.assertEqual(findings,{'payload':'sha256-mismatch'})
            (root/'payload').unlink();(root/'payload').symlink_to(root/'missing')
            self.assertEqual(provider_audit.verify_snapshot(root,{'payload':(3,'0'*64)}),{'payload':'unsafe-or-missing'})
    def test_exact_folder_matches_digest(self):
        import hashlib
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp); (root/'payload').write_bytes(b'abc')
            pins={'payload':(3,hashlib.sha256(b'abc').hexdigest())}
            self.assertEqual(provider_audit.verify_snapshot(root,pins),{'payload':'verified'})
    def test_git_blob_digest_distinguished_from_sha256(self):
        import hashlib
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp); (root/'payload').write_bytes(b'abc')
            pins={'payload':(3,hashlib.sha1(b'blob 3\0abc').hexdigest())}
            self.assertEqual(provider_audit.verify_snapshot(root,pins),{'payload':'verified'})
            (root/'payload').write_bytes(b'xyz')
            self.assertEqual(provider_audit.verify_snapshot(root,pins),{'payload':'git-blob-sha1-mismatch'})
    def test_exact_components_expose_unverified_optional_files(self):
        import hashlib
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp); folder=root/'tokenizer';folder.mkdir()
            (folder/'config.json').write_bytes(b'abc');(folder/'added_tokens.json').write_bytes(b'extra')
            pins={'tokenizer/config.json':(3,hashlib.sha256(b'abc').hexdigest())}
            self.assertEqual(provider_audit.verify_snapshot(root,pins,exact_components=True),{
                'tokenizer/config.json':'verified','tokenizer/added_tokens.json':'unverified-component-entry'})
            self.assertEqual(provider_audit.verify_snapshot(root,pins),{'tokenizer/config.json':'verified'})
    def test_manifest_drift_detected(self):
        import json
        with tempfile.TemporaryDirectory() as folder:
            path=pathlib.Path(folder)/'manifest.json'; data=json.loads(provider_audit.MANIFEST.read_text())
            next(p for p in data['providers'] if p['id']=='shap-e')['modelWeights']['files'][0]['sha256']='0'*64
            path.write_text(json.dumps(data))
            self.assertIn('shap-e:pins',provider_audit.audit_manifest(path))
    def test_readiness_reports_specific_blockers_without_claiming_inference(self):
        with patch.object(provider_audit.Sandbox,'probe',return_value=(False,'namespace-not-available')),patch.dict('os.environ',{'SCULTA_SHAPE_E_SNAPSHOT':'','SCULTA_TRIPOSR_CODE':'','SCULTA_TRIPOSR_SNAPSHOT':'','SCULTA_SDXL_LICENSE_ACCEPTED':'0','SCULTA_SDXL_SNAPSHOT':''}):
            report=provider_audit.local_report()
        entries={r['id']:r for r in report['providers']}
        for name,entry in entries.items():
            self.assertIn('namespace-not-available',entry['blockers'])
            self.assertIn('snapshot-not-configured',entry['blockers'])
            self.assertFalse(entry['inferenceVerified'])
        self.assertIn('operator-license-consent-missing',entries['sdxl-material']['blockers'])
        self.assertIn('source-checkout-not-configured',entries['triposr']['blockers'])
    def test_license_provenance_drift_is_not_silently_accepted(self):
        import json
        with tempfile.TemporaryDirectory() as folder:
            path=pathlib.Path(folder)/'manifest.json';data=json.loads(provider_audit.MANIFEST.read_text())
            entry=next(p for p in data['providers'] if p['id']=='shap-e')
            entry['modelWeights']['license']='unknown';entry['modelWeights']['source']='https://example.invalid';entry['modelWeights']['trainingDataRightsVerified']=True
            path.write_text(json.dumps(data))
            errors=provider_audit.audit_manifest(path)
            for label in ('shap-e:license','shap-e:model-source','shap-e:training-data'):
                self.assertIn(label,errors)
    def test_default_report_never_checks_weights(self):
        with patch.object(provider_audit,'verify_snapshot',side_effect=AssertionError('Unexpected file verification')):
            report=provider_audit.local_report()
            self.assertFalse(report['inferenceVerified'])
            self.assertEqual(len(report['providers']),3)
if __name__=='__main__':unittest.main()
