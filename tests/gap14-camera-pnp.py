"""Calibrated image-pixel correspondences to noncoplanar known world points."""
import sys,unittest
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"ai-worker"))
from reconstruction_camera import estimate_image_pose, match_anchor_landmarks
class ImagePoseTest(unittest.TestCase):
    def fixture(self):
        rng=np.random.default_rng(49)
        camera=rng.uniform([-1,-.7,-4],[1,.7,-2],size=(22,3))
        angle=.27;r=np.array([[np.cos(angle),0,np.sin(angle)],[0,1,0],[-np.sin(angle),0,np.cos(angle)]])
        t=np.array([.2,-.1,.15]);world=camera@r.T+t
        uv=np.column_stack((240*camera[:,0]/-camera[:,2]+160,120-240*camera[:,1]/-camera[:,2]))
        uv[2]+=[40,-30];uv[12]+=[-35,22]
        inp={"imagePoints":uv.tolist(),"worldPoints":world.tolist(),"threshold":.5}
        intrinsics={"fx":240,"fy":240,"cx":160,"cy":120}
        return inp,intrinsics,r,t
    def test_known_pose_two_false_matches(self):
        inp,k,r,t=self.fixture();q=estimate_image_pose(inp,k,lambda:False)
        self.assertEqual(q["inliers"],20)
        np.testing.assert_allclose(q["rotation"],r.ravel(),atol=1e-6)
        np.testing.assert_allclose(q["translation"],t,atol=1e-6)
        self.assertLess(q["rmsResidualPixels"],1e-5)
    def test_anchored_patch_matching_rejects_distractor_and_estimates_pose(self):
        pixels,k,r,t=self.fixture()
        world=np.asarray(pixels["worldPoints"])
        camera=(world-t)@r
        target_uv=np.column_stack((240*camera[:,0]/-camera[:,2]+160,120-240*camera[:,1]/-camera[:,2]))
        # Build sparse 9x9 unique feature stamps into synthetic 320x240 captures.
        ref=np.zeros((240,320),np.float32);target=ref.copy()
        anchors=[];wp=[];rng=np.random.default_rng(7)
        # Select separated target samples deterministically; use 22 known noncoplanar points.
        for i,(u,v) in enumerate(target_uv):
            x,y=map(int,np.rint([u,v]))
            if not (8<x<312 and 8<y<232):continue
            if any(abs(x-p[0])<10 and abs(y-p[1])<10 for p in [a for a in anchors]):continue
            patch=rng.uniform(0,255,(9,9)).astype(np.float32)
            ref[y-4:y+5,x-4:x+5]=patch;target[y-4:y+5,x-4:x+5]=patch
            anchors.append([x,y]);wp.append(world[i])
        self.assertGreater(len(anchors),12)
        result=match_anchor_landmarks(ref,target,{"referencePoints":anchors,"worldPoints":np.array(wp).tolist(),"radius":6,"threshold":1.5},lambda:False)
        self.assertGreaterEqual(result["matches"],12)
        q=estimate_image_pose(result["landmarks"],k,lambda:False)
        self.assertLess(q["rmsResidualPixels"],.75)
        np.testing.assert_allclose(q["translation"],t,atol=.02)
        # Exactly repeated texture must not report reliable matching.
        target[:]=128
        with self.assertRaises(ValueError):match_anchor_landmarks(ref,target,{"referencePoints":anchors,"worldPoints":np.array(wp).tolist(),"radius":6,"threshold":1.5},lambda:False)
    def test_anchor_rejects_repeated_patterns_occlusion_and_bad_target_hint(self):
        rng=np.random.default_rng(4)
        tile=rng.uniform(0,255,(12,12)).astype(np.float32)
        ref=np.tile(tile,(8,8));target=ref.copy()
        anchors=[[x,y] for y in (18,42,66) for x in (18,42,66)]
        wp=rng.normal(size=(9,3)).tolist()
        data={"referencePoints":anchors,"worldPoints":wp,"radius":16,"threshold":.5}
        with self.assertRaises(ValueError):match_anchor_landmarks(ref,target,data,lambda:False)
        # Occlusion or off-image hints cannot fabricate enough correspondences.
        target[:]=0
        with self.assertRaises(ValueError):match_anchor_landmarks(ref,target,data,lambda:False)
        with self.assertRaises(ValueError):match_anchor_landmarks(ref,ref,{**data,"targetHints":[[1000,1000]]*9},lambda:False)
        with self.assertRaises(ValueError):match_anchor_landmarks(ref,ref,{**data,"radius":1000},lambda:False)
    def test_planar_duplicate_and_bad_intrinsics_refuse(self):
        inp,k,r,t=self.fixture()
        with self.assertRaisesRegex(ValueError,"intrinsics"):estimate_image_pose(inp,{**k,"fx":0},lambda:False)
        p=np.asarray(inp["worldPoints"]);p[:,2]=-3;inp["worldPoints"]=p.tolist()
        with self.assertRaises(ValueError):estimate_image_pose(inp,k,lambda:False)
if __name__=="__main__":unittest.main()
