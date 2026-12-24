"""Measured metric depth attachments for calibrated TSDF, no image synthesis.
16-bit lossless grayscale PNG: integer sample * declared metres/scene-unit scale.
Zero is unknown. Optional per-view RGB color from matching camera pixels.
"""
import math
import numpy as np
from PIL import Image

def depth_samples(views,files,progress,cancelled):
    if not isinstance(views,list) or not 1<=len(views)<=8 or not all(isinstance(v,dict) for v in views):
        raise ValueError("Provide 1–8 calibrated measured depth views.")
    seen=set();samples=[]
    for i,v in enumerate(views):
        if cancelled():raise InterruptedError("Cancelled")
        key=v.get("depthFile")
        if not isinstance(key,str) or key not in files or key in seen:raise ValueError("Missing or repeated measured depth image.")
        seen.add(key)
        with Image.open(files[key]) as im:
            if im.format!="PNG" or im.mode not in ("I;16","I;16B","I;16L","I") or not all(16<=d<=384 for d in im.size):
                raise ValueError("Measured depth requires 16-bit PNG, dimensions 16–384.")
            raw=np.asarray(im)
            if raw.ndim!=2 or raw.min()<0 or raw.max()>65535:raise ValueError("Invalid depth PNG values.")
            raw=raw.copy()
        h,w=raw.shape
        def number(key,lo,hi):
            d=v.get(key)
            if type(d) not in (float,int) or not math.isfinite(d) or not lo<=d<=hi:raise ValueError("Invalid depth calibration "+key+".")
            return float(d)
        scale=number("depthScale",1e-6,1000);fx=number("fx",1,1e5);fy=number("fy",1,1e5);cx=number("cx",0,w-1);cy=number("cy",0,h-1)
        transform=v.get("cameraToWorld")
        if not isinstance(transform,dict):raise ValueError("Missing depth camera extrinsics.")
        for k,n in (("rotation",9),("translation",3)):
            a=transform.get(k)
            if not isinstance(a,list) or len(a)!=n or not all(type(x) in (float,int) and math.isfinite(x) and abs(x)<=1e5 for x in a):
                raise ValueError("Invalid depth camera extrinsics.")
        rot=np.array(transform["rotation"]).reshape(3,3);trans=np.array(transform["translation"])
        if not np.allclose(rot.T@rot,np.eye(3),atol=1e-5,rtol=0) or abs(np.linalg.det(rot)-1)>1e-5:raise ValueError("Depth camera rotation must be orthonormal and right-handed.")
        valid=raw>0;depth=raw.astype(float)*scale
        if not valid.any() or np.max(depth[valid])>1e5:raise ValueError("No valid depth measurements or coordinates exceed editor bounds.")
        color=np.full((h,w,3),.3)
        k=v.get("colorFile")
        if k is not None:
            if not isinstance(k,str) or k not in files:raise ValueError("Missing depth-aligned color reference.")
            with Image.open(files[k]) as im:
                if im.size!=(w,h):raise ValueError("Depth/color dimensions differ.")
                color=np.asarray(im.convert("RGB"),dtype=float)/255
        samples.append((depth,valid,np.ones_like(depth),color,(fx,fy,cx,cy),rot,trans))
        progress(.1+.55*(i+1)/len(views),"Loaded measured depth view "+str(i+1))
    return samples
