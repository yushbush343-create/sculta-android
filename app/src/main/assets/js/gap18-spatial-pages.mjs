// Static preview paging: asynchronous spatial index preparation and explicit
// per-frame triangle budget. Authored visibility and all CPU geometry stay
// intact; this is not file streaming or a substitute for full scene export.
const yieldFrame=()=>new Promise(resolve=>setTimeout(resolve,0));
const exact=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
function eligible(o,selected){
 const g=o.geometry,m=o.material;
 if(!o.isMesh||o.isSkinnedMesh||o.isInstancedMesh||o.userData?.componentOverlay||o.children.length||!o.frustumCulled||
 !g?.attributes.position||Object.values(g.morphAttributes??{}).some(a=>a.length)||Array.isArray(m)||!m?.isMeshStandardMaterial||m.transparent||m.opacity!==1||
 m.alphaTest>0||m.transmission>0||m.displacementMap||m.clippingPlanes?.length||m.onBeforeCompile!==m.constructor.prototype.onBeforeCompile||o.customDepthMaterial||o.customDistanceMaterial||
 o.onBeforeRender!==o.constructor.prototype.onBeforeRender||o.onAfterRender!==o.constructor.prototype.onAfterRender)return false;
 for(let p=o;p;p=p.parent)if(p===selected||!p.visible)return false;return true;
}
function triangleCount(g){const available=g.index?.count??g.attributes.position.count;return Math.floor(Math.max(0,Math.min(available-g.drawRange.start,g.drawRange.count))/3);}
const positionVersion=g=>[g.attributes.position,g.attributes.position.version,g.index,g.index?.version,g.drawRange.start,g.drawRange.count,...(g.boundingBox?[...g.boundingBox.min.toArray(),...g.boundingBox.max.toArray()]:[])];
function current(entry,selected){const o=entry.object;return eligible(o,selected)&&o.parent===entry.parent&&o.geometry===entry.geometry&&o.material===entry.material&&
 exact(entry.revision,positionVersion(o.geometry))&&exact(entry.matrix,o.matrixWorld.elements);}
export class ScenePageIndex{
 constructor(T,{pageSize=32,batchSize=64,maxObjects=30000,yieldFrame:yieldNext=yieldFrame}={}){
  if(![pageSize,batchSize,maxObjects].every(n=>Number.isSafeInteger(n)&&n>0)||pageSize>1024||batchSize>4096||maxObjects>30000)throw RangeError('Invalid scene page limits.');
  this.T=T;this.pageSize=pageSize;this.batchSize=batchSize;this.maxObjects=maxObjects;this.yieldNext=yieldNext;this.generation=0;this.pending=null;this.root=null;this.pages=[];this.entries=[];this.last={hidden:0,triangles:0,pageChecks:0,objectChecks:0,activatedPages:0,deloadedPages:0};this.active=new Set();
 }
 stats(){return {indexed:this.entries.length,pages:this.pages.length,pending:!!this.pending,...this.last};}
 clear(){this.generation++;this.pending=null;this.root=null;this.pages=[];this.entries=[];this.active.clear();this.last={hidden:0,triangles:0,pageChecks:0,objectChecks:0,activatedPages:0,deloadedPages:0};}
 dispose(){this.clear();}
 async prepare(root){
  if(!root||this.pending)return;const generation=this.generation,job={};this.pending=job;
  const T=this.T,entries=[],stack=[{object:root,index:-1}];let processed=0;
  try{
   // Traverse iteratively in finite batches. No unbounded initial traversal or
   // full copy of position/attribute buffers. Old valid pages remain until CAS.
   while(stack.length){
    if(this.generation!==generation)return;
    const frame=stack.at(-1),o=frame.object;
    if(frame.index<0)frame.index=0;
    else if(o.visible&&frame.index<o.children.length){stack.push({object:o.children[frame.index++],index:-1});continue;}
    else{stack.pop();continue;}
    if(eligible(o,null)){
      o.updateWorldMatrix(true,false);const g=o.geometry;if(!g.boundingBox)g.computeBoundingBox();
      const box=g.boundingBox?.clone().applyMatrix4(o.matrixWorld);
      if(box&&!box.isEmpty()&&[...box.min.toArray(),...box.max.toArray()].every(Number.isFinite)){
       entries.push({object:o,parent:o.parent,geometry:g,material:o.material,revision:positionVersion(g),matrix:o.matrixWorld.elements.slice(),box,center:box.getCenter(new T.Vector3()),triangles:triangleCount(g)});
       if(entries.length>=this.maxObjects){break;}
      }
    }
    if(++processed%this.batchSize===0)await this.yieldNext();
   }
   if(this.generation!==generation)return;
   // Sort on longest axis then group into nearby leaves. This bounded static
   // index allows broad-phase frustum rejection before individual object tests.
   const bounds=new T.Box3();for(const e of entries)bounds.union(e.box);
   const extents=bounds.getSize(new T.Vector3()).toArray(),axes=['x','y','z'].sort((a,b)=>extents['xyz'.indexOf(b)]-extents['xyz'.indexOf(a)]),axis=axes[0],secondary=axes[1];
   const width=Math.max(1,Math.ceil(Math.sqrt(entries.length/this.pageSize))),span=bounds.max[axis]-bounds.min[axis];
   const column=e=>span>0?Math.min(width-1,Math.floor((e.center[axis]-bounds.min[axis])/span*width)):0;
   entries.sort((a,b)=>{const x=column(a),y=column(b);return x-y||(x%2?-1:1)*(a.center[secondary]-b.center[secondary])||a.object.id-b.object.id;});
   const pages=[];for(let i=0;i<entries.length;i+=this.pageSize){const list=entries.slice(i,i+this.pageSize),box=new T.Box3();for(const e of list)box.union(e.box);pages.push({list,box});if(pages.length%this.batchSize===0)await this.yieldNext();}
   if(this.generation!==generation)return;
   const active=this.root===root?this.active:new Set();this.root=root;this.entries=entries;this.pages=pages;this.active=active;
  }catch{/* Unsupported/corrupted scene bounds: leave previously valid pages or full source. */}
  finally{if(this.pending===job)this.pending=null;}
 }
 render(root,camera,selected,{triangles=100000,hysteresis=.1}={},draw){
  if(!root||root!==this.root||!camera||!this.pages.length)return draw();
  if(!Number.isFinite(triangles)||triangles<0||!Number.isFinite(hysteresis)||hysteresis<0||hysteresis>.5)throw RangeError('Invalid scene preview triangle budget.');
  const T=this.T;root.updateWorldMatrix(true,true);camera.updateMatrixWorld(true);
  const eye=camera.getWorldPosition(new T.Vector3()),frustum=new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)),candidates=[],hidden=[],protectedObjects=new Set();
  const last={hidden:0,triangles:0,pageChecks:0,objectChecks:0,activatedPages:0,deloadedPages:0,protectedTriangles:0,budget:triangles};
  // Validate every eligible cached entry once against live revisions before
  // applying any hide decision. Changes remain visible until next preparation.
  const members=new Set();root.traverseVisible(o=>{members.add(o);if(o.isMesh&&!eligible(o,selected))protectedObjects.add(o);});
  // Reserve budget for dynamic/unsupported/selected visible meshes. Their draw
  // remains full fidelity even if their triangles alone exceed the target.
  for(const o of protectedObjects){const g=o.geometry;if(g?.attributes.position)last.triangles+=triangleCount(g)*(o.isInstancedMesh?o.count:1);}
  for(const page of this.pages){last.pageChecks++;const inFrustum=frustum.intersectsBox(page.box);
   for(const e of page.list){
    // Avoid an O(n²) getObjectById walk during steady-state paging.
    if(!members.has(e.object)||!current(e,selected))continue;members.delete(e.object);
    if(inFrustum){last.objectChecks++;if(frustum.intersectsBox(e.box)){candidates.push({entry:e,page,distance:e.box.distanceToPoint(eye)*(this.active.has(e.object)?1-hysteresis:1)});continue;}}
    // Three already frustum-culls draw calls; pre-hiding these avoids further
    // per-mesh transform/material/instancing work under preview pressure.
    hidden.push(e.object);
   }
  }
  // Edits/new objects absent from the index remain visible and consume the
  // protected portion of the budget until the next asynchronous preparation.
  for(const o of members)if(o.isMesh&&!protectedObjects.has(o)&&o.geometry?.attributes.position)last.triangles+=triangleCount(o.geometry)*(o.isInstancedMesh?o.count:1);
  last.protectedTriangles=last.triangles;
  candidates.sort((a,b)=>a.distance-b.distance||a.entry.object.id-b.entry.object.id);
  const active=new Set(),pages=new Set();for(const {entry:e,page} of candidates){if(last.triangles+e.triangles<=triangles){active.add(e.object);pages.add(page);last.triangles+=e.triangles;}else hidden.push(e.object);}
  const priorPages=new Set(this.pages.filter(p=>p.list.some(e=>this.active.has(e.object))));
  last.activatedPages=[...pages].filter(p=>!priorPages.has(p)).length;last.deloadedPages=[...priorPages].filter(p=>!pages.has(p)).length;last.hidden=hidden.length;this.active=active;this.last=last;
  try{for(const o of hidden)o.visible=false;return draw();}finally{for(const o of hidden)o.visible=true;}
 }
}
