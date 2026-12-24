"""Bake trusted fixed-topology Alembic samples to ordinary animated GLB.

Requires Alembic-enabled Blender 4.3+ and explicit bounded range:
  blender -b --factory-startup --disable-autoexec --python-exit-code 1 \
    --python scripts/gap15-alembic-bridge.py -- --trusted-input input.abc output.glb \
    --start 1 --end 5 --fps 24

This is a desktop conversion, not an on-device Alembic runtime. It refuses
changing topology and UVs rather than silently substituting one static pose.
"""
import argparse
import hashlib
import json
import math
import os
import shutil
import sys
import tempfile
from pathlib import Path
import bpy

MAX_FRAMES = 60
MAX_SOURCE_BYTES = 1 * 1024 ** 3
MAX_OUTPUT_BYTES = 25 * 1024 ** 2
MAX_VERTEX_SAMPLES = 250_000
MAX_TRIANGLES = 200_000
MAX_OBJECTS = 32

def digest(path):
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 ** 2), b""):
            result.update(block)
    return result.hexdigest()

def action_curves(action):
    # Blender 5 removed Action.fcurves in favour of layered channel bags.
    if hasattr(action, "fcurves"):
        return list(action.fcurves)
    return [fc for layer in action.layers for strip in layer.strips
            for bag in strip.channelbags for fc in bag.fcurves]

def snapshot(obj, depsgraph):
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.data
    if not mesh.vertices or not mesh.polygons:
        raise ValueError(f"{obj.name}: empty mesh sample")
    if len(mesh.vertices) > MAX_VERTEX_SAMPLES or len(mesh.loops) > MAX_TRIANGLES * 3:
        raise ValueError(f"{obj.name}: sample exceeds mesh budget")
    positions = [tuple(evaluated.matrix_world @ v.co) for v in mesh.vertices]
    if not all(math.isfinite(c) for p in positions for c in p):
        raise ValueError(f"{obj.name}: non-finite position")
    topology = (tuple(tuple(p.vertices) for p in mesh.polygons),
                tuple(p.material_index for p in mesh.polygons),
                tuple((uv.name, tuple(tuple(v.uv) for v in uv.data)) for uv in mesh.uv_layers))
    if not all(math.isfinite(c) for _, uv in topology[2] for pair in uv for c in pair):
        raise ValueError(f"{obj.name}: non-finite UV")
    triangles = sum(len(p) - 2 for p in topology[0])
    if triangles > MAX_TRIANGLES:
        raise ValueError(f"{obj.name}: triangulated mesh exceeds budget")
    return positions, topology, triangles, evaluated

def bake(source, target, start, end, fps):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps, scene.render.fps_base = fps, 1.0
    bpy.ops.wm.alembic_import(filepath=str(source), set_frame_range=False)
    scene.frame_start, scene.frame_end = start, end
    source_objects = list(scene.objects)
    meshes = [o for o in source_objects if o.type == "MESH"]
    if not meshes or len(meshes) > MAX_OBJECTS:
        raise ValueError("Alembic file must have 1–32 supported mesh objects")
    # Camera, curves, point-cloud and other non-mesh items are not represented;
    # transform-only parents are baked into descendants.
    unsupported = [o.name for o in source_objects if o.type not in {"MESH", "EMPTY"}]
    if unsupported:
        raise ValueError(f"Non-mesh cache objects unsupported: {unsupported}")
    samples = {obj.name: [] for obj in meshes}
    signatures, bases, tris = {}, {}, {}
    source_hash = digest(source)
    for frame in range(start, end + 1):
        scene.frame_set(frame)
        depsgraph = bpy.context.evaluated_depsgraph_get()
        count = 0
        tri_count = 0
        for obj in meshes:
            coords, signature, triangles, evaluated = snapshot(obj, depsgraph)
            name = obj.name
            count += len(coords)
            tri_count += triangles
            if count * (end - start + 1) > MAX_VERTEX_SAMPLES or tri_count > MAX_TRIANGLES:
                raise ValueError("Combined animated sample budget exceeded")
            if frame == start:
                signatures[name] = signature
                base = bpy.data.meshes.new_from_object(evaluated, preserve_all_data_layers=True, depsgraph=depsgraph)
                base.transform(evaluated.matrix_world)
                base.update()
                bases[name] = base
                tris[name] = triangles
            elif signature != signatures[name] or len(coords) != len(samples[name][0]):
                raise ValueError(f"{name}: changing topology, materials or UVs at frame {frame}; refused")
            samples[name].append(coords)
    # Convert positions to a static Basis mesh and disjoint animated relative
    # shapes. One-hot frame weights with LINEAR interpolation reproduce each
    # authored sample and interpolate between samples without additive drift.
    for obj in source_objects:
        bpy.data.objects.remove(obj, do_unlink=True)
    # Export clip at t=0 regardless of source frame numbering. Scene sample
    # indices are zero-based; source labels remain on targets and sidecar.
    scene.frame_start, scene.frame_end = 0, end - start
    results = []
    for name, coords in samples.items():
        baked = bpy.data.objects.new(name, bases[name])
        scene.collection.objects.link(baked)
        baked["scultaSourceReference"] = json.dumps({
            "schema":"sculta-interchange/1", "sourceName":source.name,
            "format":"abc", "sha256":source_hash}, separators=(",", ":"))
        baked["scultaSourceId"] = "source:" + hashlib.sha256(("MESH\0"+name).encode()).hexdigest()[:24]
        baked.shape_key_add(name="Basis")
        for index, positions in enumerate(coords[1:], 1):
            key = baked.shape_key_add(name=f"Cache_{start+index}")
            key.data.foreach_set("co", [c for p in positions for c in p])
            for frame in range(start, end+1):
                key.value = float(frame == start + index)
                key.keyframe_insert(data_path="value", frame=frame-start)
        keys = baked.data.shape_keys
        if keys.animation_data and keys.animation_data.action:
            for fc in action_curves(keys.animation_data.action):
                for p in fc.keyframe_points:
                    p.interpolation = "LINEAR"
        results.append({"name":name, "vertices":len(coords[0]), "triangles":tris[name]})
    scene.frame_set(0)
    report = {
        "schema":"sculta-alembic-cache/1", "source":{"name":source.name,"sha256":source_hash,"bytes":source.stat().st_size},
        "frames":[start,end], "fps":fps, "objects":results,
        "warnings":["Desktop sample bake, not native streaming; arbitrary changing topology, non-mesh caches, animated UVs and material assignment changes are refused.",
                    "World-space mesh transforms and vertex animation baked together; original rig, authored shader graphs, cache simulation state and hierarchy do not survive.",
                    "Alembic files generally do not carry complete shader definitions. Inspect/reassign materials in editor.",
                    "Interpolation is linear between integer samples; subframe simulation may differ. Keep the original cache file."]}
    stage_dir = Path(tempfile.mkdtemp(prefix="sculta-abc-bake-", dir=target.parent))
    stage = stage_dir / target.name
    staged_report = stage_dir / (target.name+".json")
    created = []
    try:
        bpy.ops.export_scene.gltf(filepath=str(stage), export_format="GLB",
            export_yup=True, export_texcoords=True, export_normals=True,
            export_extras=True, export_animations=True, export_animation_mode="SCENE",
            export_frame_range=True, export_frame_step=1, export_morph=True, export_morph_normal=True)
        if not stage.is_file() or not 0 < stage.stat().st_size <= MAX_OUTPUT_BYTES:
            raise ValueError("Baked GLB missing or exceeds Sculta 25 MiB input cap")
        report["output"] = {"name":target.name, "bytes":stage.stat().st_size,"sha256":digest(stage)}
        staged_report.write_text(json.dumps(report,indent=2)+"\n", encoding="utf-8")
        # Preserve preexisting outputs even in concurrent conversions.
        report_path = target.with_suffix(target.suffix+".json")
        os.link(stage,target); created.append(target)
        os.link(staged_report,report_path); created.append(report_path)
    except Exception:
        for p in created:
            p.unlink(missing_ok=True)
        raise
    finally:
        shutil.rmtree(stage_dir)
    print("SCULTA_ABC_BAKE", json.dumps(report))

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trusted-input",action="store_true")
    parser.add_argument("source",type=Path)
    parser.add_argument("target",type=Path)
    parser.add_argument("--start",type=int,required=True)
    parser.add_argument("--end",type=int,required=True)
    parser.add_argument("--fps",type=int,required=True)
    args = parser.parse_args(sys.argv[sys.argv.index("--")+1:])
    if not args.trusted_input or bpy.context.preferences.filepaths.use_scripts_auto_execute:
        parser.error("Explicit trusted-input and --disable-autoexec required")
    if not bpy.app.build_options.alembic:
        parser.error("Alembic-enabled Blender build required")
    if not 2 <= args.end-args.start+1 <= MAX_FRAMES or not 1 <= args.fps <= 120:
        parser.error("Require 2–60 integer frames and fps 1–120")
    src, target = args.source.resolve(strict=True), args.target.absolute()
    if src.suffix.lower() != ".abc" or target.suffix.lower() != ".glb" or src.stat().st_size > MAX_SOURCE_BYTES:
        parser.error("Require source ABC <=1 GiB and target GLB")
    if target.exists() or target.with_suffix(target.suffix+".json").exists():
        parser.error("Output and sidecar must be new paths")
    target.parent.mkdir(parents=True, exist_ok=True)
    bake(src, target, args.start, args.end, args.fps)

if __name__ == "__main__":
    main()
