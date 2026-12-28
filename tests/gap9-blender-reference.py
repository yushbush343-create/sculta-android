"""Independent Blender Cycles rendering of original Sculta packet fixtures.
blender -b -t 2 -P tests/gap9-blender-reference.py -- packet.json output.exr width height spp
"""
import bpy, json, sys, math
from mathutils import Matrix,Vector
args=sys.argv[sys.argv.index('--')+1:]
packet_path,out,width,height,samples=args
p=json.load(open(packet_path))
bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
scene=bpy.context.scene;scene.render.engine='CYCLES';scene.cycles.device='CPU';scene.cycles.samples=int(samples);scene.cycles.use_denoising=False;scene.cycles.max_bounces=scene.cycles.diffuse_bounces=scene.cycles.glossy_bounces=scene.cycles.transmission_bounces=scene.cycles.volume_bounces=6;scene.cycles.sample_clamp_indirect=0;scene.cycles.blur_glossy=0;scene.render.resolution_x=int(width);scene.render.resolution_y=int(height);scene.render.resolution_percentage=100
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
c=p['camera'];data=bpy.data.cameras.new('Matching camera');cam=bpy.data.objects.new('Matching camera',data);scene.collection.objects.link(cam);scene.camera=cam
# Sculta is Y-up: use the packet's own up vector. A track quaternion assumes Z-up and rolls the camera by 180 degrees.
forward=Vector(c['forward']).normalized();right=forward.cross(Vector(c['up'])).normalized();up=right.cross(forward)
cam.matrix_world=Matrix.Translation(c['position'])@Matrix((right,up,-forward)).transposed().to_4x4()
data.sensor_fit='VERTICAL';data.angle_y=math.radians(c['fov'])
if c.get('apertureRadius',0)>0:
    data.dof.use_dof=True;data.dof.focus_distance=c['focusDistance'];data.dof.aperture_fstop=data.lens/1000/(2*c['apertureRadius']);data.dof.aperture_blades=c.get('apertureBlades',0)
for l in p.get('lights',[]):
    if l['type']!='directional':raise SystemExit('No matching Blender light for '+l['type'])
    strength=max(l['color']);sun=bpy.data.lights.new('Sun','SUN');sun.energy=strength;sun.color=[v/strength for v in l['color']];sun.angle=0
    lamp=bpy.data.objects.new('Sun',sun);lamp.rotation_euler=Vector(l['direction']).to_track_quat('Z','Y').to_euler();scene.collection.objects.link(lamp)
if p.get('volume'):
    v=p['volume'];lo,hi=v['min'],v['max'];fog=bpy.data.materials.new('Fog');fog.use_nodes=True;tree=fog.node_tree;tree.nodes.clear()
    add=tree.nodes.new('ShaderNodeAddShader')
    for i,kind in enumerate(('ShaderNodeVolumeScatter','ShaderNodeVolumeAbsorption')):
        n=tree.nodes.new(kind);n.inputs['Density'].default_value=v['extinction'];n.inputs['Color'].default_value=(*v['albedo'],1);tree.links.new(n.outputs[0],add.inputs[i])
        if i==0:n.inputs['Anisotropy'].default_value=v['g']
    tree.links.new(add.outputs[0],tree.nodes.new('ShaderNodeOutputMaterial').inputs['Volume'])
    corners=[[(lo,hi)[i>>a&1][a] for a in range(3)] for i in range(8)]
    mesh=bpy.data.meshes.new('Fog');mesh.from_pydata(corners,[],[(0,2,3,1),(4,5,7,6),(0,1,5,4),(2,6,7,3),(0,4,6,2),(1,3,7,5)]);mesh.materials.append(fog);scene.collection.objects.link(bpy.data.objects.new('Fog',mesh))
scene.render.image_settings.file_format='OPEN_EXR';scene.render.image_settings.color_depth='32';scene.render.filepath=out;scene.view_settings.view_transform='Standard';bpy.ops.render.render(write_still=True)
# Blender image rows run bottom-up; Sculta's run top-down.
import struct
im=bpy.data.images.load(out);w,h=im.size;pixels=list(im.pixels);pixels=[v for y in reversed(range(h)) for v in pixels[y*w*4:(y+1)*w*4]];open(out+'.rgba32f','wb').write(struct.pack('<'+'f'*len(pixels),*pixels))
