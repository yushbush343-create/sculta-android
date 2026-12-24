// Seeded spatial candidate rejection; independent world-coordinate jitter with halo arbitration.
import {generateTree,generatePlant} from './pg-foliage.mjs';
const species=['oak','pine','willow','dead','grass','fern','flower','shrub','cactus'];
const trees=species.slice(0,4);
function num(x,f,min,max,int=false){x=x??f;if(!Number.isFinite(x)||x<min||x>max||(int&&!Number.isInteger(x)))throw RangeError('Scatter parameter out of bounds: '+x);return x;}
function check(signal){if(signal?.aborted)throw Error('Scatter generation aborted');}
function hash(x,z,s,tag=0){let h=Math.imul(x,374761393)^Math.imul(z,668265263)^Math.imul(s,69069)^Math.imul(tag,2246822519);h=Math.imul(h^(h>>>13),1274126177);return ((h^(h>>>16))>>>0)/4294967296;}
function field(f){
 if(!f||!Number.isInteger(f.width)||!Number.isInteger(f.height)||f.width<2||f.height<2||f.width*f.height>1048576||!Array.isArray(f.origin)||f.origin.length!==2||!f.origin.every(Number.isFinite)||
    !Number.isFinite(f.spacing)||f.spacing<=0||!f.heights||f.heights.length!==f.width*f.height)throw Error('Invalid heightfield');
 for(const y of f.heights)if(!Number.isFinite(y))throw Error('Nonfinite terrain height');
 return f;
}
function sampled(f,x,z,data=f.heights){
 const gx=(x-f.origin[0])/f.spacing,gz=(z-f.origin[1])/f.spacing;
 if(gx<0||gz<0||gx>f.width-1||gz>f.height-1)return null;
 if(!data||data.length!==f.width*f.height)throw Error('Invalid scatter field');
 const i=Math.min(Math.floor(gx),f.width-2),j=Math.min(Math.floor(gz),f.height-2),u=gx-i,v=gz-j,idx=j*f.width+i;
 return (data[idx]*(1-u)+data[idx+1]*u)*(1-v)+(data[idx+f.width]*(1-u)+data[idx+f.width+1]*u)*v;
}
function slope(f,x,z){
 const [x0,z0]=f.origin,x1=x0+(f.width-1)*f.spacing,z1=z0+(f.height-1)*f.spacing,step=f.spacing*.25;
 const a=Math.max(x0,x-step),b=Math.min(x1,x+step),c=Math.max(z0,z-step),d=Math.min(z1,z+step);
 return Math.atan(Math.hypot((sampled(f,b,z)-sampled(f,a,z))/(b-a),(sampled(f,x,d)-sampled(f,x,c))/(d-c)))*180/Math.PI;
}
function pathDistance(x,z,a,b){const dx=b[0]-a[0],dz=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz||1)));return Math.hypot(x-a[0]-t*dx,z-a[1]-t*dz);}
function exclusions(value){
 if(value==null)return [];
 if(!Array.isArray(value)||value.length>64)throw Error('Up to 64 exclusion zones');
 return value.map(e=>{
   if(e.kind==='circle')return {kind:e.kind,x:num(e.x,0,-1e5,1e5),z:num(e.z,0,-1e5,1e5),radius:num(e.radius,1,0,10000)};
   if(e.kind==='rect'){const b=e.bounds;if(!Array.isArray(b)||b.length!==4||!b.every(Number.isFinite)||b[2]<=b[0]||b[3]<=b[1])throw Error('Invalid rectangle');return {kind:e.kind,bounds:b};}
   if(e.kind==='path'){
     if(!Array.isArray(e.points)||e.points.length<2||e.points.length>256||e.points.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)))throw Error('Invalid exclusion path');
     return {kind:e.kind,points:e.points,width:num(e.width,1,0,1000)};
   }
   throw Error('Unknown exclusion kind');
 });
}
function excluded(x,z,zones){return zones.some(e=>e.kind==='circle'?Math.hypot(x-e.x,z-e.z)<e.radius:e.kind==='rect'?x>=e.bounds[0]&&z>=e.bounds[1]&&x<=e.bounds[2]&&z<=e.bounds[3]:e.points.slice(1).some((p,i)=>pathDistance(x,z,e.points[i],p)<e.width/2));}
function weightsFor(p){
 const obj=p.weights??{[p.species??'oak']:1};
 if(!obj||typeof obj!=='object'||Array.isArray(obj))throw Error('Invalid species weights');
 const w=Object.entries(obj).map(([name,w])=>{if(!species.includes(name))throw Error('Unknown species '+name);return [name,num(w,0,0,1e6)];}).filter(e=>e[1]>0).sort(([a],[b])=>a.localeCompare(b));
 const total=w.reduce((s,e)=>s+e[1],0);if(!total)throw Error('Positive species weight required');return {w,total};
}
function weightedPick({w,total},r){let c=r*total;for(const [name,v] of w){c-=v;if(c<0)return name;}return w.at(-1)[0];}
export function scatterPoints(input,p={},seed=0,signal){
 check(signal);const f=field(input);
 seed=num(seed,0,0,0xffffffff,true);
 const spacing=num(p.spacing,1.6,.1,1000),density=num(p.density,.85,0,1),maxSlope=num(p.maxSlope,35,0,90),
 minAltitude=num(p.minAltitude,-1000,-100000,100000),maxAltitude=num(p.maxAltitude,1000,-100000,100000),maxPoints=num(p.maxPoints,300,1,20000,true),
 minScale=num(p.minScale,.75,.05,5),maxScale=num(p.maxScale,1.25,.05,5),cluster=num(p.cluster,0,0,1);
 if(maxScale<minScale||maxAltitude<minAltitude)throw Error('Invalid ranges');
 const options=weightsFor(p),zones=exclusions(p.exclusions),[x0,z0]=f.origin,x1=x0+(f.width-1)*f.spacing,z1=z0+(f.height-1)*f.spacing;
 const bounds=p.bounds??[x0,z0,x1,z1];if(!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isFinite)||bounds[2]<=bounds[0]||bounds[3]<=bounds[1])throw Error('Invalid scatter bounds');
 const box=[Math.max(x0,bounds[0]),Math.max(z0,bounds[1]),Math.min(x1,bounds[2]),Math.min(z1,bounds[3])];
 if(box[2]<=box[0]||box[3]<=box[1])return [];
 const inside=(x,z)=>x>=box[0]&&z>=box[1]&&x<box[2]&&z<box[3];
 const cell=spacing/Math.SQRT2,halo=2,points=[],removed=new Set(),manual=[];
 const overrides=p.overrides??[];if(!Array.isArray(overrides)||overrides.length>512)throw Error('Up to 512 overrides');
 for(const o of overrides){
   if(typeof o.id!=='string'||!o.id.length)throw Error('Override requires stable id');
   if(o.remove||o.x!=null)removed.add(o.id);
   if(o.remove)continue;
   const x=num(o.x,0,-1e5,1e5),z=num(o.z,0,-1e5,1e5),y=sampled(f,x,z);if(y==null)continue;
   if(!species.includes(o.species??'oak'))throw Error('Invalid manual species');
   if(manual.some(m=>m.id===o.id||Math.hypot(m.x-x,m.z-z)<spacing))throw Error('Manual placements overlap');
   manual.push({id:o.id,x,y,z,species:o.species??'oak',scale:num(o.scale,1,.05,5),rotation:num(o.rotation,0,-100,100),radius:spacing*.5,manual:true});
 }
 const imin=Math.floor(box[0]/cell),imax=Math.floor(box[2]/cell),jmin=Math.floor(box[1]/cell),jmax=Math.floor(box[3]/cell);
 if((imax-imin+5)*(jmax-jmin+5)>500000)throw RangeError('Scatter candidates exceed budget; increase spacing or reduce bounds');
 const candidates=new Map();
 function candidate(i,j){
   const id=i+':'+j;
   if(candidates.has(id))return candidates.get(id);
   const x=(i+hash(i,j,seed,1))*cell,z=(j+hash(i,j,seed,2))*cell,y=sampled(f,x,z);
   let point=null;
   if(y!==null&&!removed.has(id)&&!excluded(x,z,zones)&&y>=minAltitude&&y<=maxAltitude&&slope(f,x,z)<=maxSlope&&
      !manual.some(m=>Math.hypot(m.x-x,m.z-z)<spacing)){
     const mask=f.fields?.mask?sampled(f,x,z,f.fields.mask):1,local=f.fields?.density?sampled(f,x,z,f.fields.density):1;
     const pattern=hash(Math.floor(i/7),Math.floor(j/7),seed,8),weight=density*(1-cluster+cluster*pattern)*Math.max(0,Math.min(1,mask))*Math.max(0,Math.min(1,local));
     if(hash(i,j,seed,3)<weight)point={id,x,y,z,species:weightedPick(options,hash(i,j,seed,4)),scale:minScale+(maxScale-minScale)*hash(i,j,seed,5),rotation:hash(i,j,seed,6)*Math.PI*2,radius:spacing*.5,priority:hash(i,j,seed,7)};
   }
   candidates.set(id,point);return point;
 }
 for(let j=jmin;j<=jmax;j++){
   check(signal);
   for(let i=imin;i<=imax;i++){
     const a=candidate(i,j);if(!a||!inside(a.x,a.z))continue;
     let blocked=false;
     for(let dj=-halo;dj<=halo&&!blocked;dj++)for(let di=-halo;di<=halo&&!blocked;di++){
       if(!di&&!dj)continue;
       const b=candidate(i+di,j+dj);if(b&&(b.priority>a.priority||b.priority===a.priority&&b.id<a.id)&&Math.hypot(a.x-b.x,a.z-b.z)<spacing)blocked=true;
     }
     if(!blocked){const {priority,...point}=a;points.push(point);}
   }
 }
 points.push(...manual.filter(m=>inside(m.x,m.z)));
 if(points.length>maxPoints)throw RangeError('Scatter point budget exceeded; increase spacing or reduce density');
 return points.sort((a,b)=>a.id.localeCompare(b.id));
}
export function realizeFoliage(points,params={},seed=0,signal){
 check(signal);if(!Array.isArray(points)||points.length>20000)throw Error('Invalid foliage points');
 const lod=num(params.lod,1,0,2,true),maxTriangles=num(params.maxTriangles,120000,1,1000000,true),season=params.season??'summer';
 let triangles=0;
 const batches=new Map();let count=0;
 for(const pt of points){
   check(signal);if(!pt||typeof pt.id!=='string'||!species.includes(pt.species)||![pt.x,pt.y,pt.z,pt.scale,pt.rotation].every(Number.isFinite)||pt.scale<=0||pt.scale>5)throw Error('Invalid placement');
   const s=hash(Math.round(pt.x*100),Math.round(pt.z*100),seed,9)*4294967296>>>0;
   const model=trees.includes(pt.species)?generateTree({species:pt.species,lod,season,branches:lod===0?9:6,depth:lod===0?3:2},s,signal):generatePlant({species:pt.species,lod,season},s,signal);
   const cos=Math.cos(pt.rotation),sin=Math.sin(pt.rotation);
   for(const p of model.parts){
     triangles+=p.indices.length/3;if(triangles>maxTriangles)throw RangeError('Foliage triangle budget exceeded');
     if(p.indices.length/3>20000)throw RangeError('Source foliage mesh exceeds per-part triangle budget');
     const key=p.material+':'+p.color.join(',')+':'+Math.floor(pt.x/12)+':'+Math.floor(pt.z/12);
     let batch=batches.get(key);
     if(!batch||batch.indices.length+p.indices.length>20000*3){
       batch={material:p.material,color:p.color,positions:[],indices:[],uv:[]};batches.set(key,batch);
       // Use stable unique keys for filled batches so no data is dropped.
       batches.set(key+':'+count++,batch);
     }
     const base=batch.positions.length/3;
     for(let j=0;j<p.positions.length;j+=3){
       const x=p.positions[j]*pt.scale,y=p.positions[j+1]*pt.scale,z=p.positions[j+2]*pt.scale;
       batch.positions.push(pt.x+cos*x+sin*z,pt.y+y,pt.z-sin*x+cos*z);
     }
     for(const u of p.uv)batch.uv.push(u);
     for(const i of p.indices)batch.indices.push(base+i);
   }
 }
 return {parts:[...new Set(batches.values())].map(p=>({...p,positions:new Float32Array(p.positions),indices:new Uint32Array(p.indices),uv:new Float32Array(p.uv)})),metadata:{placed:points.length,triangles,season,lod}};
}
// Optional compact preview data: bounded catalog of seed-specific prototypes shared by
// exact column-major 4x4 placement matrices. Final export explicitly realizes it.
export function buildFoliageInstances(points,params={},seed=0,signal){
 check(signal);if(!Array.isArray(points)||points.length>20000)throw Error('Invalid foliage points');
 const lod=num(params.lod,1,0,2,true),variants=num(params.variants,3,1,8,true),season=params.season??'summer';
 const catalog=new Map(),groups=[];
 let triangles=0,vertices=0;
 for(const pt of points){
   check(signal);if(!pt||typeof pt.id!=='string'||!species.includes(pt.species)||![pt.x,pt.y,pt.z,pt.scale,pt.rotation].every(Number.isFinite)||pt.scale<=0||pt.scale>5)throw Error('Invalid placement');
   const variant=Math.floor(hash(Math.round(pt.x*100),Math.round(pt.z*100),seed,11)*variants),key=pt.species+':'+variant;
   let entries=catalog.get(key);
   if(!entries){
     const s=hash(species.indexOf(pt.species),variant,seed,10)*4294967296>>>0;
     const model=trees.includes(pt.species)?generateTree({species:pt.species,lod,season,branches:lod===0?9:6,depth:lod===0?3:2},s,signal):generatePlant({species:pt.species,lod,season},s,signal);
     entries=model.parts.map(prototype=>({key:key+':'+prototype.material,prototype,recipe:{species:pt.species,seed:s,branches:lod===0?9:6,depth:lod===0?3:2,season},matrices:[]}));
     for(const e of entries){triangles+=e.prototype.indices.length/3;vertices+=e.prototype.positions.length/3;}
     if(triangles>250000||vertices>250000)throw RangeError('Foliage prototype budget exceeded');
     catalog.set(key,entries);groups.push(...entries);
   }
   const c=Math.cos(pt.rotation)*pt.scale,s=Math.sin(pt.rotation)*pt.scale,a=pt.scale;
   const mat=[c,0,-s,0,0,a,0,0,s,0,c,0,pt.x,pt.y,pt.z,1];
   for(const e of entries)e.matrices.push(...mat);
 }
 return {groups:groups.map(g=>({...g,matrices:new Float32Array(g.matrices)})),placed:points.length,season,lod,variants};
}
export function realizeFoliageInstances(instance,params={},signal){
 check(signal);
 if(!instance||!Array.isArray(instance.groups)||instance.groups.length>256)throw Error('Invalid foliage instance packet');
 const maxTriangles=num(params.maxTriangles,120000,1,1000000,true);
 let triangles=0,vertices=0;
 const parts=[];
 for(const {prototype:p,matrices} of instance.groups){
   if(!(p?.positions instanceof Float32Array)||!(p.indices instanceof Uint32Array)||!(p.uv instanceof Float32Array)||p.positions.length%3||p.indices.length%3||p.uv.length!==p.positions.length/3*2||
      !p.positions.every(Number.isFinite)||!p.uv.every(Number.isFinite)||!p.indices.every(i=>i<p.positions.length/3)||!(matrices instanceof Float32Array)||matrices.length%16||!matrices.every(Number.isFinite))throw Error('Invalid instance prototype');
   const count=matrices.length/16,t=p.indices.length/3,vs=p.positions.length/3;
   triangles+=count*t;vertices+=count*vs;
   if(t>20000||triangles>maxTriangles||vertices>500000)throw RangeError('Foliage instance bake budget exceeded');
   const perPart=Math.floor(20000/t);
   for(let first=0;first<count;first+=perPart){
     const n=Math.min(perPart,count-first),positions=new Float32Array(n*p.positions.length),indices=new Uint32Array(n*p.indices.length),uv=new Float32Array(n*p.uv.length);
     for(let i=0;i<n;i++){check(signal);const m=matrices.subarray((first+i)*16,(first+i+1)*16);
       for(let j=0;j<p.positions.length;j+=3){const x=p.positions[j],y=p.positions[j+1],z=p.positions[j+2],at=i*p.positions.length+j;positions[at]=m[0]*x+m[4]*y+m[8]*z+m[12];positions[at+1]=m[1]*x+m[5]*y+m[9]*z+m[13];positions[at+2]=m[2]*x+m[6]*y+m[10]*z+m[14];}
       uv.set(p.uv,i*p.uv.length);for(let j=0;j<p.indices.length;j++)indices[i*p.indices.length+j]=p.indices[j]+i*vs;
     }
     parts.push({material:p.material,color:p.color,positions,indices,uv});
   }
 }
 return {parts,metadata:{placed:instance.placed,triangles,season:instance.season,lod:instance.lod}};
}
export function ecosystemFoliage(input,params={},seed=0,signal){
 const f=field(input);
 if(!Array.isArray(f.placements)||f.placements.length>20000)throw Error('Evaluate a terrain ecosystem first');
 const points=f.placements.map((p,i)=>{
   const temp=f.fields?.temperature?sampled(f,p.x,p.z,f.fields.temperature):.6;
   const kind=p.species==='tree'?(temp<.4?'pine':'oak'):p.species==='alpine'?'grass':p.species;
   if(!species.includes(kind))throw Error('Invalid ecosystem species: '+p.species);
   return {...p,id:'eco:'+String(p.index??i),species:kind,rotation:hash(Math.round(p.x*100),Math.round(p.z*100),seed,6)*Math.PI*2};
 });
 return realizeFoliage(points,params,seed,signal);
}
export const scatterNodes={
 scatter:{inputs:{heightfield:'heightfield'},outputs:{points:'points'},run:({params,inputs,seed,signal})=>({points:scatterPoints(inputs.heightfield,params,seed,signal)})},
 foliageScatter:{inputs:{points:'points'},outputs:{geometry:'geometry'},run:({params,inputs,seed,signal})=>({geometry:realizeFoliage(inputs.points,params,seed,signal)})}
};
