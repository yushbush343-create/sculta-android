#!/usr/bin/env python3
"""Create a machine-readable evidence manifest from actual editor + Blender outputs."""
import argparse,hashlib,json,struct
from pathlib import Path
FAMILIES={"house","tree","vase","lantern"}
def file_record(path):
    if not path.is_file(): raise ValueError("Missing benchmark asset: "+path.name)
    digest=hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda:stream.read(1024*1024),b""):digest.update(chunk)
    return {"file":path.name,"bytes":path.stat().st_size,"sha256":digest.hexdigest()}
def glb_metadata(path):
    with path.open("rb") as stream:
        head=stream.read(20)
        sig,version,size,chunk_size,chunk_type=struct.unpack("<4sIIII",head)
        if sig!=b"glTF" or version!=2 or size!=path.stat().st_size or chunk_type!=0x4e4f534a or chunk_size>16*1024*1024:raise ValueError("Invalid GLB benchmark")
        doc=json.loads(stream.read(chunk_size))
    if len(doc.get("meshes",[]))!=1:raise ValueError("Expected a standalone single-mesh GLB")
    triangles=0
    for primitive in doc["meshes"][0]["primitives"]:
        if primitive.get("mode",4)!=4:raise ValueError("Expected triangle primitives")
        triangles+=doc["accessors"][primitive["indices"]]["count"]//3
    provenances=[n["extras"]["scultaProvenance"] for n in doc["nodes"] if isinstance(n.get("extras"),dict) and "scultaProvenance" in n["extras"]]
    if len(provenances)!=1:raise ValueError("Missing exact standalone model provenance")
    return triangles,len(doc.get("materials",[])),provenances[0]
def png_size(path):
    with path.open("rb") as stream:header=stream.read(24)
    if header[:8]!=b"\x89PNG\r\n\x1a\n" or header[12:16]!=b"IHDR":raise ValueError("Invalid benchmark PNG")
    return list(struct.unpack(">II",header[16:24]))
def build(root):
    rows=json.loads((root/"results.json").read_text())
    blender=json.loads((root/"blender-results.json").read_text())
    if {r["family"] for r in rows}!=FAMILIES or {r["family"] for r in blender}!=FAMILIES or len(rows)!=4 or len(blender)!=4:
        raise ValueError("Need four complete editor/reopen and Blender benchmark records.")
    reference={b["family"]:b for b in blender};assets=[]
    for row in rows:
        family=row["family"];b=reference[family];geometry=row["geometry"];reopened=row["reopened"]
        source,preview,project=(root/(family+ext) for ext in (".glb",".png",".scultaproject"))
        records=[file_record(p) for p in (source,preview,project)]
        triangles,materials,origin=glb_metadata(source)
        if not (triangles==geometry["triangles"]==b["triangles"]==reopened["triangles"] and materials==row["materialCount"]==b["materialCount"]==reopened["materialCount"] and reopened["vertices"]==geometry["vertices"] and reopened["isMesh"] and reopened["editable"] and origin==reopened["origin"] and origin["prompt"]==row["prompt"]):
            raise ValueError("Inconsistent editor/GLB/Blender evidence: "+family)
        assets.append({"family":family,"prompt":row["prompt"],"provenance":origin,"geometry":geometry,"materials":materials,"generationMs":row["generateMs"],"saveReopen":{"editable":True,"exactCounts":True,"provenancePreserved":True},"blender":{"meshes":b["meshes"],"triangles":b["triangles"],"materials":b["materialCount"]},"previewSize":png_size(preview),"files":records})
    return {"version":1,"category":"procedural prompt benchmarks","learnedInferenceRun":False,"physicalAndroidRun":False,"robloxStudioRun":False,"captureEnvironment":"390x844 simulated mobile Chromium; local CPU","independentViewer":"Blender 4.3.2","dimensionsUnit":"Sculta world units","notes":["Projects are cumulative scenes; each GLB contains one isolated asset.","Generation timing is a single desktop observation, not device or GPU benchmark.","PNG previews are depth-tested geometry rasterizations, not photorealistic renders."],"assets":assets}
if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("directory",type=Path);parser.add_argument("--output",type=Path)
    args=parser.parse_args();result=json.dumps(build(args.directory),indent=2)+"\n"
    if args.output:args.output.write_text(result,encoding="utf-8")
    else:print(result,end="")
