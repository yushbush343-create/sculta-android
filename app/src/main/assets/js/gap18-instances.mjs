// Temporary render substitution for repeated *authored* meshes. The original
// graph, transforms and materials remain the sole editing/export authority.
// No InstancedMesh extension enters project files.
function candidate(o,selected){
  if(!o.isMesh||o.isInstancedMesh||o.isSkinnedMesh||o.userData?.componentOverlay||o.children.length||
     !o.geometry?.attributes.position||Object.values(o.geometry.morphAttributes??{}).some(v=>v.length)||
     Array.isArray(o.material)||!o.material?.isMeshStandardMaterial||o.material.transparent||o.material.opacity!==1||
     o.material.transmission>0||o.material.displacementMap||o.material.clippingPlanes?.length||
     o.material.onBeforeCompile!==o.material.constructor.prototype.onBeforeCompile||
     o.onBeforeRender!==o.constructor.prototype.onBeforeRender||
     o.onAfterRender!==o.constructor.prototype.onAfterRender||o.customDepthMaterial||o.customDistanceMaterial)return false;
  for(let p=o;p;p=p.parent)if(p===selected)return false;
  const det=o.matrixWorld.determinant();if(!Number.isFinite(det)||det<=1e-12)return false;
  // Instanced normal transforms do not support shear; reject it explicitly.
  const e=o.matrixWorld.elements;
  const dot=(a,b)=>e[a]*e[b]+e[a+1]*e[b+1]+e[a+2]*e[b+2];
  const orth=(a,b)=>Math.abs(dot(a,b))<=1e-6*Math.sqrt(dot(a,a)*dot(b,b));
  return orth(0,4)&&orth(0,8)&&orth(4,8);
}
const keyOf=o=>[o.geometry.uuid,o.material.uuid,o.castShadow,o.receiveShadow,o.layers.mask,o.renderOrder,o.frustumCulled].join('/');
export class PreviewInstances {
  constructor(T,{minCount=3,maxCount=4096,maxBatches=64}={}){
    this.T=T;this.minCount=minCount;this.maxCount=maxCount;this.maxBatches=maxBatches;
    this.cache=new Map();this.last={batches:0,instances:0,drawsAvoided:0};
  }
  stats(){return {...this.last,cachedBatches:this.cache.size};}
  clear(){for(const e of this.cache.values())e.mesh.dispose();this.cache.clear();this.last={batches:0,instances:0,drawsAvoided:0};}
  dispose(){this.clear();}
  render(root,selected,draw){
    if(!root)return draw();
    root.updateWorldMatrix(true,true);
    // Only world-space transforms of direct, static meshes enter a temporary
    // batch. Keep layer masks, material identity and shadow semantics exact.
    const groups=new Map();root.traverseVisible(o=>{
      if(!candidate(o,selected))return;const key=keyOf(o);
      const list=groups.get(key)??[];
      if(list.length<this.maxCount){list.push(o);groups.set(key,list);}
    });
    const replacements=[],used=new Set(),T=this.T,inverse=root.matrixWorld.clone().invert();
    const local=new T.Matrix4();
    this.last={batches:0,instances:0,drawsAvoided:0};
    try{
      for(const [key,list] of groups){
        if(list.length<this.minCount||used.size>=this.maxBatches)continue;
        const first=list[0];let entry=this.cache.get(key);
        if(!entry||entry.mesh.geometry!==first.geometry||entry.mesh.material!==first.material||entry.capacity<list.length){
          entry?.mesh.dispose();
          const capacity=2**Math.ceil(Math.log2(list.length)),batch=new T.InstancedMesh(first.geometry,first.material,capacity);
          entry={mesh:batch,capacity};this.cache.set(key,entry);
        }
        const batch=entry.mesh;
        batch.count=list.length;batch.castShadow=first.castShadow;batch.receiveShadow=first.receiveShadow;
        batch.layers.mask=first.layers.mask;batch.renderOrder=first.renderOrder;batch.frustumCulled=first.frustumCulled;
        for(let i=0;i<list.length;i++)batch.setMatrixAt(i,local.multiplyMatrices(inverse,list[i].matrixWorld));
        batch.instanceMatrix.needsUpdate=true;batch.boundingBox=null;batch.boundingSphere=null;
        // It must participate in Studio's temporary material override. The
        // batch is attached only for this synchronous draw, never export.
        batch.userData.gap18PreviewOnly=true;
        for(const mesh of list)mesh.visible=false;
        root.add(batch);replacements.push([batch,list]);used.add(key);
        this.last.batches++;this.last.instances+=list.length;this.last.drawsAvoided+=(list.length-1);
      }
      return draw();
    }finally{
      for(const [batch,list] of replacements){batch.removeFromParent();for(const mesh of list)mesh.visible=true;}
      for(const [key,e] of this.cache)if(!used.has(key)){e.mesh.dispose();this.cache.delete(key);}
    }
  }
}
