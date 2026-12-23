import * as T from '../vendor/three/build/three.module.js';
import {GLTFExporter} from '../vendor/three/examples/jsm/exporters/GLTFExporter.js';
import {parseBVH} from './bvh-motion.mjs';

export async function importBVH(bytes) {
  const units=prompt('BVH distance multiplier (0.01 for centimetres to metres)','1');
  if(units===null)return;
  const axis=prompt('Source up axis (X, Y or Z)','Y');
  if(axis===null)return;
  const group=parseBVH(new TextDecoder('utf-8',{fatal:true}).decode(bytes),
    {scale:Number(units),up:axis.trim().toUpperCase()});
  // Mark joints with shared geometry so a motion-only file can be seen in the editor.
  const extent=new T.Box3();
  group.traverse(b=>{if(b.isBone)extent.expandByPoint(b.getWorldPosition(new T.Vector3()));});
  const marker=new T.OctahedronGeometry(Math.max(0.0001,extent.getSize(new T.Vector3()).length()*.018));
  const mat=new T.MeshStandardMaterial({color:0x62e3c3});
  const joints=[];
  group.traverse(b=>{if(b.isBone)joints.push(b);});
  for(const b of joints){
    const dot=new T.Mesh(marker,mat);
    dot.name='Joint marker '+b.name;
    b.add(dot);
  }
  try {
    return new Uint8Array(await new GLTFExporter().parseAsync(group,{binary:true,animations:group.animations}));
  } finally {marker.dispose();mat.dispose();}
}
