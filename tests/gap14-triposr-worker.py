import importlib.util,os,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image,ImageDraw
import numpy as np
src=Path(__file__).resolve().parents[1]/"ai-worker/providers"
sys.path.insert(0,str(src))
import reconstruction_triposr as p
class Test(unittest.TestCase):
    def test_disabled_without_explicit_local_dependencies(self):
        with patch.dict(os.environ,{"SCULTA_TRIPOSR_SNAPSHOT":"","SCULTA_TRIPOSR_CODE":""}):
            ok,reason=p.PROVIDERS[0].available();self.assertFalse(ok);self.assertIn("local",reason.lower())
    def test_alpha_foreground_and_opaque_requires_background(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/"rgba.png";img=Image.new("RGBA",(40,100));ImageDraw.Draw(img).rectangle((4,30,35,79),fill=(255,0,0,255));img.save(path)
            rgb=np.asarray(p.prepare_image(path,None,20));self.assertEqual(rgb.shape,(512,512,3));self.assertGreater(rgb[256,256,0],230);self.assertEqual(rgb[0,0,0],128)
            img.convert("RGB").save(path)
            with self.assertRaises(ValueError):p.prepare_image(path,None,20)
            self.assertEqual(p.prepare_image(path,[0,0,0],12).size,(512,512))
    def test_conversion_exact_dimensions_and_invalid_faces_removed(self):
        v=np.array([[0,0,0],[1,0,0],[0,1,0],[0,0,1]],dtype=float)
        f=np.array([[0,1,2],[3,1,0],[2,2,0],[2,1,0]])
        dat=p.convert_mesh(v,f,np.full((4,4),255,dtype=np.uint8),[2,3,4],2)
        self.assertEqual(len(dat["indices"]),6);self.assertEqual(len(dat["colors"]),12)
        self.assertTrue(np.allclose(np.ptp(np.array(dat["positions"]).reshape(-1,3),axis=0),[2,3,4]))
        with self.assertRaises(ValueError):p.convert_mesh(v,f+9,None,[1,1,1],2)
    def test_reject_multiview_and_unknown_input(self):
        with self.assertRaises(ValueError):p._request({"views":[],"bounds":[1,2,3]}, {})
        with self.assertRaises(ValueError):p._request({"views":[{"file":"front"}],"bounds":[1,2,-1]}, {"front":"a"})
if __name__=="__main__":unittest.main()
