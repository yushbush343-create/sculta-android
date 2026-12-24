"""Synthetic metric landmark camera alignment, known pose and false correspondences."""
import unittest,sys
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"ai-worker"))
from reconstruction_camera import estimate_camera_transform
class PoseTest(unittest.TestCase):
    def test_rigid_landmark_pose_robust_to_single_outlier(self):
        cam=np.random.default_rng(11).normal(size=(12,3))*.3+[0,0,-2]
        angle=.31
        rot=np.array([[np.cos(angle),0,np.sin(angle)],[0,1,0],[-np.sin(angle),0,np.cos(angle)]])
        trans=np.array([.14,.03,.22]);world=cam@rot.T+trans;world[2]+=[.5,.2,-.3]
        result=estimate_camera_transform({"cameraPoints":cam.tolist(),"worldPoints":world.tolist(),"threshold":.005},lambda:False)
        np.testing.assert_allclose(np.array(result["rotation"]).reshape(3,3),rot,atol=1e-9)
        np.testing.assert_allclose(result["translation"],trans,atol=1e-9)
        self.assertEqual(result["inliers"],11);self.assertLess(result["rmsResidual"],1e-9)
    def test_duplicate_landmarks_cannot_inflate_consensus(self):
        # Three distinct points repeated; cannot masquerade as four or more measured landmarks.
        a=[[0,0,-2],[1,0,-2],[0,1,-2]]*3
        with self.assertRaisesRegex(ValueError,"distinct"):
            estimate_camera_transform({"cameraPoints":a,"worldPoints":a,"threshold":.01},lambda:False)
    def test_degenerate_and_scale_mismatch_refused(self):
        p=np.column_stack((np.arange(8),np.zeros(8),np.zeros(8))).tolist()
        with self.assertRaises(ValueError):estimate_camera_transform({"cameraPoints":p,"worldPoints":p,"threshold":.01},lambda:False)
        a=np.random.default_rng(8).normal(size=(10,3))
        with self.assertRaises(ValueError):estimate_camera_transform({"cameraPoints":a.tolist(),"worldPoints":(a*2).tolist(),"threshold":.01},lambda:False)
if __name__=="__main__":unittest.main()
