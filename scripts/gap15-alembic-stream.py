"""Trusted Alembic -> bounded random-access Sculta mesh cache samples.

blender -b --factory-startup --disable-autoexec --python-exit-code 1 \
 --python scripts/gap15-alembic-stream.py -- --trusted-input source.abc output.scultacache \
 --start 1 --end 120 --fps 24

One static evaluated GLB per frame, archived with indexed offsets/lengths and
SHA256. Supports topology-changing polygon mesh samples; no native ABC engine
or editable simulation reconstruction. No Blender code is redistributed.
"""
import argparse,hashlib,json,math,os,shutil,struct,sys,tempfile
from pathlib import Path
import bpy

MIB=1024*1024
MAX_OUTPUT=25*MIB
MAX_FRAME=8*MIB
MAX_FRAMES=600
MAX_NODES=512
MAX_VERTICES=200_000
MAX_TRIANGLES=300_000
MAX_SOURCE=1024*MIB
MAX_INDEX=128*1024

def sha(path):
    value=hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda:f.read(MIB),b''):value.update(block)
    return value.hexdigest()

def export_frame(scene,source_objects,frame,target,source_ref):
    scene.frame_set(frame)
    deps=bpy.context.evaluated_depsgraph_get()
    baked=[];meshes=[]
    vertices=triangles=0
    try:
        for obj in source_objects:
            evaluated=obj.evaluated_get(deps)
            if len(evaluated.data.vertices)>MAX_VERTICES or len(evaluated.data.loops)>MAX_TRIANGLES*3:
                raise ValueError(f'Frame {frame}: source sample exceeds mesh budget')
            mesh=bpy.data.meshes.new_from_object(evaluated,preserve_all_data_layers=True,depsgraph=deps);meshes.append(mesh)
            if not mesh.vertices or not mesh.polygons:
                # An empty evaluated particle-style mesh has no sample geometry.
                continue
            mesh.transform(evaluated.matrix_world);mesh.update()
            if not all(math.isfinite(c) for v in mesh.vertices for c in v.co):raise ValueError(f'Frame {frame}: non-finite mesh')
            if not all(math.isfinite(c) for layer in mesh.uv_layers for uv in layer.data for c in uv.uv):raise ValueError(f'Frame {frame}: non-finite UV')
            mesh.calc_loop_triangles();vertices+=len(mesh.vertices);triangles+=len(mesh.loop_triangles)
            if vertices>MAX_VERTICES or triangles>MAX_TRIANGLES:raise ValueError(f'Frame {frame}: combined mesh sample exceeds budget')
            name=obj.name
            copy=bpy.data.objects.new(name+' sample',mesh);scene.collection.objects.link(copy);baked.append(copy)
            copy['scultaSourceReference']=json.dumps(source_ref,separators=(',',':'))
            copy['scultaSourceId']='source:'+hashlib.sha256(('MESH\0'+name).encode()).hexdigest()[:24]
        if not baked:raise ValueError(f'Frame {frame}: archive requires at least one visible polygon mesh')
        bpy.ops.object.select_all(action='DESELECT')
        for copy in baked:copy.select_set(True)
        bpy.context.view_layer.objects.active=baked[0]
        bpy.ops.export_scene.gltf(filepath=str(target),export_format='GLB',use_selection=True,export_yup=True,export_extras=True,
          export_animations=False,export_skins=False,export_morph=False,export_texcoords=True,export_normals=True,export_materials='EXPORT')
        if not target.is_file() or not 20<=target.stat().st_size<=MAX_FRAME:raise ValueError(f'Frame {frame}: encoded GLB exceeds frame budget')
        return vertices,triangles
    finally:
        for obj in baked:bpy.data.objects.remove(obj,do_unlink=True)
        for mesh in meshes:
            if mesh.users==0:bpy.data.meshes.remove(mesh)

def convert(source,target,start,end,fps):
    bpy.ops.wm.read_factory_settings(use_empty=True);scene=bpy.context.scene;scene.render.fps=fps;scene.render.fps_base=1
    bpy.ops.wm.alembic_import(filepath=str(source),set_frame_range=False)
    objects=[o for o in scene.objects if o.type=='MESH'];unsupported=[o.name for o in scene.objects if o.type not in {'MESH','EMPTY'}]
    if not objects or len(objects)>MAX_NODES or unsupported:raise ValueError('Requires polygon mesh/transform cache; unsupported object types: '+str(unsupported))
    source_ref={'schema':'sculta-interchange/1','sourceName':source.name,'format':'abc','sha256':sha(source)}
    manifest={'schema':'sculta-stream-cache/1','source':{'name':source.name,'sha256':source_ref['sha256']},'startFrame':start,'fps':fps,'frames':[]}
    if len(source.name)>128 or not source.name.lower().endswith('.abc') or any(c in source.name for c in '/\\:') or any(ord(c)<32 or ord(c)==127 for c in source.name):raise ValueError('Invalid cache source name')
    stage=Path(tempfile.mkdtemp(prefix='sculta-stream-',dir=target.parent));payload=stage/'payload.bin';archive=stage/'result.scultacache';offset=0
    try:
        with payload.open('wb') as output:
            for frame in range(start,end+1):
                temp=stage/'frame.glb';vertices,triangles=export_frame(scene,objects,frame,temp,source_ref);length=temp.stat().st_size
                if offset+length>MAX_OUTPUT-MAX_INDEX-12:raise ValueError('Encoded cache exceeds 25 MiB; choose fewer frames or a smaller mesh')
                manifest['frames'].append({'frame':frame,'offset':offset,'length':length,'sha256':sha(temp)})
                with temp.open('rb') as data:shutil.copyfileobj(data,output,MIB)
                offset+=length;temp.unlink();print(f'SCULTA_CACHE_FRAME {frame} {vertices} vertices {triangles} triangles {length} bytes',flush=True)
        index=json.dumps(manifest,separators=(',',':'),allow_nan=False).encode()
        if len(index)>MAX_INDEX or offset+len(index)+12>MAX_OUTPUT:raise ValueError('Cache index or output exceeds budget')
        with archive.open('wb') as output,payload.open('rb') as data:
            output.write(b'SCACHE1\0');output.write(struct.pack('<I',len(index)));output.write(index);shutil.copyfileobj(data,output,MIB)
        os.link(archive,target) # exclusive publish, no overwrite
        print('SCULTA_CACHE_WRITTEN',target.stat().st_size,'bytes',len(manifest['frames']),'frames',sha(target),flush=True)
    finally:shutil.rmtree(stage)

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--trusted-input',action='store_true');p.add_argument('source',type=Path);p.add_argument('target',type=Path);p.add_argument('--start',type=int,required=True);p.add_argument('--end',type=int,required=True);p.add_argument('--fps',type=int,required=True);a=p.parse_args(sys.argv[sys.argv.index('--')+1:])
    if not a.trusted_input or bpy.context.preferences.filepaths.use_scripts_auto_execute:p.error('Explicit --trusted-input and --disable-autoexec required')
    if not bpy.app.build_options.alembic:p.error('Alembic-enabled Blender required')
    if not -1_000_000<=a.start<=a.end<=1_000_000 or not 2<=a.end-a.start+1<=MAX_FRAMES or not 1<=a.fps<=120:p.error('Require 2–600 integer frames, fps 1–120 and bounded frame numbers')
    source=a.source.resolve(strict=True);target=a.target.absolute()
    if source.suffix.lower()!='.abc' or target.suffix.lower()!='.scultacache' or source.stat().st_size>MAX_SOURCE:p.error('Require source ABC <=1 GiB and new target .scultacache')
    if target.exists():p.error('Output must be a new path')
    target.parent.mkdir(parents=True,exist_ok=True);convert(source,target,a.start,a.end,a.fps)
if __name__=='__main__':main()
