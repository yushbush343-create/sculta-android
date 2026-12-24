"""Original synthetic rectified stereo benchmark: no learned or hidden geometry."""
import tempfile, unittest, sys, json
from pathlib import Path
import numpy as np
from PIL import Image
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"ai-worker"))
from providers.reconstruction_stereo import Stereo, suppress_overlapping_centroids

class StereoTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.out=Path(self.tmp.name)
        self.w,self.h=96,64
        self.left=np.random.default_rng(27).integers(20,245,(self.h,self.w,3),dtype=np.uint8)
        self.right=np.zeros_like(self.left)
        # Two textured planes with integer disparities: upper 6px, lower 12px.
        for rows,d in [(slice(0,32),6),(slice(32,64),12)]:
            self.right[rows,:-d]=self.left[rows,d:]
        self.files={k:self.out/(k+".png") for k in ("l","r")}
        self.save()
        self.input={"stereo":{"left":"l","right":"r","fx":120,"fy":120,"cx":48,"cy":32,"baseline":.1,"minDisparity":2,"maxDisparity":18}}
    def tearDown(self): self.tmp.cleanup()
    def save(self):
        Image.fromarray(self.left).save(self.files["l"])
        Image.fromarray(self.right).save(self.files["r"])
    def runjob(self,cancel=lambda:False):
        out=self.out/"result";out.mkdir(exist_ok=True)
        return Stereo().run("multiview-to-3d",self.input,self.files,3,out,lambda *_:None,cancel)
    def test_recovers_metric_depth_and_rejects_depth_bridge(self):
        result=self.runjob()
        mesh=json.loads((self.out/"result/asset.mesh.json").read_text())
        p=np.array(mesh["positions"]).reshape(-1,3); triangles=np.array(mesh["indices"]).reshape(-1,3)
        self.assertGreater(result["metrics"]["consistentMatchFraction"],.7)
        self.assertGreater(len(triangles),1000)
        self.assertLess(np.median(abs(p[p[:,1]>0.15,2]+2)),.06)
        self.assertLess(np.median(abs(p[p[:,1]<-.08,2]+1)),.06)
        self.assertLess(np.max(np.ptp(p[triangles,2],axis=1)),.25)
        self.assertEqual(len(mesh["colors"]),len(mesh["positions"]))
    def test_automatic_vertical_registration(self):
        # A crop/rectification error offsets right-hand observations 3 rows down.
        displaced=np.zeros_like(self.right);displaced[3:]=self.right[:-3]
        self.right=displaced;self.save()
        self.input["stereo"]["autoVerticalRegistration"]=True
        result=self.runjob()
        self.assertEqual(result["metrics"]["verticalRegistration"]["offsetPixels"],3)
        self.assertGreater(result["metrics"]["consistentMatchFraction"],.65)
        self.assertEqual(result["metrics"]["depthRange"],[1,2])
    def test_multiple_baselines_fuse_one_surface(self):
        another=np.zeros_like(self.left)
        for rows,d in [(slice(0,32),9),(slice(32,64),18)]:another[rows,:-d]=self.left[rows,d:]
        self.files["r2"]=self.out/"r2.png"
        Image.fromarray(another).save(self.files["r2"])
        self.input["stereo"]["partners"]=[{"right":"r2","baseline":.15,"minDisparity":2,"maxDisparity":24}]
        result=self.runjob()
        self.assertEqual(result["metrics"]["cameraCount"],3)
        self.assertGreater(result["metrics"]["fusedOverlapFraction"],.6)
        self.assertEqual(result["metrics"]["depthRange"],[1.,2.])
        self.assertLess(result["metrics"]["vertices"],self.w*self.h)
    def test_translated_groups_merge_coincident_plane(self):
        # same physical textured plane, reference translated 0.1 unit to +X.
        # At Z=2, fx=120 this translates image by 6 pixels.
        left=np.random.default_rng(10).integers(20,245,(64,96,3),dtype=np.uint8)
        source=np.pad(left,((0,0),(0,20),(0,0)),mode="wrap")
        for key,offset in [("l",0),("r",6),("l2",6),("r2",12)]:
            self.files[key]=self.out/(key+".png")
            Image.fromarray(source[:,offset:offset+96]).save(self.files[key])
        a={**self.input["stereo"]}
        b={**a,"left":"l2","right":"r2"}
        self.input={"groups":[{"stereo":a,"cameraToWorld":{"rotation":[1,0,0,0,1,0,0,0,1],"translation":[0,0,0]}},
                              {"stereo":b,"cameraToWorld":{"rotation":[1,0,0,0,1,0,0,0,1],"translation":[.1,0,0]}}],"voxelSize":.01}
        result=self.runjob()
        self.assertEqual(result["metrics"]["groups"],2)
        self.assertGreater(result["metrics"]["mergedVertices"],3000)
        mesh=json.loads((self.out/"result/asset.mesh.json").read_text())
        vertices=np.asarray(mesh["positions"]).reshape(-1,3)
        self.assertGreater(np.ptp(vertices[:,0]),1.4)
        self.assertLess(np.max(abs(vertices[:,2]+2)),.001)
        tri=np.asarray(mesh["indices"]).reshape(-1,3)
        self.assertEqual(len(set(tuple(sorted(row)) for row in tri)),len(tri))
        self.assertGreater(result["metrics"]["duplicateTrianglesRemoved"],5000)
        self.input["groups"][1]["cameraToWorld"]["rotation"][0]=-1
        with self.assertRaisesRegex(ValueError,"right-handed"):self.runjob()
    def test_subpixel_offset_same_sheet_overlap_is_reduced(self):
        source=np.random.default_rng(13).integers(25,235,(64,120,3),dtype=np.uint8)
        # The second reference lies at 6.5px shift; interpolation simulates the image sample.
        shifted=((source[:,6:-1].astype(float)+source[:,7:].astype(float))/2).astype(np.uint8)
        for key,a in [("l",source[:,:96]),("r",source[:,6:102]),("l2",shifted[:,:96]),("r2",shifted[:,6:102])]:
            self.files[key]=self.out/(key+".png");Image.fromarray(a).save(self.files[key])
        a=self.input["stereo"]; b={**a,"left":"l2","right":"r2"}
        identity=[1,0,0,0,1,0,0,0,1]
        self.input={"groups":[{"stereo":a,"cameraToWorld":{"rotation":identity,"translation":[0,0,0]}},
                              {"stereo":b,"cameraToWorld":{"rotation":identity,"translation":[6.5*2/120,0,0]}}],"voxelSize":.001}
        result=self.runjob()
        self.assertGreater(result["metrics"]["overlapTrianglesRemoved"],7000)
        self.assertLess(result["metrics"]["triangles"],13000)
        mesh=json.loads((self.out/"result/asset.mesh.json").read_text())
        p=np.array(mesh["positions"]).reshape(-1,3);t=np.array(mesh["indices"]).reshape(-1,3)
        self.assertLess(np.max(abs(p[:,2]+2)),.001)
        self.assertLess(np.linalg.norm(np.cross(p[t[:,1]]-p[t[:,0]],p[t[:,2]]-p[t[:,0]]),axis=1).sum()/2,1.9)
    def test_overlap_filter_preserves_opposed_and_separated_sheets(self):
        p=np.array([[0,0,0],[2,0,0],[0,2,0],[.2,.2,0],[.5,.2,0],[.2,.5,0],
                    [.2,.2,.1],[.5,.2,.1],[.2,.5,.1]],float)
        t=np.array([[0,1,2],[3,4,5],[3,5,4],[6,7,8]])
        kept=suppress_overlapping_centroids(p,t,np.array([0,1,1,1]),.01,lambda:False)
        self.assertEqual(kept.tolist(),[True,False,True,True])
    def test_ambiguous_registration_refused(self):
        self.left[:]=128;self.right[:]=128;self.save()
        self.input["stereo"]["autoVerticalRegistration"]=True
        with self.assertRaisesRegex(ValueError,"registration"):self.runjob()
    def test_ambiguous_texture_refused(self):
        self.left[:]=128;self.right[:]=128;self.save()
        with self.assertRaises(ValueError): self.runjob()
    def test_bad_calibration_and_cancelled(self):
        self.input["stereo"]["baseline"]=0
        with self.assertRaises(ValueError): self.runjob()
        with self.assertRaises(InterruptedError): self.runjob(lambda:True)
if __name__=="__main__": unittest.main()
