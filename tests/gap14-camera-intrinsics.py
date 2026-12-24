"""Known 3D target camera calibration, no real hidden geometry assumptions."""
import sys,unittest
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"ai-worker"))
from reconstruction_camera import calibrate_camera
class CalibrationTest(unittest.TestCase):
    def data(self):
        rng=np.random.default_rng(61);cam=rng.uniform([-.8,-.6,-4],[.8,.6,-2],(26,3))
        a=.3;rot=np.array([[np.cos(a),0,np.sin(a)],[0,1,0],[-np.sin(a),0,np.cos(a)]])
        t=np.array([.2,.1,.3]);world=cam@rot.T+t
        k={"fx":280,"fy":260,"cx":150,"cy":115}
        uv=np.column_stack((k["fx"]*cam[:,0]/-cam[:,2]+k["cx"],k["cy"]-k["fy"]*cam[:,1]/-cam[:,2]))
        uv[4]+=[20,-12];uv[17]+=[-25,15]
        return {"imagePoints":uv.tolist(),"worldPoints":world.tolist(),"threshold":.75},k,rot,t
    def test_calibration_recovers_unknown_optics_pose_with_outliers(self):
        data,k,r,t=self.data();result=calibrate_camera(data,(320,240),lambda:False)
        self.assertEqual(result["inliers"],24)
        self.assertLess(result["rmsResidualPixels"],1e-5)
        self.assertLess(max(abs(result["intrinsics"][x]-k[x]) for x in k),1e-4)
        np.testing.assert_allclose(result["rotation"],r.ravel(),atol=1e-5)
        np.testing.assert_allclose(result["translation"],t,atol=1e-5)
    def test_held_out_reprojection_and_wrong_initial_intrinsics(self):
        data,k,r,t=self.data();data["fx"]=1;data["fy"]=1;data["cx"]=1;data["cy"]=1
        result=calibrate_camera(data,(320,240),lambda:False)
        rng=np.random.default_rng(42);cam=rng.uniform([-.7,-.5,-4],[.7,.5,-2],(15,3))
        world=cam@r.T+t
        got_r=np.array(result["rotation"]).reshape(3,3);got_t=np.array(result["translation"])
        rec=(world-got_t)@got_r;ki=result["intrinsics"]
        measured=np.column_stack((k["fx"]*cam[:,0]/-cam[:,2]+k["cx"],k["cy"]-k["fy"]*cam[:,1]/-cam[:,2]))
        predicted=np.column_stack((ki["fx"]*rec[:,0]/-rec[:,2]+ki["cx"],ki["cy"]-ki["fy"]*rec[:,1]/-rec[:,2]))
        self.assertLess(np.max(np.linalg.norm(predicted-measured,axis=1)),1e-5)
        # Back-facing mirrored coordinate correspondences cannot be interpreted as proper calibrated pose.
        malicious={**data,"worldPoints":[[-x,y,z] for x,y,z in data["worldPoints"]]}
        with self.assertRaises(ValueError):calibrate_camera(malicious,(320,240),lambda:False)
    def test_refuse_planar_target_and_out_of_frame(self):
        data,*_=self.data()
        data["imagePoints"][0]=[800,40]
        with self.assertRaisesRegex(ValueError,"frame"):calibrate_camera(data,(320,240),lambda:False)
        data,*_=self.data();data["worldPoints"]=[[x,y,0] for x,y,z in data["worldPoints"]]
        with self.assertRaises(ValueError):calibrate_camera(data,(320,240),lambda:False)
if __name__=="__main__":unittest.main()
