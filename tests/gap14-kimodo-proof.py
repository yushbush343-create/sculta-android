import json,pathlib,sys,tempfile,unittest,hashlib
import numpy as np
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'ai-worker'))
from providers.motion_kimodo import verify_external_run, MODEL, CHECKPOINT_REVISION, CHECKPOINT_SHA256
class KimodoProof(unittest.TestCase):
 def fixture(self,path):
  p=path/'motion.npz';np.savez_compressed(p,local_rot_mats=np.tile(np.eye(3,dtype=np.float32),(31,77,1,1)),root_positions=np.array([[0,1,i*.01] for i in range(31)],np.float32))
  bones=[]
  for i in range(77):bones.append({'id':'joint'+str(i),'parentId':None if i==0 else 'joint0','restTransform':{'position':[0,1,0] if i==0 else [.01*i,.05,0],'quaternion':[0,0,0,1],'scale':[1,1,1]}})
  rig={'version':1,'format':'sculta-motion-npz','coordinates':'right-handed-y-up-z-forward-metres','fps':30,'rig':{'bones':bones}}
  claim={'version':1,'model':MODEL,'checkpointRevision':CHECKPOINT_REVISION,'checkpointSha256':CHECKPOINT_SHA256,'sourceRevision':'a'*40,'runtimeLockSha256':'b'*64,'inputRightsConfirmed':True,'licenseReviewed':True,'prompt':'A person waves.','seed':123,'diffusionSteps':100,'frames':31,'artifactSha256':hashlib.sha256(p.read_bytes()).hexdigest(),'skeletonSha256':hashlib.sha256(json.dumps(rig,sort_keys=True,separators=(',',':')).encode()).hexdigest()}
  return p,rig,claim
 def test_operator_claim_does_not_turn_synthetic_data_into_inference(self):
  with tempfile.TemporaryDirectory() as d:
   p,rig,claim=self.fixture(pathlib.Path(d));motion,proof=verify_external_run(p,rig,claim)
   self.assertEqual(proof['status'],'external-claim-not-inference-verified')
   self.assertFalse(proof['learnedInferenceVerified'])
   self.assertEqual(len(motion['tracks']),77)
 def test_reject_unpinned_mismatched_or_unreviewed(self):
  with tempfile.TemporaryDirectory() as d:
   p,rig,claim=self.fixture(pathlib.Path(d))
   for change in [{'checkpointRevision':'main'},{'checkpointSha256':'0'*64},{'artifactSha256':'0'*64},{'skeletonSha256':'0'*64},{'sourceRevision':'main'},{'licenseReviewed':False},{'inputRightsConfirmed':False},{'frames':30},{'prompt':' '},{'diffusionSteps':0}]:
    with self.assertRaises(ValueError):verify_external_run(p,rig,{**claim,**change})
if __name__=='__main__':unittest.main()
