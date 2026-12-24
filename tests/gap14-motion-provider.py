import json, pathlib, tempfile, sys, unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / 'ai-worker'))
from providers.motion_reference import ReferenceMotion, normalize_motion
rest={'position':[0,1,0],'quaternion':[0,0,0,1],'scale':[1,1,1]}
fixture={'version':1,'rig':{'bones':[{'id':'hips','parentId':None,'restTransform':rest}]},'fps':30,'duration':1,'tracks':[{'objectId':'hips','keyframes':[{'time':0,'transform':rest},{'time':1,'transform':{**rest,'position':[0,1,1]}}]}]}
class MotionTest(unittest.TestCase):
 def test_worker_real_normalization(self):
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d); f=p/'input.json';f.write_text(json.dumps(fixture));out=ReferenceMotion().run('motion',{}, {'reference':f},0,p,lambda *_:None,lambda:False)
   self.assertEqual(out['metrics']['keys'],2)
   self.assertEqual(json.loads((p/'motion.json').read_text())['tracks'],fixture['tracks'])
 def test_refuse_duplicate_or_out_of_bounds_keys(self):
  with self.assertRaises(ValueError): normalize_motion({**fixture,'duration':.5})
  with self.assertRaises(ValueError): normalize_motion({**fixture,'tracks':[fixture['tracks'][0],fixture['tracks'][0]]})
 def test_refuse_unsafe_extra_files_and_cancellation(self):
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d);f=p/'input.json';f.write_text(json.dumps(fixture))
   with self.assertRaises(ValueError): ReferenceMotion().run('motion',{'path':'/tmp'}, {'reference':f},0,p,lambda *_:None,lambda:False)
   with self.assertRaises(RuntimeError): ReferenceMotion().run('motion',{}, {'reference':f},0,p,lambda *_:None,lambda:True)
if __name__=='__main__':unittest.main()
