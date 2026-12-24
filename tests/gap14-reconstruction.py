"""Deterministic calibrated silhouette tests with original synthetic fixtures."""
import json
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ai-worker"))
from providers import reconstruction_visual_hull as rvh


class ReconstructionTests(unittest.TestCase):
    def test_full_exterior_sphere_reports_closed_measured_hull(self):
        with tempfile.TemporaryDirectory() as tmp:
            base=Path(tmp);n=32
            coords=(np.indices((n,n,n))+.5)/n*2-1
            truth=np.sum(coords**2,axis=0)<.65**2
            files={}
            for d in rvh.DIRECTIONS:
                row,col=rvh._get_pixel(np.argwhere(truth).T,d,n)
                img=np.zeros((n,n,4),np.uint8);img[row,col]=[100,160,80,255]
                files[d]=base/(d+".png");Image.fromarray(img).save(files[d])
            r=rvh.PROVIDERS[0].run("multiview-to-3d",{"views":[{"file":d,"direction":d} for d in files],"bounds":[2,2,2],"resolution":32},files,7,base,lambda *_:None,lambda:False)
            metric=r["metrics"]["topology"]
            self.assertEqual(metric["boundaryEdges"],0);self.assertEqual(metric["nonManifoldEdges"],0)
            self.assertTrue(metric["closedConsistentEdges"])
            self.assertEqual(metric["inconsistentWindingEdges"],0)
            self.assertEqual(r["metrics"]["missingViews"],[])
            self.assertGreater(min(r["metrics"]["silhouetteIoU"].values()),.99)
    def test_single_image_preserves_silhouette_and_reports_hidden_geometry(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            pixels = np.zeros((32, 32, 4), dtype=np.uint8)
            pixels[5:25, 8:24] = [240, 70, 30, 255]
            path = base / "front.png"
            Image.fromarray(pixels).save(path)
            result = rvh.PROVIDERS[0].run("image-to-3d",
                {"views": [{"file": "front", "direction": "front"}], "bounds": [2, 2, 1],
                 "resolution": 32}, {"front": path}, 1, base, lambda *_: None, lambda: False)
            mesh = json.loads((base / "asset.mesh.json").read_text())
            self.assertGreater(result["metrics"]["silhouetteIoU"]["front"], 0.98)
            self.assertGreater(len(mesh["indices"]), 0)
            self.assertEqual(len(mesh["colors"]), len(mesh["positions"]))
            self.assertTrue(result["warnings"])
            confidence=json.loads((base/"confidence.json").read_text())
            self.assertEqual(len(confidence["observedVertexFraction"]),len(mesh["positions"])//3)
            self.assertEqual(min(confidence["observedVertexFraction"]),0)
            self.assertEqual(max(confidence["observedVertexFraction"]),1)
            self.assertIn("not probability",confidence["meaning"])
            self.assertTrue(any(a["kind"]=="report" for a in result["assets"]))
            self.assertIn("back", result["metrics"]["missingViews"])
            self.assertLess(result["metrics"]["observedSurfaceFraction"], 0.6)
            vertices = np.asarray(mesh["positions"]).reshape(-1, 3)
            self.assertAlmostEqual(np.ptp(vertices[:, 2]), 1.)
            self.assertAlmostEqual(np.ptp(vertices[:, 0]), 1.)

    def test_calibrated_orthogonal_views_intersect_not_union(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            paths = {}
            for name, rect in [("front", (4, 28, 8, 24)), ("right", (4, 28, 12, 20))]:
                img = np.zeros((32, 32, 4), dtype=np.uint8)
                a,b,c,d = rect
                img[a:b,c:d] = [50,100,220,255]
                paths[name] = base / f"{name}.png"
                Image.fromarray(img).save(paths[name])
            result = rvh.PROVIDERS[0].run("multiview-to-3d",
                {"views": [{"file": n, "direction": n} for n in paths], "bounds": [2,2,2], "resolution":32},
                paths, 7, base, lambda *_: None, lambda: False)
            mesh = json.loads((base / "asset.mesh.json").read_text())
            verts = np.asarray(mesh["positions"]).reshape(-1, 3)
            self.assertEqual(result["metrics"]["occupiedVoxels"], 24*16*8)
            self.assertAlmostEqual(np.ptp(verts[:, 0]), 1.)
            self.assertAlmostEqual(np.ptp(verts[:, 2]), .5)
            self.assertEqual(result["metrics"]["silhouetteIoU"], {"front":1., "right":1.})
            self.assertLess(result["metrics"]["observedSurfaceFraction"], 1.)
            # Every undirected edge exactly 2 uses (closed box).
            edges = {}
            for a,b,c in np.asarray(mesh["indices"]).reshape(-1,3):
                for u,v in [(a,b),(b,c),(c,a)]:
                    key = tuple(sorted((int(u), int(v))))
                    edges[key] = edges.get(key, 0) + 1
            self.assertSetEqual(set(edges.values()), {2})

    def test_mask_and_cancel_require_valid_input(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            path = base/"opaque.png"
            Image.new("RGB", (32,32), "white").save(path)
            args = {"views":[{"file":"front", "direction":"front"}], "bounds":[1,1,1],"resolution":16}
            with self.assertRaises(ValueError):
                rvh.PROVIDERS[0].run("image-to-3d", args, {"front":path}, 0, base, lambda *_:None, lambda:False)
            with self.assertRaises(Exception):
                rvh.PROVIDERS[0].run("image-to-3d", args, {"front":path}, 0,base,lambda *_:None,lambda:True)

    def test_frame_markers_recover_shifted_independently_scaled_views(self):
        with tempfile.TemporaryDirectory() as tmp:
            base=Path(tmp); paths={}
            # World frame corners lie at these pixel centers in two differently
            # cropped/zoomed photos; object spans identical calibrated box fractions.
            corners=[(10,14,74,78),(13,8,109,72)]
            for (name, rect, frame) in zip(["front","right"],[(8,24,4,28),(12,20,4,28)],corners):
                x0,y0,x1,y1=frame; a,b,c,d=rect
                img=np.zeros((96,112,4),dtype=np.uint8)
                img[y0+c*(y1-y0)//32:y0+d*(y1-y0)//32,x0+a*(x1-x0)//32:x0+b*(x1-x0)//32]=[100,120,160,255]
                for (x,y),clr in zip([(x0,y0),(x1,y0),(x0,y1),(x1,y1)],[(255,0,255),(0,255,255),(255,255,0),(0,255,0)]):
                    img[y-2:y+3,x-2:x+3]=[*clr,255]
                paths[name]=base/f"{name}.png"; Image.fromarray(img).save(paths[name])
            r=rvh.PROVIDERS[0].run("multiview-to-3d",{"views":[{"direction":d,"file":d,"calibration":"color-frame"} for d in paths],"bounds":[2,2,2],"resolution":32},paths,1,base,lambda *_:None,lambda:False)
            self.assertEqual(r["metrics"]["occupiedVoxels"],24*16*8)
            self.assertEqual(r["metrics"]["silhouetteIoU"],{"front":1.,"right":1.})
            self.assertEqual(r["metrics"]["calibration"]["front"]["framePixels"],[10.,14.,74.,78.])
            self.assertEqual(r["metrics"]["calibration"]["right"]["framePixels"],[13.,8.,109.,72.])
            self.assertEqual(r["metrics"]["calibration"]["front"]["residualPixels"],0.)
            with self.assertRaises(ValueError):
                rvh._sample_mask(paths["front"],32,None,20,"bogus")

    def test_frame_markers_reject_missing_or_inconsistent_frame(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/"empty.png"
            Image.new("RGBA",(64,64)).save(path)
            with self.assertRaisesRegex(ValueError,"marker"):
                rvh._sample_mask(path,32,None,20,"color-frame")

if __name__ == "__main__":
    unittest.main()
