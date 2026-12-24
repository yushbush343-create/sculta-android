"""Independent Blender Cycles rendering of original Sculta packet fixtures.
blender -b -t 2 -P tests/gap9-blender-reference.py -- packet.json output.exr width height spp
"""
import bpy, json, sys, math
from mathutils import Vector
args=sys.argv[sys.argv.index('--')+1:]
packet_path,out,width,height,samples=args
p=json.load(open(packet_path))
bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
scene=bpy.context.scene;scene.render.engine='CYCLES';scene.cycles.device='CPU';scene.cycles.samples=int(samples);scene.cycles.use_denoising=False;scene.cycles.max_bounces=6;scene.render.resolution_x=int(width);scene.render.resolution_y=int(height);scene.render.resolution_percentage=100
scene.world.use_nodes=True;scene.world.node_tree.nodes['Background'].inputs[0].default_value=(*p['environment'],1)
scene.world.node_tree.nodes['Background'].inputs[1].default_value=1
materials=[]
for k,m in enumerate(p['materials']):
    b=bpy.data.materials.new(f'Material {k}');b.use_nodes=True
    node=b.node_tree.nodes.get('Principled BSDF')
    for key,value in {'Base Color':(*m['baseColor'],1),'Roughness':m.get('roughness',.5),'Metallic':m.get('metalness',0),'IOR':m.get('ior',1.5),'Transmission Weight':m.get('transmission',0),'Emission Color':(*m['emission'],1),'Emission Strength':1}.items():
        node.inputs[key].default_value=value
    # Match Sculta independent RGB absorption with volume attenuation only for glass.
    if m.get('transmission',0)>0 and max(m.get('absorption',[0,0,0]))>0:
        absorption=m['absorption'];density=max(absorption)
        a=b.node_tree.nodes.new('ShaderNodeVolumeAbsorption')
        a.inputs['Density'].default_value=density
        a.inputs['Color'].default_value=(*(1-v/density for v in absorption),1)
        b.node_tree.links.new(a.outputs['Volume'],b.node_tree.nodes['Material Output'].inputs['Volume'])
    materials.append(b)
groups={}
for t in p['triangles']:
    groups.setdefault(t['objectId'],[]).append(t)
for oid,tris in groups.items():
    # Weld exact coincident positions; per-loop custom normals from snapshot.
    vertices=[];faces=[];lookup={};loop_normals=[]
    for t in tris:
        face=[]
        for i in range(3):
            key=tuple(round(v,10) for v in t['positions'][i*3:i*3+3])
            if key not in lookup:lookup[key]=len(vertices);vertices.append(key)
            face.append(lookup[key])
        faces.append(face)
        if 'normals' in t:loop_normals.extend([tuple(t['normals'][i*3:i*3+3]) for i in range(3)])
    mesh=bpy.data.meshes.new(str(oid));mesh.from_pydata(vertices,[],faces);mesh.update()
    for material in materials:mesh.materials.append(material)
    for i,poly in enumerate(mesh.polygons):poly.material_index=tris[i]['material'];poly.use_smooth=len(loop_normals)==3*len(tris)
    if len(loop_normals)==3*len(tris):mesh.normals_split_custom_set(loop_normals)
    obj=bpy.data.objects.new(f'Object {oid}',mesh);scene.collection.objects.link(obj)
c=p['camera'];data=bpy.data.cameras.new('Matching camera');cam=bpy.data.objects.new('Matching camera',data);scene.collection.objects.link(cam);cam.location=c['position'];cam.rotation_euler=Vector(c['forward']).to_track_quat('-Z','Y').to_euler();scene.camera=cam;data.sensor_fit='VERTICAL';data.angle_y=math.radians(c['fov'])
scene.render.image_settings.file_format='OPEN_EXR';scene.render.image_settings.color_depth='32';scene.render.filepath=out;scene.view_settings.view_transform='Standard';bpy.ops.render.render(write_still=True)
# Blender EXR load for this Cycles fixture yields top-down rows (verified against the asymmetric wall/lamp scene).
import struct
im=bpy.data.images.load(out);w,h=im.size;pixels=list(im.pixels);open(out+'.rgba32f','wb').write(struct.pack('<'+'f'*len(pixels),*pixels))
