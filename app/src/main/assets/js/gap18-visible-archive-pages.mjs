// Read-only neighboring archive pages. These groups are attached to the Three
// preview scene for a synchronous draw ONLY, never to authored modelRoot.
// Serialized-byte cap is explicit; actual JS/GPU driver memory is not inferred.
const validBounds=b=>Array.isArray(b)&&b.length===6&&b.every(Number.isFinite)&&b.slice(0,3).every((v,i)=>v<=b[i+3]);
export function visibleArchivePages(T,manifest,camera,target,active,{maxPages=3,maxBytes=8*1024*1024}={}){
 if(!camera||!Array.isArray(target)||target.length!==3||!target.every(Number.isFinite)||!manifest?.pages?.every(p=>validBounds(p.bounds)&&Number.isSafeInteger(p.bytes)&&p.bytes>0))return [];
 if(!Number.isSafeInteger(maxPages)||maxPages<0||maxPages>8||!Number.isSafeInteger(maxBytes)||maxBytes<0||maxBytes>24*1024*1024)throw Error('Invalid archive context budget.');
 camera.updateMatrixWorld(true);const frustum=new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)),point=new T.Vector3(...target),box=new T.Box3(),candidates=[];
 for(let i=0;i<manifest.pages.length;i++){if(i===active)continue;const p=manifest.pages[i];box.min.fromArray(p.bounds);box.max.fromArray(p.bounds,3);if(frustum.intersectsBox(box))candidates.push({i,bytes:p.bytes,distance:box.distanceToPoint(point)});}
 candidates.sort((a,b)=>a.distance-b.distance||a.i-b.i);let bytes=0;const indices=[];for(const p of candidates){if(indices.length>=maxPages)break;if(bytes+p.bytes<=maxBytes){indices.push(p.i);bytes+=p.bytes;}}return indices;
}
export function disposeArchivePreview(root){const geometry=new Set(),materials=new Set(),textures=new Set();root?.traverse(o=>{if(o.geometry)geometry.add(o.geometry);for(const m of [o.material].flat())if(m){materials.add(m);for(const t of Object.values(m))if(t?.isTexture)textures.add(t);}});geometry.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());textures.forEach(t=>t.dispose());root?.removeFromParent();}
export class ArchiveVisibilityCache{
 constructor(T,{load,maxPages=3,maxBytes=8*1024*1024,onChange=()=>{}}={}){
  if(typeof load!=='function')throw Error('Archive preview page loader required.');Object.assign(this,{T,load,maxPages,maxBytes,onChange});this.entries=new Map();this.bytes=0;this.pending=null;this.desired=[];this.identity=null;this.generation=0;this.closed=false;this.reads=0;this.evictions=0;this.lastError='';this.latest=null;}
 stats(){return {pages:this.entries.size,bytes:this.bytes,maxBytes:this.maxBytes,active:Number(!!this.pending),reads:this.reads,evictions:this.evictions,error:this.lastError};}
 drop(i){const e=this.entries.get(i);if(!e)return;this.entries.delete(i);this.bytes-=e.bytes;disposeArchivePreview(e.root);this.evictions++;}
 clear(){this.generation++;this.pending?.controller.abort();for(const i of this.entries.keys())this.drop(i);this.desired=[];this.identity=null;this.lastError='';this.latest=null;this.onChange(this.stats());}
 dispose(){this.closed=true;this.clear();}
 async update(manifest,camera,target,active){
  if(this.closed)return;const identity=manifest?`${manifest.id}/${manifest.version}/${active}`:null;
  if(identity!==this.identity){this.clear();this.identity=identity;}
  if(!identity)return;
  const desired=visibleArchivePages(this.T,manifest,camera,target,active,{maxPages:this.maxPages,maxBytes:this.maxBytes});
  this.desired=desired;this.lastError='';for(const i of this.entries.keys())if(!desired.includes(i))this.drop(i);
  if(this.pending){this.latest={manifest,camera,target,active};if(!desired.includes(this.pending.index)||this.pending.generation!==this.generation)this.pending.controller.abort();return;}
  const generation=this.generation;for(const i of desired){
   if(this.closed||generation!==this.generation||!this.desired.includes(i))break;
   if(this.entries.has(i))continue;const p=manifest.pages[i];if(this.entries.size>=this.maxPages||this.bytes+p.bytes>this.maxBytes)continue;
   const controller=new AbortController(),job={controller,index:i,generation};this.pending=job;let page;
   try{page=await this.load(i,{signal:controller.signal,manifest});this.reads++;
    if(this.closed||controller.signal.aborted||generation!==this.generation||!this.desired.includes(i)||page.bytes!==p.bytes||this.bytes+page.bytes>this.maxBytes){disposeArchivePreview(page.root);page=null;if(this.latest)break;continue;}
    // Neighbor geometry is actual decoded authored content but read-only. No
    // editor-only state or live model mutation is attached to these groups.
    this.entries.set(i,page);this.bytes+=page.bytes;page=null;this.onChange(this.stats());
   }catch(e){disposeArchivePreview(page?.root);if(!controller.signal.aborted){this.lastError=e?.message??'Archive page read failed.';this.onChange(this.stats());break;}}
   finally{if(this.pending===job)this.pending=null;}
   if(this.latest)break;
  }
  this.onChange(this.stats());const latest=this.latest;this.latest=null;if(latest&&!this.closed)queueMicrotask(()=>void this.update(latest.manifest,latest.camera,latest.target,latest.active));
 }
 render(scene,draw){const attached=[];try{for(const e of this.entries.values()){if(e.root.parent)continue;scene.add(e.root);attached.push(e.root);}return draw();}finally{for(const root of attached)root.removeFromParent();}}
}
