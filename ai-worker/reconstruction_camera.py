"""Robust metric rigid alignment of corresponding known 3D landmarks.

Not image feature discovery or intrinsic estimation. Kabsch least-squares on
bounded consensus hypotheses, preserving the metric scene scale.
"""
import math
from itertools import combinations
import numpy as np

def estimate_camera_transform(landmarks,cancelled):
    if not isinstance(landmarks,dict):raise ValueError("Provide camera landmarks.")
    threshold=landmarks.get("threshold")
    if type(threshold) not in (int,float) or not math.isfinite(threshold) or not 1e-6<=threshold<=10:
        raise ValueError("Invalid landmark residual threshold.")
    def points(key):
        v=landmarks.get(key)
        if not isinstance(v,list) or not 4<=len(v)<=24 or not all(isinstance(p,list) and len(p)==3 and all(type(x) in (int,float) and math.isfinite(x) and abs(x)<=1e5 for x in p) for p in v):
            raise ValueError("Provide 4–24 finite paired 3D landmarks.")
        return np.array(v,dtype=np.float64)
    a,b=points("cameraPoints"),points("worldPoints")
    if a.shape!=b.shape:raise ValueError("Landmark count mismatch.")
    for cloud in (a,b):
        sep=np.linalg.norm(cloud[:,None]-cloud[None,:],axis=2)
        sep[np.diag_indices(len(cloud))]=np.inf
        if np.any(sep<max(1e-8,threshold*.01)):
            raise ValueError("Provide distinct landmark locations; repeated points cannot inflate consensus.")

    def fit(x,y):
        cx,cy=x.mean(0),y.mean(0);xx=x-cx;yy=y-cy
        # Three non-collinear points determine a proper rigid rotation; reject
        # ill-conditioned lines and effectively coincident points.
        for centered in (xx,yy):
            s=np.linalg.svd(centered,compute_uv=False)
            if len(s)<2 or s[0]<threshold or s[1]<max(s[0]*1e-4,threshold*.1):return None
        u,_,vt=np.linalg.svd(xx.T@yy);r=vt.T@u.T
        if np.linalg.det(r)<0:
            vt[-1]*=-1;r=vt.T@u.T
        return r,cy-r@cx
    n=len(a); best=None
    # Lexicographic hypotheses are deterministic; at most C(24,3)=2024.
    for k,ids in enumerate(combinations(range(n),3)):
        if k%64==0 and cancelled():raise InterruptedError("Cancelled")
        result=fit(a[list(ids)],b[list(ids)])
        if result is None:continue
        r,t=result;err=np.linalg.norm(a@r.T+t-b,axis=1);mask=err<=threshold
        count=int(mask.sum());score=(count,-float(np.sum(err[mask]**2)))
        if best is None or score>best[0]:best=(score,mask)
    minimum=max(4,math.ceil(n*.75))
    if best is None or best[0][0]<minimum:raise ValueError("No reliable rigid landmark registration; check scale or landmark correspondence.")
    mask=best[1]
    for _ in range(3):
        result=fit(a[mask],b[mask])
        if result is None:raise ValueError("Degenerate landmark registration.")
        r,t=result;err=np.linalg.norm(a@r.T+t-b,axis=1);mask=err<=threshold
        if int(mask.sum())<minimum:raise ValueError("Insufficient inlier landmarks.")
    return {"rotation":r.ravel().tolist(),"translation":t.tolist(),"inliers":int(mask.sum()),"totalLandmarks":n,"rmsResidual":float(np.sqrt(np.mean(err[mask]**2))),"maxInlierResidual":float(np.max(err[mask]))}
