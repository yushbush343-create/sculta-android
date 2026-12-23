// Original procedural plant kernels; no borrowed source or textures.
// Branch skeleton ideas: Runions et al. 2007, Modeling Trees with a Space Colonization Algorithm.
import {scatterPoints,realizeFoliage,ecosystemFoliage,buildFoliageInstances,realizeFoliageInstances} from './pg-scatter.mjs';
const TAU=Math.PI*2;
const trees=['oak','pine','willow','dead'],plants=['grass','fern','flower','shrub','cactus'];
const seasons=['spring','summer','autumn','winter'];
const add=(a,b)=>a.map((x,i)=>x+b[i]),sub=(a,b)=>a.map((x,i)=>x-b[i]),mul=(a,t)=>a.map(x=>x*t);
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=a=>mul(a,1/(Math.hypot(...a)||1));
const lerp=(a,b,t)=>add(a,mul(sub(b,a),t));
const rand=seed=>{let s=(seed>>>0)||0x1234567;return ()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296;};};
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
function number(x,f,min,max,int=false){x=x??f;if(!Number.isFinite(x)||x<min||x>max||(int&&!Number.isInteger(x)))throw RangeError('Foliage parameter out of bounds: '+x);return x;}
function choice(x,f,values){x=x??f;if(!values.includes(x))throw Error('Unsupported foliage option: '+x);return x;}
function canceled(signal){if(signal?.aborted)throw Error('Foliage generation aborted');}
function seedValue(seed){return number(seed,0,0,0xffffffff,true);}
function mesh(material,color){return {material,color,positions:[],indices:[],uv:[]};}
function addVertex(m,p,uv){const i=m.positions.length/3;m.positions.push(...p);m.uv.push(...uv);return i;}
function tri(m,a,b,c){m.indices.push(a,b,c);}
// Parallel-transport ring frames along continuous polyline branch. Caps only at endpoints,
// so trunk and secondary paths share actual indexed topology internally.
function tubePath(m,points,radii,sides,rng,bark=0){
 if(points.length<2)return;
 const start=m.positions.length/3,rough=Array.from({length:sides},()=>1+(rng()-.5)*bark);
 let u,previousNormal;
 const distance=[0];for(let i=1;i<points.length;i++)distance.push(distance.at(-1)+Math.hypot(...sub(points[i],points[i-1])));
 for(let k=0;k<points.length;k++){
   const a=points[Math.max(0,k-1)],b=points[Math.min(points.length-1,k+1)],n=unit(sub(b,a));
   if(!u)u=unit(cross(n,Math.abs(n[1])>.92?[1,0,0]:[0,1,0]));
   else{
     // Reproject onto new plane; for severe bend use a fresh stable frame.
     const projected=sub(u,mul(n,dot(n,u)));
     u=Math.hypot(...projected)>1e-5?unit(projected):unit(cross(n,Math.abs(n[1])>.92?[1,0,0]:[0,1,0]));
   }
   const v=cross(n,u);
   for(let j=0;j<sides;j++){
     const t=j*TAU/sides,r=radii[k]*rough[j],p=add(points[k],add(mul(u,r*Math.cos(t)),mul(v,r*Math.sin(t))));
     addVertex(m,p,[j/sides,distance[k]/Math.max(distance.at(-1),1e-8)]);
   }
 }
 const c0=addVertex(m,points[0],[.5,.5]),c1=addVertex(m,points.at(-1),[.5,.5]),last=start+(points.length-1)*sides;
 for(let j=0;j<sides;j++){
   const k=(j+1)%sides;tri(m,c0,start+k,start+j);tri(m,c1,last+j,last+k);
   for(let i=0;i<points.length-1;i++){
     const p=start+i*sides+j,q=start+i*sides+k,r=p+sides,t=q+sides;
     tri(m,p,q,r);tri(m,q,t,r);
   }
 }
}
function tube(m,a,b,r1,r2,sides,rng,bark=0){if(Math.hypot(...sub(b,a))>1e-6)tubePath(m,[a,b],[r1,r2],sides,rng,bark);}
function leaf(m,center,dir,len,width,thick){
 const n=unit(dir),u=unit(cross(n,Math.abs(n[1])>.9?[1,0,0]:[0,1,0])),v=cross(n,u);
 const a=addVertex(m,add(center,mul(n,-len*.5)),[.5,0]),b=addVertex(m,add(center,mul(n,len*.5)),[.5,1]);
 const ring=[addVertex(m,add(center,mul(u,width*.5)),[1,.5]),addVertex(m,add(center,mul(v,thick*.5)),[.5,.5]),addVertex(m,add(center,mul(u,-width*.5)),[0,.5]),addVertex(m,add(center,mul(v,-thick*.5)),[.5,.5])];
 for(let i=0;i<4;i++){tri(m,a,ring[(i+1)%4],ring[i]);tri(m,b,ring[i],ring[(i+1)%4]);}
}
function finish(parts,metadata){
 return {parts:parts.filter(p=>p.indices.length).map(p=>({...p,positions:new Float32Array(p.positions),indices:new Uint32Array(p.indices),uv:new Float32Array(p.uv)})),metadata};
}
function grammar(spec,rng,signal){
 const {height,radius,branches,depth,species}=spec,segments=[],tips=[],paths=[];
 function push(a,b,r0,r1,level){if(segments.length>=480)throw RangeError('Tree branch budget exceeded');segments.push({a,b,r0,r1,level});}
 const trunk=[];
 for(let i=0;i<=10;i++){const t=i/10,bend=species==='willow'?1.5:species==='dead'?1.1:.42;
   trunk.push([Math.sin(t*3.5)*radius*bend*t,height*t,Math.cos(t*4)*radius*bend*.7*t]);}
 const trunkR=trunk.map((_,i)=>Math.max(radius*.035,radius*(1-i/10)**.8)*(i===0?1.23:1));
 paths.push({points:trunk,radii:trunkR,level:0});
 for(let i=0;i<10;i++)push(trunk[i],trunk[i+1],trunkR[i],trunkR[i+1],0);

 function grow(a,d,len,r,level){
   canceled(signal);
   const adjusted=unit(add(d,[0,species==='willow'&&level>1?-.72:species==='pine'?0.04:.12,0]));
   const b=add(a,mul(adjusted,len*.56)),end=add(b,mul(unit(add(adjusted,[(rng()-.5)*.3,(rng()-.5)*.22,(rng()-.5)*.3])),len*.44));
   push(a,b,r,r*.67,level);push(b,end,r*.67,r*.3,level);paths.push({points:[a,b,end],radii:[r,r*.67,r*.3],level});
   if(level>=depth){tips.push(end);return;}
   const count=level===1?2:1;
   for(let i=0;i<count;i++){
     const az=rng()*TAU,base=i?lerp(b,end,.42):end,next=unit(add(adjusted,[Math.cos(az)*.75,species==='willow'?-.42:.28,Math.sin(az)*.75]));
     grow(base,next,len*(.42+rng()*.18),r*(.47+rng()*.09),level+1);
   }
 }
 for(let j=0;j<branches;j++){
   const bottom=species==='pine'?.16:species==='willow'?.33:.28,t=bottom+j/Math.max(1,branches-1)*(.93-bottom),idx=Math.min(9,Math.floor(t*10)),a=lerp(trunk[idx],trunk[idx+1],t*10-idx);
   const az=j*2.399963+(rng()-.5)*.3,d=unit([Math.cos(az),species==='pine'?.07:species==='willow'?.20:species==='dead'?.72:.35,Math.sin(az)]);
   const crown=species==='pine'?(1-t)*1.25+.08:Math.sin((t-.12)*Math.PI)*.82+.17;
   grow(a,d,height*crown*(species==='pine'?.35+rng()*.08:species==='willow'?.43+rng()*.09:.33+rng()*.10),radius*(.22+(1-t)*.24),1);
 }
 tips.push(trunk.at(-1));return {segments,tips,paths};
}
function colonize(spec,rng,signal){
 const {height,radius,species}=spec,nodes=[{p:[0,0,0],parent:-1,children:[],r:radius}],step=height*.09,segments=[],tips=[];
 const cloud=[];
 for(let i=0;i<85;i++){
   const y=.3+rng()*.7,az=rng()*TAU,wide=(species==='pine'?1-y*.7:Math.sin(y*Math.PI)*.62+.38)*height*.42*Math.sqrt(rng());
   cloud.push([Math.cos(az)*wide,height*y,Math.sin(az)*wide]);
 }
 for(let k=0;k<4;k++){const parent=nodes.length-1;nodes.push({p:[0,step*(k+1),0],parent,children:[],r:0});nodes[parent].children.push(nodes.length-1);}
 for(let iter=0;iter<48&&cloud.length&&nodes.length<250;iter++){
   canceled(signal);const accum=new Map();
   for(let j=cloud.length-1;j>=0;j--){
     let near=-1,dist=Infinity;
     for(let i=1;i<nodes.length;i++){const d=dot(sub(nodes[i].p,cloud[j]),sub(nodes[i].p,cloud[j]));if(d<dist){dist=d;near=i;}}
     if(dist<step*step*.8){cloud.splice(j,1);continue;}
     if(dist>step*step*36)continue;
     const d=unit(sub(cloud[j],nodes[near].p));accum.set(near,add(accum.get(near)??[0,.25,0],d));
   }
   if(!accum.size)break;
   let grown=0;
   for(const [i,d] of accum){if(nodes.length>=250)break;
     const p=add(nodes[i].p,mul(unit(d),step));
     if(nodes.some(n=>Math.hypot(...sub(n.p,p))<step*.45))continue;
     nodes.push({p,parent:i,children:[],r:0});nodes[i].children.push(nodes.length-1);grown++;
   }
   if(!grown)break;
 }
 // Pipe-model taper: parent cross-section supports all downstream tips.
 for(let i=nodes.length-1;i>=0;i--)nodes[i].r=nodes[i].children.length?Math.sqrt(nodes[i].children.reduce((n,j)=>n+nodes[j].r**2,0))+.14:1;
 const scale=radius/nodes[0].r;
 for(let i=1;i<nodes.length;i++){const b=nodes[i],a=nodes[b.parent];segments.push({a:a.p,b:b.p,r0:a.r*scale,r1:b.r*scale,level:b.r<2?2:b.r<4?1:0});if(!b.children.length)tips.push(b.p);}
 return {segments,tips};
}
export function generateTree(params={},seed=0,signal){
 canceled(signal);
 const spec={species:choice(params.species,'oak',trees),height:number(params.height,5,.5,50),radius:number(params.radius,.28,.01,3),
  branches:number(params.branches,10,2,18,true),depth:number(params.depth,3,1,4,true),season:choice(params.season,'summer',seasons),
  lod:number(params.lod,0,0,2,true),algorithm:choice(params.algorithm,'grammar',['grammar','colonization'])};
 const rng=rand(seedValue(seed)),{segments,tips,paths}=spec.algorithm==='colonization'?colonize(spec,rng,signal):grammar(spec,rng,signal);
 const bark=mesh('bark',spec.species==='pine'?[.32,.22,.13]:[.36,.26,.18]),roots=mesh('roots',[.29,.21,.14]);
 const leafColors={spring:[.45,.68,.16],summer:[.18,.44,.10],autumn:[.81,.36,.07],winter:[.25,.39,.18]};
 const leaves=mesh('leaves',leafColors[spec.season]),sides=[9,6,4][spec.lod];
 const retained=segments.filter(s=>spec.lod!==2||s.level<2);
 if(paths){for(const path of paths){if(spec.lod===2&&path.level>=2)continue;tubePath(bark,path.points,path.radii,sides,rng,.20);}}else for(const s of retained)tube(bark,s.a,s.b,s.r0,s.r1,sides,rng,.20);
 const visibleTips=spec.lod===2?retained.filter(s=>s.level===1).map(s=>s.b):tips;
 for(let i=0;i<(spec.lod===0?7:4);i++){
   const az=i*TAU/(spec.lod===0?7:4)+(rng()-.5)*.2,l=spec.radius*(2+rng()*3),end=[Math.cos(az)*l,-spec.radius*.18,Math.sin(az)*l];
   const mid=[end[0]*.5,spec.radius*.03,end[2]*.5];
   tubePath(roots,[[0,spec.radius*.25,0],mid,end],[spec.radius*.4,spec.radius*.17,spec.radius*.025],sides,rng,.16);
 }
 if(spec.species!=='dead'&&(spec.season!=='winter'||spec.species==='pine')){
   for(let i=0;i<visibleTips.length;i+=spec.lod===2?3:1){
     const tip=visibleTips[i],count=spec.lod===0?28:spec.lod===1?12:5;
     for(let j=0;j<count;j++){
       const az=rng()*TAU,elev=(rng()-.45)*1.5,d=unit([Math.cos(az),elev,Math.sin(az)]),
         l=spec.height*(.064+rng()*.058)*(spec.lod===2?1.1:1);
       const center=add(tip,mul(d,l*(rng()*.85-.28)));
       leaf(leaves,center,d,l,spec.species==='pine'?l*.30:spec.species==='willow'?l*.45:l*.8,l*.062);
     }
   }
   // Full-detail crowns fill along distal branches, not just isolated terminal
   // clusters. Preserve the authored twig and the lower-quality budget.
   if(spec.lod<=1)for(const s of segments){
     if(s.level<1)continue;
     const dir=unit(sub(s.b,s.a)),u=unit(cross(dir,Math.abs(dir[1])>.9?[1,0,0]:[0,1,0])),v=cross(dir,u);
     for(let j=0;j<(spec.lod===1?(s.level===1?2:4):(s.level===1?6:11));j++){
       const t=.40+.63*rng(),az=TAU*rng(),radial=add(mul(u,Math.cos(az)),mul(v,Math.sin(az))),
         len=spec.height*(.055+.045*rng()),leafDir=unit(add(mul(dir,.43),radial));
       const along=lerp(s.a,s.b,t),offset=mul(leafDir,len*(.36+rng()*.65)),center=add(along,offset);
       if(spec.species==='pine'){
         // Needle sprays: narrow lancets arranged radially on horizontal branches.
         leaf(leaves,center,leafDir,len*.85,len*.26,len*.05);
       }else if(spec.species==='willow'){
         leaf(leaves,center,unit(add(leafDir,[0,-.55,0])),len*1.12,len*.35,len*.055);
       }else leaf(leaves,center,leafDir,len,len*.78,len*.065);
     }
   }

 }
 return finish([bark,roots,leaves],{species:spec.species,algorithm:spec.algorithm,branches:segments.length,tips:tips.length,season:spec.season,lod:spec.lod});
}
export function generatePlant(params={},seed=0,signal){
 canceled(signal);const rng=rand(seedValue(seed)),species=choice(params.species,'grass',plants),h=number(params.height,.7,.03,5),spread=number(params.spread,.5,.01,4),
 n=number(params.leaves,9,3,32,true),season=choice(params.season,'summer',seasons),lod=number(params.lod,0,0,2,true);
 const stem=mesh('stems',[.19,.37,.08]),leaves=mesh('leaves',season==='autumn'?[.64,.43,.17]:season==='winter'?[.42,.39,.22]:[.31,.58,.13]),petals=mesh('flowers',[.74,.26,.54]),core=mesh('flower-centres',[.94,.66,.14]);
 if(species==='cactus'){
   const c=mesh('cactus',[.25,.48,.21]),r=spread*.22;
   tube(c,[0,0,0],[0,h,0],r,r*.78,[12,8,6][lod],rng,.13);
   for(let j=0;j<Math.min(5,n);j++){const a=j*2.399963,base=[0,h*(.28+j*.08),0],mid=add(base,[Math.cos(a)*spread*.8,h*.13,Math.sin(a)*spread*.8]),tip=add(mid,[0,h*(.22+rng()*.18),0]);
     tube(c,base,mid,r*.48,r*.42,[8,6,4][lod],rng);tube(c,mid,tip,r*.42,r*.33,[8,6,4][lod],rng);
   }
   return finish([c],{species,season,lod});
 }
 for(let j=0;j<n;j+=1+lod){
   const az=j*2.399963+(rng()-.5)*.25,d=[Math.cos(az),0,Math.sin(az)],size=h*(.65+rng()*.35),root=mul(d,spread*.08*rng());
   if(species==='grass'){
     const dir=unit(add([0,1,0],mul(d,.3+rng()*.55)));
     leaf(leaves,add(root,mul(dir,size*.48)),dir,size,spread*.075,size*.02);
   }else if(species==='fern'){
     const end=add(root,add(mul(d,spread*.9),[0,size*.72,0]));tube(stem,root,end,spread*.018,spread*.004,5,rng);
     for(let k=1;k<=6;k+=1+lod){const t=k/7,p=lerp(root,end,t),side=[-d[2],.16,d[0]];
       for(const sign of [-1,1]){const v=unit(add(mul(side,sign),mul(d,.24))),l=spread*.36*Math.sin(t*Math.PI)+spread*.05;leaf(leaves,add(p,mul(v,l*.4)),v,l,l*.42,l*.1);}
     }
   }else if(species==='flower'){
     const end=add(root,add(mul(d,spread*.35),[0,size,0]));tube(stem,root,end,spread*.025,spread*.014,6,rng);
     leaf(leaves,lerp(root,end,.4),unit(add(d,[0,.35,0])),spread*.45,spread*.21,spread*.045);
     if(season!=='winter'){
       for(let k=0;k<6;k++){const a=k*TAU/6,v=[Math.cos(a),.12,Math.sin(a)];leaf(petals,add(end,mul(v,spread*.11)),v,spread*.23,spread*.1,spread*.025);}
       leaf(core,end,[0,1,0],spread*.1,spread*.15,spread*.15);
     }
   }else{
     const end=add(root,add(mul(d,spread*.8),[0,size*.6,0]));tube(stem,root,end,spread*.035,spread*.009,6,rng);
     for(let k=0;k<4;k++){const v=unit(add(d,[(rng()-.5),.35+rng(),(rng()-.5)]));const p=add(lerp(root,end,.5+k*.15),mul(v,spread*.13));leaf(leaves,p,v,spread*.32,spread*.23,spread*.04);}
   }
 }
 return finish([stem,leaves,petals,core],{species,season,lod});
}
export const foliageNodes={
 tree:{inputs:{},outputs:{geometry:'geometry'},run:({params,seed,signal})=>({geometry:generateTree(params,seed,signal)})},
 plant:{inputs:{},outputs:{geometry:'geometry'},run:({params,seed,signal})=>({geometry:generatePlant(params,seed,signal)})},
 scatter:{inputs:{heightfield:'heightfield'},outputs:{points:'points'},run:({params,inputs,seed,signal})=>({points:scatterPoints(inputs.heightfield,params,seed,signal)})},
 foliageScatter:{inputs:{points:'points'},outputs:{geometry:'geometry'},run:({params,inputs,seed,signal})=>({geometry:realizeFoliage(inputs.points,params,seed,signal)})},
 ecosystemFoliage:{inputs:{heightfield:'heightfield'},outputs:{geometry:'geometry'},run:({params,inputs,seed,signal})=>({geometry:ecosystemFoliage(inputs.heightfield,params,seed,signal)})},
 foliageInstances:{inputs:{points:'points'},outputs:{instances:'instances'},run:({params,inputs,seed,signal})=>({instances:buildFoliageInstances(inputs.points,params,seed,signal)})},
 realizeFoliageInstances:{inputs:{instances:'instances'},outputs:{geometry:'geometry'},run:({params,inputs,signal})=>({geometry:realizeFoliageInstances(inputs.instances,params,signal)})}
};
