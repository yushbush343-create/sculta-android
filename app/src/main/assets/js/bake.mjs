import {Box3,Vector3,Triangle,Ray,Matrix3} from '../vendor/three/build/three.module.js';
const vec=()=>new Vector3();

function triangles(mesh,withUV=false){
  mesh.updateWorldMatrix(true,false);
  const {index,attributes:{position,normal,uv}}=mesh.geometry;
  const count=index?.count??position.count;
  if(!count||count>300000||count%3) throw Error('Use up to 100,000 source triangles.');
  if(withUV&&!uv) throw Error('Unwrap the target first.');
  const matrix=new Matrix3().getNormalMatrix(mesh.matrixWorld);
  const faces=[];
  for(let i=0;i<count;i+=3){
    const ids=[i,i+1,i+2].map(j=>index?index.getX(j):j);
    const tri=new Triangle(...ids.map(j=>vec().fromBufferAttribute(position,j).applyMatrix4(mesh.matrixWorld)));
    if(!tri.getArea()) continue;
    const normals=ids.map(j=>normal?vec().fromBufferAttribute(normal,j).applyNormalMatrix(matrix):tri.getNormal(vec()));
    const coords=withUV?ids.map(j=>vec().set(uv.getX(j),uv.getY(j),0)):null;
    faces.push({tri,normals,coords,center:tri.getMidpoint(vec())});
  }
  if(!faces.length) throw Error('No usable triangles.');
  return faces;
}

// Median splits bound both closest-point and short occlusion ray searches.
function tree(faces){
  const box=new Box3();
  for(const {tri} of faces) box.expandByPoint(tri.a).expandByPoint(tri.b).expandByPoint(tri.c);
  if(faces.length<=8) return {box,faces};
  const size=box.getSize(vec()).toArray();
  const axis=size.indexOf(Math.max(...size));
  faces.sort((a,b)=>a.center.getComponent(axis)-b.center.getComponent(axis));
  const mid=faces.length>>1;
  return {box,left:tree(faces.slice(0,mid)),right:tree(faces.slice(mid))};
}

export function capture(mesh){
  const faces=triangles(mesh);
  const root=tree(faces);
  return {root,count:faces.length,span:root.box.getSize(vec()).length()};
}

function nearest(root,p,limit){
  const tmp=vec(),point=vec();
  let face,best=limit;
  function visit(node){
    if(node.box.distanceToPoint(p)>=best) return;
    if(node.faces){
      for(const f of node.faces){
        f.tri.closestPointToPoint(p,tmp);
        const d=tmp.distanceTo(p);
        if(d<best){ best=d; face=f; point.copy(tmp); }
      }
    }else{
      const {left,right}=node;
      const first=left.box.distanceToPoint(p)<right.box.distanceToPoint(p);
      visit(first?left:right);
      visit(first?right:left);
    }
  }
  visit(root);
  return face?{face,point}:null;
}

function blocked(node,ray,range,tmp){
  if(!ray.intersectBox(node.box,tmp)) return false;
  if(node.faces) return node.faces.some(({tri:t})=>
    ray.intersectTriangle(t.a,t.b,t.c,false,tmp)&&tmp.distanceTo(ray.origin)<range);
  return blocked(node.left,ray,range,tmp)||blocked(node.right,ray,range,tmp);
}

function blend([a,b,c],w){
  return vec().addScaledVector(a,w.x).addScaledVector(b,w.y).addScaledVector(c,w.z);
}
function normalAt({face,point}){
  return blend(face.normals,face.tri.getBarycoord(point,vec())).normalize();
}

function shade(source,hit,mode,n,t,b){
  const {span,root}=source;
  const h=normalAt(hit);
  if(mode==='normal') return [t,b,n].map(axis=>Math.round(127.5*(1+h.dot(axis))));
  let value=0;
  if(mode==='curvature'){
    // Unsigned change of normal at a fixed fraction of the source diagonal.
    for(const axis of [t,b]) for(const sign of [-1,1]){
      const neighbor=nearest(root,hit.point.clone().addScaledVector(axis,span*.015*sign),span*.03);
      if(neighbor) value+=normalAt(neighbor).angleTo(h)/Math.PI;
    }
  }else{
    const x=vec().crossVectors(h,Math.abs(h.z)<.9?vec().set(0,0,1):vec().set(1,0,0)).normalize();
    const y=vec().crossVectors(h,x);
    const ray=new Ray(hit.point.clone().addScaledVector(h,span*1e-5));
    const tmp=vec();
    for(let i=0;i<8;i++){
      const r=Math.sqrt((i+.5)/8),a=i*2.399963;
      ray.direction.copy(h).multiplyScalar(Math.sqrt(1-r*r))
        .addScaledVector(x,r*Math.cos(a)).addScaledVector(y,r*Math.sin(a));
      if(!blocked(root,ray,span*.15,tmp)) value+=1/8;
    }
  }
  return Array(3).fill(Math.round(255*value));
}

export async function bake(source,mesh,size,mode,progress=()=>{}){
  if(!['normal','ao','curvature'].includes(mode)||size>512) throw Error('Choose a 256 or 512 px map for baking.');
  const faces=triangles(mesh,true);
  const pixels=new Uint8ClampedArray(size*size*4);
  let covered=0,hits=0,work=0,last=performance.now();
  for(const [i,{tri,coords,normals}] of faces.entries()){
    const [a,b,c]=coords.map(v=>v.multiplyScalar(size));
    const uv=new Triangle(a,b,c),box=new Box3().setFromPoints(coords);
    const det=(b.x-a.x)*(c.y-a.y)-(c.x-a.x)*(b.y-a.y);
    if(!det) continue;
    const ab=b.clone().sub(a),ac=c.clone().sub(a);
    const e=tri.b.clone().sub(tri.a),f=tri.c.clone().sub(tri.a);
    const du=vec().addScaledVector(e,ac.y).addScaledVector(f,-ab.y).multiplyScalar(1/det);
    const dv=vec().addScaledVector(e,-ac.x).addScaledVector(f,ab.x).multiplyScalar(1/det);
    for(let y=Math.max(0,Math.floor(box.min.y));y<Math.min(size,box.max.y);y++){
      for(let x=Math.max(0,Math.floor(box.min.x));x<Math.min(size,box.max.x);x++){
        if(++work>8000000) throw Error('Too many UV samples. Simplify the target.');
        if(work%128===0&&performance.now()-last>18){
          progress(i/faces.length);
          await new Promise(resolve=>setTimeout(resolve,0));
          last=performance.now();
        }
        const w=uv.getBarycoord(vec().set(x+.5,y+.5,0),vec());
        if(!w||Math.min(w.x,w.y,w.z)<-1e-7) continue;
        const offset=4*(y*size+x);
        if(pixels[offset+3]) continue;
        covered++;
        const p=blend([tri.a,tri.b,tri.c],w);
        const hit=nearest(source.root,p,source.span*.1);
        if(!hit) continue;
        const n=blend(normals,w).normalize();
        const t=du.clone().addScaledVector(n,-du.dot(n)).normalize();
        const bitangent=vec().crossVectors(n,t);
        if(bitangent.dot(dv)<0) bitangent.negate();
        pixels.set(shade(source,hit,mode,n,t,bitangent),offset);
        pixels[offset+3]=255;
        hits++;
      }
    }
  }
  if(!hits||hits<covered*.9) throw Error('Align the meshes. Less than 90% of target pixels reached the source.');
  // Extend border colors into the two-pixel pack margin for bilinear filtering.
  const colors=new Uint32Array(pixels.buffer);
  for(let pass=0;pass<2;pass++){
    const previous=colors.slice();
    for(let i=0;i<colors.length;i++){
      if(previous[i]) continue;
      const x=i%size;
      colors[i]=(x&&previous[i-1])||(x<size-1&&previous[i+1])||
        previous[i-size]||previous[i+size]||0;
    }
  }
  return pixels;
}

export const kinds=['noise','stripes','checker','invert','contrast'];
export function validateRecipe(r){
  if(![r?.low,r?.high].every(v=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v))||
    !Array.isArray(r.nodes)||!r.nodes.length||r.nodes.length>8||
    r.nodes.some(n=>!kinds.includes(n?.kind)||!Number.isInteger(n.scale)||n.scale<1||n.scale>32))
    throw Error('Invalid material nodes.');
}
export function pattern(recipe,size){
  validateRecipe(recipe);
  const rgb=s=>s.slice(1).match(/../g).map(v=>parseInt(v,16));
  const a=rgb(recipe.low),b=rgb(recipe.high);
  const data=new Uint8ClampedArray(size*size*4);
  for(let y=0;y<size;y++) for(let x=0;x<size;x++){
    let value=.5;
    for(const {kind,scale} of recipe.nodes){
      const u=x*scale/size,v=y*scale/size;
      if(kind==='invert') value=1-value;
      if(kind==='contrast') value=Math.max(0,Math.min(1,.5+(value-.5)*scale));
      if(kind==='stripes') value=.5+.5*Math.sin(2*Math.PI*(u+value));
      if(kind==='checker') value=(Math.floor(u)+Math.floor(v))%2?1-value*.5:value*.5;
      if(kind==='noise'){
        const hash=Math.sin(Math.floor(u)*12.9898+Math.floor(v)*78.233)*43758.5453;
        value=(value+hash-Math.floor(hash))*.5;
      }
    }
    const i=4*(y*size+x);
    for(let j=0;j<3;j++) data[i+j]=a[j]+value*(b[j]-a[j]);
    data[i+3]=255;
  }
  return data;
}
