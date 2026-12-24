"""Bounded calibrated observed-depth TSDF fusion and tetrahedral zero-isosurface.

Only cells with all sampled corners observed can be meshed. Original implementation.
"""
import math
import numpy as np

def validate_volume(volume):
    if not isinstance(volume,dict):raise ValueError("Invalid volume bounds.")
    for key in ("min","max"):
        v=volume.get(key)
        if not isinstance(v,list) or len(v)!=3 or not all(type(x) in (int,float) and math.isfinite(x) and abs(x)<=1e5 for x in v):
            raise ValueError("Invalid volume bounds.")
    lo,hi=np.array(volume["min"]),np.array(volume["max"])
    if np.any(hi-lo<1e-5) or np.any(hi-lo>1e4):raise ValueError("Invalid volume bounds.")
    n=volume.get("resolution")
    if type(n) is not int or not 8<=n<=48:raise ValueError("Volume resolution must be 8–48.")
    trunc=volume.get("truncation")
    if type(trunc) not in (int,float) or not math.isfinite(trunc) or not max((hi-lo)/(n-1))<=trunc<=max(hi-lo):
        raise ValueError("Volume truncation must be at least one grid step and no greater than the largest extent.")
    return lo,hi,n,trunc

def fuse_volume(volume,samples,cancelled):
    lo,hi,n,trunc=validate_volume(volume)
    mode=volume.get("integration","narrow-band")
    if mode not in ("narrow-band","observed-free-space"):raise ValueError("Unknown TSDF integration mode.")
    axes=[np.linspace(a,b,n) for a,b in zip(lo,hi)]
    grid=np.stack(np.meshgrid(*axes,indexing="ij"),axis=-1).reshape(-1,3)
    total=np.zeros(len(grid));weights=np.zeros(len(grid));rgb=np.zeros((len(grid),3));hits=np.zeros(len(grid),np.uint8);free=np.zeros(len(grid),bool)
    for depth,valid,conf,color,intrinsics,rot,trans in samples:
        if cancelled():raise InterruptedError("Cancelled")
        fx,fy,cx,cy=intrinsics; h,w=depth.shape
        camera=(grid-trans)@rot
        z=-camera[:,2]; safe=np.maximum(z,1e-8)
        xx=camera[:,0]*fx/safe+cx; yy=-camera[:,1]*fy/safe+cy
        use=(z>0)&(xx>=0)&(xx<=w-1)&(yy>=0)&(yy<=h-1)
        if mode=="observed-free-space":
            ids=np.flatnonzero(use)
            # Bilinear sampling with conservative valid neighborhood, reject depth discontinuity.
            px=xx[ids];py=yy[ids]
            x=np.floor(px).astype(int);y=np.floor(py).astype(int)
            x1=np.minimum(x+1,w-1);y1=np.minimum(y+1,h-1)
            vals=np.stack((depth[y,x],depth[y,x1],depth[y1,x],depth[y1,x1]),axis=1)
            vv=np.stack((valid[y,x],valid[y,x1],valid[y1,x],valid[y1,x1]),axis=1)
            wx=px-x;wy=py-y
            interpolation=np.stack(((1-wx)*(1-wy),wx*(1-wy),(1-wx)*wy,wx*wy),axis=1)
            good=np.all(vv|(interpolation<1e-8),axis=1)&(np.ptp(vals,axis=1)<trunc*2)
            sampled=np.sum(vals*interpolation,axis=1)
            sdf=sampled-z[ids]
            free[ids[good&(sdf>trunc)]]=True
            keep=good&(abs(sdf)<=trunc+1e-10)
            ids=ids[keep];sdf=np.minimum(sdf[keep],trunc);x=x[keep];y=y[keep]
            ww=conf[y,x]
            total[ids]+=sdf*ww;weights[ids]+=ww;rgb[ids]+=color[y,x]*ww[:,None];hits[ids]+=1
        else:
            ids=np.flatnonzero(use);xx=np.rint(xx[ids]).astype(int);yy=np.rint(yy[ids]).astype(int)
            sdf=depth[yy,xx]-z[ids]
            # Accept observed narrow band only; never extrapolate through hidden interior.
            keep=valid[yy,xx]&(abs(sdf)<=trunc+1e-10)
            ids=ids[keep];sdf=sdf[keep];xx=xx[keep];yy=yy[keep]
            ww=conf[yy,xx]
            total[ids]+=sdf*ww;weights[ids]+=ww;rgb[ids]+=color[yy,xx]*ww[:,None];hits[ids]+=1
    known=(weights>0)|free
    if not known.any():raise ValueError("No observed depth samples intersect this volume.")
    field=np.full(len(grid),trunc);near=weights>0;field[near]=total[near]/weights[near];rgb[near]/=weights[near,None]
    # Freudenthal split: consistent triangulation across neighboring cube faces.
    corners=np.array([0,n*n,n,n*n+n,1,n*n+1,n+1,n*n+n+1])
    tets=((0,1,3,7),(0,1,5,7),(0,2,3,7),(0,2,6,7),(0,4,5,7),(0,4,6,7))
    cubes=np.arange(n**3).reshape(n,n,n)[:-1,:-1,:-1].ravel()[:,None]+corners[None,:]
    cube_vals=field[cubes]
    selected=cubes[np.all(known[cubes],axis=1)&(np.min(cube_vals,axis=1)<0)&(np.max(cube_vals,axis=1)>=0)]
    vertices=[]; colors=[]; faces=[]; edge_ids={}
    def vertex(a,b):
        va,vb=field[a],field[b]
        t=va/(va-vb)
        # Shared zero-valued lattice node has one identity, not one per edge.
        key=(a,a) if t<1e-10 else (b,b) if t>1-1e-10 else (min(a,b),max(a,b))
        if key not in edge_ids:
            if len(vertices)>=350000:raise ValueError("TSDF vertex budget exceeds 350,000; reduce volume resolution.")
            edge_ids[key]=len(vertices)
            vertices.append(grid[a]+(grid[b]-grid[a])*t)
            colors.append(rgb[a]+(rgb[b]-rgb[a])*t)
        return edge_ids[key]
    for index,cube in enumerate(selected):
        if index%128==0 and cancelled():raise InterruptedError("Cancelled")
        for tet in tets:
            v=cube[list(tet)]; pos=[x for x in v if field[x]>=0]; neg=[x for x in v if field[x]<0]
            if not pos or not neg:continue
            if len(pos)==1 or len(neg)==1:
                one,other=(pos,neg) if len(pos)==1 else (neg,pos)
                tris=[[vertex(one[0],b) for b in other]]
            else:
                a,b=pos;c,d=neg
                q=[vertex(a,c),vertex(a,d),vertex(b,d),vertex(b,c)]
                tris=[q[:3],[q[0],q[2],q[3]]]
            direction=grid[pos].mean(0)-grid[neg].mean(0)
            for tri in tris:
                if len(set(tri))!=3:continue
                p=np.array([vertices[i] for i in tri]);normal=np.cross(p[1]-p[0],p[2]-p[0])
                if np.linalg.norm(normal)<1e-15:continue
                if normal@direction<0:tri[1],tri[2]=tri[2],tri[1]
                if len(faces)>=500000:raise ValueError("TSDF triangle budget exceeds 500,000; reduce volume resolution.")
                faces.append(tri)
    if not faces:raise ValueError("No fully observed signed-distance zero crossing; adjust volume or camera coverage.")
    t=np.asarray(faces);_,ix=np.unique(np.sort(t,axis=1),axis=0,return_index=True);t=t[np.sort(ix)]
    used,inv=np.unique(t,return_inverse=True);t=inv.reshape(-1,3)
    e=np.sort(np.concatenate([t[:,[0,1]],t[:,[1,2]],t[:,[2,0]]]),axis=1)
    _,edge_inv,counts=np.unique(e,axis=0,return_inverse=True,return_counts=True)
    directed=np.concatenate([t[:,[0,1]],t[:,[1,2]],t[:,[2,0]]])
    winding=np.bincount(edge_inv,weights=np.where(directed[:,0]<directed[:,1],1,-1),minlength=len(counts))
    errors=int(np.sum((counts==2)&(winding!=0)))
    closed=bool(np.all(counts==2) and errors==0)
    p=np.asarray(vertices)[used]; color=np.asarray(colors)[used]
    mesh={"version":1,"name":"Calibrated observed TSDF surface","positions":p.ravel().tolist(),"indices":t.ravel().tolist(),"colors":color.ravel().tolist()}
    return mesh,{"vertices":len(p),"triangles":len(t),"observedGridFraction":float(np.mean(known)),"multiViewGridFraction":float(np.mean(hits>1)),"boundaryEdges":int((counts==1).sum()),"nonManifoldEdges":int((counts>2).sum()),"groups":len(samples),"inconsistentWindingEdges":errors,"closedConsistentEdges":closed,"freeSpaceGridFraction":float(np.mean(free)),"integration":mode}
