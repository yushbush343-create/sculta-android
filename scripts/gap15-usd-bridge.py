"""Offline, explicitly trusted USD composition and bounded static GLB conversion.

Optional dependency: usd-core==25.11 (desktop-only, not bundled with Sculta).
Use Python 3.10+ and an official OpenUSD build. No network resolver sandbox.
"""
from pathlib import Path
import argparse
import hashlib
import json
import math
import os
import struct
import sys
import tempfile
from pxr import Usd, UsdGeom, UsdShade, UsdUtils, Sdf, Gf, Ar

MAX_BYTES = 25*1024**2
MAX_CORNERS = 1_000_000
MAX_PRIMS = 20_000

def digest(path):
    h=hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda:f.read(1024**2),b""):
            h.update(block)
    return h.hexdigest()

def stage_report(stage, source, time):
    up = str(UsdGeom.GetStageUpAxis(stage))
    scale = UsdGeom.GetStageMetersPerUnit(stage)
    cache=UsdGeom.XformCache(time)
    prims=[]
    assets=[]
    for p in stage.Traverse():
        if len(prims)>=MAX_PRIMS: raise ValueError("Prim count budget exceeded.")
        variants=p.GetVariantSets()
        item={"id":"usd-"+hashlib.sha256(str(p.GetPath()).encode()).hexdigest()[:24],"path":str(p.GetPath()),"type":p.GetTypeName(),
              "variants":{e:variants.GetVariantSelection(e) for e in variants.GetNames()},
              "hasReferences":p.HasAuthoredReferences(),"hasPayload":p.HasAuthoredPayloads()}
        if p.IsA(UsdGeom.Xformable):
            item["worldMatrixRowMajor"]=[float(x) for row in cache.GetLocalToWorldTransform(p) for x in row]
        if p.IsA(UsdShade.Shader):
            shader=UsdShade.Shader(p)
            if shader.GetIdAttr().Get()=="UsdUVTexture":
                source_asset=shader.GetInput("file")
                raw=source_asset.Get(time) if source_asset else None
                if raw and raw.resolvedPath:
                    with Ar.GetResolver().OpenAsset(Ar.GetResolver().Resolve(raw.resolvedPath)) as asset:
                        if asset.GetSize()>MAX_BYTES:raise ValueError("Resolved texture exceeds per-file budget.")
                        content=bytes(asset.GetBuffer())
                    assets.append({"prim":str(p.GetPath()),"path":raw.path,"resolved":Path(raw.resolvedPath).name,
                                   "bytes":len(content),"sha256":hashlib.sha256(content).hexdigest()})
                elif raw:
                    assets.append({"prim":str(p.GetPath()),"path":raw.path,"missing":True})
        prims.append(item)
    return {"schema":"sculta-interchange/1","source":{"name":source.name,"format":source.suffix[1:].lower(),"sha256":digest(source)},
            "unitsPerMetre":1/scale,"metresPerUnit":scale,"upAxis":up,"time":float(time.GetValue()) if not time.IsDefault() else None,
            "layers":[Path(l.realPath).name if l.realPath else l.identifier for l in stage.GetUsedLayers()],
            "prims":prims,"textureAssets":assets,"warnings":[]}

def open_stage(path, variants):
    stage=Usd.Stage.Open(str(path),load=Usd.Stage.LoadAll)
    if not stage:raise ValueError("Cannot open USD stage.")
    for spec in variants:
        prim_path,key,value=spec.split("=",2)
        p=stage.GetPrimAtPath(prim_path)
        if not p:raise ValueError("Unknown variant prim: "+prim_path)
        s=p.GetVariantSets().GetVariantSet(key)
        if value not in s.GetVariantNames():raise ValueError("Unknown variant: "+key+"="+value)
        if not s.SetVariantSelection(value):raise ValueError("Could not select variant.")
    return stage

def atomic_publish(target, writer):
    target=target.absolute()
    if target.exists():raise ValueError("Output already exists.")
    target.parent.mkdir(parents=True,exist_ok=True)
    d=tempfile.mkdtemp(prefix="sculta-usd-",dir=target.parent)
    try:
        p=Path(d)/target.name
        writer(p)
        if not p.exists() or p.stat().st_size==0:raise ValueError("Converter produced no output.")
        os.link(p,target)
    finally:
        import shutil
        shutil.rmtree(d)

def glb(stage, time, report):
    doc={"asset":{"version":"2.0","generator":"Sculta OpenUSD bridge v1"},"scene":0,"scenes":[{"nodes":[]}],
         "nodes":[],"meshes":[],"materials":[],"images":[],"textures":[],"bufferViews":[],"accessors":[],"buffers":[{"byteLength":0}]}
    blob=bytearray()
    scale=report["metresPerUnit"]; up=report["upAxis"]
    if not math.isfinite(scale) or scale<=0 or up not in ("Y","Z"):raise ValueError("Unsupported stage axis or scale.")
    def rotate(x,y,z):return (x,z,-y) if up=="Z" else (x,y,z)
    cache=UsdGeom.XformCache(time);corner_budget=0
    materials={}
    textures={}
    def add_accessor(values, typ, width):
        length=len(values)
        if length==0 or length%width:raise ValueError("Invalid geometry attribute.")
        if any(not math.isfinite(float(x)) or abs(float(x))>3.4e38 for x in values):raise ValueError("Non-finite or extreme geometry.")
        while len(blob)%4:blob.append(0)
        start=len(blob)
        # Encode in contiguous blocks; no massive format string allocation.
        for i in range(0,length,8192):
            block=values[i:i+8192]
            blob.extend(struct.pack("<"+"f"*len(block),*block))
        if len(blob)>MAX_BYTES:raise ValueError("GLB size budget exceeded.")
        view=len(doc["bufferViews"]);doc["bufferViews"].append({"buffer":0,"byteOffset":start,"byteLength":len(blob)-start,"target":34962})
        acc={"bufferView":view,"componentType":5126,"count":length//width,"type":typ}
        if typ=="VEC3":
            acc["min"]=[min(values[i::3]) for i in range(3)];acc["max"]=[max(values[i::3]) for i in range(3)]
        doc["accessors"].append(acc);return len(doc["accessors"])-1
    def pbr_texture(attr, name):
        # One supported standard Preview Surface diffuse-colour connection to
        # UsdUVTexture, authored sRGB, using the common st UV set. Other networks
        # must be baked by a desktop DCC; never silently fabricate a shader.
        source=attr.GetConnectedSource()
        if not source:return None
        connectable,output,_=source
        shader=UsdShade.Shader(connectable.GetPrim())
        if shader.GetIdAttr().Get()!="UsdUVTexture" or str(output)!="rgb":return None
        st=shader.GetInput("st")
        if st and (st.HasConnectedSource() or st.Get() is not None):
            # A full arbitrary primvar/transform network is outside this bounded adapter.
            if st.HasConnectedSource():
                uv_source=st.GetConnectedSource()
                reader=UsdShade.Shader(uv_source[0].GetPrim()) if uv_source else None
                var=reader.GetInput("varname").Get(time) if reader else None
                if not reader or reader.GetIdAttr().Get()!="UsdPrimvarReader_float2" or str(var)!="st":return None
            else:return None
        for prop,expected in (("scale",(1,1,1,1)),("bias",(0,0,0,0))):
            port=shader.GetInput(prop)
            if port and (port.HasConnectedSource() or (port.Get(time) is not None and tuple(port.Get(time))!=expected)):return None
        colorspace=shader.GetInput("sourceColorSpace")
        if colorspace and colorspace.Get(time) not in ("sRGB","auto",None):return None
        file=shader.GetInput("file")
        raw=file.Get(time) if file and not file.HasConnectedSource() else None
        if not raw or not raw.resolvedPath:return None
        with Ar.GetResolver().OpenAsset(Ar.GetResolver().Resolve(raw.resolvedPath)) as asset:
            if asset.GetSize()>MAX_BYTES:raise ValueError("Texture exceeds mobile byte budget.")
            data=bytes(asset.GetBuffer())
        mime="image/png" if data.startswith(b"\x89PNG\r\n\x1a\n") else "image/jpeg" if data.startswith(b"\xff\xd8") else None
        if not mime:return None
        key=hashlib.sha256(data).hexdigest()
        if key in textures:return textures[key]
        while len(blob)%4:blob.append(0)
        start=len(blob);blob.extend(data)
        if len(blob)>MAX_BYTES:raise ValueError("Texture exceeds GLB byte budget.")
        view=len(doc["bufferViews"]);doc["bufferViews"].append({"buffer":0,"byteOffset":start,"byteLength":len(data)})
        image=len(doc["images"]);doc["images"].append({"name":Path(raw.path).name,"bufferView":view,"mimeType":mime})
        tid=len(doc["textures"]);doc["textures"].append({"source":image});textures[key]=tid
        return tid
    def material_index(p):
        m,_=UsdShade.MaterialBindingAPI(p).ComputeBoundMaterial()
        name=str(m.GetPath()) if m else ""
        if name in materials:return materials[name]
        pbr={"baseColorFactor":[.8,.8,.8,1],"metallicFactor":0,"roughnessFactor":.7}
        result={"name":name.rsplit("/",1)[-1] or "Default","pbrMetallicRoughness":pbr}
        if m:
            shader,*_=m.ComputeSurfaceSource()
            if shader and shader.GetIdAttr().Get()=="UsdPreviewSurface":
                for prop,out in [("diffuseColor","rgb"),("metallic","metallicFactor"),("roughness","roughnessFactor"),("opacity","alpha")]:
                    attr=shader.GetInput(prop)
                    if not attr:continue
                    if attr.HasConnectedSource():
                        tid=pbr_texture(attr,name) if out=="rgb" else None
                        if tid is not None:
                            pbr["baseColorFactor"]=[1,1,1,1];pbr["baseColorTexture"]={"index":tid}
                        else:
                            report["warnings"].append(name+": connected texture/shader input "+prop+" not converted by static subset; source retained.")
                        continue
                    val=attr.GetAttr().Get(time)
                    if val is None:continue
                    if out=="rgb":pbr["baseColorFactor"][:3]=[min(1,max(0,float(v))) for v in val]
                    elif out=="alpha":
                        pbr["baseColorFactor"][3]=min(1,max(0,float(val)))
                        if val<1:result["alphaMode"]="BLEND"
                    else:pbr[out]=min(1,max(0,float(val)))
            else:report["warnings"].append(name+": unsupported surface network; using default material.")
        materials[name]=len(doc["materials"]);doc["materials"].append(result);return materials[name]
    def uv_samples(mesh,counts,idx):
        uv=UsdGeom.PrimvarsAPI(mesh).GetPrimvar("st")
        if not uv:return None
        vals=uv.ComputeFlattened(time);mode=uv.GetInterpolation()
        if vals is None:return None
        count=len(vals)
        seq=[]
        for fi,fc in enumerate(counts):
            for i in range(fc):
                j=len(seq)
                v={"constant":0,"uniform":fi,"vertex":idx[j],"varying":idx[j],"faceVarying":j}.get(str(mode))
                if v is None or v<0 or v>=count:raise ValueError("Unsupported or malformed UV primvar.")
                seq.append((float(vals[v][0]),1.-float(vals[v][1]))) # glTF top-left convention
        return seq
    for p in stage.Traverse():
        if not p.IsA(UsdGeom.Mesh):continue
        mesh=UsdGeom.Mesh(p)
        if UsdGeom.Imageable(p).ComputeVisibility(time)==UsdGeom.Tokens.invisible:continue
        points=mesh.GetPointsAttr().Get(time);counts=mesh.GetFaceVertexCountsAttr().Get(time);indices=mesh.GetFaceVertexIndicesAttr().Get(time)
        if points is None or not counts or indices is None or sum(counts)!=len(indices):raise ValueError("Malformed USD mesh topology.")
        if any(c not in (3,4) for c in counts):raise ValueError("Static bridge accepts triangles and convex quads; triangulate n-gons in desktop DCC.")
        if len(points)>MAX_CORNERS or any(i<0 or i>=len(points) for i in indices):raise ValueError("Mesh indices or point budget invalid.")
        corner_budget+=sum((fc-2)*3 for fc in counts)
        if corner_budget>MAX_CORNERS:raise ValueError("GLB corner budget exceeded.")
        if mesh.GetPointsAttr().ValueMightBeTimeVarying() or mesh.GetFaceVertexIndicesAttr().ValueMightBeTimeVarying() or UsdGeom.Xformable(p).TransformMightBeTimeVarying():
            report["warnings"].append(str(p.GetPath())+": static sample only; animation/cache not embedded.")
        if mesh.GetSubdivisionSchemeAttr().Get()!=UsdGeom.Tokens.none:
            report["warnings"].append(str(p.GetPath())+": subdivision surface is exported as authored control cage.")
        transform=cache.GetLocalToWorldTransform(p)
        world=[tuple(c*scale for c in rotate(*transform.Transform(Gf.Vec3d(*pos)))) for pos in points]
        uv=uv_samples(mesh,counts,indices)
        left=mesh.GetOrientationAttr().Get()==UsdGeom.Tokens.leftHanded
        flip=left!=(transform.GetDeterminant()<0)
        subset_mat={}
        for s in UsdGeom.Subset.GetAllGeomSubsets(mesh):
            if s.GetFamilyNameAttr().Get()!="materialBind":continue
            for fi in s.GetIndicesAttr().Get(time) or []:
                if fi in subset_mat or fi<0 or fi>=len(counts):raise ValueError("Invalid overlapping material subset.")
                subset_mat[fi]=material_index(s.GetPrim())
        default_material=material_index(p)
        groups={};cursor=0
        for fi,n in enumerate(counts):
            base=cursor;cursor+=n;inds=list(indices[base:cursor]);poly=[Gf.Vec3d(*world[i]) for i in inds]
            if n==4:
                # Check convexity in 3D, reject ambiguous nonconvex or degenerate quads.
                normals=[Gf.Cross(poly[(i+1)%4]-poly[i],poly[(i+2)%4]-poly[(i+1)%4]) for i in range(4)]
                if any(k.GetLength()<=1e-15 for k in normals) or any(Gf.Dot(normals[0],k)<=0 for k in normals[1:]):raise ValueError("Nonconvex/degenerate quad requires triangulation.")
            rows=groups.setdefault(subset_mat.get(fi,default_material),{"pos":[],"uv":[],"normal":[]})
            for a,b,c in [(0,1,2)]+([(0,2,3)] if n==4 else []):
                if flip:b,c=c,b
                nor=Gf.Cross(poly[b]-poly[a],poly[c]-poly[a]);ln=nor.GetLength()
                if ln<=1e-15:raise ValueError("Degenerate triangle.")
                nor=nor/ln
                for j in (a,b,c):
                    rows["pos"].extend(poly[j]); rows["normal"].extend(nor)
                    if uv:rows["uv"].extend(uv[base+j])
        primitives=[]
        for mi,values in groups.items():
            at={"POSITION":add_accessor(values["pos"],"VEC3",3),"NORMAL":add_accessor(values["normal"],"VEC3",3)}
            if doc["materials"][mi]["pbrMetallicRoughness"].get("baseColorTexture") and not values["uv"]:
                raise ValueError("Textured USD material lacks supported UVs.")
            if values["uv"]:at["TEXCOORD_0"]=add_accessor(values["uv"],"VEC2",2)
            primitives.append({"attributes":at,"material":mi})
        if not primitives:continue
        path=str(p.GetPath());ident="usd-"+hashlib.sha256(path.encode()).hexdigest()[:24]
        mesh_index=len(doc["meshes"]);doc["meshes"].append({"name":p.GetName(),"primitives":primitives})
        doc["scenes"][0]["nodes"].append(len(doc["nodes"]));doc["nodes"].append({"name":p.GetName(),"mesh":mesh_index,"extras":{"scultaSourceId":ident,"scultaSourcePath":path,"scultaSourceReference":json.dumps(report["source"],separators=(",",":"))}})
    if not doc["nodes"]:raise ValueError("No supported visible meshes to convert.")
    report["warnings"].append("Static GLB subset only: world-baked triangle/convex-quad meshes, flat triangle normals, st UVs, constant Preview Surface factors and simple sRGB base-colour textures. Retain original composition, layers, variants, assets, curves, rig and time-samples separately.")
    doc["buffers"][0]["byteLength"]=len(blob)
    raw=json.dumps(doc,separators=(",",":"),allow_nan=False).encode()
    raw+=b" "*(-len(raw)%4);blob.extend(b"\0"*(-len(blob)%4))
    total=12+8+len(raw)+8+len(blob)
    if total>MAX_BYTES:raise ValueError("GLB file budget exceeded.")
    return struct.pack("<5I",0x46546c67,2,total,len(raw),0x4e4f534a)+raw+struct.pack("<2I",len(blob),0x004e4942)+blob

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command",choices=("inspect","flatten","package","glb"))
    parser.add_argument("--trusted-input",action="store_true",required=True)
    parser.add_argument("--variant",action="append",default=[],metavar="/Prim=variantSet=variant")
    parser.add_argument("--time",type=float)
    parser.add_argument("source",type=Path)
    parser.add_argument("target",type=Path,nargs="?")
    args=parser.parse_args()
    if not args.trusted_input:parser.error("Only trusted local stages and asset refs; no resolver sandbox.")
    source=args.source.resolve(strict=True)
    # glb without a target reports the conversion and writes nothing.
    if args.command not in ("inspect","glb") and args.target is None or args.target and args.target.exists():parser.error("A new output path is required.")
    stage=open_stage(source,args.variant)
    time=Usd.TimeCode.Default() if args.time is None else Usd.TimeCode(args.time)
    report=stage_report(stage,source,time)
    if args.command=="flatten":
        if args.target.suffix not in (".usd",".usda",".usdc"):parser.error("Expected USD layer suffix.")
        atomic_publish(args.target,lambda p:stage.Flatten().Export(str(p)))
        report["warnings"].append("Flattened composition at selected variants; original composition source retained.")
    elif args.command=="package":
        if args.variant:parser.error("Package original composition; author variant selection separately or flatten.")
        if args.target.suffix!=".usdz":parser.error("Expected .usdz output.")
        atomic_publish(args.target,lambda p:UsdUtils.CreateNewUsdzPackage(Sdf.AssetPath(str(source)),str(p)))
    elif args.command=="glb":
        if args.target and args.target.suffix!=".glb":parser.error("Expected .glb output.")
        bs=glb(stage,time,report)
        for warning in report["warnings"]:print("SCULTA_NOTE",warning,file=sys.stderr,flush=True)
        if args.target:atomic_publish(args.target,lambda p:p.write_bytes(bs))
    print(json.dumps(report,indent=2,allow_nan=False))
if __name__=="__main__":main()
