import {validateRecipe} from './bake.mjs';
import {Vector3,Triangle} from '../vendor/three/build/three.module.js';

export const paintings=new WeakMap();
export const channels=['roughnessMap','metalnessMap','normalMap','emissiveMap','aoMap'];
export function validatePaint(data) {
  const modes=['source-over','multiply','screen','overlay','soft-light','darken','lighten','color-dodge','color-burn','hard-light','difference','exclusion','hue','saturation','color','luminosity'];
  const checkBlend=layers=>{
    if(Array.isArray(layers)&&layers.some(l=>!modes.includes(l?.blend??'source-over')))
      throw Error('Unsupported layer blend mode.');
  };
  checkBlend(data?.layers);
  if(data?.recipe!==undefined) validateRecipe(data.recipe);
  const limit = data?.size === 1024 ? 3 : 6;
  if(data?.channels!==undefined){
    if(!data.channels || typeof data.channels!=='object' || Array.isArray(data.channels))
      throw Error('Invalid paint channels.');
    for(const [name,stack] of Object.entries(data.channels)){
      checkBlend(stack);
      if(!channels.includes(name)||!Array.isArray(stack)||!stack.length||stack.length>limit)
        throw Error('Invalid paint channel layers.');
    }
  }
  if (![256,512,1024].includes(data?.size) || !Array.isArray(data.layers) ||
      !data.layers.length || data.layers.length > limit || !Array.isArray(data.seams) ||
      data.seams.length > 90000 || !data.seams.every(edge => typeof edge === 'string')) {
    throw Error('Invalid paint layer data.');
  }
}

export async function decodePaintLayer(layer, size) {
  if (typeof layer?.png !== 'string' || !layer.png.startsWith('data:image/png;base64,') ||
      !Number.isFinite(layer.opacity) || layer.opacity < 0 || layer.opacity > 1) {
    throw Error('Invalid paint layer.');
  }
  const image = new Image();
  image.src = layer.png;
  await image.decode();
  if (image.width !== size || image.height !== size) throw Error('Layer resolution mismatch.');
  return image;
}

const point=(g,i)=>new Vector3().fromBufferAttribute(g.attributes.position,g.index.getX(i));
export function edgeId(g,f,e) {
  return [e,(e+1)%3].map(k=>point(g,3*f+k).toArray().join(',')).sort().join('|');
}
const corners=faces=>faces.flatMap(f=>[3*f,3*f+1,3*f+2]);
function bounds(uv,ids) {
  let x=Infinity,y=Infinity,u=-Infinity,v=-Infinity;
  for(const i of ids) {
    x=Math.min(x,uv[i*2]); y=Math.min(y,uv[i*2+1]);
    u=Math.max(u,uv[i*2]); v=Math.max(v,uv[i*2+1]);
  }
  return {x,y,w:u-x,h:v-y};
}

// Height-sorted shelves. Find the largest common scale, preserving chart ratios.
export function pack(input,charts,size=512) {
  const uv=input.slice();
  const boxes=charts.map(faces=>{
    const ids=corners(faces), box=bounds(input,ids);
    if(!(box.w>0&&box.h>0)) throw Error('Collapsed UV island');
    return {...box,ids};
  }).sort((a,b)=>b.h-a.h||b.w-a.w);
  if(!boxes.length) throw Error('No UV islands.');
  const pad=2/size;
  function layout(scale,write=false){
    let x=0,y=0,row=0;
    for(const box of boxes){
      const w=box.w*scale+2*pad,h=box.h*scale+2*pad;
      if(x+w>1){ y+=row; x=row=0; }
      if(w>1||y+h>1) return false;
      if(write) for(const i of box.ids){
        uv[2*i]=x+pad+(input[2*i]-box.x)*scale;
        uv[2*i+1]=y+pad+(input[2*i+1]-box.y)*scale;
      }
      x+=w;
      row=Math.max(row,h);
    }
    return true;
  }
  let low=0,high=1/boxes.reduce((m,b)=>Math.max(m,b.w,b.h),0);
  for(let i=0;i<28;i++){
    const mid=(low+high)/2;
    if(layout(mid)) low=mid;
    else high=mid;
  }
  if(!low) throw Error('Too many islands for this resolution. Increase map size or reduce seams.');
  layout(low,true);
  return uv;
}

// Sweep bounding boxes, then test separating axes of both triangles.
// Shared edges and zero-area faces have no interior intersection.
export function overlaps(uv){
  const boxes=[];
  for(let i=0;i<uv.length;i+=6){
    const [x,y,u,v,a,b]=uv.slice(i,i+6);
    if((u-x)*(b-y)===(v-y)*(a-x)) continue;
    boxes.push({x:Math.min(x,u,a),end:Math.max(x,u,a),y:Math.min(y,v,b),top:Math.max(y,v,b),i});
  }
  function separated(i,j){
    for(let k=0;k<6;k+=2){
      const p=i+k,q=i+(k+2)%6;
      const nx=uv[p+1]-uv[q+1],ny=uv[q]-uv[p];
      const dot=t=>nx*uv[t]+ny*uv[t+1];
      const edge=dot(p),third=dot(i+(k+4)%6);
      const a=dot(j),b=dot(j+2),c=dot(j+4);
      if(Math.max(a,b,c)<=Math.min(edge,third)+1e-12 ||
         Math.min(a,b,c)>=Math.max(edge,third)-1e-12) return true;
    }
    return false;
  }
  boxes.sort((a,b)=>a.x-b.x);
  let count=0,budget=2000000;
  for(let i=0;i<boxes.length;i++){
    const a=boxes[i];
    for(let j=i+1;j<boxes.length&&boxes[j].x<a.end;j++){
      if(--budget<0) throw Error('Overlap scan limit reached. Check smaller mesh parts.');
      const b=boxes[j];
      if(a.y<b.top&&b.y<a.top&&!separated(a.i,b.i)&&!separated(b.i,a.i)) count++;
    }
  }
  return count;
}

// Split at seams and signed dominant-axis boundaries. Existing UVs join only
// when both endpoints match in texture space.
export function unwrap(g,seams=[],existing=false,size=512,{projection}={}) {
  const cuts=new Set(seams), links=new Map(), graph=[], uv=new Float32Array(g.index.count*2);
  for(let f=0;f<g.index.count/3;f++) {
    graph.push([]);
    const p=[0,1,2].map(k=>point(g,3*f+k));
    const normal=new Triangle(...p).getNormal(new Vector3()).toArray();
    const axis=projection?.[f]??normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs)));
    const sign=Math.sign(normal[axis]);
    for(let e=0;e<3;e++) {
      const i=f*3+e, id=g.index.getX(i);
      uv[2*i]=existing?g.attributes.uv.getX(id):sign*p[e].getComponent((axis+1)%3);
      uv[2*i+1]=existing?g.attributes.uv.getY(id):p[e].getComponent((axis+2)%3);
    }
    for(let e=0;e<3;e++) {
      const edge=edgeId(g,f,e);
      if(cuts.has(edge)) continue;
      const tag=existing?[e,(e+1)%3].map(k=>p[k].toArray()+'@'+uv.slice(6*f+2*k,6*f+2*k+2)).sort().join(';'):axis+':'+sign;
      const key=edge+'/'+tag;
      if(links.has(key)) {
        const other=links.get(key);
        graph[other].push(f); graph[f].push(other);
      } else links.set(key,f);
    }
  }
  const charts=[], seen=new Set();
  for(let f=0;f<graph.length;f++) {
    if(seen.has(f)) continue;
    const island=[f];
    seen.add(f);
    for(const i of island) for(const j of graph[i]) if(!seen.has(j)) {
      seen.add(j); island.push(j);
    }
    charts.push(island);
  }
  return {charts,uv:existing?uv:pack(uv,charts,size)};
}

export function transform(input,faces,action,step=.02) {
  const uv=input.slice(),ids=corners(faces);
  const {x,y,w,h}=bounds(uv,ids);
  const cx=x+w/2,cy=y+h/2;
  const scale=action==='grow'?1.1:action==='shrink'?.9:1;
  for(const i of ids) {
    const a=uv[2*i]-cx,b=uv[2*i+1]-cy;
    const u=cx+(action==='rotate'?-b:a*scale)+(action==='left'?-step:action==='right'?step:0);
    const v=cy+(action==='rotate'?a:b*scale)+(action==='up'?-step:action==='down'?step:0);
    if(Math.min(u,v)<0||Math.max(u,v)>1) throw Error('Island would leave the map. Shrink it first.');
    uv[2*i]=u; uv[2*i+1]=v;
  }
  return uv;
}

// Linear texel density is proportional to the square root of the area ratio.
export function densities(g,uv,charts){
  return charts.map(faces=>{
    let surface=0,area=0;
    for(const f of faces){
      const i=6*f;
      surface+=new Triangle(point(g,f*3),point(g,f*3+1),point(g,f*3+2)).getArea();
      area+=Math.abs((uv[i+2]-uv[i])*(uv[i+5]-uv[i+1])-(uv[i+3]-uv[i+1])*(uv[i+4]-uv[i]))/2;
    }
    if(!(surface>0&&area>0)) throw Error('Collapsed island. Unwrap again before balancing.');
    return Math.sqrt(area/surface);
  });
}
export function balanceDensity(g,input,charts,size){
  const output=input.slice();
  densities(g,input,charts).forEach((density,j)=>{
    const ids=corners(charts[j]);
    for(const i of ids) for(let k=0;k<2;k++)
      output[2*i+k]=(input[2*i+k]-input[2*ids[0]+k])/density;
  });
  return pack(output,charts,size);
}
