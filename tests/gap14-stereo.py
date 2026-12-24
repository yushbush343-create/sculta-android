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
    def test_observed_tsdf_extracts_metric_plane_without_unseen_caps(self):
        source=np.random.default_rng(10).integers(20,245,(64,120,3),dtype=np.uint8)
        for key,x in [("l",0),("r",6),("l2",6),("r2",12)]:
            self.files[key]=self.out/(key+".png")
            Image.fromarray(source[:,x:x+96]).save(self.files[key])
        a=self.input["stereo"]; b={**a,"left":"l2","right":"r2"}
        identity=[1,0,0,0,1,0,0,0,1]
        self.input={"groups":[{"stereo":a,"cameraToWorld":{"rotation":identity,"translation":[0,0,0]}},
                              {"stereo":b,"cameraToWorld":{"rotation":identity,"translation":[.1,0,0]}}],
                    "voxelSize":.01,"volume":{"min":[-.65,-.4,-2.2],"max":[.65,.4,-1.8],"resolution":32,"truncation":.08}}
        result=self.runjob()
        self.assertEqual(result["settings"]["method"],"observed-tsdf")
        self.assertGreater(result["metrics"]["triangles"],100)
        mesh=json.loads((self.out/"result/asset.mesh.json").read_text())
        p=np.array(mesh["positions"]).reshape(-1,3);t=np.array(mesh["indices"]).reshape(-1,3)
        self.assertLess(np.max(abs(p[:,2]+2)),.0001)
        self.assertGreater(np.ptp(p[:,0]),1.1)
        self.assertEqual(len(set(tuple(sorted(row)) for row in t)),len(t))
        self.assertGreater(result["metrics"]["boundaryEdges"],0)
        self.assertEqual(result["metrics"]["nonManifoldEdges"],0)
        # Same registered result from world/camera landmarks, including one gross outlier.
        cam=np.random.default_rng(4).normal(size=(8,3))*.2+[0,0,-2]
        world=cam+[.1,0,0];world[1]+=[.5,0,0]
        group=self.input["groups"][1]; group.pop("cameraToWorld")
        group["landmarks"]={"cameraPoints":cam.tolist(),"worldPoints":world.tolist(),"threshold":.005}
        recovered=self.runjob()
        self.assertEqual(recovered["metrics"]["landmarkRegistration"][0]["inliers"],7)
        self.assertLess(recovered["metrics"]["landmarkRegistration"][0]["rmsResidual"],1e-8)
        self.assertEqual(recovered["metrics"]["nonManifoldEdges"],0)
        # Pose from actual image pixel/world correspondences; one wrong match.
        camera=np.random.default_rng(19).uniform([-.3,-.2,-2.4],[.35,.2,-1.6],size=(12,3))
        world=camera+[.1,0,0];pixels=np.column_stack((120*camera[:,0]/-camera[:,2]+48,32-120*camera[:,1]/-camera[:,2]))
        pixels[2]+=[20,-15]
        group["landmarks"]={"imagePoints":pixels.tolist(),"worldPoints":world.tolist(),"threshold":.5}
        recovered=self.runjob();proof=recovered["metrics"]["landmarkRegistration"][0]
        self.assertEqual(proof["method"],"calibrated-pnp");self.assertEqual(proof["inliers"],11)
        self.assertLess(proof["rmsResidualPixels"],1e-5)
        self.assertEqual(recovered["metrics"]["nonManifoldEdges"],0)
        # Local anchored patch matching from a separately captured reference to group 2 left.
        raw=np.asarray(Image.open(self.files["l2"]).convert("RGB"))
        coords=[[x,y] for y in (12,24,38,50) for x in (15,35,55,75)]
        # Use known 3D calibration target positions on two depths, independent of image fixture mesh geometry.
        camera=np.array([[(x-48)*z/120,(32-y)*z/120,-z] for j,(x,y) in enumerate(coords) for z in [1.75+.12*(j%3)]])
        anchors=camera+[.1,0,0]
        self.files["anchor"]=self.out/"anchor.png";Image.fromarray(raw).save(self.files["anchor"])
        group["landmarks"]={"referenceFile":"anchor","referencePoints":coords,"worldPoints":anchors.tolist(),"radius":6,"threshold":.5}
        result=self.runjob();proof=result["metrics"]["landmarkRegistration"][0]
        self.assertEqual(proof["method"],"anchored-calibrated-pnp")
        self.assertEqual(proof["anchorMatches"]["matches"],16);self.assertGreater(proof["anchorMatches"]["meanCorrelation"],.99)
        self.assertLess(proof["rmsResidualPixels"],1e-5)
        # Unknown intrinsics from measured noncoplanar target points.
        camera=np.random.default_rng(17).uniform([-.3,-.2,-2.4],[.35,.2,-1.6],size=(20,3))
        world=camera+[.1,0,0];pixels=np.column_stack((120*camera[:,0]/-camera[:,2]+48,32-120*camera[:,1]/-camera[:,2]))
        pixels[2]+=[20,-12]
        group["landmarks"]={"imagePoints":pixels.tolist(),"worldPoints":world.tolist(),"threshold":.5,"estimateIntrinsics":True}
        group["stereo"]={**group["stereo"],"fx":95,"fy":88,"cx":40,"cy":28}
        calibrated=self.runjob();proof=calibrated["metrics"]["landmarkRegistration"][0]
        self.assertEqual(proof["method"],"metric-target-intrinsics");self.assertEqual(proof["inliers"],19)
        self.assertLess(abs(proof["intrinsics"]["fx"]-120),1e-6)
        self.assertLess(proof["rmsResidualPixels"],1e-5)
        self.assertEqual(calibrated["metrics"]["nonManifoldEdges"],0)
        self.input["volume"]["resolution"]=1000
        with self.assertRaisesRegex(ValueError,"resolution"):self.runjob()
    def test_observed_tsdf_two_depth_surfaces_no_fake_bridge(self):
        # Distinct planes along image rows; calibrated disparities 6 and 12.
        # Independently translated second reference by .1 world units.
        source=np.random.default_rng(19).integers(20,245,(64,124,3),dtype=np.uint8)
        for k,offset in [("l",0),("r",1),("l2",1),("r2",2)]:
            img=np.empty((64,96,3),np.uint8)
            for rows,d in [(slice(0,32),6),(slice(32,64),12)]:img[rows]=source[rows,offset*d:offset*d+96]
            self.files[k]=self.out/(k+".png");Image.fromarray(img).save(self.files[k])
        a=self.input["stereo"];b={**a,"left":"l2","right":"r2"}
        ident=[1,0,0,0,1,0,0,0,1]
        self.input={"groups":[{"stereo":a,"cameraToWorld":{"rotation":ident,"translation":[0,0,0]}},
                              {"stereo":b,"cameraToWorld":{"rotation":ident,"translation":[.1,0,0]}}],
                              "volume":{"min":[-.65,-.5,-2.2],"max":[.65,.5,-.8],"resolution":40,"truncation":.10}}
        result=self.runjob()
        mesh=json.loads((self.out/"result/asset.mesh.json").read_text())
        p=np.array(mesh["positions"]).reshape(-1,3);tri=np.array(mesh["indices"]).reshape(-1,3)
        # All surfaces must be on Z=-1 or -2. No cross-plane edges, consistent camera-facing winding.
        self.assertLess(np.max(np.minimum(abs(p[:,2]+1),abs(p[:,2]+2))),.0001)
        self.assertLess(np.max(np.ptp(p[tri,2],axis=1)),.001)
        cross=np.cross(p[tri[:,1]]-p[tri[:,0]],p[tri[:,2]]-p[tri[:,0]])
        self.assertTrue(np.all(cross[:,2]>0))
        self.assertGreater(np.any(abs(p[:,2]+1)<.001),0)
        self.assertGreater(np.any(abs(p[:,2]+2)<.001),0)
        self.assertEqual(result["metrics"]["nonManifoldEdges"],0)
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
