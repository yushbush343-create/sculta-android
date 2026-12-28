"""Explicit trusted-desktop format conversion. Run only on a machine you control.

blender -b --factory-startup --disable-autoexec --python-exit-code 1 \
    --python scripts/gap15-blender-bridge.py -- --trusted-input source.blend output.glb

No Blender source is included or distributed with Android.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import sys
import uuid
import bpy

FORMATS = {".blend", ".glb", ".gltf", ".fbx", ".usd", ".usda", ".usdc", ".usdz", ".abc", ".obj", ".stl"}
BUILTIN_OPS = {
    ".usd": ("usd", bpy.ops.wm, "usd_import", "usd_export"),
    ".abc": ("alembic", bpy.ops.wm, "alembic_import", "alembic_export"),
}
UNIT_NAMES = {"METRIC": "metre", "IMPERIAL": "foot", "NONE": "unknown"}

def file_hash(path):
    digest = hashlib.sha256()
    with path.open("rb") as src:
        for block in iter(lambda: src.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()

def check_operator(ext, export=False):
    group = ".usd" if ext in {".usd",".usda",".usdc",".usdz"} else ext
    if group not in BUILTIN_OPS:
        return None
    capability, ops, importer, exporter = BUILTIN_OPS[group]
    if not getattr(bpy.app.build_options, capability, False):
        raise RuntimeError(f"This Blender build has no {capability} support. Use an official Blender build with that capability.")
    return getattr(ops, exporter if export else importer)

def open_source(source):
    ext = source.suffix.lower()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if bpy.app.autoexec_fail:
        print("Blender disabled automatic script execution.")
    if ext == ".blend":
        bpy.ops.wm.open_mainfile(filepath=str(source), load_ui=False, use_scripts=False)
    elif ext in (".glb",".gltf"):
        bpy.ops.import_scene.gltf(filepath=str(source))
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=str(source), use_image_search=False)
    elif ext == ".obj":
        bpy.ops.wm.obj_import(filepath=str(source))
    elif ext == ".stl":
        bpy.ops.wm.stl_import(filepath=str(source))
    else:
        check_operator(ext)(filepath=str(source))
    if not len(bpy.context.scene.objects):
        raise RuntimeError("No convertible objects found in source.")

def rna_record(item):
    """Snapshot bounded ordinary RNA property values; never serialize executable code."""
    settings={};omitted=[]
    for prop in item.bl_rna.properties:
        key=prop.identifier
        if key in {"rna_type","name","type"}:continue
        if prop.is_readonly:continue
        try:
            if prop.type not in {"BOOLEAN","INT","FLOAT","STRING","ENUM"}:
                omitted.append(key);continue
            value=getattr(item,key)
            if prop.is_array:
                value=list(value)
                if len(value)>64:raise ValueError()
            if isinstance(value,set):value=sorted(value)
            if isinstance(value,str) and len(value)>512:raise ValueError()
            def valid(v):
                if isinstance(v,list):return len(v)<=64 and all(valid(x) for x in v)
                if isinstance(v,float):return math.isfinite(v)
                return isinstance(v,(str,int,bool))
            if not valid(value):raise ValueError()
            # Paths, script expressions, pointer names and resource references are
            # not required to restore inert scalar modifier settings.
            if key in {"filepath","directory","expression","text"} or "script" in key:
                omitted.append(key);continue
            settings[key]=value
        except Exception:omitted.append(key)
    return {"name":item.name[:256],"type":item.type[:128],"settings":settings,"omitted":omitted}

def procedural_records(obj):
    result=[]
    for modifier in obj.modifiers:
        if modifier.type=="NODES" and modifier.node_group:
            group=modifier.node_group
            # Record topology summary, not privileged Python drivers, external
            # resources, compiled geometry or entire node parameters.
            result.append({"name":group.name[:256],"type":"GEOMETRY_NODES",
                "nodes":[{"name":n.name[:128],"type":n.bl_idname[:128]} for n in list(group.nodes)[:128]],
                "nodeCount":len(group.nodes),"linkCount":len(group.links),
                "omitted":["links","sockets","drivers","nested graphs","external assets"]})
    for material in getattr(obj.data,"materials",[]):
        if material is None or not material.use_nodes or not material.node_tree:continue
        group=material.node_tree
        result.append({"name":material.name[:256],"type":"MATERIAL_NODES",
            "nodes":[{"name":n.name[:128],"type":n.bl_idname[:128]} for n in list(group.nodes)[:128]],
            "nodeCount":len(group.nodes),"linkCount":len(group.links),"omitted":["links","sockets","nested graphs","texture assets"]})
    return result[:128]

def describe_scene(source, digest):
    scene = bpy.context.scene
    raw = []
    warnings = []
    for obj in sorted(scene.objects,key=lambda o:o.name_full):
        ident = "source:"+hashlib.sha256((obj.type+"\0"+obj.name_full).encode()).hexdigest()[:24]
        data = {"id":ident,"name":obj.name_full,"type":obj.type,
                "parent":obj.parent.name_full if obj.parent else None,
                "matrixWorld":[float(c) for row in obj.matrix_world for c in row],
                "modifiers":[rna_record(m) for m in list(obj.modifiers)[:256]],
                "constraints":[rna_record(c) for c in list(obj.constraints)[:256]],
                "procedural":procedural_records(obj)}
        if obj.type=="MESH":
            data.update(vertices=len(obj.data.vertices),
                        materialSlots=[s.material.name if s.material else None for s in obj.material_slots],
                        uvLayers=[uv.name for uv in obj.data.uv_layers],
                        shapeKeys=[k.name for k in obj.data.shape_keys.key_blocks] if obj.data.shape_keys else [])
        elif obj.type=="ARMATURE":
            data.update(bones=[b.name for b in obj.data.bones])
        if obj.modifiers:
            warnings.append(f"{obj.name_full}: modifier stack is not recreated in GLB; source must be retained.")
        if obj.constraints:
            warnings.append(f"{obj.name_full}: constraints may be baked into motion, not editable in GLB.")
        # Attach inert, versioned provenance to exported node custom properties.
        obj["scultaSourceId"] = ident
        obj["scultaSourceReference"] = json.dumps({"schema":"sculta-interchange/1","sourceName":source.name,"format":source.suffix[1:].lower(),"sha256":digest},separators=(",",":"))
        if data["modifiers"] or data["constraints"] or data["procedural"]:
            opaque={"schema":"sculta-opaque-source/1","modifiers":data["modifiers"],"constraints":data["constraints"],"procedural":data["procedural"]}
            encoded=json.dumps(opaque,separators=(",",":"),allow_nan=False)
            if len(encoded.encode())>64*1024:
                warnings.append(f"{obj.name_full}: embedded metadata exceeds 64 KiB; detailed sidecar retained separately.")
                opaque={"schema":"sculta-opaque-source/1","modifiers":[],"constraints":[],"procedural":[],"truncated":True}
                encoded=json.dumps(opaque,separators=(",",":"))
            obj["scultaOpaqueSource"] = encoded
            if any(r["omitted"] for r in data["modifiers"]+data["constraints"]+data["procedural"]):
                warnings.append(f"{obj.name_full}: non-scalar/external authoring settings omitted from opaque payload; retain original source.")
        raw.append(data)
    for material in bpy.data.materials:
        if material.use_nodes:
            node_types = {n.bl_idname for n in material.node_tree.nodes}
            supported = {"ShaderNodeBsdfPrincipled","ShaderNodeOutputMaterial","ShaderNodeTexImage","ShaderNodeNormalMap","ShaderNodeSeparateColor","ShaderNodeSeparateRGB","ShaderNodeMath","ShaderNodeMapping","ShaderNodeTexCoord","ShaderNodeUVMap"}
            if node_types-supported:
                warnings.append(f"{material.name}: unsupported shader nodes {', '.join(sorted(node_types-supported))}; GLB is not exact material fidelity.")
    if scene.unit_settings.scale_length!=1:
        warnings.append("Source unit scale is recorded; Blender bridge uses Blender exporter scaling. Confirm physical dimensions after conversion.")
    if source.suffix.lower() in {".abc",".usd",".usda",".usdc",".usdz"}:
        warnings.append("GLB cannot preserve USD composition or arbitrary Alembic topology/vertex caches. Static geometry/transform clips only where exporter supports them; keep source.")
    return {"schema":"sculta-interchange/1","source":{"name":source.name,"format":source.suffix[1:].lower(),"sha256":digest,"bytes":source.stat().st_size},
            "units":UNIT_NAMES.get(scene.unit_settings.system,"unknown"),"unitScaleMetres":float(scene.unit_settings.scale_length),
            "sourceAxis":"Z","targetAxis":"Y","colorSpace":"linear-sRGB","fps":scene.render.fps/scene.render.fps_base,
            "frameRange":[scene.frame_start,scene.frame_end],"objects":raw,"warnings":warnings,"blender":bpy.app.version_string}

def export_scene(target):
    ext = target.suffix.lower()
    if ext == ".glb":
        bpy.ops.export_scene.gltf(filepath=str(target), export_format="GLB",
            export_yup=True, export_texcoords=True, export_normals=True,
            export_tangents=True, export_extras=True, export_cameras=True, export_lights=True,
            export_animations=True, export_skins=True, export_morph=True,
            export_all_influences=False, export_influence_nb=4)
    elif ext == ".blend":
        bpy.ops.wm.save_as_mainfile(filepath=str(target),compress=True)
    elif ext == ".fbx":
        bpy.ops.export_scene.fbx(filepath=str(target),add_leaf_bones=False,path_mode="COPY",embed_textures=True)
    elif ext == ".obj":
        bpy.ops.wm.obj_export(filepath=str(target))
    elif ext == ".stl":
        bpy.ops.wm.stl_export(filepath=str(target))
    else:
        check_operator(ext, True)(filepath=str(target))

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trusted-input", action="store_true", help="I trust local source and its asset references; not a secure sandbox")
    parser.add_argument("source",type=Path,nargs="?")
    parser.add_argument("target",type=Path,nargs="?")
    parser.add_argument("--capabilities",action="store_true")
    args=parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    if args.capabilities:
        print(json.dumps({"blender":bpy.app.version_string,"usd":bpy.app.build_options.usd,"alembic":bpy.app.build_options.alembic,"blend":True,"glb":True,"fbx":True}))
        return
    if not args.trusted_input or args.source is None:
        parser.error("Explicit --trusted-input and a source path required; omit the target to report without writing.")
    source=args.source.resolve(strict=True);target=args.target.absolute() if args.target else None
    if target and (source==target.resolve() or target.exists() or target.with_suffix(target.suffix+".json").exists()):
        raise RuntimeError("Output must be a new path; existing files will not be overwritten.")
    if source.suffix.lower() not in FORMATS or target and (target.suffix.lower() not in FORMATS or target.suffix.lower()==".gltf"):
        raise RuntimeError("Unsupported source or target format.")
    if bpy.context.preferences.filepaths.use_scripts_auto_execute:
        raise RuntimeError("Start Blender with --disable-autoexec.")
    if source.stat().st_size>2*1024**3:
        raise RuntimeError("Source exceeds the desktop bridge 2 GiB file size limit.")
    check_operator(source.suffix.lower())
    if target:check_operator(target.suffix.lower(),True)
    digest=file_hash(source)
    open_source(source)
    metadata=describe_scene(source,digest)
    if target and target.suffix.lower()==".stl":
        metadata["warnings"].append("STL keeps triangles only: names, materials, UVs, rigs and animations are not included.")
    # Shown before anything is written, so the conversion can be stopped or planned.
    for warning in metadata["warnings"]:print("SCULTA_NOTE",warning,flush=True)
    if not target:
        print("SCULTA_REPORT",json.dumps(metadata,allow_nan=False));return
    # Stage output with correct suffix so format sniffing works. The caller's target is
    # new and must not be overwritten; publish only after conversion and report pass.
    target.parent.mkdir(parents=True,exist_ok=True)
    nonce=uuid.uuid4().hex
    import tempfile
    import shutil
    stage_dir=Path(tempfile.mkdtemp(prefix="sculta-bridge-",dir=target.parent))
    stage=stage_dir/target.name
    report=target.with_suffix(target.suffix+".json")
    staged_report=stage_dir/report.name
    created=[]
    try:
        # OBJ may write companion .mtl and image files, not covered by the atomic
        # bundle contract: refuse it rather than silently leave a broken output.
        if target.suffix.lower()==".obj":
            raise RuntimeError("OBJ export is available in editor; desktop bridge outputs GLB, FBX, BLEND, USD or ABC.")
        export_scene(stage)
        if not stage.is_file() or stage.stat().st_size==0:raise RuntimeError("Exporter did not produce output.")
        if any(p!=stage for p in stage_dir.iterdir()):
            raise RuntimeError("Exporter produced companion resources; use a self-contained GLB/BLEND/FBX/USDZ format instead.")
        if target.suffix.lower()==".glb" and stage.stat().st_size>25*1024**2:
            metadata["warnings"].append("Output exceeds Sculta's 25 MiB Android import limit.")
        metadata["output"]={"name":target.name,"bytes":stage.stat().st_size,"sha256":file_hash(stage)}
        staged_report.write_text(json.dumps(metadata,indent=2,allow_nan=False)+"\n",encoding="utf-8")
        # Use exclusive hard-link publish to prevent a concurrent overwrite.
        import os
        os.link(stage,target);created.append(target)
        os.link(staged_report,report);created.append(report)
    except Exception:
        for path in created:path.unlink(missing_ok=True)
        raise
    finally:
        shutil.rmtree(stage_dir)
    print("SCULTA_BRIDGE", json.dumps({"output":str(target),"bytes":metadata["output"]["bytes"],"warnings":len(metadata["warnings"])}))

if __name__=="__main__":main()
