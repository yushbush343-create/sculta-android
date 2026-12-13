import {Vector3,Triangle} from '../vendor/three/build/three.module.js';

export const paintings=new WeakMap();
export function validatePaint(data) {
  const limit = data?.size === 1024 ? 3 : 6;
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

export function pack(input,charts) {
  const uv=input.slice(), n=Math.ceil(Math.sqrt(charts.length));
  for(const [j,faces] of charts.entries()) {
    const ids=corners(faces), {x,y,w,h}=bounds(uv,ids);
    const scale=.90/Math.max(w,h);
    if(!Number.isFinite(scale)) throw Error('Collapsed UV island');
    for(const i of ids) {
      uv[2*i]=(j%n+.5+(uv[2*i]-x-w/2)*scale)/n;
      uv[2*i+1]=(Math.floor(j/n)+.5+(uv[2*i+1]-y-h/2)*scale)/n;
    }
  }
  return uv;
}

// Split at seams and signed dominant-axis boundaries. Existing UVs join only
// when both endpoints match in texture space.
export function unwrap(g,seams=[],existing=false) {
  const cuts=new Set(seams), links=new Map(), graph=[], uv=new Float32Array(g.index.count*2);
  for(let f=0;f<g.index.count/3;f++) {
    graph.push([]);
    const p=[0,1,2].map(k=>point(g,3*f+k));
    const normal=new Triangle(...p).getNormal(new Vector3()).toArray();
    const axis=normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs)));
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
  return {charts,uv:existing?uv:pack(uv,charts)};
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
