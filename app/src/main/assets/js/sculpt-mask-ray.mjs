import {BackSide,DoubleSide,FrontSide,Box3,Matrix4,Mesh,Ray,Triangle,Vector3} from '../vendor/three/build/three.module.js';

function supported(mesh){
 const g=mesh?.geometry,p=g?.attributes?.position,idx=g?.index;
 return mesh?.isMesh&&!mesh.isSkinnedMesh&&!mesh.isInstancedMesh&&!mesh.morphTargetInfluences?.length&&
  mesh.raycast===Mesh.prototype.raycast&&!Array.isArray(mesh.material)&&p?.array instanceof Float32Array&&
  p.count>=4096&&p.count<=50000&&p.itemSize===3&&!p.normalized&&!p.isInterleavedBufferAttribute&&
  !idx?.normalized&&!idx?.isInterleavedBufferAttribute&&
  (idx?.array instanceof Uint16Array||idx?.array instanceof Uint32Array||idx?.array instanceof Uint8Array)&&idx.count>0&&idx.count%3===0&&idx.count<=120000&&g.drawRange.start===0&&g.drawRange.count>=idx.count;
}

function signature(mesh){
 const g=mesh.geometry,p=g.attributes.position,i=g.index;
 return {mesh,g,p,i,positions:p.array,indices:i.array,pVersion:p.version,iVersion:i.version};
}
function same(a,b){
 return a?.mesh===b.mesh&&a.g===b.g&&a.p===b.p&&a.i===b.i&&a.positions===b.positions&&
  a.indices===b.indices&&a.pVersion===b.pVersion&&a.iVersion===b.iVersion;
}

function padBox(box){
 box.expandByScalar(1e-9*Math.max(1,Math.abs(box.min.x),Math.abs(box.min.y),Math.abs(box.min.z),
  Math.abs(box.max.x),Math.abs(box.max.y),Math.abs(box.max.z)));
}

function* build({positions:p,indices}){
 const faces=[],leaves=[],faceLeaf=new Uint32Array(indices.length/3),lower=new Vector3(),upper=new Vector3();
 for(let i=0;i<indices.length;i+=3){
  const a=indices[i]*3,b=indices[i+1]*3,c=indices[i+2]*3;
  if(a+2>=p.length||b+2>=p.length||c+2>=p.length)return null;
  const low=[0,1,2].map(k=>Math.min(p[a+k],p[b+k],p[c+k]));
  const high=[0,1,2].map(k=>Math.max(p[a+k],p[b+k],p[c+k]));
  if(!low.every(Number.isFinite)||!high.every(Number.isFinite))return null;
  faces.push({id:i/3,low,high,mid:low.map((v,k)=>(v+high[k])*.5)});
  if(faces.length%1024===0)yield;
 }
 // Partition one shared face array in place. Deterministic face IDs break
 // centroid ties, while median selection guarantees balanced child sizes.
 function* partition(start,end,mid,axis){
  const less=(a,b)=>a.mid[axis]===b.mid[axis]?a.id<b.id:a.mid[axis]<b.mid[axis];
  let work=0;
  while(end-start>1){
   const pivot=faces[(start+end)>>>1];
   let left=start,right=end-1;
   while(left<=right){
    while(less(faces[left],pivot)){left++;if(++work%2048===0)yield;}
    while(less(pivot,faces[right])){right--;if(++work%2048===0)yield;}
    if(left<=right){
     const item=faces[left];faces[left++]=faces[right];faces[right--]=item;
     if(++work%2048===0)yield;
    }
   }
   if(mid<=right)end=right+1;
   else if(mid>=left)start=left;
   else return;
  }
 }
 function* tree(start,end,parent=null,depth=0){
  const box=new Box3(),node={box,parent,depth};
  for(let i=start;i<end;i++){
   const {low,high}=faces[i];
   box.expandByPoint(lower.fromArray(low));
   box.expandByPoint(upper.fromArray(high));
   if((i-start+1)%2048===0)yield;
  }
  // Flat boxes need a small guard band for rays that hit shared triangle
  // edges, where local matrix roundoff can otherwise skip a valid leaf.
  padBox(box);
  if(end-start<=8){
   node.faces=[];
   for(let i=start;i<end;i++){
    const id=faces[i].id;node.faces.push(id);faceLeaf[id]=leaves.length;
   }
   leaves.push(node);
   return node;
  }
  const size=box.getSize(lower).toArray(),axis=size.indexOf(Math.max(...size)),mid=(start+end)>>>1;
  yield* partition(start,end,mid,axis);
  node.left=yield* tree(start,mid,node,depth+1);
  node.right=yield* tree(mid,end,node,depth+1);
  return node;
 }
 const root=yield* tree(0,faces.length);
 const offsets=new Uint32Array(p.length/3+1),incidence=new Uint32Array(indices.length);
 for(let i=0;i<indices.length;i++){offsets[indices[i]+1]++;if(i%4096===4095)yield;}
 for(let i=1;i<offsets.length;i++)offsets[i]+=offsets[i-1];
 const ends=offsets.slice(0,-1);
 for(let i=0;i<indices.length;i++){incidence[ends[indices[i]]++]=faceLeaf[Math.floor(i/3)];if(i%4096===4095)yield;}
 return {tree:root,leaves,offsets,incidence};
}

const idle=fn=>typeof globalThis.requestIdleCallback==='function'?globalThis.requestIdleCallback(fn,{timeout:200}):setTimeout(fn,0);

export class SculptMaskRayCache {
 constructor(schedule=idle){this.schedule=schedule;}
 clear(){this.pending=this.entry=null;}
 warm(mesh){
  if(!supported(mesh))return;
  const expected=signature(mesh);
  if(same(this.entry,expected)||same(this.pending,expected))return;
  this.pending=expected;
  const iterator=build(expected);
  const step=deadline=>{
   if(this.pending!==expected)return;
   if(!supported(mesh)||!same(expected,signature(mesh))){this.pending=null;return;}
   do{
    const {value:state,done}=iterator.next();
    if(done){
     this.pending=null;
     if(state)this.entry={...expected,...state};
     return;
    }
   }while(deadline?.timeRemaining()>2);
   this.schedule(step);
  };
  this.schedule(step);
 }
 refit(mesh,moved){
  this.refittedLeaves=0;
  const entry=this.entry;
  if(entry?.mesh!==mesh||!supported(mesh)||!moved?.size)return false;
  const current=signature(mesh);
  if(current.pVersion!==entry.pVersion+1||!same({...entry,pVersion:current.pVersion},current)||
     moved.size>current.p.count/8){this.entry=null;return false;}
  const {leaves,offsets,incidence,indices,positions}=entry,dirty=new Set();
  for(const id of moved){
   if(!Number.isInteger(id)||id<0||id>=current.p.count){this.entry=null;return false;}
   for(let i=offsets[id];i<offsets[id+1];i++)dirty.add(leaves[incidence[i]]);
   if(dirty.size>leaves.length/3){this.entry=null;return false;}
  }
  const ancestors=new Set(),point=new Vector3();
  for(const leaf of dirty){
   leaf.box.makeEmpty();
   for(const face of leaf.faces)for(let k=0;k<3;k++)
    leaf.box.expandByPoint(point.fromArray(positions,3*indices[3*face+k]));
   padBox(leaf.box);
   for(let box=leaf.parent;box&&!ancestors.has(box);box=box.parent)ancestors.add(box);
  }
  for(const node of [...ancestors].sort((a,b)=>b.depth-a.depth))node.box.copy(node.left.box).union(node.right.box);
  entry.pVersion=current.pVersion;
  this.refittedLeaves=dirty.size;
  return true;
 }
 find(mesh,raycaster,allowed=()=>true){
  if(!supported(mesh)||!same(this.entry,signature(mesh)))return undefined;
  this.triangleTests=0;
  if(!mesh.layers.test(raycaster.layers)||!mesh.matrixWorld.determinant())return null;
  const side=mesh.material?.side;
  if(![FrontSide,BackSide,DoubleSide].includes(side))return undefined;
  const {tree,positions,indices}=this.entry;
  const local=new Ray().copy(raycaster.ray).applyMatrix4(new Matrix4().copy(mesh.matrixWorld).invert());
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),hit=new Vector3(),world=new Vector3(),boxHit=new Vector3();
  let nearest=Infinity,best=null;
  const distance=box=>{
   if(box.containsPoint(local.origin))return 0;
   return local.intersectBox(box,boxHit)?local.origin.distanceToSquared(boxHit):Infinity;
  };
  const visit=(node,dist)=>{
   if(!Number.isFinite(dist)||dist>nearest*(1+1e-12)+1e-12)return;
   if(!node.faces){
    const left=distance(node.left.box),right=distance(node.right.box);
    if(left<=right){visit(node.left,left);visit(node.right,right);}else{visit(node.right,right);visit(node.left,left);}
    return;
   }
   for(const id of node.faces){
    if(!allowed(id))continue;
    this.triangleTests++;
    const [ia,ib,ic]=indices.subarray(3*id,3*id+3);
    a.fromArray(positions,3*ia);b.fromArray(positions,3*ib);c.fromArray(positions,3*ic);
    const p=side===BackSide?local.intersectTriangle(c,b,a,true,hit):local.intersectTriangle(a,b,c,side!==DoubleSide,hit);
    if(!p)continue;
    const metric=local.origin.distanceToSquared(p);
    if(metric>nearest||metric===nearest&&best&&id>=best.faceIndex)continue;
    world.copy(p).applyMatrix4(mesh.matrixWorld);
    const d=world.distanceTo(raycaster.ray.origin);
    if(d<raycaster.near||d>raycaster.far)continue;
    nearest=metric;
    best={point:world.clone(),distance:d,faceIndex:id,face:{a:ia,b:ib,c:ic,normal:Triangle.getNormal(a,b,c,new Vector3())}};
   }
  };
  visit(tree,distance(tree.box));
  return best;
 }
}
