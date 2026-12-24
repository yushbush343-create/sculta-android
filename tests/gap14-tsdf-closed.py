"""Analytic measured depth-fixture independent of learned completion."""
import sys,unittest
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"ai-worker"))
from reconstruction_tsdf import fuse_volume
def camera_samples(count=6):
    n=128;fx=fy=100;cx=cy=(n-1)/2
    yy,xx=np.indices((n,n));ray=np.stack(((xx-cx)/fx,(cy-yy)/fy,-np.ones((n,n))),axis=-1)
    axes=[(1,0,0),(-1,0,0),(0,1,0),(0,-1,0),(0,0,1),(0,0,-1)]
    out=[]
    for direction in axes[:count]:
        t=np.array(direction,float)*2.5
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
    def test_partial_view_preserves_unknown_boundaries(self):
        vol={"min":[-.65]*3,"max":[.65]*3,"resolution":32,"truncation":.08}
        mesh,m=fuse_volume(vol,camera_samples(1),lambda:False)
        self.assertGreater(m["boundaryEdges"],0)
if __name__=="__main__":unittest.main()
