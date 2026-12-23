// Original deterministic procedural mesh kernels. Indexed Y-up triangles.
// Mesh parts are split at material boundaries; UV seams may duplicate vertices.
const MAX_VERTICES=200000, MAX_TRIANGLES=100000, MAX_PARTS=4096, EPS=1e-12;
const check=(ok,msg)=>{if(!ok)throw new Error(msg)};
export function number(v,min,max,label,integer=false){check(typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max&&(!integer||Number.isInteger(v)),label+' must be '+min+'–'+max);return v}
export function vector(v,label='Vector'){check(Array.isArray(v)&&v.length===3&&v.every(Number.isFinite),label+' must contain finite XYZ');return v}
const sub=(a,b)=>a.map((v,i)=>v-b[i]),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],norm=a=>Math.hypot(...a);
const normalized=a=>{const l=norm(a);return l?a.map(x=>x/l):[0,0,0]};
function budget(v,t,p=1){check(v<=MAX_VERTICES&&t<=MAX_TRIANGLES&&p<=MAX_PARTS,'Procedural geometry budget exceeded')}
const point=(p,i)=>Array.from(p.subarray(i*3,i*3+3));
const own=(m)=>({...m,positions:m.positions.slice(),indices:m.indices.slice(),...(m.uv?{uv:m.uv.slice()}:{}),...(m.normals?{normals:m.normals.slice()}:{}),...(m.color?{color:[...m.color]}:{}),...(m.colors?{colors:m.colors.slice()}:{})});
export function validateGeometry(g){
  check(g&&Array.isArray(g.parts),'Geometry parts required');
  let vertices=0,triangles=0;
  for(const p of g.parts){
    check(p.positions instanceof Float32Array && p.indices instanceof Uint32Array&&p.positions.length%3===0&&p.indices.length%3===0,'Indexed typed mesh required');
    const n=p.positions.length/3;
    vertices+=n;triangles+=p.indices.length/3;budget(vertices,triangles,g.parts.length);
    check(p.positions.every(Number.isFinite)&&p.indices.every(i=>i<n),'Invalid coordinates or index');
    for(const [key,size] of [['uv',2],['normals',3]])if(p[key]!==undefined)check(p[key] instanceof Float32Array&&p[key].length===n*size&&p[key].every(Number.isFinite),'Invalid '+key);
    if(p.colors!==undefined)check(p.colors instanceof Float32Array&&p.colors.length===p.positions.length&&p.colors.every(x=>Number.isFinite(x)&&x>=0&&x<=1),'Invalid vertex colors');
    if(p.color!==undefined)check(Array.isArray(p.color)&&p.color.length===3&&p.color.every(x=>Number.isFinite(x)&&x>=0&&x<=1),'Invalid color');
    if(p.material!==undefined)check(typeof p.material==='string'&&p.material.length<=100,'Invalid material');
    const seen=new Set();
    for(let i=0;i<p.indices.length;i+=3){
      const [a,b,c]=p.indices.subarray(i,i+3),key=[a,b,c].sort((a,b)=>a-b).join(':');
      check(a!==b&&b!==c&&c!==a&&!seen.has(key),'Duplicate or degenerate face');seen.add(key);
      check(norm(cross(sub(point(p.positions,b),point(p.positions,a)),sub(point(p.positions,c),point(p.positions,a))))>EPS,'Degenerate face');
    }
  }
  return g;
}
export function normalsFor(p,i){
 const out=new Float32Array(p.length);
 for(let k=0;k<i.length;k+=3){const a=i[k],b=i[k+1],c=i[k+2];const n=cross(sub(point(p,b),point(p,a)),sub(point(p,c),point(p,a)));for(const j of [a,b,c])for(let q=0;q<3;q++)out[j*3+q]+=n[q]}
 for(let k=0;k<out.length;k+=3){const n=normalized(Array.from(out.subarray(k,k+3)));out.set(n,k)}return out;
}
function mesh(positions,indices,uv){const p=new Float32Array(positions),i=new Uint32Array(indices);return {positions:p,indices:i,normals:normalsFor(p,i),...(uv?{uv:new Float32Array(uv)}:{})}}
function result(p,i,u){return validateGeometry({parts:[mesh(p,i,u)]})}
export function box({width=1,height=1,depth=1}={}){
 [width,height,depth].forEach(x=>number(x,.001,1e4,'Size'));
 const x=width/2,y=height/2,z=depth/2,p=[],i=[],u=[];
 // Each quad CCW seen from outside, giving six hard-edged UV islands.
 for(const f of [[[-x,-y,z],[x,-y,z],[x,y,z],[-x,y,z]],[[x,-y,-z],[-x,-y,-z],[-x,y,-z],[x,y,-z]],[[x,-y,z],[x,-y,-z],[x,y,-z],[x,y,z]],[[-x,-y,-z],[-x,-y,z],[-x,y,z],[-x,y,-z]],[[-x,y,z],[x,y,z],[x,y,-z],[-x,y,-z]],[[-x,-y,-z],[x,-y,-z],[x,-y,z],[-x,-y,z]]]){
 const b=p.length/3;p.push(...f.flat());u.push(0,0,1,0,1,1,0,1);i.push(b,b+1,b+2,b,b+2,b+3)}
 return result(p,i,u);
}
export function grid({width=1,depth=1,segmentsX=8,segmentsZ=8}={}){
 number(width,.001,1e4,'Width');number(depth,.001,1e4,'Depth');number(segmentsX,1,256,'X divisions',true);number(segmentsZ,1,256,'Z divisions',true);budget((segmentsX+1)*(segmentsZ+1),2*segmentsX*segmentsZ);
 const p=[],i=[],u=[],stride=segmentsX+1;
 for(let z=0;z<=segmentsZ;z++)for(let x=0;x<=segmentsX;x++){const a=x/segmentsX,b=z/segmentsZ;p.push((a-.5)*width,0,(b-.5)*depth);u.push(a,b);if(x<segmentsX&&z<segmentsZ){const j=z*stride+x;i.push(j,j+stride,j+1,j+1,j+stride,j+stride+1)}}
 return result(p,i,u)
}
// Axisymmetric radial profile ordered from bottom to top. Pole triangles omit
// repeated coincident vertices and cap normals use separate seam vertices.
export function revolve({profile=[[0,-.5],[.5,-.5],[.5,.5],[0,.5]],segments=24}={}){
 check(Array.isArray(profile)&&profile.length>=2&&profile.length<=256,'Profile needs 2–256 points');
 for(const q of profile){check(Array.isArray(q)&&q.length===2,'Profile needs radius/height pairs');number(q[0],0,1e4,'Radius');number(q[1],-1e4,1e4,'Height')}
 number(segments,3,256,'Radial divisions',true);check(profile.some(q=>q[0]>0),'Profile must have a positive radius');for(let k=1;k<profile.length;k++)check(profile[k][0]!==profile[k-1][0]||profile[k][1]!==profile[k-1][1],'Duplicate profile point');budget(profile.length*(segments+1),2*(profile.length-1)*segments);
 const p=[],u=[],i=[],stride=segments+1;
 for(let j=0;j<profile.length;j++){const [r,y]=profile[j];for(let k=0;k<=segments;k++){const a=2*Math.PI*k/segments;p.push(r*Math.cos(a),y,r*Math.sin(a));u.push(k/segments,j/(profile.length-1))}}
 for(let j=0;j+1<profile.length;j++)for(let k=0;k<segments;k++){const a=j*stride+k,b=a+1,c=a+stride,d=c+1;if(profile[j][0]>0)i.push(a,c,b);if(profile[j+1][0]>0)i.push(b,c,d)}
 const g=result(p,i,u),n=g.parts[0].normals;for(let j=0;j<profile.length;j++){const a=j*stride*3,b=(j*stride+segments)*3;const average=normalized([n[a]+n[b],n[a+1]+n[b+1],n[a+2]+n[b+2]]);n.set(average,a);n.set(average,b);if(profile[j][0]===0){const total=[0,0,0];for(let k=0;k<=segments;k++)for(let q=0;q<3;q++)total[q]+=n[(j*stride+k)*3+q];const pole=normalized(total);for(let k=0;k<=segments;k++)n.set(pole,(j*stride+k)*3)}}return g
}
export function sphere({radius=.5,segments=32,rings=16}={}){
 number(radius,.001,1e4,'Radius');number(rings,2,128,'Rings',true);const profile=Array.from({length:rings+1},(_,i)=>[i===0||i===rings?0:radius*Math.sin(Math.PI*i/rings),-radius*Math.cos(Math.PI*i/rings)]);const g=revolve({profile,segments});g.parts[0].normals=Float32Array.from(g.parts[0].positions,x=>x/radius);return g
}
export function cylinder({radius=.5,topRadius=radius,height=1,segments=24}={}){
 number(radius,.001,1e4,'Radius');number(topRadius,0,1e4,'Top radius');number(height,.001,1e4,'Height');const top=topRadius>0?[[topRadius,height/2],[0,height/2]]:[[0,height/2]];
 // Build lateral surface and caps separately for hard rim normals.
 const side=revolve({profile:[[radius,-height/2],[topRadius,height/2]],segments}),bottom=revolve({profile:[[0,-height/2],[radius,-height/2]],segments});
 return join(side,bottom,...(topRadius>0?[revolve({profile:top,segments})]:[]))
}
function rotate(v,r){let [x,y,z]=v;const [a,b,c]=r.map(x=>x*Math.PI/180),sa=Math.sin(a),ca=Math.cos(a),sb=Math.sin(b),cb=Math.cos(b),sc=Math.sin(c),cc=Math.cos(c);[y,z]=[y*ca-z*sa,y*sa+z*ca];[x,z]=[x*cb+z*sb,-x*sb+z*cb];[x,y]=[x*cc-y*sc,x*sc+y*cc];return [x,y,z]}
export function transform(g,{translation=[0,0,0],rotation=[0,0,0],scale=[1,1,1]}={}){
 validateGeometry(g);[translation,rotation,scale].forEach(v=>vector(v));check(scale.every(x=>Math.abs(x)>=.000001&&Math.abs(x)<=1e4),'Scale must be nonzero and bounded');
 const parts=g.parts.map(src=>{const m=own(src);for(let j=0;j<m.positions.length;j+=3){const v=rotate(Array.from(m.positions.subarray(j,j+3),(x,i)=>x*scale[i]),rotation);m.positions.set(v.map((x,k)=>x+translation[k]),j);if(m.normals)m.normals.set(normalized(rotate(Array.from(m.normals.subarray(j,j+3),(x,i)=>x/scale[i]),rotation)),j)}
 if(scale.reduce((a,b)=>a*b,1)<0)for(let j=0;j<m.indices.length;j+=3)[m.indices[j+1],m.indices[j+2]]=[m.indices[j+2],m.indices[j+1]];
 return m});
 return validateGeometry({...g,parts})
}
export function join(...gs){
 let v=0,t=0,c=0;
 for(const g of gs){validateGeometry(g);for(const m of g.parts){v+=m.positions.length/3;t+=m.indices.length/3;c++}budget(v,t,c)}
 return {parts:gs.flatMap(g=>g.parts.map(own))}
}
export function repeat(g,{count=2,offset=[1,0,0]}={}){
 number(count,1,256,'Count',true);vector(offset);validateGeometry(g);
 budget(g.parts.reduce((a,p)=>a+p.positions.length/3,0)*count,g.parts.reduce((a,p)=>a+p.indices.length/3,0)*count,g.parts.length*count);
 return join(...Array.from({length:count},(_,i)=>transform(g,{translation:offset.map(x=>x*i)})))
}
export function setMaterial(g,{material='Default',color=[.7,.7,.7]}={}){
 validateGeometry(g);return validateGeometry({...g,parts:g.parts.map(m=>({...own(m),material,color:[...color]}))})
}
export function subdivide(g,{levels=1}={}){
 number(levels,1,3,'Subdivision levels',true);validateGeometry(g);let out=g;
 for(let l=0;l<levels;l++){
 const cap=out.parts.reduce((a,m)=>a+m.indices.length/3*4,0);budget(out.parts.reduce((a,m)=>a+m.positions.length/3+m.indices.length,0),cap,out.parts.length);
 out={...out,parts:out.parts.map(m=>{
 const p=Array.from(m.positions),u=m.uv&&Array.from(m.uv),c=m.colors&&Array.from(m.colors),i=[],edges=new Map();
 const mid=(a,b)=>{const key=a<b?a+':'+b:b+':'+a;if(edges.has(key))return edges.get(key);const id=p.length/3;for(let k=0;k<3;k++)p.push((p[3*a+k]+p[3*b+k])/2);if(u)for(let k=0;k<2;k++)u.push((u[2*a+k]+u[2*b+k])/2);if(c)for(let k=0;k<3;k++)c.push((c[3*a+k]+c[3*b+k])/2);edges.set(key,id);return id};
 for(let j=0;j<m.indices.length;j+=3){const [a,b,c]=m.indices.subarray(j,j+3),x=mid(a,b),y=mid(b,c),z=mid(c,a);i.push(a,x,z,x,b,y,z,y,c,x,y,z)}
 return {...m,...mesh(p,i,u),...(c?{colors:new Float32Array(c)}:{})}
 })};validateGeometry(out)
 }return out
}
function hash(x,z,seed){let n=Math.imul(x,374761393)^Math.imul(z,668265263)^Math.imul(seed,69069);n=Math.imul(n^(n>>>13),1274126177);return ((n^(n>>>16))>>>0)/4294967296}
export function noise2(x,z,seed=0){
 check(Number.isFinite(x)&&Number.isFinite(z)&&Number.isFinite(seed),'Invalid noise input');const a=Math.floor(x),b=Math.floor(z),s=x-a,t=z-b,u=s*s*(3-2*s),v=t*t*(3-2*t),mix=(a,b,t)=>a+(b-a)*t;
 return mix(mix(hash(a,b,seed),hash(a+1,b,seed),u),mix(hash(a,b+1,seed),hash(a+1,b+1,seed),u),v)
}
export function displace(g,{amplitude=.1,frequency=2,seed=0}={}){
 number(amplitude,-100,100,'Amplitude');number(frequency,.001,1000,'Frequency');validateGeometry(g);
 return validateGeometry({...g,parts:g.parts.map(src=>{const m=own(src);for(let j=0;j<m.positions.length;j+=3)m.positions[j+1]+=amplitude*(noise2(m.positions[j]*frequency,m.positions[j+2]*frequency,seed)*2-1);m.normals=normalsFor(m.positions,m.indices);return m})})
}

import {extrudeSelectedFaces,insetSelectedFaces,bevelSelectedEdges,buildMeshTopology} from './mesh-edit-core.mjs';

function checkPart(g){validateGeometry(g);check(g.parts.length===1,'Select geometry with exactly one mesh part');return g.parts[0]}
function edited(g,fn,selection,distance){
 const m=checkPart(g);check(!m.colors,'Unsupported attribute: vertex color interpolation for this topology edit');const q=fn(m.positions,m.indices,selection,distance,m.uv);
 budget(q.positions.length/3,q.indices.length/3);
 return validateGeometry({parts:[{...m,positions:q.positions,indices:q.indices,uv:q.uv,normals:normalsFor(q.positions,q.indices)}]})
}
export function extrude(g,{faces=[0],distance=.2}={}){return edited(g,extrudeSelectedFaces,faces,distance)}
export function inset(g,{faces=[0],distance=.1}={}){return edited(g,insetSelectedFaces,faces,distance)}
// Simultaneous one-segment chamfer of all convex creases. Intersect the
// original face halfspaces with edge bisectors, then rebuild planar polygons.
// This explicitly supports small, closed convex polyhedra (including render
// seams), not arbitrary concave/partial bevel selections. Source face UVs
// retain their planar affine chart; newly generated chamfers use local UVs.
export function bevel(g,{edges=[0],width=.05,mode='selected'}={}){
 if(mode==='selected')return edited(g,bevelSelectedEdges,edges,width);
 check(mode==='allConvex','Unknown bevel mode');
 const m=checkPart(g);check(!m.colors,'Unsupported attribute: convex bevel vertex colors');number(width,1e-7,1e4,'Width');
 validateTopology(g,{closed:true});
 check(m.indices.length<=768,'Convex bevel supports at most 256 faces');
 const V=Array.from({length:m.positions.length/3},(_,k)=>point(m.positions,k)),dot=(a,b)=>a.reduce((v,x,k)=>v+x*b[k],0);
 const scale=Math.max(1,...V.map(norm)),tol=scale*4e-7;
 const planes=[],geoEdges=new Map(),canonical=v=>v.map(x=>Math.round(x/tol)).join(':');
 const sourceUV=(f,p)=>{
  if(!m.uv)return null;
  const a=V[f[0]],u=sub(V[f[1]],a),v=sub(V[f[2]],a),r=sub(p,a),uu=dot(u,u),uv=dot(u,v),vv=dot(v,v),den=uu*vv-uv*uv;
  const y=(dot(u,r)*vv-dot(v,r)*uv)/den,z=(dot(v,r)*uu-dot(u,r)*uv)/den;
  return [0,1].map(k=>m.uv[2*f[0]+k]+y*(m.uv[2*f[1]+k]-m.uv[2*f[0]+k])+z*(m.uv[2*f[2]+k]-m.uv[2*f[0]+k]));
 };
 for(let k=0;k<m.indices.length;k+=3){
  const f=Array.from(m.indices.subarray(k,k+3)),a=V[f[0]],n=normalized(cross(sub(V[f[1]],a),sub(V[f[2]],a))),d=dot(n,a);
  check(V.every(v=>dot(n,v)<=d+tol),'Convex bevel requires outward convex mesh');
  let id=planes.findIndex(q=>dot(n,q.n)>1-1e-9&&Math.abs(d-q.d)<tol*4);
  if(id<0){id=planes.length;planes.push({n,d,f});}
  else if(m.uv){const chart=planes[id].f;for(const index of f){const uv=sourceUV(chart,V[index]);check(Math.abs(uv[0]-m.uv[index*2])<=1e-4&&Math.abs(uv[1]-m.uv[index*2+1])<=1e-4,'Convex bevel requires consistent planar UV charts');}}
  for(let j=0;j<3;j++){const a=V[f[j]],b=V[f[(j+1)%3]],key=[canonical(a),canonical(b)].sort().join('|');if(!geoEdges.has(key))geoEdges.set(key,{a,b,faces:[]});geoEdges.get(key).faces.push(id);}
 }
 const faces=planes.length;check(faces>=4&&faces<=48,'Convex bevel face-plane budget exceeded');
 for(const {a,b,faces:fs} of geoEdges.values()){
  check(fs.length===2,'Convex bevel requires welded closed edges');
  if(fs[0]===fs[1])continue;
  const n1=planes[fs[0]].n,n2=planes[fs[1]].n,n=normalized(n1.map((x,k)=>x+n2[k])),factor=Math.sqrt(Math.max(0,(1-dot(n1,n2))/2));
  check(norm(n)>0&&factor>1e-7,'Invalid convex crease');
  check(width<norm(sub(a,b))*.499,'Bevel width too large for crease');
  const d=dot(n,a)-width*factor;
  if(!planes.some(q=>dot(n,q.n)>1-1e-9&&Math.abs(d-q.d)<tol*4))planes.push({n,d});
 }
 check(planes.length<=96,'Convex bevel plane budget exceeded');
 const vertices=[];
 for(let i=0;i<planes.length;i++)for(let j=i+1;j<planes.length;j++)for(let k=j+1;k<planes.length;k++){
  const a=planes[i],b=planes[j],c=planes[k],bc=cross(b.n,c.n),det=dot(a.n,bc);
  if(Math.abs(det)<1e-9)continue;
  const ca=cross(c.n,a.n),ab=cross(a.n,b.n),v=bc.map((x,h)=>(x*a.d+ca[h]*b.d+ab[h]*c.d)/det);
  if(!planes.every(q=>dot(q.n,v)<=q.d+tol))continue;
  const q=Array.from(Float32Array.from(v));if(!vertices.some(x=>norm(sub(x,q))<=tol*4))vertices.push(q);
 }
 check(vertices.length>=4,'Bevel width collapses solid');
 const p=[],idx=[],uv=m.uv?[]:null;
 for(const plane of planes){
  const {n,d,f}=plane,ring=vertices.filter(v=>Math.abs(dot(n,v)-d)<=tol*2);
  check(ring.length>=3,'Bevel width eliminates a source or chamfer face');
  const center=ring.reduce((a,b)=>a.map((v,k)=>v+b[k]/ring.length),[0,0,0]),u=normalized(cross(Math.abs(n[0])<.8?[1,0,0]:[0,1,0],n)),v=cross(n,u);
  ring.sort((a,b)=>Math.atan2(dot(sub(a,center),v),dot(sub(a,center),u))-Math.atan2(dot(sub(b,center),v),dot(sub(b,center),u)));
  // Fan from face center ensures even collinear boundary junctions are kept.
  const base=p.length/3;
  for(const q of [...ring,center]){p.push(...q);if(uv)uv.push(...(f?sourceUV(f,q):[dot(q,u),dot(q,v)]));}
  for(let k=0;k<ring.length;k++)idx.push(base+k,base+(k+1)%ring.length,base+ring.length);
 }
 const out=validateGeometry({parts:[{...m,...mesh(p,idx,uv)}]});
 validateTopology(out,{closed:true,tolerance:1e-7});return out;
}
export function deleteFaces(g,{faces=[0]}={}){
 const m=checkPart(g),n=m.indices.length/3;check(Array.isArray(faces)&&faces.every(i=>Number.isInteger(i)&&i>=0&&i<n),'Invalid face selection');const skip=new Set(faces),i=new Uint32Array(m.indices.filter((_,k)=>!skip.has(Math.floor(k/3))));
 if(!i.length)return {parts:[]};const p=own(m);p.indices=i;p.normals=normalsFor(p.positions,i);return validateGeometry({parts:[p]})
}
export function splitConnected(g){
 const m=checkPart(g),t=buildMeshTopology(m.positions,m.indices),remaining=new Set(t.faces.map((_,i)=>i)),parts=[];
 while(remaining.size){
 const component=new Set([remaining.values().next().value]);
 for(const f of component){remaining.delete(f);for(const edge of t.faceEdges[f])for(const q of t.edges[edge].faces)if(remaining.has(q))component.add(q)}
 const p=[],i=[],u=m.uv?[]:null,c=m.colors?[]:null,map=new Map();
 for(const f of component)for(const k of t.faces[f]){if(!map.has(k)){map.set(k,p.length/3);p.push(...point(m.positions,k));if(u)u.push(m.uv[k*2],m.uv[k*2+1]);if(c)c.push(...point(m.colors,k))}i.push(map.get(k))}
 parts.push({...m,...mesh(p,i,u),...(c?{colors:new Float32Array(c)}:{})})
 }return validateGeometry({parts})
}
export function loft({sections=[[[0,0,0],[1,0,0],[1,0,1],[0,0,1]],[[0,1,0],[1,1,0],[1,1,1],[0,1,1]]],caps=true}={}){
 check(Array.isArray(sections)&&sections.length>=2&&sections.length<=128,'Loft needs 2–128 sections');
 const n=sections[0]?.length;check(Number.isInteger(n)&&n>=3&&n<=128&&sections.every(s=>Array.isArray(s)&&s.length===n),'Loft sections need matching 3–128 vertices');
 for(const s of sections)for(const v of s)vector(v);
 budget(sections.length*(n+1)+(caps?2*n:0),2*n*(sections.length-1)+(caps?2*(n-2):0));
 const p=[],i=[],u=[],stride=n+1;
 for(let j=0;j<sections.length;j++)for(let k=0;k<=n;k++){p.push(...sections[j][k%n]);u.push(k/n,j/(sections.length-1))}
 for(let j=0;j+1<sections.length;j++)for(let k=0;k<n;k++){const a=j*stride+k,b=a+1,c=a+stride,d=c+1;i.push(a,c,b,b,c,d)}
 if(caps)for(const j of [0,sections.length-1]){
 // Project planar cap along the dominant Newell-normal component. Ear
 // clipping preserves concave boundaries; invalid crossings fail closed.
 const s=sections[j],normal=[0,0,0];
 for(let k=0;k<n;k++){const v=s[k],w=s[(k+1)%n];normal[0]+=(v[1]-w[1])*(v[2]+w[2]);normal[1]+=(v[2]-w[2])*(v[0]+w[0]);normal[2]+=(v[0]-w[0])*(v[1]+w[1]);}
 check(norm(normal)>EPS,'Degenerate or crossed cap polygon');
 const nn=normalized(normal),dot=(a,b)=>a.reduce((v,x,k)=>v+x*b[k],0);
 check(s.every(q=>Math.abs(dot(sub(q,s[0]),nn))<1e-5),'Nonplanar cap');
 const axis=nn.map(Math.abs).indexOf(Math.max(...nn.map(Math.abs))),q=s.map(v=>v.filter((_,k)=>k!==axis));
 const turn=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
 const area=q.reduce((A,v,k)=>A+v[0]*q[(k+1)%n][1]-v[1]*q[(k+1)%n][0],0);
 check(Math.abs(area)>EPS,'Degenerate cap polygon');const sign=Math.sign(area);
 const between=(a,b,c)=>Math.abs(turn(a,b,c))<=EPS&&c[0]>=Math.min(a[0],b[0])-EPS&&c[0]<=Math.max(a[0],b[0])+EPS&&c[1]>=Math.min(a[1],b[1])-EPS&&c[1]<=Math.max(a[1],b[1])+EPS;
 for(let a=0;a<n;a++)for(let b=a+2;b<n;b++){if(a===0&&b===n-1)continue;const x=q[a],y=q[(a+1)%n],z=q[b],w=q[(b+1)%n];check(!(turn(x,y,z)*turn(x,y,w)<0&&turn(z,w,x)*turn(z,w,y)<0)&&!between(x,y,z)&&!between(x,y,w)&&!between(z,w,x)&&!between(z,w,y),'Crossed cap polygon');}
 const start=p.length/3;for(let k=0;k<n;k++){p.push(...s[k]);u.push(...q[k]);}
 const ring=Array.from({length:n},(_,k)=>k);let guard=n*n;
 while(ring.length>3&&guard--){let found=false;
  for(let k=0;k<ring.length;k++){const a=ring[(k+ring.length-1)%ring.length],b=ring[k],c=ring[(k+1)%ring.length];
   if(sign*turn(q[a],q[b],q[c])<=EPS)continue;
   if(ring.some(v=>v!==a&&v!==b&&v!==c&&sign*turn(q[a],q[b],q[v])>=-EPS&&sign*turn(q[b],q[c],q[v])>=-EPS&&sign*turn(q[c],q[a],q[v])>=-EPS))continue;
   i.push(start+a,...(j?[start+c,start+b]:[start+b,start+c]));ring.splice(k,1);found=true;break;
  }check(found,'Cap polygon cannot be triangulated');
 }
 check(ring.length===3,'Invalid cap polygon');i.push(start+ring[0],...(j?[start+ring[2],start+ring[1]]:[start+ring[1],start+ring[2]]));
 }
 return result(p,i,u);
}
export function sweep({path=[[0,0,0],[0,1,0],[1,2,0]],radius=.1,segments=12,caps=true}={}){
 check(Array.isArray(path)&&path.length>=2&&path.length<=128,'Path needs 2–128 points');path.forEach(v=>vector(v));number(radius,.001,100,'Radius');number(segments,3,128,'Sweep segments',true);
 let prev;
 const sections=path.map((p,j)=>{
 const tangent=normalized(sub(path[Math.min(path.length-1,j+1)],path[Math.max(0,j-1)]));check(norm(tangent)>.99,'Repeated path point');if(j>0)check(norm(sub(p,path[j-1]))>EPS,'Repeated path point');
 const d=prev?prev.reduce((s,x,k)=>s+x*tangent[k],0):0;let u=prev?normalized(sub(prev,tangent.map(x=>x*d))):[0,0,0];
 if(norm(u)<.5){const a=Math.abs(tangent[0])<.8?[1,0,0]:[0,0,1];u=normalized(cross(tangent,a))}
 prev=u;const v=cross(u,tangent);return Array.from({length:segments},(_,k)=>{const a=2*Math.PI*k/segments;return p.map((x,h)=>x+radius*(u[h]*Math.cos(a)+v[h]*Math.sin(a)))});
 });return loft({sections,caps})
}
let manifoldPromise;
export async function booleanMesh(a,b,{operation='add'}={}){
 validateGeometry(a);validateGeometry(b);check(['add','subtract','intersect'].includes(operation),'Invalid Boolean');check(a.parts.length&&b.parts.length,'Boolean input empty');
 // Manifold is already bundled (Apache-2.0). Assign distinct original IDs
 // to input material parts, so CSG retains cutter/source face provenance.
 const m=[...a.parts,...b.parts];
 check(m.every(p=>!!p.colors===!!m[0].colors),'Boolean inputs require matching vertex color channels');
 check(m.every(p=>!!p.uv===!!m[0].uv),'Boolean inputs require matching UV channels');
 const api=await (manifoldPromise??=(import('../vendor/modifiers/manifold.js').then(async ({default:init})=>{const v=await init();v.setup();return v})));
 const owned=[],original=api.Manifold.reserveIDs(m.length),materials=new Map();
 try{
 function solid(g,offset){const v=g.parts.reduce((a,p)=>a+p.positions.length/3,0),t=g.parts.reduce((a,p)=>a+p.indices.length/3,0);check(v<=30000&&t<=30000,'Boolean supports up to 30,000 triangles/vertices per input');
 const stride=3+(m[0].uv?2:0)+(m[0].colors?3:0),props=new Float32Array(v*stride),index=new Uint32Array(t*3),runs=[],ids=[];let base=0,i=0;
 for(let j=0;j<g.parts.length;j++){const p=g.parts[j],n=p.positions.length/3;
 if(p.indices.length){runs.push(i);const id=original+offset+j;ids.push(id);materials.set(id,{...(p.material===undefined?{}:{material:p.material}),...(p.color===undefined?{}:{color:[...p.color]})});}
 for(let k=0;k<n;k++){props.set(p.positions.subarray(3*k,3*k+3),(base+k)*stride);if(p.uv)props.set(p.uv.subarray(2*k,2*k+2),(base+k)*stride+3);if(p.colors)props.set(p.colors.subarray(3*k,3*k+3),(base+k)*stride+3+(p.uv?2:0))}for(const k of p.indices)index[i++]=base+k;base+=n}
 check(ids.length,'Boolean operand has no faces');runs.push(i);
 const input=new api.Mesh({numProp:stride,vertProperties:props,triVerts:index,runIndex:Uint32Array.from(runs),runOriginalID:Uint32Array.from(ids)});const s=new api.Manifold(input.merge());owned.push(s);check(s.status()==='NoError','Boolean requires closed consistently oriented solids: '+s.status());return s
 }
 const left=solid(a,0),right=solid(b,a.parts.length),out=left[operation](right);owned.push(out);check(out.status()==='NoError','Boolean failed: '+out.status());if(!out.numTri())return {parts:[]};
 const q=out.getMesh(),p=[],u=m[0].uv?[]:null,colors=m[0].colors?[]:null;budget(q.vertProperties.length/q.numProp,out.numTri());
 for(let k=0;k<q.vertProperties.length;k+=q.numProp){p.push(...q.vertProperties.subarray(k,k+3));if(u)u.push(q.vertProperties[k+3],q.vertProperties[k+4]);if(colors)colors.push(...q.vertProperties.subarray(k+3+(u?2:0),k+6+(u?2:0)))}
 const source={...mesh(p,q.triVerts,u),...(colors?{colors:Float32Array.from(colors,x=>Math.max(0,Math.min(1,x)))}:{})},groups=new Map();
 check(q.runIndex.length===q.runOriginalID.length+1&&q.runIndex[0]===0&&q.runIndex.at(-1)===q.triVerts.length,'Invalid Boolean face provenance');
 for(let r=0;r<q.runOriginalID.length;r++){
 const meta=materials.get(q.runOriginalID[r]),lo=q.runIndex[r],hi=q.runIndex[r+1];check(meta&&hi>=lo&&lo%3===0&&hi%3===0,'Missing Boolean face provenance');
 if(lo===hi)continue;
 const key=JSON.stringify(meta);if(!groups.has(key))groups.set(key,{meta,faces:[]});const group=groups.get(key);
 for(let j=lo;j<hi;j+=3)group.faces.push(j/3);
 }
 const parts=Array.from(groups.values(),({meta,faces})=>({...retainFaces(source,faces),...meta}));
 return validateGeometry({parts});
 }finally{for(const s of owned)s.delete()}
}
export function distributePoints(g,{count=10,seed=0}={}){
 validateGeometry(g);number(count,0,4096,'Point count',true);number(seed,0,2147483647,'Seed',true);
 const triangles=[];let total=0;for(const p of g.parts)for(let k=0;k<p.indices.length;k+=3){const [a,b,c]=Array.from(p.indices.subarray(k,k+3),i=>point(p.positions,i));const area=norm(cross(sub(b,a),sub(c,a)))/2;total+=area;triangles.push({a,b,c,total})}
 check(total>0||!count,'No surface area to distribute points');
 let state=seed>>>0;const random=()=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return state/4294967296},out=new Float32Array(count*3);
 for(let k=0;k<count;k++){const x=random()*total;let lo=0,hi=triangles.length-1;while(lo<hi){const mid=(lo+hi)>>1;if(triangles[mid].total<x)lo=mid+1;else hi=mid}const {a,b,c}=triangles[lo],s=Math.sqrt(random()),t=random();out.set(a.map((v,i)=>(1-s)*v+s*(1-t)*b[i]+s*t*c[i]),3*k)}
 return out
}
export function instancePoints(g,points){
 check(points instanceof Float32Array&&points.length%3===0&&points.every(Number.isFinite),'Invalid XYZ point buffer');validateGeometry(g);
 const count=points.length/3;budget(g.parts.reduce((a,p)=>a+p.positions.length/3,0)*count,g.parts.reduce((a,p)=>a+p.indices.length/3,0)*count,g.parts.length*count);
 return join(...Array.from({length:count},(_,i)=>transform(g,{translation:point(points,i)})))
}

export function fieldDisplace(g,field,{amplitude=1,axis=1}={}){
 validateGeometry(g);number(amplitude,-100,100,'Amplitude');number(axis,0,2,'Axis',true);check(field?.type==='scalar'&&typeof field.sample==='function','Scalar field required');
 return validateGeometry({...g,parts:g.parts.map(src=>{const m=own(src);for(let j=0;j<m.positions.length;j+=3){const value=field.sample({position:point(m.positions,j/3),index:j/3});check(Number.isFinite(value),'Nonfinite field sample');m.positions[j+axis]+=amplitude*value}m.normals=normalsFor(m.positions,m.indices);return m})})
}
export function compactInstances(g,points){
 validateGeometry(g);check(points instanceof Float32Array&&points.length%3===0&&points.length<=12288&&points.every(Number.isFinite),'Invalid XYZ instance points');
 return {source:{parts:g.parts.map(own)},points:points.slice()};
}
export function realizeInstances(i){check(i&&i.source&&i.points,'Invalid instance collection');return instancePoints(i.source,i.points)}

// Geometry topology is independent of render seams. Coincident vertex
// coordinates are mapped to one geometric vertex for oriented-edge/fan tests.
// The render buffers are neither welded nor changed by this diagnostic.
export function validateTopology(g,{closed=false,tolerance=1e-7}={}){
 validateGeometry(g);number(tolerance,1e-9,.01,'Topology tolerance');const ids=new Map(),faces=[],edgeMap=new Map(),incidence=new Map();
 const canonical=v=>{const key=v.map(x=>Math.round(x/tolerance)).join(':');if(!ids.has(key))ids.set(key,ids.size);return ids.get(key)};
 const faceKeys=new Set();
 for(const p of g.parts){const map=Array.from({length:p.positions.length/3},(_,i)=>canonical(point(p.positions,i)));
 for(let i=0;i<p.indices.length;i+=3){const f=Array.from(p.indices.subarray(i,i+3),k=>map[k]),id=faces.length;check(new Set(f).size===3,'Degenerate welded face');const key=f.slice().sort((a,b)=>a-b).join(':');check(!faceKeys.has(key),'Duplicate welded face');faceKeys.add(key);faces.push(f);
 for(let k=0;k<3;k++){const a=f[k],b=f[(k+1)%3],min=Math.min(a,b),max=Math.max(a,b),edge=min+':'+max;const e=edgeMap.get(edge)??{vertices:[min,max],uses:[]};e.uses.push({face:id,direction:a===min?1:-1});edgeMap.set(edge,e);check(e.uses.length<=2,'Non-manifold edge');const list=incidence.get(a)??[];list.push(id);incidence.set(a,list)}
 }}
 let boundaryEdges=0;const fanLinks=new Map();
 for(const e of edgeMap.values()){
 if(e.uses.length===1){boundaryEdges++;continue}
 check(e.uses[0].direction!==e.uses[1].direction,'Inconsistent face winding');for(const v of e.vertices){const l=fanLinks.get(v)??[];l.push([e.uses[0].face,e.uses[1].face]);fanLinks.set(v,l)}
 }
 if(closed)check(boundaryEdges===0,'Boundary edge on required closed mesh');
 for(const [v,incident] of incidence){
 if(incident.length<=1)continue;const adjacency=new Map(incident.map(f=>[f,[]]));
 for(const [a,b] of fanLinks.get(v)??[]){adjacency.get(a).push(b);adjacency.get(b).push(a)}
 const seen=new Set([incident[0]]);for(const f of seen)for(const other of adjacency.get(f))seen.add(other);
 check(seen.size===incident.length,'Disconnected vertex fan');
 }
 return {vertices:ids.size,faces:faces.length,edges:edgeMap.size,boundaryEdges}
}
function retainFaces(m,faceIds){
 const p=[],u=m.uv?[]:null,c=m.colors?[]:null,i=[],map=new Map();
 for(const face of faceIds)for(const k of m.indices.subarray(face*3,face*3+3)){
 if(!map.has(k)){map.set(k,p.length/3);p.push(...point(m.positions,k));if(u)u.push(...m.uv.subarray(k*2,k*2+2));if(c)c.push(...point(m.colors,k))}
 i.push(map.get(k));
 }
 return {...m,...mesh(p,i,u),...(c?{colors:new Float32Array(c)}:{})}
}
export function cleanupGeometry(g){
 check(g&&Array.isArray(g.parts)&&g.parts.length<=MAX_PARTS,'Geometry parts required');let nv=0,nt=0;const out=[];
 for(const m of g.parts){
 check(m.positions instanceof Float32Array&&m.positions.length%3===0&&m.positions.every(Number.isFinite)&&m.indices instanceof Uint32Array&&m.indices.length%3===0&&m.indices.every(i=>i<m.positions.length/3),'Malformed mesh coordinates/indices');
 const v=m.positions.length/3;nv+=v;nt+=m.indices.length/3;budget(nv,nt,g.parts.length);
 for(const [name,size] of [['uv',2],['colors',3]])if(m[name])check(m[name] instanceof Float32Array&&m[name].length===v*size&&m[name].every(Number.isFinite),'Malformed '+name+' attribute');
 // Merge only exact duplicate vertices with identical UV/color values.
 const map=new Map(),remap=new Uint32Array(v);for(let k=0;k<v;k++){const key=point(m.positions,k).concat(m.uv?Array.from(m.uv.subarray(k*2,k*2+2)):[],m.colors?point(m.colors,k):[]).join(':');if(!map.has(key))map.set(key,k);remap[k]=map.get(key)}
 const index=Uint32Array.from(m.indices,k=>remap[k]),faces=[],seen=new Set();for(let j=0;j<index.length;j+=3){const f=Array.from(index.subarray(j,j+3)),key=f.slice().sort((a,b)=>a-b).join(':');if(new Set(f).size!==3||seen.has(key)||norm(cross(sub(point(m.positions,f[1]),point(m.positions,f[0])),sub(point(m.positions,f[2]),point(m.positions,f[0]))))<=EPS)continue;seen.add(key);faces.push(j/3)}
 if(faces.length)out.push(retainFaces({...m,indices:index},faces))
 }
 return validateGeometry({parts:out});
}
export function selectFaces(g,field,{invert=false}={}){
 validateGeometry(g);check(field?.type==='boolean'&&typeof field.sample==='function','Boolean face field required');const parts=[];
 for(const m of g.parts){const selected=[];for(let j=0;j<m.indices.length;j+=3){const [a,b,c]=Array.from(m.indices.subarray(j,j+3),i=>point(m.positions,i)),position=a.map((x,k)=>(x+b[k]+c[k])/3),normal=normalized(cross(sub(b,a),sub(c,a))),value=field.sample({position,normal,index:j/3,domain:'face'});check(typeof value==='boolean','Invalid selection field sample');if(value!==invert)selected.push(j/3)}
 if(selected.length)parts.push(retainFaces(m,selected))
 }return validateGeometry({...g,parts})
}
export function paintField(g,field,{minimum=0,maximum=1,colorA=[0,0,0],colorB=[1,1,1]}={}){
 validateGeometry(g);check(field?.type==='scalar'&&typeof field.sample==='function','Scalar color field required');check(Number.isFinite(minimum)&&Number.isFinite(maximum)&&maximum>minimum,'Invalid field range');[colorA,colorB].forEach(c=>check(vector(c).every(x=>x>=0&&x<=1),'Invalid color'));
 return validateGeometry({...g,parts:g.parts.map(src=>{const m=own(src),colors=new Float32Array(m.positions.length);for(let j=0;j<colors.length;j+=3){const value=field.sample({position:point(m.positions,j/3),normal:m.normals?point(m.normals,j/3):undefined,index:j/3,domain:'point'});check(Number.isFinite(value),'Nonfinite paint field sample');const t=Math.max(0,Math.min(1,(value-minimum)/(maximum-minimum)));colors.set(colorA.map((x,k)=>x+t*(colorB[k]-x)),j)}return {...m,colors}})})
}
export function iterateGeometry(g,{count=4,offset=[1,0,0],rotation=[0,20,0],scale=[.85,.85,.85]}={}){
 number(count,1,128,'Count',true);[offset,rotation,scale].forEach(v=>vector(v));validateGeometry(g);budget(g.parts.reduce((a,p)=>a+p.positions.length/3,0)*count,g.parts.reduce((a,p)=>a+p.indices.length/3,0)*count,g.parts.length*count);
 let step=g;const result=[g];for(let k=1;k<count;k++){step=transform(step,{translation:offset,rotation,scale});result.push(step)}return join(...result)
}
