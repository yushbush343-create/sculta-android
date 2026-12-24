import importlib.util,json,pathlib,struct,tempfile,unittest
source=pathlib.Path(__file__).resolve().parents[1]/'scripts/gap14-artifact-audit.py'
spec=importlib.util.spec_from_file_location('artifact_audit',source)
audit=importlib.util.module_from_spec(spec);spec.loader.exec_module(audit)
class Tests(unittest.TestCase):
    def fixture(self,folder,mutate=lambda x:None,binary=b"\0"*12):
        doc={'asset':{'version':'2.0'},'buffers':[{'byteLength':12}],'bufferViews':[{'buffer':0,'byteLength':12}],
             'accessors':[{'bufferView':0,'count':3,'componentType':5126,'type':'SCALAR'}],'meshes':[{'primitives':[{'attributes':{'POSITION':0}}]}]}
        mutate(doc);raw=json.dumps(doc).encode();raw+=b' '*(-len(raw)%4);payload=struct.pack('<II',len(raw),0x4e4f534a)+raw+struct.pack('<II',len(binary),0x004e4942)+binary
        path=folder/'test.glb';path.write_bytes(struct.pack('<4sII',b'glTF',2,12+len(payload))+payload);return path
    def test_valid_local_only_fixture_and_checksum(self):
        with tempfile.TemporaryDirectory() as d:
            folder=pathlib.Path(d);file=self.fixture(folder)
            self.assertEqual(audit.parse_glb(file)['triangles'],1)
            self.assertEqual(len(audit.audit_directory(folder,{file.name:audit.record(file)})),1)
            with self.assertRaises(ValueError):audit.audit_directory(folder,{file.name:{'bytes':1,'sha256':'bad'}})
    def test_external_uri_and_out_of_range_buffer_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            folder=pathlib.Path(d)
            for change in (lambda x:x['buffers'][0].update(uri='https://example.invalid/data.bin'),
                           lambda x:x['bufferViews'][0].update(byteOffset=13),
                           lambda x:x['meshes'][0]['primitives'][0].update(indices=7),
                           lambda x:x['accessors'][0].update(count=100)):
                with self.assertRaises(ValueError):audit.parse_glb(self.fixture(folder,change))
    def test_sparse_accessor_indices_and_values_are_bounded_and_ordered(self):
        with tempfile.TemporaryDirectory() as d:
            folder=pathlib.Path(d)
            def add_sparse(doc):
                doc['buffers'][0]['byteLength']=16
                doc['bufferViews']=[{'buffer':0,'byteLength':2},{'buffer':0,'byteOffset':4,'byteLength':12}]
                doc['accessors'][0].pop('bufferView')
                doc['accessors'][0]['sparse']={'count':2,'indices':{'bufferView':0,'componentType':5121},'values':{'bufferView':1}}
            good=bytes([0,2])+b'\0'*14
            self.assertEqual(audit.parse_glb(self.fixture(folder,add_sparse,good))['triangles'],1)
            for indices in ([2,0],[1,1],[0,3]):
                with self.assertRaises(ValueError):audit.parse_glb(self.fixture(folder,add_sparse,bytes(indices)+b'\0'*14))
            def bad_values(doc):
                add_sparse(doc);doc['accessors'][0]['sparse']['values']['byteOffset']=8
            with self.assertRaises(ValueError):audit.parse_glb(self.fixture(folder,bad_values,good))
    def test_fbx_signature_only_is_explicitly_distinguished_from_structural_validation(self):
        with tempfile.TemporaryDirectory() as d:
            folder=pathlib.Path(d);file=folder/'test.fbx'
            file.write_bytes(b'Kaydara FBX Binary  \0\x1a\0'+struct.pack('<I',7400)+b'\0'*64)
            entry=audit.audit_directory(folder)[0]
            self.assertEqual(entry['fbxVersion'],7400)
            self.assertFalse(entry['structuralVerification'])
            self.assertIn('signature',entry['verification'])
            for data in (b'not FBX',b'Kaydara FBX Binary  \0\x1a\0'+struct.pack('<I',1)):
                file.write_bytes(data)
                with self.assertRaises(ValueError):audit.audit_directory(folder)
    def test_truncation_and_symlink_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            folder=pathlib.Path(d);file=self.fixture(folder); file.write_bytes(file.read_bytes()[:-1])
            with self.assertRaises(ValueError):audit.parse_glb(file)
            target=folder/'link.glb';target.symlink_to(file)
            with self.assertRaises(ValueError):audit.parse_glb(target)
if __name__=='__main__': unittest.main()
