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

def estimate_image_pose(landmarks,intrinsics,cancelled):
    """Calibrated noncoplanar perspective pose from paired image/world landmarks.

    Uses normalized DLT hypotheses, cheirality, deterministic bounded consensus,
    and Gauss-Newton SE3 refinement on reprojection residuals. NumPy only.
    Coordinates: Sculta camera faces -Z with +Y up; pixel Y down.
    """
    if not isinstance(landmarks,dict) or not isinstance(intrinsics,dict):raise ValueError("Provide image landmarks and calibrated intrinsics.")
    fx,fy,cx,cy=[intrinsics.get(k) for k in ("fx","fy","cx","cy")]
    if not all(type(x) in (int,float) and math.isfinite(x) for x in (fx,fy,cx,cy)) or not 1<=fx<=1e5 or not 1<=fy<=1e5 or not 0<=cx<=383 or not 0<=cy<=383:
        raise ValueError("Invalid camera intrinsics.")
    th=landmarks.get("threshold")
    if type(th) not in (float,int) or not math.isfinite(th) or not .05<=th<=5:raise ValueError("Invalid reprojection threshold pixels.")
    def points(key,dim):
        p=landmarks.get(key)
        if not isinstance(p,list) or not 8<=len(p)<=32 or not all(isinstance(v,list) and len(v)==dim and all(type(x) in (int,float) and math.isfinite(x) and abs(x)<=1e5 for x in v) for v in p):
            raise ValueError("Provide 8–32 finite image/world point pairs.")
        return np.array(p,float)
    uv,world=points("imagePoints",2),points("worldPoints",3)
    n=len(uv)
    if len(world)!=n or np.any(uv<0) or np.any(uv>383):raise ValueError("Invalid image correspondences.")
    for cloud in (uv,world):
        d=np.linalg.norm(cloud[:,None]-cloud[None,:],axis=-1)
        d[np.diag_indices(n)]=np.inf
        if np.any(d<1e-8):raise ValueError("Image and world landmarks must be distinct.")
    center=world.mean(0);scale=np.sqrt(np.mean(np.sum((world-center)**2,axis=1)))
    ws=np.linalg.svd(world-center,compute_uv=False)
    if scale<1e-5 or ws[-1]<ws[0]*1e-3:raise ValueError("Noncoplanar well-distributed world landmarks required.")
    xy=(uv-[cx,cy])/[fx,fy]  # conventional +Z forward, +Y down
    def dlt(ids):
        p=(world[ids]-center)/scale;q=xy[ids]
        sv=np.linalg.svd(p-p.mean(0),compute_uv=False)
        if sv[-1]<sv[0]*1e-3:return None
        h=np.column_stack((p,np.ones(len(p))));a=np.zeros((2*len(p),12))
        a[::2,:4]=h;a[1::2,4:8]=h;a[::2,8:]=-q[:,0,None]*h;a[1::2,8:]=-q[:,1,None]*h
        _,s,vt=np.linalg.svd(a,full_matrices=False)
        if s[-2]<s[0]*1e-7:return None
        projection=vt[-1].reshape(3,4);m=projection[:,:3]
        if np.linalg.det(m)<0:projection=-projection;m=-m
        u,v,vt=np.linalg.svd(m);r=u@vt
        if np.linalg.det(r)<0:return None
        norm=v.mean()
        if norm<1e-10:return None
        t=projection[:,3]*scale/norm-r@center
        return r,t
    def project(r,t):
        p=world@r.T+t;z=p[:,2];v=np.column_stack((fx*p[:,0]/np.maximum(z,1e-10)+cx,fy*p[:,1]/np.maximum(z,1e-10)+cy))
        residual=np.linalg.norm(v-uv,axis=1);residual[z<=1e-8]=np.inf
        return residual,p
    rng=np.random.default_rng(1409)
    choices=[np.arange(n)]
    if n<=10:choices.extend(np.array(v) for v in combinations(range(n),6))
    else:choices.extend(rng.choice(n,6,replace=False) for _ in range(512))
    best=None
    for k,ids in enumerate(choices):
        if k%32==0 and cancelled():raise InterruptedError("Cancelled")
        model=dlt(ids)
        if model is None:continue
        r,t=model;residual,_=project(r,t);mask=residual<=th
        score=(int(mask.sum()),-float(np.sum(residual[mask]**2)))
        if best is None or score>best[0]:best=(score,mask,r,t)
    minimum=max(8,math.ceil(n*.75))
    if best is None or best[0][0]<minimum:raise ValueError("No reliable calibrated image pose; verify noncoplanar points, intrinsics and scale.")
    _,mask,r,t=best
    model=dlt(np.flatnonzero(mask))
    if model is not None:
        q,v=model;residual,_=project(q,v)
        if int((residual<=th).sum())>=minimum:r,t=q,v
    # Left-multiplied camera-coordinate incremental rotation and translation.
    for iteration in range(16):
        if cancelled():raise InterruptedError("Cancelled")
        err,p=project(r,t);mask=err<=th
        if int(mask.sum())<minimum:break
        pp=p[mask];target=uv[mask];x,y,z=pp.T
        pred=np.column_stack((fx*x/z+cx,fy*y/z+cy));res=(pred-target).ravel()
        J=np.zeros((len(pp),2,3));J[:,0,0]=fx/z;J[:,0,2]=-fx*x/z**2;J[:,1,1]=fy/z;J[:,1,2]=-fy*y/z**2
        A=np.zeros((len(pp),3,6));A[:,0,1]=z;A[:,0,2]=-y;A[:,1,0]=-z;A[:,1,2]=x;A[:,2,0]=y;A[:,2,1]=-x;A[:,:,3:]=np.eye(3)
        delta=np.linalg.lstsq((J@A).reshape(-1,6),-res,rcond=None)[0]
        if not np.isfinite(delta).all() or np.linalg.norm(delta)<1e-10:break
        v=delta[:3];angle=np.linalg.norm(v)
        if angle>1:break
        K=np.array([[0,-v[2],v[1]],[v[2],0,-v[0]],[-v[1],v[0],0]])
        if angle>1e-10:rot=np.eye(3)+np.sin(angle)/angle*K+(1-np.cos(angle))/angle**2*(K@K)
        else:rot=np.eye(3)+K
        nr=rot@r;nt=rot@t+delta[3:]
        e2,_=project(nr,nt)
        if np.sum(e2[mask]**2)>np.sum(err[mask]**2):break
        r,t=nr,nt
    err,_=project(r,t);mask=err<=th;count=int(mask.sum())
    if count<minimum:raise ValueError("Calibrated image pose refinement lost consensus.")
    # Convert conventional camera coordinates into Sculta camera convention.
    flip=np.diag([1.,-1.,-1.]);camera_to_world=r.T@flip;translation=-r.T@t
    if np.max(abs(translation))>1e5:raise ValueError("Camera translation out of bounds.")
    return {"rotation":camera_to_world.ravel().tolist(),"translation":translation.tolist(),"inliers":count,"totalLandmarks":n,
            "rmsResidualPixels":float(np.sqrt(np.mean(err[mask]**2))),"maxInlierResidualPixels":float(np.max(err[mask]))}

def match_anchor_landmarks(reference,target,anchors,cancelled):
    """Locally match unique reference texture patches near approximate target points.

    Reference pixels are paired with measured world points; optional targetHints
    estimate the search centers for modest viewpoint/crop change. No long-baseline
    descriptor invariance or automatic discovery of metric world anchors.
    """
    from numpy.lib.stride_tricks import sliding_window_view
    if not isinstance(anchors,dict):raise ValueError("Invalid anchor data.")
    radius=anchors.get("radius")
    threshold=anchors.get("threshold")
    if type(radius) is not int or not 4<=radius<=64:raise ValueError("Anchor search radius 4–64 pixels required.")
    if type(threshold) not in (int,float) or not .05<=threshold<=5 or not math.isfinite(threshold):raise ValueError("Invalid anchor reprojection threshold.")
    a=np.asarray(reference,float);b=np.asarray(target,float)
    if a.ndim!=2 or b.ndim!=2 or any(not 16<=v<=384 for v in (*a.shape,*b.shape)):raise ValueError("Anchor reference/target image size invalid.")
    ref=anchors.get("referencePoints");world=anchors.get("worldPoints");hints=anchors.get("targetHints",ref)
    if not isinstance(ref,list) or not 8<=len(ref)<=32 or not isinstance(world,list) or not isinstance(hints,list) or len(ref)!=len(world) or len(ref)!=len(hints):
        raise ValueError("Provide 8–32 paired reference/world anchors and optional target hints.")
    def arr(points,dim):
        if not all(isinstance(p,list) and len(p)==dim and all(type(v) in (float,int) and math.isfinite(v) and abs(v)<=1e5 for v in p) for p in points):raise ValueError("Invalid anchor coordinates.")
        return np.asarray(points,float)
    ref,world,hints=arr(ref,2),arr(world,3),arr(hints,2)
    if len(np.unique(ref,axis=0))!=len(ref) or len(np.unique(world,axis=0))!=len(world):raise ValueError("Anchors must be distinct.")
    r=4;target_windows=sliding_window_view(b,(9,9));ref_windows=sliding_window_view(a,(9,9));records=[]
    for i,(source,hint) in enumerate(zip(ref,hints)):
        if cancelled():raise InterruptedError("Cancelled")
        x,y=np.rint(source).astype(int);hx,hy=np.rint(hint).astype(int)
        if x<r or y<r or x>=a.shape[1]-r or y>=a.shape[0]-r:continue
        p=a[y-r:y+r+1,x-r:x+r+1];p=p-p.mean();std=np.sqrt(np.mean(p*p))
        if std<10:continue
        x0=max(r,hx-radius);x1=min(b.shape[1]-r-1,hx+radius);y0=max(r,hy-radius);y1=min(b.shape[0]-r-1,hy+radius)
        if x0>x1 or y0>y1:continue
        def scores(windows,patch,patch_std):
            q=windows-windows.mean(axis=(-1,-2),keepdims=True)
            st=np.sqrt(np.mean(q*q,axis=(-1,-2)))
            corr=np.mean(q*patch,axis=(-1,-2))/np.maximum(st*patch_std,1e-9)
            return np.where(st>=10,corr,-1)
        q=scores(target_windows[y0-r:y1-r+1,x0-r:x1-r+1],p,std)
        j,k=np.unravel_index(np.argmax(q),q.shape);best=float(q[j,k]);alternates=q.copy()
        alternates[max(0,j-2):j+3,max(0,k-2):k+3]=-1
        if best<.8 or best-float(alternates.max())<.12:continue
        tx,ty=x0+k,y0+j
        # Verify reciprocal correspondence in source around declared anchor.
        p2=b[ty-r:ty+r+1,tx-r:tx+r+1]
        p2=p2-p2.mean();std2=np.sqrt(np.mean(p2*p2))
        sx0=max(r,x-radius);sx1=min(a.shape[1]-r-1,x+radius);sy0=max(r,y-radius);sy1=min(a.shape[0]-r-1,y+radius)
        reverse=scores(ref_windows[sy0-r:sy1-r+1,sx0-r:sx1-r+1],p2,std2)
        u,v=np.unravel_index(np.argmax(reverse),reverse.shape)
        if abs(sx0+v-x)>1 or abs(sy0+u-y)>1:continue
        records.append((best,(int(tx),int(ty)),i))
    records.sort(key=lambda item:-item[0]);used=set();pixels=[];points=[];corr=[]
    for score,p,i in records:
        if p in used:continue
        used.add(p);pixels.append(list(p));points.append(world[i].tolist());corr.append(score)
    if len(pixels)<8 or len(pixels)<math.ceil(len(ref)*.65):raise ValueError("Insufficient unambiguous reciprocal anchor patches.")
    return {"matches":len(pixels),"totalAnchors":len(ref),"meanCorrelation":float(np.mean(corr)),
            "landmarks":{"imagePoints":pixels,"worldPoints":points,"threshold":threshold}}

def calibrate_camera(landmarks,image_size,cancelled):
    """Estimate zero-skew pinhole optics/pose from measured noncoplanar target.
    Deterministic normalized projective DLT consensus and joint reprojection
    refinement. No lens distortion, planar checkerboard, or target discovery.
    """
    if not isinstance(landmarks,dict):raise ValueError("Invalid calibration target.")
    w,h=image_size
    if not 16<=w<=384 or not 16<=h<=384:raise ValueError("Calibration image size must be 16–384 pixels.")
    th=landmarks.get("threshold")
    if type(th) not in (int,float) or not math.isfinite(th) or not .05<=th<=5:raise ValueError("Invalid calibration residual threshold.")
    def points(k,dim):
        v=landmarks.get(k)
        if not isinstance(v,list) or not 10<=len(v)<=32 or not all(isinstance(p,list) and len(p)==dim and all(type(x) in (int,float) and math.isfinite(x) and abs(x)<=1e5 for x in p) for p in v):raise ValueError("Provide 10–32 measured calibration target pairs.")
        return np.asarray(v,float)
    uv,world=points("imagePoints",2),points("worldPoints",3)
    n=len(uv)
    if len(world)!=n or np.any(uv<0) or np.any(uv[:,0]>=w) or np.any(uv[:,1]>=h):raise ValueError("Calibration pixels must lie inside the frame.")
    for cloud in (uv,world):
        if len(np.unique(cloud,axis=0))!=n:raise ValueError("Calibration points must be distinct.")
    center=world.mean(0);scale=np.sqrt(np.mean(np.sum((world-center)**2,axis=1)))
    sv=np.linalg.svd(world-center,compute_uv=False)
    if scale<1e-5 or sv[-1]<sv[0]*1e-3:raise ValueError("Calibration target must span noncoplanar metric coordinates.")
    center2=uv.mean(0);scale2=np.sqrt(np.mean(np.sum((uv-center2)**2,axis=1)))
    if scale2<4:raise ValueError("Calibration pixels must span image area.")
    xy=(uv-center2)/scale2
    convert=np.array([[scale2,0,center2[0]],[0,scale2,center2[1]],[0,0,1.]])
    def dlt(ids):
        p=(world[ids]-center)/scale;q=xy[ids]
        s=np.linalg.svd(p-p.mean(0),compute_uv=False)
        if s[-1]<s[0]*1e-3:return None
        hp=np.column_stack((p,np.ones(len(p))));a=np.zeros((2*len(p),12))
        a[::2,:4]=hp;a[1::2,4:8]=hp;a[::2,8:]=-q[:,0,None]*hp;a[1::2,8:]=-q[:,1,None]*hp
        _,s,vt=np.linalg.svd(a,full_matrices=False)
        if s[-2]<s[0]*1e-7:return None
        p=convert@vt[-1].reshape(3,4);m=p[:,:3]
        if np.linalg.det(m)<0:p=-p;m=-m
        norm=np.linalg.norm(m[2])
        if norm<1e-10:return None
        m=m/norm;v=p[:,3]/norm
        # Orthogonal row decomposition equivalent to RQ with zero skew.
        r3=m[2];cx=float(m[0]@r3);cy=float(m[1]@r3)
        v2=m[1]-cy*r3;fy=np.linalg.norm(v2)
        if fy<1:return None
        r2=v2/fy;v1=m[0]-cx*r3;skew=float(v1@r2);v1-=skew*r2;fx=np.linalg.norm(v1)
        if fx<1 or abs(skew)>.05*max(fx,fy):return None
        r=np.stack((v1/fx,r2,r3))
        if np.linalg.det(r)<0:return None
        k=np.array([fx,fy,cx,cy]);K=np.array([[fx,skew,cx],[0,fy,cy],[0,0,1.]])
        t=np.linalg.solve(K,v)*scale-r@center
        if not valid(k):return None
        return r,t,k
    def valid(k):return 1<=k[0]<=1e5 and 1<=k[1]<=1e5 and 0<=k[2]<w and 0<=k[3]<h
    def residual(r,t,k):
        p=world@r.T+t;z=p[:,2]
        pr=np.column_stack((k[0]*p[:,0]/np.maximum(z,1e-10)+k[2],k[1]*p[:,1]/np.maximum(z,1e-10)+k[3]))
        err=np.linalg.norm(pr-uv,axis=1);err[z<=1e-8]=np.inf
        return err,p,pr
    rng=np.random.default_rng(1410);choices=[np.arange(n)]
    choices.extend(rng.choice(n,6,replace=False) for _ in range(768))
    best=None
    for i,ids in enumerate(choices):
        if i%32==0 and cancelled():raise InterruptedError("Cancelled")
        model=dlt(ids)
        if model is None:continue
        r,t,k=model;err,_,_=residual(r,t,k);mask=err<=th;score=(int(mask.sum()),-float(np.sum(err[mask]**2)))
        if best is None or score>best[0]:best=(score,mask,r,t,k)
    minimum=max(10,math.ceil(n*.75))
    if best is None or best[0][0]<minimum:raise ValueError("Unable to calibrate pinhole target with reliable consensus.")
    _,mask,r,t,k=best
    model=dlt(np.flatnonzero(mask))
    if model is not None:
        q,v,kk=model
        e,_,_=residual(q,v,kk)
        if int((e<=th).sum())>=minimum:r,t,k=q,v,kk
    for _ in range(20):
        if cancelled():raise InterruptedError("Cancelled")
        err,p,pr=residual(r,t,k);mask=err<=th
        if int(mask.sum())<minimum:break
        pp=p[mask];x,y,z=pp.T;fx,fy,cx,cy=k
        J=np.zeros((len(pp),2,3));J[:,0,0]=fx/z;J[:,0,2]=-fx*x/z**2;J[:,1,1]=fy/z;J[:,1,2]=-fy*y/z**2
        A=np.zeros((len(pp),3,6));A[:,0,1]=z;A[:,0,2]=-y;A[:,1,0]=-z;A[:,1,2]=x;A[:,2,0]=y;A[:,2,1]=-x;A[:,:,3:]=np.eye(3)
        optics=np.zeros((len(pp),2,4));optics[:,0,0]=x/z;optics[:,1,1]=y/z;optics[:,0,2]=1;optics[:,1,3]=1
        design=np.concatenate((J@A,optics),axis=2).reshape(-1,10)
        delta=np.linalg.lstsq(design,-(pr[mask]-uv[mask]).ravel(),rcond=None)[0]
        if not np.isfinite(delta).all() or np.linalg.norm(delta)<1e-9:break
        vv=delta[:3];angle=np.linalg.norm(vv)
        if angle>1:break
        cross=np.array([[0,-vv[2],vv[1]],[vv[2],0,-vv[0]],[-vv[1],vv[0],0]])
        rot=np.eye(3)+np.sin(angle)/angle*cross+(1-np.cos(angle))/angle**2*(cross@cross) if angle>1e-10 else np.eye(3)+cross
        nr=rot@r;nt=rot@t+delta[3:6];nk=k+delta[6:]
        if not valid(nk):break
        e,_,_=residual(nr,nt,nk)
        if np.sum(e[mask]**2)>np.sum(err[mask]**2):break
        r,t,k=nr,nt,nk
    err,_,_=residual(r,t,k);mask=err<=th;count=int(mask.sum())
    if count<minimum:raise ValueError("Camera calibration refinement lost consensus.")
    flip=np.diag([1.,-1.,-1.]);translation=-r.T@t
    if np.max(abs(translation))>1e5:raise ValueError("Camera translation out of bounds.")
    return {"intrinsics":dict(zip(("fx","fy","cx","cy"),map(float,k))),"rotation":(r.T@flip).ravel().tolist(),"translation":translation.tolist(),
            "inliers":count,"totalLandmarks":n,"rmsResidualPixels":float(np.sqrt(np.mean(err[mask]**2))),"maxInlierResidualPixels":float(np.max(err[mask]))}
