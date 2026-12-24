import unittest,sys,pathlib,tempfile,json,zipfile
import numpy as np
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'ai-worker'))
from providers.motion_npz import normalize_npz
rest=lambda p:{'position':p,'quaternion':[0,0,0,1],'scale':[1,1,1]}
rig={'bones':[{'id':'hips','parentId':None,'restTransform':rest([0,1,0])},{'id':'spine','parentId':'hips','restTransform':rest([0,.3,0])}]}
manifest={'version':1,'format':'sculta-motion-npz','rig':rig,'fps':30,'coordinates':'right-handed-y-up-z-forward-metres'}
class TestMotionNPZ(unittest.TestCase):
 def test_real_numeric_archive(self):
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d)/'motion.npz'
   rot=np.tile(np.eye(3,dtype=np.float32),(3,2,1,1));rot[1,1]=[[0,-1,0],[1,0,0],[0,0,1]]
   np.savez_compressed(p,local_rot_mats=rot,root_positions=np.array([[0,1,0],[0,1,.1],[0,1,.2]],dtype=np.float32))
   result,proof=normalize_npz(p,manifest)
   self.assertEqual(len(result['tracks']),2)
   self.assertAlmostEqual(result['tracks'][0]['keyframes'][-1]['transform']['position'][2],.2)
   self.assertAlmostEqual(result['tracks'][1]['keyframes'][1]['transform']['quaternion'][2],2**-.5)
   self.assertEqual(proof['frames'],3)
   self.assertEqual(len(proof['sha256']),64)
 def test_reject_bad_shapes_object_pickle_and_missing_basis(self):
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d)/'motion.npz'
   np.savez(p,local_rot_mats=np.array([object()],dtype=object),root_positions=np.zeros((3,3)))
   with self.assertRaises(ValueError):normalize_npz(p,manifest)
   np.savez(p,local_rot_mats=np.tile(np.eye(3),(3,3,1,1)),root_positions=np.zeros((3,3)))
   with self.assertRaises(ValueError):normalize_npz(p,manifest)
   with self.assertRaises(ValueError):normalize_npz(p,{**manifest,'coordinates':'unknown'})
   np.savez(p,local_rot_mats=np.tile(np.eye(3),(3,2,1,1)),root_positions=np.zeros((3,3)),payload=np.zeros(1))
   with self.assertRaises(ValueError):normalize_npz(p,manifest)
 def test_archive_duplicate_huge_header_and_reflection(self):
  import io,warnings
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d)/'motion.npz'
   def array(data):
    stream=io.BytesIO();np.save(stream,data,allow_pickle=False);return stream.getvalue()
   roots=array(np.zeros((3,3)));rot=array(np.tile(np.eye(3),(3,2,1,1)))
   with warnings.catch_warnings():
    warnings.simplefilter('ignore')
    with zipfile.ZipFile(p,'w',zipfile.ZIP_DEFLATED) as z:
     z.writestr('local_rot_mats.npy',rot);z.writestr('root_positions.npy',roots);z.writestr('root_positions.npy',roots)
   with self.assertRaises(ValueError):normalize_npz(p,manifest)
   forged=io.BytesIO()
   np.lib.format.write_array_header_1_0(forged,{'descr':'<f4','fortran_order':False,'shape':(1000000000,2,3,3)})
   with zipfile.ZipFile(p,'w',zipfile.ZIP_DEFLATED) as z:
    z.writestr('local_rot_mats.npy',forged.getvalue());z.writestr('root_positions.npy',roots)
   with self.assertRaises(ValueError):normalize_npz(p,manifest)
   rot=np.tile(np.eye(3),(3,2,1,1));rot[2,1,0,0]=-1
   np.savez_compressed(p,local_rot_mats=rot,root_positions=np.zeros((3,3)))
   with self.assertRaises(ValueError):normalize_npz(p,manifest)
   with self.assertRaises(RuntimeError):normalize_npz(p,manifest,cancelled=lambda:True)
if __name__=='__main__':unittest.main()
