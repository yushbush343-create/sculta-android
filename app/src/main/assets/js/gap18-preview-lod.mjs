import {MeshJobPool} from './gap18-jobs.mjs';
import {sourceRevision,sameSourceRevision} from './gap18-lod.mjs';

function eligible(mesh,selected){
  if(!mesh?.isMesh||mesh.isSkinnedMesh||mesh.isInstancedMesh||mesh.userData?.componentOverlay||Array.isArray(mesh.material))return false;
  for(let o=mesh;o;o=o.parent)if(o===selected)return false;
  const g=mesh.geometry,p=g?.attributes?.position;
  if(!p||p.itemSize!==3||g.index?.count<6000||g.index?.count>3000000||p.count>500000||
     !(g.index?.array instanceof Uint32Array||g.index?.array instanceof Uint16Array)||
     Object.values(g.morphAttributes??{}).some(a=>a.length)||g.groups.length>1||g.drawRange.start!==0||
     g.drawRange.count<g.index.count||g.groups.some(group=>group.start!==0||group.count!==g.index.count||group.materialIndex!==0))return false;
  const names=Object.keys(g.attributes);
  if(names.some(name=>!['position','normal','tangent','uv','color'].includes(name)))return false;
  return Object.values(g.attributes).every(a=>a.array instanceof Float32Array&&!a.normalized&&!a.isInterleavedBufferAttribute&&a.count===p.count);
}

function compactGeometry(THREE,g,indices){
  // Keep a separate GPU buffer: disposing an LOD never evicts shared source
  // attributes. Vertices and UV values retain their original values.
  const used=new Map(),remapped=new Uint32Array(indices.length);
  for(let i=0;i<indices.length;i++){
    const id=indices[i];if(!used.has(id))used.set(id,used.size);remapped[i]=used.get(id);
  }
  const result=new THREE.BufferGeometry();
  let bytes=0;
  try{
    for(const [name,a] of Object.entries(g.attributes)){
      const data=new Float32Array(used.size*a.itemSize);
      for(const [id,dest] of used)data.set(a.array.subarray(id*a.itemSize,(id+1)*a.itemSize),dest*a.itemSize);
      result.setAttribute(name,new THREE.BufferAttribute(data,a.itemSize));bytes+=data.byteLength;
    }
    const packed=used.size<=65536?Uint16Array.from(remapped):remapped;
    result.setIndex(new THREE.BufferAttribute(packed,1));bytes+=packed.byteLength;
    result.boundingBox=g.boundingBox?.clone()??null;result.boundingSphere=g.boundingSphere?.clone()??null;
    if(!result.boundingBox)result.computeBoundingBox();if(!result.boundingSphere)result.computeBoundingSphere();
    return {geometry:result,bytes,triangles:indices.length/3};
  }catch(e){result.dispose();throw e;}
}
export class PreviewLodCache{
  constructor(THREE,{size=2,maxBytes=16*1024*1024,pool=new MeshJobPool({size,maxPending:4,maxBytes:32*1024*1024})}={}){
    this.THREE=THREE;this.pool=pool;this.maxBytes=maxBytes;this.entries=new Map();this.pending=new Map();this.denied=new Map();this.bytes=0;this.lastSavedTriangles=0;
  }
  stats(){return {entries:this.entries.size,active:this.pending.size,bytes:this.bytes,savedTriangles:this.lastSavedTriangles};}
  drop(g){const entry=this.entries.get(g);if(!entry)return;entry.geometry.dispose();this.entries.delete(g);this.bytes-=entry.bytes;}
  cancel(g){this.pending.get(g)?.controller.abort();this.pending.delete(g);}
  prune(root){
    const used=new Set();root?.traverse?.(o=>{if(o.isMesh&&o.geometry)used.add(o.geometry);});
    for(const [g,e] of this.entries)if(!used.has(g)||!sameSourceRevision(g,e.revision))this.drop(g);
    for(const [g,e] of this.pending)if(!used.has(g)||!sameSourceRevision(g,e.revision))this.cancel(g);
    for(const [g,r] of this.denied)if(!used.has(g)||!sameSourceRevision(g,r))this.denied.delete(g);
  }
  schedule(root,selected){
    if(!root||this.pending.size>=2)return;
    const candidates=new Map();root.traverseVisible(o=>{if(eligible(o,selected))candidates.set(o.geometry,o);});
    for(const [g] of [...candidates].sort(([a],[b])=>b.index.count-a.index.count)){
      if(this.pending.size>=2)break;
      if(this.entries.has(g)||this.pending.has(g)||this.denied.has(g))continue;
      const revision=sourceRevision(g),controller=new AbortController(),task={revision,controller};this.pending.set(g,task);
      // Absolute object-space tolerance = 0.5% of the local bounding-box
      // diagonal, capped at 0.1 world unit. Position and UV seams are locked.
      if(!g.boundingBox)g.computeBoundingBox();
      const d=g.boundingBox?.min.distanceTo(g.boundingBox.max);
      if(!Number.isFinite(d)||d<=0){this.pending.delete(g);this.denied.set(g,revision);continue;}
      this.pool.submit('lod',{positions:g.attributes.position.array,indices:g.index.array,uv:g.attributes.uv?.array,ratio:.5,maxError:Math.min(.1,d*.005)},{signal:controller.signal})
        .then(out=>{
          if(this.pending.get(g)!==task||!sameSourceRevision(g,revision))return;
          if(out.indices.length>=g.index.count*.85){this.denied.set(g,revision);return;}
          const entry=compactGeometry(this.THREE,g,out.indices);
          if(entry.bytes>this.maxBytes){entry.geometry.dispose();this.denied.set(g,revision);return;}
          while(this.bytes+entry.bytes>this.maxBytes){const old=this.entries.keys().next().value;if(!old)break;this.drop(old);}
          this.entries.set(g,{...entry,revision});this.bytes+=entry.bytes;
        })
        .catch(()=>{if(this.pending.get(g)===task&&!controller.signal.aborted)this.denied.set(g,revision);})
        .finally(()=>{if(this.pending.get(g)===task)this.pending.delete(g);});
    }
  }
  render(root,selected,draw){
    const replacements=[];this.lastSavedTriangles=0;
    root?.traverseVisible?.(o=>{
      if(!eligible(o,selected))return;
      const g=o.geometry,e=this.entries.get(g);
      if(!e||!sameSourceRevision(g,e.revision))return;
      this.entries.delete(g);this.entries.set(g,e);
      this.lastSavedTriangles+=g.index.count/3-e.triangles;
      replacements.push([o,g]);o.geometry=e.geometry;
    });
    try{return draw();}finally{for(const [o,g] of replacements)o.geometry=g;}
  }
  clear(){for(const g of this.pending.keys())this.cancel(g);for(const g of this.entries.keys())this.drop(g);this.denied.clear();this.lastSavedTriangles=0;}
  dispose(){this.clear();this.pool.dispose();}
}
