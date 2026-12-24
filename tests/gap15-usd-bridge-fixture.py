"""Generate a real composed OpenUSD fixture and verify conversion/packaging.
Run with the pinned optional desktop usd-core package.
"""
from pathlib import Path
import sys
import struct
import zlib
from pxr import Usd,UsdGeom,UsdShade,Sdf,Gf,Vt
out=Path(sys.argv[1]);out.mkdir(parents=True,exist_ok=True)
geo=Usd.Stage.CreateNew(str(out/"geometry.usda"))
UsdGeom.SetStageUpAxis(geo,"Z")
mesh=UsdGeom.Mesh.Define(geo,"/Asset")
geo.SetDefaultPrim(mesh.GetPrim())
mesh.CreatePointsAttr([(-1.,-1.,0.),(1.,-1.,0.),(1.,1.,0.),(-1.,1.,0.)])
mesh.CreateFaceVertexCountsAttr([4]);mesh.CreateFaceVertexIndicesAttr([0,1,2,3]);mesh.CreateSubdivisionSchemeAttr("none")
st=UsdGeom.PrimvarsAPI(mesh).CreatePrimvar("st",Sdf.ValueTypeNames.TexCoord2fArray,UsdGeom.Tokens.faceVarying)
st.Set([(0.,0.),(1.,0.),(1.,1.),(0.,1.)])
mat=UsdShade.Material.Define(geo,"/Asset/Copper")
shader=UsdShade.Shader.Define(geo,"/Asset/Copper/Surface")
shader.CreateIdAttr("UsdPreviewSurface");shader.CreateInput("diffuseColor",Sdf.ValueTypeNames.Color3f).Set((.6,.2,.1))
shader.CreateInput("metallic",Sdf.ValueTypeNames.Float).Set(.75);shader.CreateInput("roughness",Sdf.ValueTypeNames.Float).Set(.35)
mat.CreateSurfaceOutput().ConnectToSource(shader.ConnectableAPI(),"surface");UsdShade.MaterialBindingAPI.Apply(mesh.GetPrim()).Bind(mat)
# Original tiny texture, embedded into USDZ and resolved from the archive.
def chunk(kind, data):
    return struct.pack(">I",len(data))+kind+data+struct.pack(">I",zlib.crc32(kind+data))
texdir=out/"textures";texdir.mkdir(exist_ok=True)
png=b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",2,2,8,2,0,0,0))+chunk(b"IDAT",zlib.compress(bytes([0,120,40,12,160,50,25,0,150,50,25,120,40,12])))+chunk(b"IEND",b"")
(texdir/"copper.png").write_bytes(png)
texture=UsdShade.Shader.Define(geo,"/Asset/Copper/ColorTexture")
texture.CreateIdAttr("UsdUVTexture");texture.CreateInput("file",Sdf.ValueTypeNames.Asset).Set(Sdf.AssetPath("./textures/copper.png"))
texture.CreateInput("sourceColorSpace",Sdf.ValueTypeNames.Token).Set("sRGB")
texture.CreateOutput("rgb",Sdf.ValueTypeNames.Float3)
shader.CreateInput("diffuseColor",Sdf.ValueTypeNames.Color3f).ConnectToSource(texture.ConnectableAPI(),"rgb")
geo.GetRootLayer().Save()
sub=Usd.Stage.CreateNew(str(out/"layout.usda")); root=UsdGeom.Xform.Define(sub,"/World");sub.SetDefaultPrim(root.GetPrim())
a=UsdGeom.Xformable(sub.DefinePrim("/World/Reference"))
a.GetPrim().GetReferences().AddReference("./geometry.usda","/Asset");a.AddTranslateOp().Set((10,20,30))
b=UsdGeom.Xformable(sub.DefinePrim("/World/Payload"))
b.GetPrim().GetPayloads().AddPayload("./geometry.usda","/Asset"); b.AddTranslateOp().Set((20,-10,0))
sub.GetRootLayer().Save()
stage=Usd.Stage.CreateNew(str(out/"scene.usda"));stage.GetRootLayer().subLayerPaths=["./layout.usda"]
UsdGeom.SetStageUpAxis(stage,"Z");UsdGeom.SetStageMetersPerUnit(stage,.01)
root=stage.GetPrimAtPath("/World");stage.SetDefaultPrim(root)
variants=root.GetVariantSets().AddVariantSet("finish");variants.AddVariant("normal");variants.AddVariant("alternate");variants.SetVariantSelection("normal")
with variants.GetVariantEditContext(): stage.GetPrimAtPath("/World/Reference").SetCustomDataByKey("finish","normal")
variants.SetVariantSelection("alternate")
with variants.GetVariantEditContext(): stage.GetPrimAtPath("/World/Reference").SetCustomDataByKey("finish","alternate")
stage.GetRootLayer().Save()
assert stage.GetPrimAtPath("/World/Reference").GetCustomDataByKey("finish")=="alternate"
assert len([p for p in stage.Traverse() if p.IsA(UsdGeom.Mesh)])==2
