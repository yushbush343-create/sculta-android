"""Original bounded rectified stereo block matching, metric reprojection and surface extraction."""
import importlib.util
import json
import math

def require(ok, message):
    if not ok: raise ValueError(message)

def number(data,key,lo,hi):
    v=data.get(key)
    require(type(v) in (int,float) and math.isfinite(v) and lo<=v<=hi, f"Invalid stereo {key}.")
    return float(v)

def boxmean(a,r):
    import numpy as np
    a=np.pad(a,((r,r),(r,r)),mode="edge")
    i=np.pad(a,((1,0),(1,0))).cumsum(0).cumsum(1)
    k=2*r+1
    return (i[k:,k:]-i[:-k,k:]-i[k:,:-k]+i[:-k,:-k])/(k*k)

def register_vertical(a,b,low,high,cancelled):
    """Independently match high-texture 5x5 sparse patches across disparity and
    a bounded residual vertical offset; only a robust global consensus is used."""
    import numpy as np
    from numpy.lib.stride_tricks import sliding_window_view
    h,w=a.shape; r=2; delta=min(8,(h-5)//3)
    windows=sliding_window_view(b,(5,5))
    votes=[];costs=[]
    # Spatially distributed high-texture candidates, limited work independent of image size.
    step=max(4,int((h*w/180)**.5))
    for y in range(delta+r,h-delta-r,step):
        if cancelled(): raise InterruptedError("Cancelled")
        for x in range(low+r,w-r,step):
            patch=a[y-r:y+r+1,x-r:x+r+1]
            if patch.std()<12: continue
            dmax=min(high,x-r)
            if dmax<low+1: continue
            options=windows[y-delta-r:y+delta-r+1,x-dmax-r:x-low-r+1]
            p=patch-patch.mean()
            q=options-options.mean(axis=(-1,-2),keepdims=True)
            scores=np.mean(abs(q-p),axis=(-1,-2)).ravel()
            order=np.argpartition(scores,1)[:2]; order=order[np.argsort(scores[order])]
            first,second=map(float,scores[order])
            if second<1e-6 or (second-first)/second<.25 or first>22: continue
            row,_=np.unravel_index(order[0],options.shape[:2])
            votes.append(row-delta);costs.append(first)
    require(len(votes)>=8,"Insufficient unique texture for automatic stereo registration.")
    histogram=np.bincount(np.array(votes)+delta,minlength=2*delta+1)
    offset=int(np.argmax(histogram))-delta
    consensus=float(histogram[offset+delta]/len(votes))
    require(consensus>=.70,"Ambiguous vertical stereo registration; rectify or align the cameras.")
    return offset,{"offsetPixels":offset,"matchedFeatures":len(votes),"consensusFraction":consensus,
                   "meanInlierCost":float(np.mean([c for v,c in zip(votes,costs) if v==offset]))}

def match(a,b,low,high,sign,cancelled):
    import numpy as np
    h,w=a.shape
    best=np.full((h,w),np.inf,np.float32); second=best.copy()
    disp=np.zeros((h,w),np.int16)
    # Search along known horizontal epipolar lines. Cost volume is streamed.
    r=2; cols=np.arange(w)[None,:]
    for d in range(low,high+1):
        if cancelled(): raise InterruptedError("Cancelled")
        shifted=np.roll(b,sign*d,axis=1)
        cost=boxmean(abs(a-shifted),r)
        valid=(cols>=r)&(cols<w-r)&(cols-sign*d>=r)&(cols-sign*d<w-r)
        cost=np.where(valid,cost,np.inf)
        better=cost<best
        second=np.where(better,best,np.minimum(second,cost))
        best=np.where(better,cost,best); disp=np.where(better,d,disp)
    confidence=np.zeros_like(best)
    finite=np.isfinite(best)&np.isfinite(second)
    confidence[finite]=(second[finite]-best[finite])/np.maximum(second[finite],1e-6)
    textured=boxmean(a*a,r)-boxmean(a,r)**2>25
    valid=finite&textured&(confidence>.20)&(best<28)
    valid[:r]=False; valid[-r:]=False
    return disp,valid,confidence

def suppress_overlapping_centroids(points,faces,group_ids,voxel,cancelled):
    """Conservative same-sheet rejection using projected centroid containment.
    Only compare earlier camera groups and orientations; never fill unseen gaps."""
    import numpy as np
    from itertools import product
    corners=points[faces]
    center=corners.mean(axis=1)
    normals=np.cross(corners[:,1]-corners[:,0],corners[:,2]-corners[:,0])
    normals/=np.maximum(np.linalg.norm(normals,axis=1,keepdims=True),1e-20)
    edge=np.linalg.norm(corners[:,1]-corners[:,0],axis=1)
    cell=max(voxel,float(np.median(edge))*2)
    grid=np.floor(center/cell).astype(np.int64)
    # 3-D hash. Very large or highly concentrated triangles may be missed,
    # which is preferable to removing a face without actual overlap evidence.
    prior={};keep=np.ones(len(faces),bool)
    for g in sorted(set(group_ids.tolist())):
        current=np.flatnonzero(group_ids==g)
        if prior:
            for i in current:
                if i%256==0 and cancelled():raise InterruptedError("Cancelled")
                k=grid[i]; ids=[]
                for delta in product((-1,0,1),repeat=3):
                    ids.extend(prior.get(tuple(k+delta),()))
                if not ids:continue
                j=np.array(ids,dtype=np.int32)
                same=(normals[j]@normals[i])>.99
                j=j[same]
                if not len(j):continue
                v=corners[j];u=v[:,1]-v[:,0];z=v[:,2]-v[:,0];d=center[i]-v[:,0]
                distance=abs(np.einsum("ij,ij->i",d,normals[j]))
                # Keep separate even near-parallel sheets if depth separation
                # is larger than a small fraction of the observed edge scale.
                threshold=max(1e-8,min(voxel*.25,edge[i]*.01))
                uu=np.einsum("ij,ij->i",u,u);zz=np.einsum("ij,ij->i",z,z);uz=np.einsum("ij,ij->i",u,z)
                du=np.einsum("ij,ij->i",d,u);dz=np.einsum("ij,ij->i",d,z)
                det=uu*zz-uz*uz
                a=(du*zz-dz*uz)/np.maximum(det,1e-30);b=(dz*uu-du*uz)/np.maximum(det,1e-30)
                if np.any((distance<=threshold)&(a>1e-7)&(b>1e-7)&(a+b<1-1e-7)):keep[i]=False
        for i in current[keep[current]]:
            bucket=prior.setdefault(tuple(grid[i]),[])
            if len(bucket)<32:bucket.append(int(i))
    return keep


class Stereo:
    id="local-calibrated-stereo"
    operations=["multiview-to-3d"]
    license="Sculta original algorithm; NumPy BSD-3-Clause; Pillow HPND"
    model="Rectified stereo dense block correspondence (non-neural)"
    revision="10"
    hardware="CPU; NumPy/Pillow, up to 384x384 pixels, 64 disparity hypotheses"
    def available(self):
        ok=all(importlib.util.find_spec(m) is not None for m in ("numpy","PIL"))
        return ok,"" if ok else "Install NumPy and Pillow."
    def run(self,op,input,files,seed,out,progress,cancelled):
        import numpy as np
        if cancelled(): raise InterruptedError("Cancelled")
        require(op in self.operations,"Unsupported operation.")
        settings={"method":"rectified-stereo-SAD"}
        warnings=["Requires pre-rectified parallel pinhole stereo cameras with verified intrinsics and known baseline; optional bounded vertical offset correction is not general pose estimation or distortion correction.","Open visible surface only; reflective, occluded, textureless or ambiguous pixels are omitted. No hidden-surface or arbitrary-photo reconstruction."]
        registration=[]
        if "groups" in input:
            groups=input.get("groups")
            require(isinstance(groups,list) and 2<=len(groups)<=(8 if "volume" in input else 4) and all(isinstance(g,dict) for g in groups),"Provide 2–4 calibrated stereo groups (up to 8 for observed volume).")
            from reconstruction_camera import estimate_camera_transform,estimate_image_pose,match_anchor_landmarks,calibrate_camera
            calibrated=[]
            for j,group in enumerate(groups):
                if "landmarks" in group:
                    require("cameraToWorld" not in group,"Provide explicit extrinsics or landmarks, not both.")
                    lm=group["landmarks"]
                    require(isinstance(lm,dict),"Invalid landmark data.")
                    if lm.get("estimateIntrinsics") is True:
                        from PIL import Image
                        require("referencePoints" not in lm and "cameraPoints" not in lm,"Intrinsic calibration needs measured pixel/world target points.")
                        target=group.get("stereo",{}).get("left")
                        require(isinstance(target,str) and target in files,"Missing calibration target image.")
                        with Image.open(files[target]) as im:image_size=im.size
                        proof=calibrate_camera(lm,image_size,cancelled)
                        proof["method"]="metric-target-intrinsics"
                    elif "referencePoints" in lm:
                        from PIL import Image
                        reference=lm.get("referenceFile")
                        target=group.get("stereo",{}).get("left")
                        require(isinstance(reference,str) and isinstance(target,str) and reference in files and target in files and reference!=target,"Missing or repeated anchor reference/target image.")
                        images=[]
                        for k in (reference,target):
                            with Image.open(files[k]) as im:
                                require(all(16<=v<=384 for v in im.size),"Anchor image size must be 16–384 pixels.")
                                images.append(np.asarray(im.convert("L"),dtype=np.float32))
                        matched=match_anchor_landmarks(*images,lm,cancelled)
                        proof=estimate_image_pose(matched.pop("landmarks"),group.get("stereo"),cancelled)
                        proof.update(method="anchored-calibrated-pnp",anchorMatches=matched)
                    elif "imagePoints" in lm:
                        require("cameraPoints" not in lm,"Provide pixel landmarks or metric camera points, not both.")
                        from PIL import Image
                        target=group.get("stereo",{}).get("left")
                        require(isinstance(target,str) and target in files,"Missing calibrated image file.")
                        with Image.open(files[target]) as im:w,h=im.size
                        coords=lm.get("imagePoints")
                        require(isinstance(coords,list) and 8<=len(coords)<=32 and all(isinstance(p,list) and len(p)==2 and all(type(v) in (int,float) and math.isfinite(v) for v in p) and 0<=p[0]<w and 0<=p[1]<h for p in coords),"Image landmarks must be within the calibrated reference dimensions.")
                        proof=estimate_image_pose(lm,group.get("stereo"),cancelled)
                        proof["method"]="calibrated-pnp"
                    else:
                        proof=estimate_camera_transform(lm,cancelled)
                        proof["method"]="metric-rigid-registration"
                    registration.append({"group":j,**proof})
                    calibrated.append({"stereo":{**group.get("stereo",{}),**proof.get("intrinsics",{})},"cameraToWorld":{k:proof[k] for k in ("rotation","translation")}})
                else:calibrated.append(group)
            input={**input,"groups":calibrated}
            if registration:warnings.append("Camera-to-world estimates use supplied corresponding metric 3D or calibrated image-pixel/world landmarks, not unanchored general image feature discovery. Optional measured noncoplanar calibration targets estimate zero-skew pinhole intrinsics; no lens distortion estimate.")
        if "depthViews" in input:
            require("groups" not in input and "stereo" not in input,"Provide measured depth views or stereo groups, not both.")
            from reconstruction_tsdf import fuse_volume,validate_volume
            from reconstruction_depth_inputs import depth_samples
            validate_volume(input.get("volume"))
            samples=depth_samples(input["depthViews"],files,progress,cancelled)
            mesh,metrics=fuse_volume(input["volume"],samples,cancelled)
            settings.update(method="measured-depth-tsdf",depthViews=input["depthViews"],volume=input["volume"])
            warnings=["Metric measured depth PNGs and calibrated cameras are required. Zero samples are unknown; free-space is only integrated along valid measured rays. Hidden geometry is not generated."]
        elif "volume" in input:
            mesh,metrics=self._volume_groups(input,files,progress,cancelled)
            settings.update(method="observed-tsdf",groups=input["groups"],volume=input["volume"])
            warnings.append("Observed TSDF: unknown grid nodes are not filled; optional free-space mode uses bilinear validated depth and measured visibility only. Caps and hidden surfaces are not generated. Camera extrinsics and metric bounds must be supplied.")
        elif "groups" in input:
            mesh,metrics=self._fuse_groups(input,files,progress,cancelled)
            settings.update(method="calibrated-stereo-group-voxel-fusion",groups=input["groups"],voxelSize=input["voxelSize"])
            warnings.append("Groups require externally measured camera-to-world transforms. Coincident compatible-normal samples are welded in quantized voxels; overlapping triangles with unequal tessellation and unobserved surfaces are not volumetrically reconstructed.")
        else:
            mesh,metrics,confidence,image_size=self._surface(input,files,progress,cancelled)
            settings.update(stereo=input["stereo"],imageSize=image_size)
        if registration:metrics["landmarkRegistration"]=registration
        if cancelled(): raise InterruptedError("Cancelled")
        (out/"asset.mesh.json").write_text(json.dumps(mesh,separators=(",",":")),encoding="utf-8")
        progress(1,"Stereo surface ready")
        return {"assets":[{"name":"asset.mesh.json","kind":"mesh","mime":"application/json"}],"metrics":metrics,"settings":settings,"warnings":warnings}

    def _volume_groups(self,input,files,progress,cancelled):
        import numpy as np
        from reconstruction_tsdf import validate_volume,fuse_volume
        validate_volume(input.get("volume"))
        groups=input.get("groups")
        require(isinstance(groups,list) and 2<=len(groups)<=(8 if "volume" in input else 4) and all(isinstance(g,dict) for g in groups),"Provide 2–4 calibrated stereo groups (up to 8 for observed volume).")
        samples=[]
        for j,group in enumerate(groups):
            transform=group.get("cameraToWorld")
            require(isinstance(transform,dict),"Missing camera-to-world extrinsics.")
            for key,n in [("rotation",9),("translation",3)]:
                values=transform.get(key)
                require(isinstance(values,list) and len(values)==n and all(type(v) in (int,float) and math.isfinite(v) and abs(v)<=1e5 for v in values),"Invalid camera-to-world "+key+".")
            rot=np.array(transform["rotation"]).reshape(3,3);trans=np.array(transform["translation"])
            require(np.allclose(rot.T@rot,np.eye(3),atol=1e-5,rtol=0) and abs(np.linalg.det(rot)-1)<1e-5,"Camera rotation must be orthonormal and right-handed.")
            depth,valid,conf,color,intrinsics=self._surface(group,files,lambda p,msg:progress(.65*(j+p)/len(groups),msg),cancelled,depth_only=True)
            samples.append((depth,valid,conf,color,intrinsics,rot,trans))
        progress(.7,"Integrating observed TSDF")
        return fuse_volume(input["volume"],samples,cancelled)

    def _fuse_groups(self,input,files,progress,cancelled):
        import numpy as np
        groups=input.get("groups")
        require(isinstance(groups,list) and 2<=len(groups)<=4 and all(isinstance(g,dict) for g in groups),"Provide 2–4 calibrated stereo groups.")
        size=number(input,"voxelSize",.000001,1e3)
        positions=[];colors=[];faces=[];weights=[];normals=[];stats=[];face_groups=[];offset=0
        for j,group in enumerate(groups):
            transform=group.get("cameraToWorld")
            require(isinstance(transform,dict),"Missing camera-to-world extrinsics.")
            for key,n in [("rotation",9),("translation",3)]:
                values=transform.get(key)
                require(isinstance(values,list) and len(values)==n and all(type(v) in (int,float) and math.isfinite(v) and abs(v)<=1e5 for v in values),"Invalid camera-to-world "+key+".")
            rotation=np.array(transform["rotation"]).reshape(3,3); translation=np.array(transform["translation"])
            require(np.allclose(rotation.T@rotation,np.eye(3),atol=1e-5,rtol=0) and abs(np.linalg.det(rotation)-1)<1e-5,"Camera rotation must be orthonormal and right-handed.")
            mesh,metric,conf,_=self._surface(group,files,lambda p,msg:progress(.75*(j+p)/len(groups),msg),cancelled)
            p=np.asarray(mesh["positions"]).reshape(-1,3)@rotation.T+translation
            require(np.max(abs(p))<=1e5,"Transformed vertices exceed editor coordinate bounds.")
            tri=np.asarray(mesh["indices"]).reshape(-1,3)
            require(offset+len(p)<=400000,"Combined group vertex budget exceeds 400,000.")
            normal=np.zeros_like(p)
            cross=np.cross(p[tri[:,1]]-p[tri[:,0]],p[tri[:,2]]-p[tri[:,0]])
            for corner in range(3): np.add.at(normal,tri[:,corner],cross)
            normal/=np.maximum(np.linalg.norm(normal,axis=1,keepdims=True),1e-20)
            # Weld only locally coincident samples with compatible orientation
            # (dominant axis and sign), not opposing thin surfaces.
            dominant=np.argmax(abs(normal),axis=1)
            orientation=dominant*2+(normal[np.arange(len(p)),dominant]>=0)
            positions.append(p);normals.append(orientation);faces.append(tri+offset);face_groups.append(np.full(len(tri),j,dtype=np.int8))
            colors.append(np.asarray(mesh["colors"]).reshape(-1,3));weights.append(conf)
            stats.append({"vertices":len(p),"triangles":len(tri),"consistentMatchFraction":metric["consistentMatchFraction"]})
            offset+=len(p)
            if cancelled(): raise InterruptedError("Cancelled")
        p=np.concatenate(positions);col=np.concatenate(colors);tri=np.concatenate(faces);weight=np.concatenate(weights)
        key=np.column_stack((np.rint(p/size).astype(np.int64),np.concatenate(normals)))
        _,inv=np.unique(key,axis=0,return_inverse=True)
        n=int(inv.max())+1
        w=np.bincount(inv,weights=weight,minlength=n)
        p=np.stack([np.bincount(inv,weights=p[:,i]*weight,minlength=n)/w for i in range(3)],axis=1)
        col=np.stack([np.bincount(inv,weights=col[:,i]*weight,minlength=n)/w for i in range(3)],axis=1)
        # Remap, remove collapsed or zero-area triangles then remove duplicate
        # faces independent of index rotation; preserve first world winding.
        group_ids=np.concatenate(face_groups)
        t=inv[tri];keep=(t[:,0]!=t[:,1])&(t[:,1]!=t[:,2])&(t[:,2]!=t[:,0])
        t=t[keep];group_ids=group_ids[keep]
        keep=np.linalg.norm(np.cross(p[t[:,1]]-p[t[:,0]],p[t[:,2]]-p[t[:,0]]),axis=1)>1e-12
        t=t[keep];group_ids=group_ids[keep]
        removed=0
        if len(t):
            _,ix=np.unique(np.sort(t,axis=1),axis=0,return_index=True);removed=len(t)-len(ix);ix=np.sort(ix);t=t[ix];group_ids=group_ids[ix]
        require(len(t)>0,"Fusion voxel size collapsed all triangles.")
        keep=suppress_overlapping_centroids(p,t,group_ids,size,cancelled)
        overlap_removed=int((~keep).sum());t=t[keep]
        require(len(t)>0,"Fusion removed all triangles.")
        used,indices=np.unique(t,return_inverse=True)
        output={"version":1,"name":"Calibrated stereo group fusion","positions":p[used].ravel().tolist(),"indices":indices.ravel().tolist(),"colors":col[used].ravel().tolist()}
        return output,{"groups":len(groups),"inputVertices":offset,"mergedVertices":offset-n,"vertices":len(used),"triangles":len(t),"duplicateTrianglesRemoved":removed,"overlapTrianglesRemoved":overlap_removed,"groupMetrics":stats}

    def _surface(self,input,files,progress,cancelled,depth_only=False):
        import numpy as np
        from PIL import Image
        s=input.get("stereo")
        require(isinstance(s,dict),"Provide calibrated stereo pair.")
        left,right=s.get("left"),s.get("right")
        require(isinstance(left,str) and isinstance(right,str) and left!=right and left in files and right in files,"Provide two distinct stereo image files.")
        partners=s.get("partners",[])
        require(isinstance(partners,list) and len(partners)<=2 and all(isinstance(v,dict) for v in partners),"Up to two additional calibrated partner cameras are supported.")
        pairs=[s]+partners
        keys=[left]+[v.get("right") for v in pairs]
        require(all(isinstance(k,str) and k in files for k in keys) and len(set(keys))==len(keys),"Stereo camera files must be distinct.")
        images=[]
        for key in keys:
            with Image.open(files[key]) as im:
                w,h=im.size
                require(16<=w<=384 and 16<=h<=384,"Rectified stereo images must be 16–384 pixels per dimension.")
                images.append(np.asarray(im.convert("RGB"),dtype=np.uint8))
        require(all(images[0].shape==im.shape for im in images),"Stereo images must have identical dimensions.")
        fx=number(s,"fx",1,1e5); fy=number(s,"fy",1,1e5)
        cx=number(s,"cx",0,w-1); cy=number(s,"cy",0,h-1)
        gray=[im.astype(np.float32)@np.array([.299,.587,.114],np.float32) for im in images]
        y,x=np.indices((h,w)); found=[]; alignments={}
        for j,pair in enumerate(pairs):
            baseline=number(pair,"baseline",1e-5,1e3)
            low=pair.get("minDisparity",1); high=pair.get("maxDisparity",min(48,w//3))
            require(type(low) is int and type(high) is int and 1<=low<high<=min(64,w-5),"Invalid disparity range (1–64).")
            registration=pair.get("autoVerticalRegistration",False)
            require(type(registration) is bool,"Invalid stereo autoVerticalRegistration.")
            aligned=gray[j+1]; offset=0
            if registration:
                offset,alignment=register_vertical(gray[0],aligned,low,high,cancelled)
                alignments[keys[j+1]]=alignment
                aligned=np.roll(aligned,-offset,axis=0)
            d,v,c=match(gray[0],aligned,low,high,1,cancelled)
            rev,rv,_=match(aligned,gray[0],low,high,-1,cancelled)
            xr=np.clip(x-d,0,w-1)
            valid=v&rv[y,xr]&(rev[y,xr]==d)&(x-d>=0)
            if offset>0: valid[-offset-2:]=False
            elif offset<0: valid[:-offset+2]=False
            found.append((fx*baseline/np.maximum(d,1),valid,c))
            progress(.1+.6*(j+1)/len(pairs),"Matched stereo camera "+str(j+1))
        # All pairs share the reference camera pixel/ray. Fuse only depth estimates
        # consistent to 15%; when estimates conflict, omit that reference pixel.
        mask=np.stack([v for _,v,_ in found])
        depths=np.stack([z for z,_,_ in found])
        confidence=np.stack([c for _,_,c in found]).astype(np.float64)
        support=mask.sum(axis=0)
        minimum=np.min(np.where(mask,depths,np.inf),axis=0)
        maximum=np.max(np.where(mask,depths,0),axis=0)
        valid=(support>0)&(maximum<=1.15*minimum)
        weights=np.where(mask,confidence,0)
        depth=np.sum(depths*weights,axis=0)/np.maximum(weights.sum(axis=0),1e-6)
        c=weights.sum(axis=0)/np.maximum(support,1)
        count=int(valid.sum())
        require(count>=16,"No reliable stereo correspondence; check image texture, rectification and disparity range.")
        if depth_only:return depth,valid,c,images[0].astype(np.float32)/255,(fx,fy,cx,cy)
        progress(.72,"Triangulating calibrated points")
        # Camera at origin, +X right, +Y up, -Z viewing, baseline in scene units.
        ids=np.full((h,w),-1,np.int32);ids[valid]=np.arange(count)
        pos=np.stack(((x-cx)*depth/fx,(cy-y)*depth/fy,-depth),axis=-1)[valid]
        require(np.isfinite(pos).all() and np.max(abs(pos))<=1e5,"Calibration exceeds supported editor coordinate range.")
        colors=images[0][valid].astype(np.float32)/255
        tris=[]
        for row in range(h-1):
            if cancelled(): raise InterruptedError("Cancelled")
            for col in range(w-1):
                for coords in (((row,col),(row+1,col),(row,col+1)),((row,col+1),(row+1,col),(row+1,col+1))):
                    ti=[int(ids[a,b]) for a,b in coords]
                    if min(ti)<0: continue
                    z=[depth[a,b] for a,b in coords]
                    if max(z)-min(z)>.2*min(z): continue
                    tris.extend(ti)
        require(bool(tris),"Stereo matches do not form a continuous surface.")
        # Remove isolated matched points and retain only the editable surface.
        used,inv=np.unique(np.asarray(tris,dtype=np.int32),return_inverse=True)
        mesh={"version":1,"name":"Calibrated stereo surface","positions":pos[used].ravel().tolist(),"indices":inv.tolist(),"colors":colors[used].ravel().tolist()}
        if cancelled(): raise InterruptedError("Cancelled")
        metrics={"consistentMatchFraction":count/(w*h),"vertices":int(len(used)),"triangles":len(tris)//3,"meanMatchUniqueness":float(np.mean(c[valid])),"cameraCount":len(keys),"fusedOverlapFraction":float(np.mean(valid&(support>1))),"conflictingDepthFraction":float(np.mean((support>1)&~valid)),**({"verticalRegistration":alignments[right],"partnerRegistrations":alignments} if right in alignments else ({"partnerRegistrations":alignments} if alignments else {})),"depthRange":[float(np.min(-pos[used,2])),float(np.max(-pos[used,2]))]}
        return mesh,metrics,c[valid][used],[w,h]

PROVIDERS=[Stereo()]
