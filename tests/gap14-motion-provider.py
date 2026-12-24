import json, pathlib, tempfile, sys, unittest, math
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / 'ai-worker'))
from providers.motion_reference import ReferenceMotion, normalize_motion, normalize_matrix_motion
rest={'position':[0,1,0],'quaternion':[0,0,0,1],'scale':[1,1,1]}
fixture={'version':1,'rig':{'bones':[{'id':'hips','parentId':None,'restTransform':rest}]},'fps':30,'duration':1,'tracks':[{'objectId':'hips','keyframes':[{'time':0,'transform':rest},{'time':1,'transform':{**rest,'position':[0,1,1]}}]}]}
class MotionTest(unittest.TestCase):
 def test_worker_real_normalization(self):
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d); f=p/'input.json';f.write_text(json.dumps(fixture));out=ReferenceMotion().run('motion',{}, {'reference':f},0,p,lambda *_:None,lambda:False)
   self.assertEqual(out['metrics']['keys'],2)
   self.assertEqual(json.loads((p/'motion.json').read_text())['tracks'],fixture['tracks'])
 def test_refuse_duplicate_or_out_of_bounds_keys(self):
  tracks=[{'objectId':'hips','keyframes':[{'time':-.5,'transform':rest},{'time':1,'transform':rest}]}]
  with self.assertRaises(ValueError): normalize_motion({**fixture,'tracks':tracks})
  with self.assertRaises(ValueError): normalize_motion({**fixture,'duration':.5})
  with self.assertRaises(ValueError): normalize_motion({**fixture,'tracks':[fixture['tracks'][0],fixture['tracks'][0]]})
 def test_refuse_unsafe_extra_files_and_cancellation(self):
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d);f=p/'input.json';f.write_text(json.dumps(fixture))
   with self.assertRaises(ValueError): ReferenceMotion().run('motion',{'path':'/tmp'}, {'reference':f},0,p,lambda *_:None,lambda:False)
   with self.assertRaises(RuntimeError): ReferenceMotion().run('motion',{}, {'reference':f},0,p,lambda *_:None,lambda:True)
 def test_matrix_rotation_adapter_converts_absolute_local_transforms(self):
  I=[1,0,0,0,1,0,0,0,1]
  Z=[0,-1,0,1,0,0,0,0,1]
  data={'version':1,'format':'local-rotation-matrices','rig':fixture['rig'],'fps':30,
        'rootTranslations':[[0,1,0],[0,1,1]],'jointRotations':[[I],[Z]]}
  out=normalize_matrix_motion(data)
  self.assertAlmostEqual(out['duration'],1/30)
  self.assertEqual(out['tracks'][0]['keyframes'][1]['transform']['position'],[0,1,1])
  q=out['tracks'][0]['keyframes'][1]['transform']['quaternion']
  self.assertAlmostEqual(q[2],2**-.5);self.assertAlmostEqual(q[3],2**-.5)
  for matrix in ([1,0,0,0,-1,0,0,0,1],[2,0,0,0,1,0,0,0,1],[1,0,0,0,1,0,0,0,float('nan')]):
   with self.assertRaises(ValueError):normalize_matrix_motion({**data,'jointRotations':[[I],[matrix]]})
  with self.assertRaises(ValueError):normalize_matrix_motion({**data,'rootTranslations':[[0,0,0]]})
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d); f=p/'input.json';f.write_text(json.dumps(data))
   result=ReferenceMotion().run('motion',{}, {'reference':f},0,p,lambda *_:None,lambda:False)
   self.assertEqual(result['settings']['mode'],'reference-matrix')
   self.assertEqual(json.loads((p/'motion.json').read_text())['tracks'],out['tracks'])
 def test_matrix_continuity_and_cancellation_and_strict_json(self):
  def z(angle):
   a=math.radians(angle)
   return [math.cos(a),-math.sin(a),0,math.sin(a),math.cos(a),0,0,0,1]
  matrices=[[z(a)] for a in [170,179,181,190]]
  data={'version':1,'format':'local-rotation-matrices','rig':fixture['rig'],'fps':30,
        'rootTranslations':[[i,1,0] for i in range(4)],'jointRotations':matrices}
  out=normalize_matrix_motion(data)
  transforms=[k['transform'] for k in out['tracks'][0]['keyframes']]
  self.assertEqual([t['position'][0] for t in transforms],[0,1,2,3])
  for a,b in zip(transforms,transforms[1:]):
   self.assertGreater(sum(x*y for x,y in zip(a['quaternion'],b['quaternion'])),.99)
  with self.assertRaises(RuntimeError):normalize_matrix_motion(data,cancelled=lambda:True)
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d);f=p/'input.json'
   for raw in ['{"version":1,"version":1}',json.dumps(fixture)[:-1]+',"unknown":NaN}']:
    f.write_text(raw)
    with self.assertRaises(ValueError): ReferenceMotion().run('motion',{}, {'reference':f},0,p,lambda *_:None,lambda:False)
if __name__=='__main__':unittest.main()
