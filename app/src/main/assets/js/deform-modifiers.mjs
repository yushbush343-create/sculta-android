// Shape-changing modifiers. Sizes are fractions of the mesh, so one default fits any scale.
import {Vector3} from '../vendor/three/build/three.core.js';
import {smoothSubdivide} from './smooth-subdivision.mjs';

export const deformDefaults={
  subsurf:{levels:2,sharp:180},
  twist:{axis:'y',angle:90},bend:{axis:'y',angle:60},taper:{axis:'y',amount:-.5},
  bulge:{axis:'y',amount:.5},stretch:{axis:'y',amount:.5},shear:{axis:'y',amount:.5},
  wave:{axis:'x',amount:.05,waves:2},noise:{amount:.05,scale:.25,seed:1},spherify:{strength:.5},
  ripple:{axis:'y',amount:.05,waves:4},melt:{axis:'y',amount:.5},explode:{amount:.5,size:.2,seed:1},
  ring:{axis:'y',count:6,radius:1},wireframe:{thickness:.02}
};
export const deformRanges={
  subsurf:{levels:[1,4,true],sharp:[1,180]},
  twist:{angle:[-1440,1440]},bend:{angle:[-360,360]},taper:{amount:[-.99,4]},
  bulge:{amount:[-.95,4]},stretch:{amount:[-.9,9]},shear:{amount:[-5,5]},
  wave:{amount:[-1,1],waves:[.1,20]},noise:{amount:[-1,1],scale:[.02,4],seed:[0,9999,true]},spherify:{strength:[0,1]},
  ripple:{amount:[-1,1],waves:[.1,20]},melt:{amount:[0,1]},explode:{amount:[0,5],size:[.05,1],seed:[0,9999,true]},
  ring:{count:[2,64,true],radius:[0,20]},wireframe:{thickness:[.001,.2]}
};

function frame(p) {
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<p.length;i++) { min[i%3]=Math.min(min[i%3],p[i]); max[i%3]=Math.max(max[i%3],p[i]); }
  return {middle:min.map((v,k)=>(v+max[k])/2),size:min.map((v,k)=>max[k]-v),reach:Math.max(...min.map((v,k)=>max[k]-v))};
}

function hash(x,y,z,seed) {
  let h=Math.imul(x,374761393)^Math.imul(y,668265263)^Math.imul(z,1274126177)^Math.imul(seed,1442695041);
  h=Math.imul(h^h>>>13,1274126177);
  return ((h^h>>>16)>>>0)/2147483648-1;
}
export function noiseAt(x,y,z,seed) {
  const i=Math.floor(x),j=Math.floor(y),k=Math.floor(z),s=t=>t*t*(3-2*t),u=s(x-i),v=s(y-j),w=s(z-k);
  let sum=0;
  for(let c=0;c<8;c++) sum+=hash(i+(c&1),j+(c>>1&1),k+(c>>2),seed)*(c&1?u:1-u)*(c>>1&1?v:1-v)*(c>>2?w:1-w);
  return sum;
}

// Splits every edge longer than `limit`, so triangles stay even. Edges are judged by
// length alone, which makes both sides of a UV seam split the same way.
function refine(mesh,limit) {
  const p=Array.from(mesh.positions),uv=mesh.uv&&Array.from(mesh.uv);
  let indices=Array.from(mesh.indices);
  for(let round=0;round<12&&indices.length/3<30000;round++) {
    const middles=new Map(),next=[];
    const length=(a,b)=>Math.hypot(p[3*a]-p[3*b],p[3*a+1]-p[3*b+1],p[3*a+2]-p[3*b+2]);
    const split=(a,b)=>{
      const key=a<b?a+':'+b:b+':'+a;
      if(!middles.has(key)) {
        middles.set(key,p.length/3);
        for(let k=0;k<3;k++) p.push((p[3*a+k]+p[3*b+k])/2);
        if(uv) for(let k=0;k<2;k++) uv.push((uv[2*a+k]+uv[2*b+k])/2);
      }
      return middles.get(key);
    };
    for(let i=0;i<indices.length;i+=3) {
      let t=indices.slice(i,i+3),long=t.map((a,k)=>length(a,t[(k+1)%3])>limit);
      const count=long.filter(Boolean).length;
      if(!count) { next.push(...t); continue; }
      // Turn the triangle so that the first edge is long and, with two long edges, the last is not.
      while(!long[0]||(count===2&&long[2])) { t=[t[1],t[2],t[0]]; long=[long[1],long[2],long[0]]; }
      const [a,b,c]=t,ab=split(a,b);
      if(count===1) next.push(a,ab,c,ab,b,c);
      else {
        const bc=split(b,c);
        next.push(ab,b,bc);
        if(count===3) { const ca=split(c,a); next.push(a,ab,ca,ab,bc,ca,ca,bc,c); }
        else if(length(a,bc)<length(ab,c)) next.push(a,ab,bc,a,bc,c);
        else next.push(a,ab,c,ab,bc,c);
      }
    }
    if(!middles.size) break;
    indices=next;
  }
  return {positions:p,indices,...(uv?{uv}:{})};
}

// `tools` are the helpers advanced-modifiers.mjs already has.
export function deform(mesh,m,{adjacency,output,budget}) {
  const axis=Math.max(0,'xyz'.indexOf(m.axis)),n1=(axis+1)%3,n2=(axis+2)%3;
  if(m.type==='ring') {
    const {middle,size}=frame(mesh.positions),count=mesh.positions.length/3,p=[],indices=[],uv=mesh.uv&&[];
    const radius=m.radius*Math.max(size[n1],size[n2]);
    budget(count*m.count,mesh.indices.length*m.count/3);
    for(let k=0;k<m.count;k++) {
      const a=2*Math.PI*k/m.count,c=Math.cos(a),s=Math.sin(a);
      for(let i=0;i<mesh.positions.length;i+=3) {
        const q=[0,0,0],u=mesh.positions[i+n1]-middle[n1]+radius,v=mesh.positions[i+n2]-middle[n2];
        // The first copy stays where the mesh is.
        q[axis]=mesh.positions[i+axis]; q[n1]=middle[n1]-radius+u*c-v*s; q[n2]=middle[n2]+u*s+v*c;
        p.push(...q);
      }
      for(const id of mesh.indices) indices.push(id+k*count);
      if(uv) for(const x of mesh.uv) uv.push(x);
    }
    return output(p,indices,uv);
  }
  if(m.type==='subsurf') return smoothSubdivide(mesh,m,{adjacency,output,budget});
  if(m.type==='wireframe') return wireframe(mesh,m,{adjacency,output,budget});

  if(m.type==='explode') return explode(mesh,m,{output,budget});

  // A plain box has no points between its corners, so give it some to move.
  mesh=refine(mesh,frame(mesh.positions).reach/28);
  const {middle,size,reach}=frame(mesh.positions),p=Float32Array.from(mesh.positions),rad=Math.PI/180;
  let normals,ids;
  if(m.type==='noise') {
    const shared=adjacency(mesh),{points}=shared; ids=shared.ids; normals=points.map(()=>new Vector3());
    for(const f of shared.topology.faces) {
      const [a,b,c]=f.map(i=>points[ids[i]]),normal=b.clone().sub(a).cross(c.clone().sub(a));
      for(const i of f) normals[ids[i]].add(normal);
    }
    for(const v of normals) v.normalize();
  }
  for(let i=0;i<p.length;i+=3) {
    const d=[0,1,2].map(k=>mesh.positions[i+k]-middle[k]),along=size[axis]?d[axis]/size[axis]:0;
    if(m.type==='twist') {
      const a=m.angle*rad*along,c=Math.cos(a),s=Math.sin(a),u=d[n1],v=d[n2];
      d[n1]=u*c-v*s; d[n2]=u*s+v*c;
    } else if(m.type==='bend') {
      const total=m.angle*rad;
      if(Math.abs(total)>1e-4&&size[axis]) {
        const r=size[axis]/total,a=total*along,u=d[n1];
        d[axis]=(r-u)*Math.sin(a); d[n1]=r-(r-u)*Math.cos(a);
      }
    } else if(m.type==='taper') {
      const k=1+m.amount*(along+.5); d[n1]*=k; d[n2]*=k;
    } else if(m.type==='bulge') {
      const k=1+m.amount*(1-4*along*along); d[n1]*=k; d[n2]*=k;
    } else if(m.type==='stretch') { // keeps the volume
      const k=1+m.amount; d[axis]*=k; d[n1]/=Math.sqrt(k); d[n2]/=Math.sqrt(k);
    } else if(m.type==='shear') {
      d[n1]+=m.amount*d[axis];
    } else if(m.type==='ripple') { // rings run out from the middle
      d[axis]+=m.amount*reach*Math.cos(2*Math.PI*m.waves*Math.hypot(d[n1],d[n2])/reach);
    } else if(m.type==='melt') { // sinks onto its base and spreads there
      const up=along+.5,k=1+m.amount*1.5*(1-up)**3+.08*m.amount*noiseAt(4*d[0]/reach,4*d[1]/reach,4*d[2]/reach,7);
      d[n1]*=k; d[n2]*=k; d[axis]=size[axis]*(up*(1-.6*m.amount)-.5);
    } else if(m.type==='wave') {
      d[axis===1?0:1]+=m.amount*reach*Math.sin(2*Math.PI*m.waves*along);
    } else if(m.type==='spherify') {
      const l=Math.hypot(...d);
      if(l) for(let k=0;k<3;k++) d[k]+=(d[k]/l*reach/2-d[k])*m.strength;
    } else if(m.type==='noise') {
      const s=1/(m.scale*reach),q=d.map(x=>x*s),h=noiseAt(...q,m.seed)+.5*noiseAt(...q.map(x=>2*x),m.seed+1);
      const v=normals[ids[i/3]].toArray();
      for(let k=0;k<3;k++) d[k]+=v[k]*h*m.amount*reach;
    }
    for(let k=0;k<3;k++) p[i+k]=middle[k]+d[k];
  }
  return output(p,mesh.indices,mesh.uv);
}

// Every triangle becomes a small solid shard, so it still shows from behind.
function explode(mesh,m,{output,budget}) {
  mesh=refine(mesh,frame(mesh.positions).reach*m.size);
  const {middle,reach}=frame(mesh.positions),count=mesh.indices.length/3,p=[],indices=[],uv=mesh.uv&&[];
  budget(count*6,count*8);
  for(let f=0;f<count;f++) {
    const ids=mesh.indices.slice(3*f,3*f+3),[a,b,c]=Array.from(ids,i=>new Vector3().fromArray(mesh.positions,3*i));
    const normal=b.clone().sub(a).cross(c.clone().sub(a)); if(normal.lengthSq()<1e-24*reach**4) continue;
    normal.normalize();
    const center=a.clone().add(b).add(c).divideScalar(3),r=k=>hash(f,k,0,m.seed),base=p.length/3;
    const away=center.clone().sub(new Vector3(...middle)); if(away.lengthSq()<1e-12*reach**2) away.copy(normal);
    away.normalize().addScaledVector(normal,.5).add(new Vector3(r(1),r(2),r(3)).multiplyScalar(.35)).multiplyScalar(m.amount*reach*.5*(1+.5*r(4)));
    const axis=new Vector3(r(5),r(6),r(7)+1e-3).normalize(),turn=r(8)*Math.PI*Math.min(1,m.amount),deep=Math.min(.03*reach,.4*Math.sqrt(a.distanceTo(b)*a.distanceTo(c)));
    for(const back of [0,deep]) [a,b,c].forEach((q,k)=>{
      p.push(...q.clone().addScaledVector(normal,-back).sub(center).applyAxisAngle(axis,turn).add(center).add(away).toArray());
      if(uv) uv.push(mesh.uv[2*ids[k]],mesh.uv[2*ids[k]+1]);
    });
    indices.push(...[0,1,2, 5,4,3, 0,3,4,0,4,1, 1,4,5,1,5,2, 2,5,3,2,3,0].map(i=>i+base));
  }
  return output(p,indices,uv);
}

function wireframe(mesh,m,{adjacency,output,budget}) {
  const {points,ids,topology}=adjacency(mesh),{reach}=frame(mesh.positions),half=m.thickness*reach/2;
  const edges=new Map();
  for(const f of topology.faces) {
    const [a,b,c]=f.map(i=>points[ids[i]]),normal=b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    for(let j=0;j<3;j++) {
      const u=f[j],v=f[(j+1)%3],x=ids[u],y=ids[v],key=Math.min(x,y)+':'+Math.max(x,y),old=edges.get(key);
      if(old) old.normals.push(normal); else edges.set(key,{u,v,normals:[normal]});
    }
  }
  // Skip the diagonal that splits a flat face in two.
  const bars=[...edges.values()].filter(e=>e.normals.length!==2||e.normals[0].dot(e.normals[1])<.9999);
  if(!bars.length) throw Error('This mesh has no edges to turn into a frame.');
  budget(bars.length*8,bars.length*12);
  const p=[],indices=[],uv=mesh.uv&&[];
  for(const {u,v,normals} of bars) {
    const a=points[ids[u]],b=points[ids[v]],dir=b.clone().sub(a).normalize(),up=normals[0].clone();
    if(normals[1]) up.add(normals[1]);
    up.addScaledVector(dir,-up.dot(dir));
    if(up.lengthSq()<1e-6) up.set(Math.abs(dir.x)<.9?1:0,Math.abs(dir.x)<.9?0:1,0).addScaledVector(dir,-(Math.abs(dir.x)<.9?dir.x:dir.y));
    up.normalize();
    const side=up.clone().cross(dir),base=p.length/3;
    // Bars run a little past the corner so they overlap instead of leaving a notch.
    for(const [end,sign,from] of [[a,-1,u],[b,1,v]]) for(const [s,t] of [[-1,-1],[1,-1],[1,1],[-1,1]]) {
      p.push(...end.clone().addScaledVector(dir,sign*half).addScaledVector(side,s*half).addScaledVector(up,t*half).toArray());
      if(uv) uv.push(mesh.uv[2*from],mesh.uv[2*from+1]);
    }
    for(const [x,y,z,w] of [[3,2,1,0],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]]) indices.push(...[x,y,z,x,z,w].map(i=>i+base));
  }
  return output(p,indices,uv);
}
