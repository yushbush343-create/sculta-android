import * as T from '../vendor/three/build/three.module.js';
import {autoVolumeNames} from './limb.mjs';

// Clothes are cut from the wearer's own skin, so they share its weights and follow every pose.
// Names cover the human rig (shoulder.L, or shoulderL once the editor has loaded it) and the monster rig (LeftUpperArm, LeftShin).
const cuts={
  shirt:{name:'Shirt',bones:/^(spine|chest)$|^shoulder[._]?[lr]$|upperarm$/i,bend:/^elbow/,ease:.0085},
  trousers:{name:'Trousers',bones:/^hips$|^(hip|knee)[._]?[lr]$|thigh$|shin$/i,bend:/^knee/,ease:.0055}
};
const mix=(a,b,t)=>a+(b-a)*t,clamp=x=>Math.min(1,Math.max(0,x));
const hash=(x,y,z,s)=>{const v=Math.sin(x*127.1+y*311.7+z*74.7+s*19.19)*43758.5453;return v-Math.floor(v);};
function noise(x,y,z,s){
  const [i,j,k]=[x,y,z].map(Math.floor),[u,v,w]=[x-i,y-j,z-k].map(t=>t*t*(3-2*t));
  let sum=0;
  for(let c=0;c<8;c++){const a=c&1,b=c>>1&1,d=c>>2;sum+=hash(i+a,j+b,k+d,s)*(a?u:1-u)*(b?v:1-v)*(d?w:1-w);}
  return sum;
}

export function garment(body,{type,damage,color,seed}){
  if(!Object.hasOwn(cuts,type)) throw Error('Choose a shirt or trousers.');
  if(!Number.isInteger(damage)||damage<0||damage>100) throw Error('Use a damage from 0 to 100.');
  if(!Number.isInteger(seed)||seed<1||seed>9999) throw Error('Use a seed from 1 to 9999.');
  if(!/^#[0-9a-f]{6}$/i.test(color)) throw Error('Use a #rrggbb cloth color.');
  if(!body?.isSkinnedMesh||!body.geometry.index) throw Error('Select a rigged character body first.');
  const {position,normal,skinIndex,skinWeight}=body.geometry.attributes,cut=cuts[type];
  const worn=body.skeleton.bones.map(b=>cut.bones.test(b.name));
  // Weld UV seams so the cloth has no slits, and measure how much of each vertex the garment's bones own.
  const verts=[],ids=new Map(),of=[],low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<position.count;i++){
    const p=[position.getX(i),position.getY(i),position.getZ(i)],n=[normal.getX(i),normal.getY(i),normal.getZ(i)],key=p.map(v=>v.toFixed(6)).join();
    p.forEach((v,k)=>{low[k]=Math.min(low[k],v);high[k]=Math.max(high[k],v);});
    if(ids.has(key)){of.push(ids.get(key));verts[of[i]].n.forEach((v,k,a)=>{a[k]=v+n[k];});continue;}
    const w=new Map();
    for(let k=0;k<4;k++){const v=skinWeight.getComponent(i,k),b=skinIndex.getComponent(i,k);if(v>0)w.set(b,(w.get(b)??0)+v);}
    ids.set(key,verts.length);of.push(verts.length);verts.push({p,n,w,from:new Map([[i,1]])});
  }
  const H=Math.max(...high.map((v,k)=>v-low[k])),own=v=>[...v.w].reduce((s,[b,x])=>s+(worn[b]?x:0),0);
  // Average two vertices of the skin.
  const between=(a,b,t)=>{
    const blend=key=>{
      const out=new Map();
      for(const [v,k] of [[a,1-t],[b,t]]) for(const [id,x] of v[key]) out.set(id,(out.get(id)??0)+x*k);
      return out;
    };
    return {p:a.p.map((v,i)=>mix(v,b.p[i],t)),n:a.n.map((v,i)=>mix(v,b.n[i],t)),w:blend('w'),from:blend('from')};
  };
  let faces=[];
  const ix=body.geometry.index;
  for(let i=0;i<ix.count;i+=3){
    const f=[0,1,2].map(k=>of[ix.getX(i+k)]);
    if(new Set(f).size===3&&f.some(v=>own(verts[v])>.2)) faces.push(f);
  }
  if(faces.length<40) throw Error('This mesh has no body for a '+type+'. Select the main skin of a rigged character.');
  // Finer faces give the tears a ragged edge instead of following the body's large triangles.
  while(faces.length<1400){
    const mids=new Map(),mid=(a,b)=>{const key=a<b?a+':'+b:b+':'+a;if(!mids.has(key)){mids.set(key,verts.length);verts.push(between(verts[Math.min(a,b)],verts[Math.max(a,b)],.5));}return mids.get(key);};
    faces=faces.flatMap(([a,b,c])=>{const d=mid(a,b),e=mid(b,c),f=mid(c,a);return [[a,d,f],[d,b,e],[f,e,c],[d,e,f]];});
  }
  // Positive inside the cloth. Tears start at the hems and spread inward as damage rises.
  const field=v=>{
    const edge=own(v)-.3;
    if(!damage) return edge||1e-6;
    const q=v.p.map(c=>c/H*11),n=noise(...q,seed)*.65+noise(...q.map(c=>c*2.7),seed+7)*.35;
    return Math.min(edge,n-.2-damage/100*(.27+.2*(1-clamp(edge/.55))))||1e-6;
  };
  const value=new Map(),at=i=>{if(!value.has(i))value.set(i,field(verts[i]));return value.get(i);};
  const crossings=new Map(),cross=(a,b)=>{
    const [i,j]=a<b?[a,b]:[b,a],key=i+':'+j;
    // Keep cuts off the corners so no sliver collapses.
    if(!crossings.has(key)){crossings.set(key,verts.length);verts.push(between(verts[i],verts[j],Math.min(.96,Math.max(.04,at(i)/(at(i)-at(j))))));}
    return crossings.get(key);
  };
  let kept=[];
  for(const f of faces){
    const inside=f.map(v=>at(v)>0),count=inside.filter(Boolean).length;
    if(count===3) kept.push(f);
    else if(count===1){const k=inside.indexOf(true),[a,b,c]=[0,1,2].map(i=>f[(k+i)%3]);kept.push([a,cross(a,b),cross(a,c)]);}
    else if(count===2){const k=inside.indexOf(false),[a,b,c]=[0,1,2].map(i=>f[(k+i)%3]),d=cross(a,b),e=cross(a,c);kept.push([d,b,c],[d,c,e]);}
  }
  kept=attached(kept);
  if(!kept.length) throw Error('Nothing is left of this '+type+'. Use less damage.');
  const mesh=build(kept,verts,{cut,H,color,seed,damage,body});
  mesh.userData.scultaGarment={type,damage,color,seed};
  return mesh;
}

// Drop scraps that hang on nothing.
function attached(faces){
  const edge=(a,b)=>a<b?a+':'+b:b+':'+a,parent=faces.map((_,i)=>i),find=i=>{while(parent[i]!==i)i=parent[i]=parent[parent[i]];return i;};
  const first=new Map();
  faces.forEach((f,i)=>f.forEach((a,k)=>{const key=edge(a,f[(k+1)%3]);if(first.has(key))parent[find(i)]=find(first.get(key));else first.set(key,i);}));
  const size=new Map();
  faces.forEach((_,i)=>size.set(find(i),(size.get(find(i))??0)+1));
  const biggest=Math.max(0,...size.values());
  return faces.filter((_,i)=>size.get(find(i))>=biggest*.06);
}

function build(faces,verts,{cut,H,color,seed,damage,body}){
  // Corners that share a vertex but no edge would pinch the solid, so each fan gets its own copy.
  const fans=new Map(),sheet=[],corner=faces.map(()=>[]);
  faces.forEach((f,i)=>f.forEach((v,k)=>{if(!fans.has(v))fans.set(v,[]);fans.get(v).push([i,k]);}));
  for(const [v,uses] of fans){
    const left=new Set(uses.map((_,i)=>i));
    while(left.size){
      const [start]=left,queue=[start],id=sheet.length;
      left.delete(start);sheet.push(verts[v]);
      for(const u of queue){
        const [i,k]=uses[u];
        corner[i][k]=id;
        const near=[faces[i][(k+1)%3],faces[i][(k+2)%3]];
        for(const o of [...left]) if(near.some(n=>faces[uses[o][0]].includes(n))){left.delete(o);queue.push(o);}
      }
    }
  }
  const n=sheet.length,out={position:[],color:[],skinIndex:[],skinWeight:[]},tri=[];
  const base=new T.Color(color).toArray(),sides=new Set(corner.flatMap(f=>[0,1,2].map(k=>f[k]+'>'+f[(k+1)%3])));
  const borders=corner.flatMap(f=>[0,1,2].map(k=>[f[k],f[(k+1)%3]])).filter(([a,b])=>!sides.has(b+'>'+a)),rim=new Set(borders.flat());
  for(const inner of [false,true]) sheet.forEach((v,i)=>{
    const l=Math.hypot(...v.n)||1,off=H*cut.ease*(inner?.45:1);
    out.position.push(...v.p.map((c,k)=>c+v.n[k]/l*off));
    const q=v.p.map(c=>c/H*24),weave=.78+.34*noise(...q,seed+3),dirt=rim.has(i)?1-.45*damage/100:1;
    out.color.push(...base.map(c=>Math.min(1,c*weave*dirt*(inner?.45:1))));
    const rows=[...v.w].filter(([,x])=>x>1e-4).sort((a,b)=>b[1]-a[1]).slice(0,4),sum=rows.reduce((s,[,x])=>s+x,0);
    while(rows.length<4) rows.push([0,0]);
    out.skinIndex.push(...rows.map(r=>r[0]));out.skinWeight.push(...rows.map(r=>r[1]/sum));
  });
  for(const [a,b,c] of corner) tri.push(a,b,c,n+a,n+c,n+b);
  for(const [a,b] of borders) tri.push(b,a,n+a,b,n+a,n+b);
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(out.position,3));
  g.setAttribute('color',new T.Float32BufferAttribute(out.color,3));
  g.setAttribute('skinIndex',new T.Uint16BufferAttribute(out.skinIndex,4));
  g.setAttribute('skinWeight',new T.Float32BufferAttribute(out.skinWeight,4));
  g.setIndex(tri);g.computeVertexNormals();
  // The skin swells and folds at a deep elbow or knee bend. The cloth moves by the same amount.
  const bends=(body.userData.scultaVolumes??[]).filter(c=>cut.bend.test(c.id)),names=bends.flatMap(autoVolumeNames);
  if(bends.length){
    g.morphTargetsRelative=true;
    g.morphAttributes.position=names.map(name=>{
      const skin=body.geometry.morphAttributes.position[body.morphTargetDictionary[name]],a=new T.Float32BufferAttribute(n*6,3);
      sheet.forEach((v,i)=>{
        const d=[0,1,2].map(k=>[...v.from].reduce((s,[j,x])=>s+skin.getComponent(j,k)*x,0));
        a.setXYZ(i,...d);a.setXYZ(n+i,...d);
      });
      a.name=name;
      return a;
    });
  }
  const material=new T.MeshStandardMaterial({vertexColors:true,roughness:.9});
  material.name=cut.name;
  const mesh=new T.SkinnedMesh(g,material);
  mesh.name=cut.name;
  mesh.bind(body.skeleton,body.bindMatrix.clone());
  if(bends.length){
    mesh.userData.scultaVolumes=structuredClone(bends);
    names.forEach((name,i)=>{mesh.morphTargetInfluences[i]=body.morphTargetInfluences[body.morphTargetDictionary[name]];});
  }
  return mesh;
}
