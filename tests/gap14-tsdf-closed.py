"""Analytic measured depth-fixture independent of learned completion."""
import sys,unittest
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"ai-worker"))
from reconstruction_tsdf import fuse_volume
def camera_samples(count=6,diagonal=False):
    n=128;fx=fy=100;cx=cy=(n-1)/2
    yy,xx=np.indices((n,n));ray=np.stack(((xx-cx)/fx,(cy-yy)/fy,-np.ones((n,n))),axis=-1)
    axes=[(1,0,0),(-1,0,0),(0,1,0),(0,-1,0),(0,0,1),(0,0,-1)]
    if diagonal:axes=[(x,y,z) for x in (-1,1) for y in (-1,1) for z in (-1,1)]
    out=[]
    for direction in axes[:count]:
        t=np.array(direction,float);t=t/np.linalg.norm(t)*2.5
        z=t/np.linalg.norm(t);up=np.array([0.,1,0]) if abs(z[1])<.9 else np.array([0.,0,1])
        x=np.cross(up,z);x/=np.linalg.norm(x);y=np.cross(z,x)
        rot=np.stack((x,y,z),axis=1)
        r=ray@rot.T
        a=np.sum(r*r,axis=-1);b=r@t;c=t@t-.5**2
        disc=b*b-a*c;valid=disc>=0;depth=(-b-np.sqrt(np.maximum(disc,0)))/a
        rgb=np.ones((n,n,3))*.5
        out.append((depth,valid,np.ones((n,n)),rgb,(fx,fy,cx,cy),rot,t))
    return out
class TestClosed(unittest.TestCase):
    def test_known_sphere_bounded_exterior_accuracy(self):
        vol={"min":[-.65]*3,"max":[.65]*3,"resolution":40,"truncation":.08}
        mesh,m=fuse_volume(vol,camera_samples(),lambda:False)
        p=np.asarray(mesh["positions"]).reshape(-1,3)
        self.assertLess(np.median(abs(np.linalg.norm(p,axis=1)-.5)),.02)
        print(m)
        self.assertEqual(m["nonManifoldEdges"],0)
        self.assertGreater(m["boundaryEdges"],0) # Measured coverage can remain open; do not invent unseen closure.
    def test_eight_diagonal_views_fully_observed_sphere_closed(self):
        vol={"min":[-.65]*3,"max":[.65]*3,"resolution":32,"truncation":.08,"integration":"observed-free-space"}
        mesh,m=fuse_volume(vol,camera_samples(8,diagonal=True),lambda:False)
        p=np.asarray(mesh["positions"]).reshape(-1,3)
        self.assertLess(np.median(abs(np.linalg.norm(p,axis=1)-.5)),.005)
        self.assertEqual(m["boundaryEdges"],0);self.assertEqual(m["nonManifoldEdges"],0)
        self.assertTrue(m["closedConsistentEdges"])
        self.assertGreater(m["freeSpaceGridFraction"],0)
    def test_worker_lossless_depth_png_eight_camera_sphere(self):
        import tempfile,json
        from PIL import Image
        from providers.reconstruction_stereo import Stereo
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);files={};views=[]
            for i,(depth,valid,_,_,k,r,t) in enumerate(camera_samples(8,diagonal=True)):
                key="d"+str(i);f=root/(key+".png")
                raw=np.where(valid,np.rint(depth/.0001),0).astype(np.uint16);Image.fromarray(raw).save(f)
                files[key]=f;views.append({"depthFile":key,"depthScale":.0001,**dict(zip(("fx","fy","cx","cy"),k)),"cameraToWorld":{"rotation":r.ravel().tolist(),"translation":t.tolist()}})
            vol={"min":[-.65]*3,"max":[.65]*3,"resolution":32,"truncation":.08,"integration":"observed-free-space"}
            out=root/"result";out.mkdir()
            result=Stereo().run("multiview-to-3d",{"depthViews":views,"volume":vol},files,0,out,lambda *_:None,lambda:False)
            self.assertEqual(result["metrics"]["boundaryEdges"],0)
            self.assertTrue(result["metrics"]["closedConsistentEdges"])
            mesh=json.loads((out/"asset.mesh.json").read_text())
            p=np.array(mesh["positions"]).reshape(-1,3)
            self.assertLess(np.median(abs(np.linalg.norm(p,axis=1)-.5)),.005)
    def test_measured_input_rejects_non16bit_duplicate_invalid_and_occluded(self):
        import tempfile
        from PIL import Image
        from reconstruction_depth_inputs import depth_samples
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);poses={"rotation":[1,0,0,0,1,0,0,0,1],"translation":[0,0,0]}
            v={"depthFile":"d","depthScale":.001,"fx":100,"fy":100,"cx":16,"cy":16,"cameraToWorld":poses}
            path=root/"d.png";files={"d":path};cb=lambda *_:None
            Image.fromarray(np.zeros((32,32),np.uint8)).save(path)
            with self.assertRaisesRegex(ValueError,"16-bit"):depth_samples([v],files,cb,lambda:False)
            Image.fromarray(np.zeros((32,32),np.uint16)).save(path)
            with self.assertRaisesRegex(ValueError,"No valid"):depth_samples([v],files,cb,lambda:False)
            raw=np.full((32,32),2000,np.uint16);raw[:,0:16]=0;Image.fromarray(raw).save(path)
            measured=depth_samples([v],files,cb,lambda:False);valid=measured[0][1]
            self.assertEqual(int(valid.sum()),512)
            with self.assertRaisesRegex(ValueError,"repeated"):depth_samples([v,v],files,cb,lambda:False)
            with self.assertRaisesRegex(ValueError,"depthScale"):depth_samples([{**v,"depthScale":0}],files,cb,lambda:False)
            vol={"min":[-.2,-.2,-2.15],"max":[.2,.2,-1.85],"resolution":16,"truncation":.08,"integration":"observed-free-space"}
            mesh,m=fuse_volume(vol,measured,lambda:False)
            p=np.array(mesh["positions"]).reshape(-1,3)
            self.assertGreater(m["boundaryEdges"],0)
            self.assertGreater(np.min(p[:,0]),-.03) # no free/negative integration in unknown half-frame
    def test_partial_view_preserves_unknown_boundaries(self):
        vol={"min":[-.65]*3,"max":[.65]*3,"resolution":32,"truncation":.08}
        mesh,m=fuse_volume(vol,camera_samples(1),lambda:False)
        self.assertGreater(m["boundaryEdges"],0)
if __name__=="__main__":unittest.main()
