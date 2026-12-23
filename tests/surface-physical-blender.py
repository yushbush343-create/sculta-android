"""Compare map links, portable conversions and Blender's actual material inputs."""
from pathlib import Path
import bpy,os
folder=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))
for family in ['glass','silk','hair','hairAcross','skin','skinDeep','viper']:
    for suffix in ('','-portable'):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=str(folder/(family+suffix+'.glb')))
        mesh,=[o.data for o in bpy.context.scene.objects if o.type=='MESH']
        assert len(mesh.polygons)==12 and mesh.uv_layers.active
        node,=[n for n in mesh.materials[0].node_tree.nodes if n.type=='BSDF_PRINCIPLED']
        assert all(node.inputs[key].is_linked for key in ['Base Color','Roughness','Metallic','Normal'])
        fields={k:node.inputs[k].default_value for k in ['Transmission Weight','IOR','Sheen Weight','Anisotropic','Alpha']}
        print('Imported',family+suffix,fields)
        if family in ('skin','skinDeep','viper'):
            coat=node.inputs['Coat Weight'].default_value
            assert abs(coat-(0 if suffix else .26 if family=='viper' else .08))<.001
            if not suffix:assert abs(fields['IOR']-(1.51 if family=='viper' else 1.4))<.001
        if family=='glass' and not suffix:
            assert abs(fields['Transmission Weight']-.94)<.001
            assert abs(fields['IOR']-1.61)<.001
        if family in ('hair','hairAcross') and not suffix:assert abs(fields['Anisotropic']-.88)<.001
        if family=='silk' and not suffix:
            assert abs(fields['Anisotropic']-.38)<.001 and fields['Sheen Weight']>.5
        if suffix:
            assert fields['Transmission Weight']==0 and fields['Sheen Weight']==0 and fields['Anisotropic']==0
