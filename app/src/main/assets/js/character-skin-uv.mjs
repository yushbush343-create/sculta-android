import {humanCorners} from './human.mjs';
import {BufferAttribute,Float32BufferAttribute,Vector3} from "../vendor/three/build/three.module.js";
import {unwrap,overlaps} from './uv.mjs';

// Work with face corners so no edit, weight or morph vertex is unwelded.
export function skinAtlas(geometry){
  if(!geometry.index?.count||geometry.index.count%3||geometry.index.count>30000)throw Error('Skin atlas requires an indexed base mesh within 10,000 triangles.');
  const {uv,charts}=unwrap(geometry,[],false,1024,{projection:chartProjection(geometry)});
  const boxes=[];
  function split(faces){
    if(boxes.length>=256)throw Error('Skin atlas exceeds 256 islands.');
    let x=Infinity,y=Infinity,r=-Infinity,b=-Infinity;
    const values=new Float32Array(faces.length*6);
    for(const [i,f] of faces.entries()){
      values.set(uv.subarray(f*6,f*6+6),i*6);
      for(let j=f*6;j<f*6+6;j+=2){
        x=Math.min(x,uv[j]);r=Math.max(r,uv[j]);
        y=Math.min(y,uv[j+1]);b=Math.max(b,uv[j+1]);
      }
    }
    const w=r-x,h=b-y;
    if(!(w>0&&h>0))throw Error('Collapsed skin chart.');
    let area=0;
    for(let i=0;i<values.length;i+=6){
      const [x,y,u,v,a,b]=values.subarray(i,i+6);
      area+=((u-x)*(b-y)-(v-y)*(a-x))*.5;
    }
    if(faces.length>1&&(overlaps(values)||(faces.length>=48&&area<.54*w*h))){
      const axis=w>=h?0:1;
      const center=f=>uv[f*6+axis]+uv[f*6+2+axis]+uv[f*6+4+axis];
      const order=faces.slice().sort((a,b)=>center(a)-center(b));
      const mid=order.length>>1;
      split(order.slice(0,mid));
      split(order.slice(mid));
    }else boxes.push({x,y,w,h,faces});
  }
  charts.forEach(split);
  const orderings=[
    (a,b)=>Math.max(b.w,b.h)-Math.max(a.w,a.h),
    (a,b)=>b.w*b.h-a.w*a.h,
    (a,b)=>b.w+b.h-a.w-a.h
  ];
  let lo=0,layout,packed;
  const maximum=1/Math.max(...boxes.map(box=>Math.max(box.w,box.h)));
  for(const compare of orderings){
    const ordered=boxes.slice().sort(compare);
    let low=0,high=maximum,trialLayout;
    for(let i=0;i<15;i++){
      const scale=(low+high)/2,trial=place(ordered,scale);
      if(trial){trialLayout=trial;low=scale;}
      else high=scale;
    }
    if(low>lo){lo=low;layout=trialLayout;packed=ordered;}
  }
  if(!layout)throw Error('Unable to pack skin charts.');
  for(const [i,box] of packed.entries()){
    const slot=layout[i];
    for(const f of box.faces)for(let j=f*6;j<f*6+6;j+=2){
      const u=uv[j]-box.x,v=uv[j+1]-box.y;
      uv[j]=slot.x+pad+lo*(slot.turn?box.h-v:u);
      uv[j+1]=slot.y+pad+lo*(slot.turn?u:v);
    }
  }
  for(let i=0;i<uv.length;i+=6){
    const [x,y,u,v,a,b]=uv.subarray(i,i+6);
    if(!((u-x)*(b-y)>(v-y)*(a-x)))throw Error('Collapsed or inverted skin UV triangle.');
  }
  return {uv,charts:boxes.map(b=>b.faces)};
}

// Avoid isolated projection switches on gently turning parts of the skin.
function chartProjection(g){
 const edges=new Map(),adj=[],normals=[],projection=[];
 const p=g.attributes.position, a=new Vector3(),b=new Vector3(),c=new Vector3();
 for(let i=0;i<g.index.count;i+=3){
  const ids=[g.index.getX(i),g.index.getX(i+1),g.index.getX(i+2)],f=i/3;
  a.fromBufferAttribute(p,ids[0]);b.fromBufferAttribute(p,ids[1]);c.fromBufferAttribute(p,ids[2]);
  const n=b.sub(a).cross(c.sub(a)).normalize().toArray();
  normals.push(n);
  projection.push(n.map(Math.abs).indexOf(Math.max(...n.map(Math.abs))));
  adj.push([]);
  for(let k=0;k<3;k++){
   const x=ids[k],y=ids[(k+1)%3],key=Math.min(x,y)+':'+Math.max(x,y),previous=edges.get(key);
   if(previous===undefined)edges.set(key,f);
   else {adj[f].push(previous);adj[previous].push(f);}
  }
 }
 const result=projection.slice();
 for(let i=0;i<projection.length;i++){
  const n=normals[i],axis=projection[i];
  if(adj[i].some(j=>projection[j]===axis&&n[axis]*normals[j][axis]>0))continue;
  const neighbor=adj[i].find(j=>adj[i].filter(k=>projection[k]===projection[j]&&normals[k][projection[j]]*n[projection[j]]>0).length>=2);
  if(neighbor===undefined)continue;
  const next=projection[neighbor];
  if(Math.abs(n[next])>=.70*Math.abs(n[axis]))result[i]=next;
 }
 return result;
}

export const pad=2/1024;
export function place(boxes,scale){
  let free=[{x:0,y:0,r:1,b:1}];
  const result=[];
  for(const box of boxes){
    let score=Infinity,slot;
    for(const f of free)for(const turn of [false,true]){
      const r=f.x+2*pad+scale*(turn?box.h:box.w);
      const b=f.y+2*pad+scale*(turn?box.w:box.h);
      if(r>f.r||b>f.b)continue;
      const waste=Math.min(f.r-r,f.b-b);
      if(waste<score){score=waste;slot={x:f.x,y:f.y,r,b,turn};}
    }
    if(!slot)return null;
    result.push(slot);
    // Keep maximal free rectangles. They can overlap each other, so
    // subtract each occupied slot from every intersecting rectangle.
    const next=[],cut=new Set(),add=f=>{cut.add(f);next.push(f);};
    for(const f of free){
      if(f.r<=slot.x||f.b<=slot.y||f.x>=slot.r||f.y>=slot.b){next.push(f);continue;}
      if(f.x<slot.x)add({...f,r:slot.x});
      if(f.y<slot.y)add({...f,b:slot.y});
      if(f.r>slot.r)add({...f,x:slot.r});
      if(f.b>slot.b)add({...f,y:slot.b});
    }
    // Untouched rectangles were already maximal, so only fresh cuts can be redundant.
    free=next.filter((f,i)=>!cut.has(f)||!next.some((g,j)=>i!==j&&g.x<=f.x&&g.y<=f.y&&g.r>=f.r&&g.b>=f.b&&
      (j<i||g.x<f.x||g.y<f.y||g.r>f.r||g.b>f.b)));
  }
  return result;
}

export function skinCorners(mesh){
  const g=mesh.geometry;
  if(!mesh.isSkinnedMesh||mesh.userData.scultaAnimationId!=='original-character-body'||
     mesh.userData.scultaSkinAtlas!==1||g.attributes.uv)return null;
  const drawn=g.index&&humanCorners(g.index.array);
  if(drawn)return drawn;
  if(g.attributes.position.count>10000)throw Error('Use the original base mesh for skin UV export.');
  const {uv}=skinAtlas(g);
  if(overlaps(uv))throw Error('Skin UV charts overlap. Review the character geometry.');
  return uv;
}

// glTF uses a single index for all attributes. Preserve the first occurrence
// of each vertex ID and append only the copies needed by texture seams.
export function splitSkinForGlb(mesh){
  const uv=skinCorners(mesh);
  if(!uv)return null;
  const source=mesh.geometry,n=source.attributes.position.count;
  const ids=Array.from({length:n},(_,i)=>i),lookup=new Map();
  const seen=new Set(),coords=new Array(n*2).fill(0),index=[];
  for(let i=0;i<source.index.count;i++){
    const v=source.index.getX(i),x=uv[i*2],y=uv[i*2+1],key=v+':'+x+':'+y;
    if(!lookup.has(key)){
      const id=seen.has(v)?ids.push(v)-1:v;
      seen.add(v);
      lookup.set(key,id);
      coords[id*2]=x;
      // glTF has its texture origin at the upper left.
      coords[id*2+1]=1-y;
    }
    index.push(lookup.get(key));
  }
  function expand(attr){
    const width=attr.itemSize;
    const array=new attr.array.constructor(ids.length*width);
    const result=new BufferAttribute(array,width,attr.normalized);
    result.name=attr.name;
    for(const [i,v] of ids.entries()){
      for(let k=0;k<width;k++)result.setComponent(i,k,attr.getComponent(v,k));
    }
    return result;
  }
  const copy=source.clone();
  for(const [key,attr] of Object.entries(source.attributes))copy.setAttribute(key,expand(attr));
  for(const [key,targets] of Object.entries(source.morphAttributes))copy.morphAttributes[key]=targets.map(expand);
  copy.setIndex(index);
  copy.setAttribute('uv',new Float32BufferAttribute(coords,2));
  return copy;
}
