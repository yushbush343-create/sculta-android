// Procedural preview jobs are independent of scene ownership. A stale job can
// never update a newer preview or start a bake after cancellation.
export function createPgJobs({evaluate,onProgress=()=>{},onPreview=()=>{},onError=()=>{},onBusy=()=>{},getPreviewQuality=()=> 'preview'}){
  if(typeof evaluate!=='function')throw new TypeError('Graph evaluator required.');
  let active=null, disposed=false;
  function cancel(){
    if(active){const job=active;active=null;job.controller.abort();onBusy(false);}
  }
  async function run(graph,apply,kind){
    if(disposed)throw Error('Procedural preview is disposed.');
    cancel();
    const controller=new AbortController(), job={controller};
    active=job;onBusy(true,kind);
    try{
      const result=await evaluate(structuredClone(graph),{signal:controller.signal,onProgress:value=>{
        if(active===job&&!controller.signal.aborted)onProgress(value);
      },quality:kind==='bake'?'final':getPreviewQuality()});
      if(active!==job||controller.signal.aborted)return null;
      await apply(result,structuredClone(graph),controller.signal);
      if(active!==job||controller.signal.aborted)return null;
      return result;
    }catch(error){
      if(active!==job||controller.signal.aborted)return null;
      onError(error);throw error;
    }finally{if(active===job){active=null;onBusy(false);}}
  }
  return {preview:g=>run(g,onPreview,'preview'),bake:(g,apply)=>run(g,apply,'bake'),cancel,dispose(){disposed=true;cancel();},get busy(){return !!active;}};
}

// Build a disposable mesh group from validated evaluator output. This also
// defends the UI boundary against bad worker results before allocating buffers.
export function geometryToGroup(THREE,geometry,{name='Procedural',graph}={}){
  if(!geometry||!Array.isArray(geometry.parts)||!geometry.parts.length)throw Error('Geometry output is empty.');
  if(geometry.parts.length>4096)throw Error('Too many geometry parts.');
  const group=new THREE.Group(); group.name=name;
  let vertices=0, triangles=0;
  const resources=[];
  try{
    for(const [i,p] of geometry.parts.entries()){
      const {positions,indices,uv,normals,colors}=p;
      if(!(positions instanceof Float32Array)||positions.length<9||positions.length%3||!positions.every(Number.isFinite))throw Error('Invalid positions in part '+i+'.');
      if(!(indices instanceof Uint32Array)||indices.length<3||indices.length%3||!indices.every(v=>v<positions.length/3))throw Error('Invalid triangle indices in part '+i+'.');
      if(uv!=null&&(!(uv instanceof Float32Array)||uv.length!==positions.length/3*2||!uv.every(Number.isFinite)))throw Error('Invalid UVs in part '+i+'.');
      if(normals!=null&&(!(normals instanceof Float32Array)||normals.length!==positions.length||!normals.every(Number.isFinite)))throw Error('Invalid normals in part '+i+'.');
      if(colors!=null&&(!(colors instanceof Float32Array)||colors.length!==positions.length||!colors.every(v=>Number.isFinite(v)&&v>=0&&v<=1)))throw Error('Invalid vertex colors in part '+i+'.');
      vertices+=positions.length/3;triangles+=indices.length/3;
      if(vertices>500000||triangles>1000000)throw Error('Geometry exceeds the display budget.');
      const mesh=new THREE.BufferGeometry();resources.push(mesh);
      mesh.setAttribute('position',new THREE.BufferAttribute(positions,3));mesh.setIndex(new THREE.BufferAttribute(indices,1));
      if(colors)mesh.setAttribute('color',new THREE.BufferAttribute(colors,3));
      if(uv)mesh.setAttribute('uv',new THREE.BufferAttribute(uv,2));
      if(normals)mesh.setAttribute('normal',new THREE.BufferAttribute(normals,3));else mesh.computeVertexNormals();
      mesh.computeBoundingBox();mesh.computeBoundingSphere();
      const spec=p.material&&typeof p.material==='object'?p.material:{};
      const color=p.color??spec.color??(colors?0xffffff:0xa0aba4);
      const tint=new THREE.Color();
      if(Array.isArray(color)&&color.length===3&&color.every(v=>Number.isFinite(v)&&v>=0&&v<=1))tint.setRGB(...color);
      else if(typeof color==='number'&&Number.isFinite(color))tint.setHex(color);
      else if(typeof color==='string'&&/^#[0-9a-f]{6}$/i.test(color))tint.set(color);
      else tint.setHex(0xa0aba4);
      const roughness=Number.isFinite(spec.roughness)?Math.max(0,Math.min(1,spec.roughness)):.85;
      const metalness=Number.isFinite(spec.metalness)?Math.max(0,Math.min(1,spec.metalness)):0;
      const material=new THREE.MeshStandardMaterial({color:tint,roughness,metalness,vertexColors:!!colors});resources.push(material);
      const object=new THREE.Mesh(mesh,material);object.name=String(p.name??(typeof p.material==='string'?p.material:'Part '+(i+1))).slice(0,120);
      object.castShadow=true;object.receiveShadow=true;group.add(object);
    }
    group.userData.scultaProcedural={version:1,...(graph?{graph:structuredClone(graph)}:{}),vertices,triangles};
    return group;
  }catch(error){for(const r of resources)r.dispose();throw error;}
}
export function disposePgGroup(group){
  if(!group)return;
  group.removeFromParent?.();
  group.traverse?.(node=>{node.geometry?.dispose();for(const mat of Array.isArray(node.material)?node.material:[node.material])mat?.dispose();});
}
