import {BufferAttribute,BufferGeometry,Float32BufferAttribute,Vector3} from '../vendor/three/build/three.module.js';
import {overlaps} from './uv.mjs';
import {pad,place} from './character-skin-uv.mjs';

// Faces in one island stay within about 70 degrees of its plane, which bounds the stretch. Right-angle edges always cut.
const FACING=.35,FOLD=.2,MAX_TRIANGLES=40000;
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const unit=a=>{const l=Math.hypot(...a);return l?a.map(v=>v/l):[0,0,0];};

// Merge neighbouring faces, cheapest first, while the result stays nearly flat and compact.
function segment(faces){
  const edges=new Map(),parent=faces.map((_,i)=>i),find=i=>{while(parent[i]!==i)i=parent[i]=parent[parent[i]];return i;};
  const regions=faces.map((f,i)=>({faces:[i],sum:f.normal.map(v=>v*f.area),area:f.area,rim:f.rim,links:new Map(),stamp:0}));
  faces.forEach((f,i)=>f.keys.forEach((key,k)=>{
    for(const [j,length] of edges.get(key)??[]) if(j!==i&&dot(f.normal,faces[j].normal)>=FOLD){
      regions[i].links.set(j,(regions[i].links.get(j)??0)+length);
      regions[j].links.set(i,(regions[j].links.get(i)??0)+length);
    }
    edges.set(key,[...edges.get(key)??[],[i,f.sides[k]]]);
  }));
  const heap=[];
  const up=i=>{for(let p;i&&heap[p=(i-1)>>1].cost>heap[i].cost;i=p)[heap[p],heap[i]]=[heap[i],heap[p]];};
  const pop=()=>{
    const top=heap[0],last=heap.pop();
    if(heap.length){
      heap[0]=last;
      for(let i=0,c;(c=2*i+1)<heap.length;i=c){
        if(c+1<heap.length&&heap[c+1].cost<heap[c].cost)c++;
        if(heap[c].cost>=heap[i].cost)break;
        [heap[c],heap[i]]=[heap[i],heap[c]];
      }
    }
    return top;
  };
  function offer(a,b){
    const A=regions[a],B=regions[b],bend=1-dot(unit(A.sum),unit(B.sum)),rim=A.rim+B.rim-2*A.links.get(b);
    heap.push({a,b,sa:A.stamp,sb:B.stamp,cost:bend+.05*rim*rim/(A.area+B.area)});
    up(heap.length-1);
  }
  regions.forEach((r,i)=>{for(const j of r.links.keys()) if(i<j) offer(i,j);});
  while(heap.length){
    const {a,b,sa,sb}=pop();
    let A=regions[a],B=regions[b],keep=a,drop=b;
    if(!A||!B||A.stamp!==sa||B.stamp!==sb) continue;
    const sum=A.sum.map((v,i)=>v+B.sum[i]),axis=unit(sum);
    if([A,B].some(r=>r.faces.some(f=>dot(faces[f].normal,axis)<FACING))) continue;
    if(A.faces.length<B.faces.length)[A,B,keep,drop]=[B,A,b,a];
    A.rim+=B.rim-2*A.links.get(drop);
    for(const f of B.faces)A.faces.push(f);
    A.sum=sum;A.area+=B.area;A.stamp++;
    A.links.delete(drop);
    for(const [j,length] of B.links) if(j!==keep){
      A.links.set(j,(A.links.get(j)??0)+length);
      regions[j].links.delete(drop);regions[j].links.set(keep,A.links.get(j));
    }
    parent[find(drop)]=keep;regions[drop]=null;
    for(const j of A.links.keys()) offer(keep,j);
  }
  return regions.filter(Boolean);
}

// One shared map for all meshes. Returns a UV pair per triangle corner, origin at the top left as in glTF.
export function atlas(meshes){
  const faces=[],v=()=>new Vector3();
  if(!meshes.length) throw Error('Choose a mesh to unwrap.');
  meshes.forEach((mesh,m)=>{
    const {index,attributes:{position:p}}=mesh.geometry;
    if(!index||index.count%3) throw Error((mesh.name||'Mesh')+' needs indexed triangles.');
    mesh.updateWorldMatrix(true,false);
    if(faces.length+index.count/3>MAX_TRIANGLES) throw Error('Unwrap up to 40,000 triangles at a time.');
    for(let i=0;i<index.count;i+=3){
      const q=[0,1,2].map(k=>v().fromBufferAttribute(p,index.getX(i+k)).applyMatrix4(mesh.matrixWorld));
      const n=q[1].clone().sub(q[0]).cross(q[2].clone().sub(q[0])),length=n.length();
      if(!(length>0)) throw Error((mesh.name||'Mesh')+' has zero-area triangles. Repair it first.');
      const names=q.map(c=>m+':'+c.toArray().map(x=>x.toFixed(6)).join());
      const sides=[0,1,2].map(k=>q[k].distanceTo(q[(k+1)%3]));
      faces.push({mesh:m,corner:i,q:q.map(c=>c.toArray()),normal:n.divideScalar(length).toArray(),area:length/2,sides,rim:sides[0]+sides[1]+sides[2],
        keys:[0,1,2].map(k=>[names[k],names[(k+1)%3]].sort().join('|'))});
    }
  });
  const boxes=[];
  // Flatten onto the island's plane with +Y up, so painted details stay upright.
  function flatten(list,axis){
    const up=unit((Math.abs(axis[1])<.95?[0,1,0]:[0,0,-Math.sign(axis[1])]).map((c,i,a)=>c-axis[i]*dot(a,axis)));
    const right=[up[1]*axis[2]-up[2]*axis[1],up[2]*axis[0]-up[0]*axis[2],up[0]*axis[1]-up[1]*axis[0]];
    const flat=new Float32Array(list.length*6);
    list.forEach((f,i)=>faces[f].q.forEach((c,k)=>{flat[6*i+2*k]=dot(c,right);flat[6*i+2*k+1]=-dot(c,up);}));
    function turned(degrees){
      const cos=Math.cos(degrees*Math.PI/180),sin=Math.sin(degrees*Math.PI/180),uv=degrees?new Float32Array(flat.length):flat;
      let x=Infinity,y=Infinity,r=-Infinity,b=-Infinity;
      for(let i=0;i<uv.length;i+=2){
        if(degrees){uv[i]=flat[i]*cos-flat[i+1]*sin;uv[i+1]=flat[i]*sin+flat[i+1]*cos;}
        x=Math.min(x,uv[i]);r=Math.max(r,uv[i]);y=Math.min(y,uv[i+1]);b=Math.max(b,uv[i+1]);
      }
      return {uv,x,y,r,b,size:(r-x)*(b-y)};
    }
    // Tilt a slanted limb only when that saves a good part of its box.
    let best=turned(0);
    const upright=best.size;
    for(let d=10;d<90;d+=10){const t=turned(d);if(t.size<Math.min(best.size,upright*.8))best=t;}
    const {uv,x,y,r,b}=best;
    if(list.length>1&&overlaps(uv)){
      const k=r-x>=b-y?0:1,order=list.map((f,i)=>[f,uv[6*i+k]+uv[6*i+2+k]+uv[6*i+4+k]]).sort((a,c)=>a[1]-c[1]).map(a=>a[0]),mid=order.length>>1;
      flatten(order.slice(0,mid),axis);flatten(order.slice(mid),axis);
    }else boxes.push({x,y,w:r-x,h:b-y,list,uv});
  }
  for(const region of segment(faces)) flatten(region.faces,unit(region.sum));
  boxes.sort((a,b)=>Math.max(b.w,b.h)-Math.max(a.w,a.h));
  let low=0,high=1/Math.max(...boxes.map(b=>Math.max(b.w,b.h))),slots;
  high=Math.min(high,1/Math.sqrt(boxes.reduce((s,b)=>s+b.w*b.h,0)));
  for(let i=0;i<9||(!slots&&i<30);i++){
    const scale=(low+high)/2,trial=place(boxes,scale);
    if(trial){slots=trial;low=scale;}else high=scale;
  }
  if(!slots) throw Error('Too many islands for one map. Unwrap fewer parts.');
  const uvs=meshes.map(m=>new Float32Array(m.geometry.index.count*2));
  let coverage=0;
  boxes.forEach((box,i)=>{
    const s=slots[i];
    box.list.forEach((f,k)=>{
      const {mesh,corner}=faces[f];
      for(let c=0;c<3;c++){
        const a=box.uv[6*k+2*c]-box.x,b=box.uv[6*k+2*c+1]-box.y;
        uvs[mesh][2*(corner+c)]=s.x+pad+low*(s.turn?box.h-b:a);
        uvs[mesh][2*(corner+c)+1]=s.y+pad+low*(s.turn?a:b);
      }
      const [x,y,u,v,p,q]=uvs[mesh].subarray(2*corner,2*corner+6);
      coverage+=Math.abs((u-x)*(q-y)-(v-y)*(p-x))/2;
    });
  });
  return {uvs,islands:boxes.length,coverage};
}

// glTF has one index for every attribute, so copy vertices only where a seam needs two UVs.
export function withUV(source,uv){
  const ids=[],index=[],coords=[],seen=new Map();
  for(let i=0;i<source.index.count;i++){
    const a=source.index.getX(i),key=a+':'+uv[2*i]+':'+uv[2*i+1];
    if(!seen.has(key)){seen.set(key,ids.length);ids.push(a);coords.push(uv[2*i],uv[2*i+1]);}
    index.push(seen.get(key));
  }
  const g=new BufferGeometry();
  for(const [key,attr] of Object.entries(source.attributes)) if(key!=='uv'&&key!=='tangent'){
    const out=new BufferAttribute(new attr.array.constructor(ids.length*attr.itemSize),attr.itemSize,attr.normalized);
    ids.forEach((a,i)=>{for(let c=0;c<attr.itemSize;c++)out.setComponent(i,c,attr.getComponent(a,c));});
    g.setAttribute(key,out);
  }
  g.setAttribute('uv',new Float32BufferAttribute(coords,2));
  g.setIndex(index);
  return g;
}

const decode=Float32Array.from({length:256},(_,i)=>{const c=i/255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;});
const encode=c=>255*(c<=.0031308?c*12.92:1.055*Math.max(0,c)**(1/2.4)-.055);

// Grow island colors across the gutters so filtering and mipmaps never pull in the background.
function pad4(out,queue,tail,size){
  for(let head=0;head<tail;head++){
    const at=queue[head],x=at%size;
    for(const next of [x?at-1:-1,x<size-1?at+1:-1,at-size,at+size]) if(next>=0&&next<size*size&&!out[4*next+3]){
      out.copyWithin(4*next,4*at,4*at+4);queue[tail++]=next;
    }
  }
}

// Paint material color, vertex colors and any old base color map into the new layout.
// old is {width,height,data} in sRGB and is read through the mesh's current UVs.
export function bakeColors(items,size){
  if(![256,512,1024].includes(size)) throw Error('Choose a 256, 512 or 1024 map.');
  const out=new Uint8ClampedArray(size*size*4),queue=new Int32Array(size*size);
  let tail=0;
  for(const {mesh,uv,old} of items){
    const {index,attributes:{color,uv:from}}=mesh.geometry,base=mesh.material.color?.toArray()??[1,1,1];
    const tinted=color&&mesh.material.vertexColors;
    for(let i=0;i<index.count;i+=3){
      const ids=[0,1,2].map(k=>index.getX(i+k)),[x,y,u,v,p,q]=Array.from(uv.subarray(2*i,2*i+6),c=>c*size);
      const area=(u-x)*(q-y)-(v-y)*(p-x);
      if(!area) continue;
      const tint=ids.map(id=>base.map((c,k)=>tinted?c*color.getComponent(id,k):c));
      const x1=Math.min(size-1,Math.ceil(Math.max(x,u,p))),y1=Math.min(size-1,Math.ceil(Math.max(y,v,q)));
      for(let py=Math.max(0,Math.floor(Math.min(y,v,q)));py<=y1;py++) for(let px=Math.max(0,Math.floor(Math.min(x,u,p)));px<=x1;px++){
        const X=px+.5,Y=py+.5,b=((X-x)*(q-y)-(Y-y)*(p-x))/area,c=((u-x)*(Y-y)-(v-y)*(X-x))/area,a=1-b-c;
        if(a<-1e-6||b<-1e-6||c<-1e-6) continue;
        const o=4*(py*size+px);
        let texel;
        if(old){
          const s=a*from.getX(ids[0])+b*from.getX(ids[1])+c*from.getX(ids[2]),t=a*from.getY(ids[0])+b*from.getY(ids[1])+c*from.getY(ids[2]);
          texel=4*(Math.min(old.height-1,Math.floor((t-Math.floor(t))*old.height))*old.width+Math.min(old.width-1,Math.floor((s-Math.floor(s))*old.width)));
        }
        for(let k=0;k<3;k++) out[o+k]=encode((a*tint[0][k]+b*tint[1][k]+c*tint[2][k])*(old?decode[old.data[texel+k]]:1));
        if(!out[o+3]){out[o+3]=255;queue[tail++]=py*size+px;}
      }
    }
  }
  if(!tail) throw Error('Nothing to bake.');
  pad4(out,queue,tail,size);
  return out;
}

export const detailStyles=['wrinkles','scars','scales'];
const cell=(x,y,z,s)=>{const v=Math.sin(x*127.1+y*311.7+z*74.7+s*19.19)*43758.5453;return v-Math.floor(v);};
function noise(x,y,z,s){
  const i=Math.floor(x),j=Math.floor(y),k=Math.floor(z),ease=t=>t*t*(3-2*t),u=ease(x-i),v=ease(y-j),w=ease(z-k);
  let sum=0;
  for(let c=0;c<8;c++) sum+=cell(i+(c&1),j+(c>>1&1),k+(c>>2),s)*(c&1?u:1-u)*(c&2?v:1-v)*(c&4?w:1-w);
  return sum;
}
// Skin relief at a point in units of body height. Returns [height, stain]: height bends the light, stain darkens or reddens the color.
function relief(style,seed,cuts){
  if(style==='wrinkles') return (x,y,z)=>{
    const bend=noise(x*14,y*14,z*14,seed)*2.4,ridge=t=>1-Math.abs(2*t-1);
    const deep=ridge(noise(x*24+bend,y*62,z*24+bend,seed+1))**6,fine=ridge(noise(x*90,y*130+bend,z*90,seed+2))**4;
    return [-(.0034*deep+.0009*fine),.55*deep+.18*fine];
  };
  if(style==='scales') return (x,y,z)=>{
    const f=46,X=x*f,Y=y*f,Z=z*f,i=Math.floor(X),j=Math.floor(Y),k=Math.floor(Z);
    let one=9,two=9;
    for(let a=-1;a<2;a++) for(let b=-1;b<2;b++) for(let c=-1;c<2;c++){
      const d=Math.hypot(i+a+.15+.7*cell(i+a,j+b,k+c,seed)-X,j+b+.15+.7*cell(i+a,j+b,k+c,seed+5)-Y,k+c+.15+.7*cell(i+a,j+b,k+c,seed+9)-Z);
      if(d<one){two=one;one=d;}else if(d<two) two=d;
    }
    const edge=Math.min(1,(two-one)*3.2);
    return [.0042*edge*(2-edge),.6*(1-edge)];
  };
  // Each scar is a wavering line lying on the skin with a sunk middle and raised lips.
  return (x,y,z)=>{
    let height=0,stain=0;
    for(const {a,d,l,w} of cuts){
      const px=x-a[0],py=y-a[1],pz=z-a[2],t=(px*d[0]+py*d[1]+pz*d[2])/l;
      if(t<-.1||t>1.1) continue;
      const waver=(noise(x*30,y*30,z*30,seed)-.5)*w*2.2,taper=Math.sqrt(Math.max(0,1-(2*t-1)**2)),r=(Math.hypot(px-d[0]*t*l,py-d[1]*t*l,pz-d[2]*t*l)+waver)/(w*(.35+.65*taper)+1e-6);
      if(r>3.2||!taper) continue;
      height+=taper*w*(.5*Math.exp(-((r-1.25)**2)*3)-.75*Math.exp(-r*r*2.5));
      stain=Math.max(stain,taper*Math.exp(-r*r*.55));
    }
    return [height,stain];
  };
}

// Tangent-space normal map (positive Y) in the same layout as bakeColors. Tints color in place where the relief is deep.
// The relief follows positions in space, so it runs across seams without a break. `under` is relief the skin already has, in the same
// layout: the slopes of both add up.
export function bakeDetail(items,size,{style,strength,seed},color,under){
  if(![256,512,1024].includes(size)) throw Error('Choose a 256, 512 or 1024 map.');
  if(!detailStyles.includes(style)) throw Error('Choose a detail: '+detailStyles.join(', ')+'.');
  if(!Number.isInteger(strength)||strength<0||strength>100||!Number.isInteger(seed)||seed<1||seed>9999) throw Error('Use a strength from 0 to 100 and a pattern from 1 to 9999.');
  const out=new Uint8ClampedArray(size*size*4),queue=new Int32Array(size*size),v=()=>new Vector3();
  let tail=0,low=Infinity,high=-Infinity;
  for(const {mesh} of items){mesh.geometry.computeBoundingBox();low=Math.min(low,mesh.geometry.boundingBox.min.y);high=Math.max(high,mesh.geometry.boundingBox.max.y);}
  const unit=1/Math.max(1e-6,high-low),cuts=[];
  if(style==='scars') for(let i=0;i<28;i++){
    const {index,attributes:{position:p}}=items[i%items.length].mesh.geometry,r=k=>cell(i,k,3,seed),t=3*Math.floor(r(1)*index.count/3);
    const [a,b,c]=[0,1,2].map(k=>v().fromBufferAttribute(p,index.getX(t+k))),n=b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    // Lie along the skin, mostly across the limb.
    const d=v().set(r(2)-.5,(r(3)-.5)*.8,r(4)-.5);
    d.addScaledVector(n,-d.dot(n)).normalize();
    const l=.06+.1*r(5);
    cuts.push({a:a.multiplyScalar(unit).addScaledVector(d,-l/2).toArray(),d:d.toArray(),l,w:.0045+.0045*r(6)});
  }
  const at=relief(style,seed,cuts),step=.0011,power=strength/50;
  for(const {mesh,uv} of items){
    const {index,attributes:{position}}=mesh.geometry;
    for(let i=0;i<index.count;i+=3){
      const [A,B,C]=[0,1,2].map(k=>v().fromBufferAttribute(position,index.getX(i+k)).multiplyScalar(unit)),[x,y,u,w,p,q]=Array.from(uv.subarray(2*i,2*i+6),c=>c*size);
      const area=(u-x)*(q-y)-(w-y)*(p-x);
      if(!area) continue;
      const AB=B.clone().sub(A),AC=C.clone().sub(A);
      // Directions on the skin that run right and up on the map.
      const right=AB.clone().multiplyScalar((q-y)/area).addScaledVector(AC,-(w-y)/area).normalize(),up=AB.clone().multiplyScalar((p-x)/area).addScaledVector(AC,-(u-x)/area).normalize();
      const x1=Math.min(size-1,Math.ceil(Math.max(x,u,p))),y1=Math.min(size-1,Math.ceil(Math.max(y,w,q)));
      for(let py=Math.max(0,Math.floor(Math.min(y,w,q)));py<=y1;py++) for(let px=Math.max(0,Math.floor(Math.min(x,u,p)));px<=x1;px++){
        const X=px+.5,Y=py+.5,b=((X-x)*(q-y)-(Y-y)*(p-x))/area,c=((u-x)*(Y-y)-(w-y)*(X-x))/area;
        if(1-b-c<-1e-6||b<-1e-6||c<-1e-6) continue;
        const o=4*(py*size+px);
        if(out[o+3]) continue;
        const sx=A.x+b*AB.x+c*AC.x,sy=A.y+b*AB.y+c*AC.y,sz=A.z+b*AB.z+c*AC.z,[h,stain]=at(sx,sy,sz);
        const slope=d=>(at(sx+d.x*step,sy+d.y*step,sz+d.z*step)[0]-h)/step*power,z=under?Math.max(.05,under[o+2]/127.5-1):1,
          a=(under?(under[o]/127.5-1)/z:0)-slope(right),e=(under?(under[o+1]/127.5-1)/z:0)-slope(up),l=Math.hypot(a,e,1);
        out[o]=127.5+127.5*a/l;out[o+1]=127.5+127.5*e/l;out[o+2]=127.5+127.5/l;out[o+3]=255;queue[tail++]=py*size+px;
        if(color) for(let k=0;k<3;k++) color[o+k]*=1-Math.min(1,stain*power*.7)*(style==='scars'?[-.12,.42,.36][k]:.55);
      }
    }
  }
  if(!tail) throw Error('Nothing to bake.');
  pad4(out,queue,tail,size);
  for(let i=0;i<out.length;i+=4) if(!out[i+3]) out.set(under?under.subarray(i,i+4):[128,128,255,255],i);
  return out;
}
