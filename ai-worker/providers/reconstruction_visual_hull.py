"""Bounded calibrated orthographic visual hull. No learned model or inferred hidden details.

The user supplies known, centered, orthographic masks, all registered to the same
world-space bounding box. This is silhouette carving, not SfM or depth estimation.
"""
import importlib.util
import math
import json

DIRECTIONS = {
    # camera faces axis sign, image horizontal axis sign, image row axis sign
    "front": (2, 1, 0, 1, 1, -1),
    "back": (2, -1, 0, -1, 1, -1),
    "right": (0, 1, 2, -1, 1, -1),
    "left": (0, -1, 2, 1, 1, -1),
    "top": (1, 1, 0, 1, 2, 1),
    "bottom": (1, -1, 0, 1, 2, -1),
}

def _check(condition, message):
    if not condition:
        raise ValueError(message)

FRAME_COLORS=((255,0,255),(0,255,255),(255,255,0),(0,255,0))

def _frame_registration(data,n):
    import numpy as np
    # Known four color fiducials placed outside foreground. Detect full-resolution
    # centers; exact directions are still supplied by user, no free-camera SfM.
    rgb=data[...,:3].astype(np.int16)
    masks=[]; centers=[]
    for color in FRAME_COLORS:
        mask=(np.max(np.abs(rgb-np.array(color,dtype=np.int16)),axis=2)<=20)&(data[...,3]>=128)
        yy,xx=np.where(mask)
        _check(9<=len(xx)<=max(9,data.shape[0]*data.shape[1]//50),"Missing or ambiguous colored calibration marker.")
        w,h=np.ptp(xx)+1,np.ptp(yy)+1
        _check(w>=3 and h>=3 and len(xx)/(w*h)>=.65 and .5<=w/h<=2,"Calibration marker must be an isolated compact square.")
        centers.append((float(xx.mean()),float(yy.mean())));masks.append(mask)
    tl,tr,bl,br=centers
    x0=(tl[0]+bl[0])/2;x1=(tr[0]+br[0])/2
    y0=(tl[1]+tr[1])/2;y1=(bl[1]+br[1])/2
    _check(x1-x0>=n and y1-y0>=n,"Invalid or undersized colored marker frame.")
    ideal=np.array([[x0,y0],[x1,y0],[x0,y1],[x1,y1]])
    residual=float(np.max(np.linalg.norm(np.asarray(centers)-ideal,axis=1)))
    _check(residual<=max(1., min(x1-x0,y1-y0)*.0075),"Calibration marker frame tilted or perspective warped; use orthographic aligned views.")
    clean=data.copy()
    # Remove marker pixels before any foreground extraction: no marker geometry.
    for mask in masks:clean[mask,3]=0
    xx=np.clip(np.floor(x0+(np.arange(n)+.5)*(x1-x0)/n).astype(int),0,data.shape[1]-1)
    yy=np.clip(np.floor(y0+(np.arange(n)+.5)*(y1-y0)/n).astype(int),0,data.shape[0]-1)
    return clean[yy[:,None],xx],{"method":"color-frame","framePixels":[x0,y0,x1,y1],"residualPixels":residual,
                                "pixelsPerNormalizedUnit":[x1-x0,y1-y0]}

def _sample_mask(path, n, background, tolerance, calibration=None):
    import numpy as np
    from PIL import Image
    with Image.open(path) as image:
        _check(image.width * image.height <= 16_000_000 and image.width > 1 and image.height > 1,
               "Image dimensions outside reconstruction budget (2px minimum, 16 MP maximum).")
        _check(calibration in (None,"color-frame"),"Unsupported calibration mode.")
        if calibration=="color-frame":
            data, registration = _frame_registration(np.asarray(image.convert("RGBA")),n)
        else:
            data=np.asarray(image.convert("RGBA").resize((n,n), Image.Resampling.NEAREST))
            registration={"method":"prealigned-frame","framePixels":[0.,0.,float(image.width),float(image.height)],"residualPixels":None}
    if background is None:
        _check((data[..., 3] < 128).any(), "Provide a transparent foreground mask or an explicit background color.")
        mask = data[..., 3] >= 128
    else:
        _check(isinstance(background, list) and len(background) == 3 and all(type(c) is int and 0 <= c <= 255 for c in background),
               "Background must be three sRGB bytes.")
        _check(type(tolerance) in (int, float) and math.isfinite(tolerance) and 0 <= tolerance <= 255, "Invalid background tolerance.")
        mask = (np.max(np.abs(data[..., :3].astype(np.int16) - np.array(background)), axis=2) > tolerance) & (data[...,3] >= 128)
    _check(mask.any() and not mask.all(), "Mask is empty or full frame; isolate the object first.")
    rgb = data[..., :3] / 255.
    linear = np.where(rgb <= .04045, rgb / 12.92, ((rgb + .055) / 1.055) ** 2.4)
    return mask, linear, registration

def _get_pixel(grid, direction, n):
    _, _, h, hs, v, vs = DIRECTIONS[direction]
    return (grid[v] if vs > 0 else n - 1 - grid[v],
            grid[h] if hs > 0 else n - 1 - grid[h])

def _visible_faces(occupied, direction):
    import numpy as np
    axis, sign, *_ = DIRECTIONS[direction]
    reverse = np.flip(occupied, axis=axis) if sign > 0 else occupied
    # Include only the first occupied voxel along each ray.
    front = reverse & (np.cumsum(reverse, axis=axis) == 1)
    return np.flip(front, axis=axis) if sign > 0 else front

def _surface_mesh(occupied, bounds, images, cancelled, progress):
    import numpy as np
    n = occupied.shape[0]
    points, indices, votes, weights, total_weights = [], [], [], [], []
    lookup = {}
    surface_area = observed_area = 0.
    cell = np.asarray(bounds, dtype=float) / n
    origin = np.array([-bounds[0] / 2, 0, -bounds[2] / 2])
    # Choose tangents whose cross product points toward positive normal axis.
    for step, (direction, (axis, sign, *_rest)) in enumerate(DIRECTIONS.items()):
        if cancelled(): raise InterruptedError("Cancelled")
        neighbor = np.zeros_like(occupied)
        near = [slice(None)] * 3; far = near.copy()
        near[axis] = slice(0,-1) if sign > 0 else slice(1,None)
        far[axis] = slice(1,None) if sign > 0 else slice(0,-1)
        neighbor[tuple(near)] = occupied[tuple(far)]
        exposed = np.argwhere(occupied & ~neighbor)
        visible = _visible_faces(occupied, direction) if direction in images else None
        tangents = ((axis + 1) % 3, (axis + 2) % 3)
        area = cell[tangents[0]] * cell[tangents[1]]
        for i, voxel in enumerate(exposed):
            if i % 1024 == 0 and cancelled(): raise InterruptedError("Cancelled")
            corners = ((0,0),(1,0),(1,1),(0,1)) if sign > 0 else ((0,0),(0,1),(1,1),(1,0))
            base = voxel.copy()
            if sign > 0: base[axis] += 1
            face = []
            surface_area += area
            color = None
            if visible is not None and visible[tuple(voxel)]:
                yy, xx = _get_pixel(voxel, direction, n)
                color = images[direction][1][yy,xx]
                observed_area += area
            for u,v in corners:
                p = base.copy(); p[tangents[0]] += u; p[tangents[1]] += v
                key = tuple(p)
                if key not in lookup:
                    lookup[key] = len(points)
                    points.append((origin + p * cell).tolist())
                    votes.append(np.zeros(3))
                    weights.append(0.)
                    total_weights.append(0.)
                vertex = lookup[key]; face.append(vertex)
                total_weights[vertex] += area
                if color is not None:
                    votes[vertex] += color * area
                    weights[vertex] += area
            a,b,c,d = face
            indices.extend((a,b,c,a,c,d))
            if len(indices) > 300_000:
                raise ValueError("Surface exceeds 100k triangle budget; lower the resolution.")
        progress(.45 + .5*(step+1)/6, "Extracting calibrated surface")
    _check(bool(indices), "No compatible foreground overlap; check camera alignment.")
    colors = [((v / w).tolist() if w > 0 else [.30,.30,.30]) for v,w in zip(votes,weights)]
    return {"version":1, "name":"Visual hull", "positions":np.asarray(points).ravel().tolist(),
            "indices":indices, "colors":np.asarray(colors).ravel().tolist()}, observed_area / surface_area, [w/t for w,t in zip(weights,total_weights)]

def surface_topology(mesh):
    """Audit actual indexed triangles; edge manifoldness is not vertex-manifold proof."""
    import numpy as np
    tri=np.asarray(mesh["indices"],dtype=np.int64).reshape(-1,3)
    p=np.asarray(mesh["positions"],dtype=float).reshape(-1,3)
    directed=np.concatenate((tri[:,[0,1]],tri[:,[1,2]],tri[:,[2,0]]))
    undirected=np.sort(directed,axis=1)
    _,inv,counts=np.unique(undirected,axis=0,return_inverse=True,return_counts=True)
    signs=np.where(directed[:,0]<directed[:,1],1,-1)
    winding=np.bincount(inv,weights=signs,minlength=len(counts))
    bounds=int(np.sum(counts==1));nonmanifold=int(np.sum(counts>2));inconsistent=int(np.sum((counts==2)&(winding!=0)))
    degenerate=int(np.sum(np.linalg.norm(np.cross(p[tri[:,1]]-p[tri[:,0]],p[tri[:,2]]-p[tri[:,0]]),axis=1)<=1e-15))
    return {"boundaryEdges":bounds,"nonManifoldEdges":nonmanifold,"inconsistentWindingEdges":inconsistent,"degenerateTriangles":degenerate,
            "closedConsistentEdges":bounds==0 and nonmanifold==0 and inconsistent==0 and degenerate==0}

class VisualHull:
    id = "local-visual-hull"
    operations = ["image-to-3d", "multiview-to-3d"]
    model = "Calibrated orthographic silhouette carving (non-neural)"
    revision = "2"
    license = "Sculta original implementation; NumPy BSD-3-Clause; Pillow HPND"
    hardware = "CPU; requires NumPy and Pillow; bounded 48³ voxel grid"
    def available(self):
        available = all(importlib.util.find_spec(lib) is not None for lib in ("numpy","PIL"))
        return available, "" if available else "Install numpy and Pillow in the worker environment."

    def run(self, op, input, files, seed, out, progress, cancelled):
        import numpy as np
        if cancelled(): raise InterruptedError("Cancelled")
        _check(op in self.operations, "Unsupported operation.")
        views = input.get("views")
        _check(isinstance(views,list) and 1 <= len(views) <= 6, "Provide one to six calibrated orthographic views.")
        _check((op == "image-to-3d" and len(views)==1) or (op=="multiview-to-3d" and len(views)>=2),
               "View count does not match reconstruction operation.")
        bounds = input.get("bounds")
        _check(isinstance(bounds,list) and len(bounds)==3 and all(type(v) in (float,int) and math.isfinite(v) and 0.001 <= v <= 1000 for v in bounds),
               "Enter positive X, Y, Z dimensions (0.001 to 1000 units).")
        n = input.get("resolution", 32)
        _check(type(n) is int and 8 <= n <= 48, "Resolution must be between 8 and 48.")
        grid = np.indices((n,n,n), dtype=np.int16)
        occupied = np.ones((n,n,n), dtype=bool)
        images = {}
        registered = {}
        for step, view in enumerate(views):
            if cancelled(): raise InterruptedError("Cancelled")
            _check(isinstance(view,dict), "Invalid view description.")
            direction, file = view.get("direction"), view.get("file")
            _check(isinstance(direction,str) and direction in DIRECTIONS and direction not in images, "Invalid or repeated camera direction.")
            _check(isinstance(file,str) and file in files, "Missing foreground image.")
            mask, colors, reg = _sample_mask(files[file], n, view.get("background"), view.get("tolerance", 20), view.get("calibration"))
            registered[direction]=reg
            row,col = _get_pixel(grid, direction,n)
            occupied &= mask[row,col]
            images[direction] = (mask,colors)
            progress(.1+.3*(step+1)/len(views), "Carving foreground")
        _check(occupied.any(), "No compatible foreground overlap; check camera alignment.")
        mesh, fraction, confidence = _surface_mesh(occupied,bounds,images,cancelled,progress)
        ious = {}
        for direction, (mask, _) in images.items():
            axis,_,h,hs,v,vs = DIRECTIONS[direction]
            # Compute projection using occupied voxel indices, preserving orientation.
            coords = np.argwhere(occupied).T
            row,col = _get_pixel(coords,direction,n)
            projected = np.zeros((n,n),dtype=bool)
            projected[row,col]=True
            ious[direction] = float((projected & mask).sum() / (projected | mask).sum())
        missing = [d for d in DIRECTIONS if d not in images]
        warnings = ["Visual hull only: calibrated orthographic silhouettes, not recovered hidden geometry or concavities. Enter accurate dimensions and align all views to the same frame.",
                    "Unobserved surfaces are neutral gray; projected vertex colors approximate visible appearance, not UV-baked textures."]
        topology=surface_topology(mesh)
        if not topology["closedConsistentEdges"]:warnings.append("Extracted visual hull contains topology defects; inspect measured silhouette geometry before production.")
        if missing: warnings.append("Missing calibrated views: " + ", ".join(missing))
        if min(ious.values()) < .9: warnings.append("Low silhouette agreement: check foreground masks or adjust frame calibration.")
        if cancelled(): raise InterruptedError("Cancelled")
        (out / "asset.mesh.json").write_text(json.dumps(mesh,separators=(",",":")), encoding="utf-8")
        (out / "confidence.json").write_text(json.dumps({
            "version":1,"meaning":"Fraction of adjacent surface area projected from a calibrated visible view; not probability of geometric correctness.",
            "observedVertexFraction":confidence,"missingViews":missing,
        },separators=(",",":")),encoding="utf-8")
        progress(1., "Reconstruction ready")
        return {"assets":[{"name":"asset.mesh.json","kind":"mesh","mime":"application/json"},
                          {"name":"confidence.json","kind":"report","mime":"application/json"}],
                "metrics":{"calibration":registered,"silhouetteIoU":ious,"observedSurfaceFraction":fraction,"missingViews":missing,
                           "occupiedVoxels":int(occupied.sum()),"triangles":len(mesh["indices"])//3,"topology":topology},
                "warnings":warnings,"settings":{"method":"orthographic-visual-hull","bounds":bounds,"resolution":n,"views":views}}

PROVIDERS = [VisualHull()]
