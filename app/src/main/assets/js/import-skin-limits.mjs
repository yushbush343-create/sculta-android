// Three's editor skinning uses only JOINTS_0 / WEIGHTS_0. Do not open a
// higher-influence GLB as if its animated geometry were preserved.
export function rejectUnsupportedSkinSets(buffer){
  const view=new DataView(buffer);
  if(view.byteLength<20||view.getUint32(0,true)!==0x46546c67||
     view.getUint32(4,true)!==2||view.getUint32(16,true)!==0x4e4f534a)return;
  const length=view.getUint32(12,true);
  if(length>view.byteLength-20)return; // The loader owns malformed container errors.
  let doc;
  try{doc=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,length)));}
  catch{return;}
  if(!Array.isArray(doc?.meshes))return;
  for(const mesh of doc.meshes){
    if(!Array.isArray(mesh?.primitives))continue;
    for(const primitive of mesh.primitives){
      if(Object.keys(primitive?.attributes??{}).some(name=>/^(?:JOINTS|WEIGHTS)_[1-9]\d*$/.test(name)))
        throw Error('This GLB uses more than four joint weights per vertex. Export with at most four weights per vertex before importing into Sculta.');
    }
  }
}
