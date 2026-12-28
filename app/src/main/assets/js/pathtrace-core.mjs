// Independent implementation of standard BVH and Monte Carlo transport; see PBRT 4e,
// Primitives and Intersection Acceleration / Light Transport I. No copied source.
import {sampleBSDF,evalBSDF,beerLambert,sampleTexture,sampleHomogeneousSegment,phaseHG,sampleHG,sampleSSSDisk} from './pathtrace-material.mjs';
import {primaryRay} from './pathtrace-camera.mjs';
const add=(a,b)=>a.map((x,i)=>x+b[i]), sub=(a,b)=>a.map((x,i)=>x-b[i]), mul=(a,s)=>a.map(x=>x*s), prod=(a,b)=>a.map((x,i)=>x*b[i]), dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2], cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]], unit=a=>mul(a,1/(Math.hypot(...a)||1));
const finite=(a,n)=>a?.length===n&&Array.from(a).every(Number.isFinite);
const rgb=(a,fallback)=>finite(a,3)?Array.from(a):fallback;
const eps=1e-5, maxTriangles=250000, maxPixels=4194304;
function hash(x){x=Math.imul(x^(x>>>16),0x7feb352d);x=Math.imul(x^(x>>>15),0x846ca68b);return (x^(x>>>16))>>>0}
function rngFor(seed,pixel,sample){let v=hash(seed^hash(pixel)^hash(sample+1));return()=>{v=(v+0x9e3779b9)>>>0;return hash(v)/4294967296}}
function makeTri(t,index,materials){
 if(!finite(t.positions,9))throw Error('Invalid triangle positions');
 if(!Number.isInteger(t.material)||!materials[t.material])throw Error('Invalid triangle material');
 const p=[0,3,6].map(i=>Array.from(t.positions).slice(i,i+3)),e1=sub(p[1],p[0]),e2=sub(p[2],p[0]),c=cross(e1,e2),area=Math.hypot(...c)/2;
 if(!Number.isFinite(area)||area<1e-16)throw Error('Degenerate triangle');
 for(const [name,n] of [['normals',9],['uv',6],['colors',9]])if(t[name]!=null&&!finite(t[name],n))throw Error('Invalid triangle '+name);
 return {...t,index,p,e1,e2,area,normal:unit(c),min:[0,1,2].map(j=>Math.min(...p.map(v=>v[j]))),max:[0,1,2].map(j=>Math.max(...p.map(v=>v[j]))),center:mul(add(add(p[0],p[1]),p[2]),1/3),objectId:t.objectId>>>0};
}
function buildBVH(tris,ids){
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(const id of ids)for(let j=0;j<3;j++){min[j]=Math.min(min[j],tris[id].min[j]);max[j]=Math.max(max[j],tris[id].max[j])}
 if(ids.length<=8)return {min,max,ids};
 const lengths=sub(max,min),axis=lengths.indexOf(Math.max(...lengths));
 ids.sort((a,b)=>tris[a].center[axis]-tris[b].center[axis]||a-b);const mid=ids.length>>1;
 return {min,max,left:buildBVH(tris,ids.slice(0,mid)),right:buildBVH(tris,ids.slice(mid))};
}
export function createTraceScene(packet){
 if(!Array.isArray(packet.triangles)||packet.triangles.length>maxTriangles||!Array.isArray(packet.materials)||!packet.materials.length)throw Error('Invalid trace scene or triangle budget exceeded');
 const materials=packet.materials.map(m=>({...m,baseColor:rgb(m.baseColor??m.color,[.8,.8,.8]),emission:rgb(m.emission,[0,0,0]),roughness:m.roughness??.5,metalness:m.metalness??0}));
 for(const m of materials)if([...m.baseColor,...m.emission].some(v=>v<0)||!Number.isFinite(m.roughness)||m.roughness<0||m.roughness>1||!Number.isFinite(m.metalness)||m.metalness<0||m.metalness>1)throw Error('Invalid material coefficients');
 const triangles=packet.triangles.map((t,i)=>makeTri(t,i,materials));const bvh=triangles.length?buildBVH(triangles,triangles.map((_,i)=>i)):null;
 const camera=packet.camera;if(!camera||!finite(camera.position,3)||!finite(camera.forward,3)||!finite(camera.up,3)||Math.hypot(...cross(camera.forward,camera.up))<1e-10)throw Error('Invalid trace camera');
 const lights=packet.lights??[];if(!Array.isArray(lights)||lights.length>256||lights.some(l=>!finite(l.color,3)||l.color.some(v=>v<0)||!['directional','point','spot'].includes(l.type)||(l.type!=='directional'&&!finite(l.position,3))||(l.type!=='point'&&(!finite(l.direction,3)||Math.hypot(...l.direction)<1e-10))||(l.type==='spot'&&(!Number.isFinite(l.angle)||l.angle<=0||l.angle>Math.PI/2||!Number.isFinite(l.penumbra??0)||(l.penumbra??0)<0||(l.penumbra??0)>1))))throw Error('Invalid trace light');
 const volume=packet.volume;
 if(volume&&(!finite(volume.min,3)||!finite(volume.max,3)||volume.min.some((v,i)=>v>=volume.max[i])||!Number.isFinite(volume.extinction)||volume.extinction<0||!finite(volume.albedo,3)||volume.albedo.some(v=>v<0||v>1)||!Number.isFinite(volume.g??0)||Math.abs(volume.g??0)>.99))throw Error('Invalid homogeneous volume');
 const emissive=triangles.filter(t=>materials[t.material].emission.some(x=>x>0));const result={...packet,materials,triangles,bvh,emissive,environment:rgb(packet.environment,[0,0,0]),lights};result.environmentDistribution=buildEnvironmentDistribution(result);return result;
}
function boxHit(node,ray,limit){
 let near=eps,far=limit;
 for(let j=0;j<3;j++){const o=ray.origin[j],d=ray.direction[j];if(Math.abs(d)<1e-15){if(o<node.min[j]||o>node.max[j])return false;continue}
 const a=(node.min[j]-o)/d,b=(node.max[j]-o)/d;near=Math.max(near,Math.min(a,b));far=Math.min(far,Math.max(a,b));if(far<near)return false}
 return true;
}
function triHit(t,ray,limit){
 const h=cross(ray.direction,t.e2),a=dot(t.e1,h);if(Math.abs(a)<1e-15)return null;
 const f=1/a,s=sub(ray.origin,t.p[0]),u=f*dot(s,h);if(u<0||u>1)return null;const q=cross(s,t.e1),v=f*dot(ray.direction,q);if(v<0||u+v>1)return null;
 const d=f*dot(t.e2,q);return d>=eps&&d<=limit?{t:d,u,v,index:t.index,triangle:t}:null;
}
function choose(a,b){return b&&(!a||b.t<a.t||(b.t===a.t&&b.index<a.index))?b:a}
export function intersectTrace(scene,ray,limit=Infinity){
 if(!scene.bvh)return null;let hit=null;const stack=[scene.bvh];while(stack.length){const node=stack.pop();if(!boxHit(node,ray,hit?.t??limit))continue;if(node.ids)for(const id of node.ids)hit=choose(hit,triHit(scene.triangles[id],ray,hit?.t??limit));else stack.push(node.right,node.left)}
 return hit;
}
export function intersectBrute(scene,ray,limit=Infinity){let hit=null;for(const t of scene.triangles)hit=choose(hit,triHit(t,ray,hit?.t??limit));return hit}
function interp(a,n,u,v){return Array.from({length:n},(_,i)=>a[i]*(1-u-v)+a[n+i]*u+a[n*2+i]*v)}
function materialAt(scene,ray,h){
 const t=h.triangle,m={...scene.materials[t.material]},uv=t.uv?interp(t.uv,2,h.u,h.v):[0,0];
 const tex=(name)=>m[name]?sampleTexture(m[name],uv):null;
 const color=tex('map');if(color){m.baseColor=prod(m.baseColor,color);m.opacity=(m.opacity??1)*color[3]}
 if(t.colors)m.baseColor=prod(m.baseColor,interp(t.colors,3,h.u,h.v));
 const rough=tex('roughnessMap');if(rough)m.roughness*=rough[1];const metal=tex('metalnessMap');if(metal)m.metalness*=metal[2];
 const em=tex('emissiveMap');if(em)m.emission=prod(m.emission,em);const alpha=tex('alphaMap');if(alpha)m.opacity=(m.opacity??1)*alpha[1];
 let n=t.normals?unit(interp(t.normals,3,h.u,h.v)):t.normal;
 const frontFace=dot(t.normal,ray.direction)<0,g=frontFace?t.normal:mul(t.normal,-1);
 if(dot(n,g)<0)n=mul(n,-1);
 const nm=tex('normalMap');if(nm&&t.uv){const du1=t.uv[2]-t.uv[0],dv1=t.uv[3]-t.uv[1],du2=t.uv[4]-t.uv[0],dv2=t.uv[5]-t.uv[1],d=du1*dv2-du2*dv1;if(Math.abs(d)>1e-10){
 const raw=mul(sub(mul(t.e1,dv2),mul(t.e2,dv1)),1/d),tan=unit(sub(raw,mul(n,dot(raw,n)))),bit=mul(cross(n,tan),Math.sign(d)*(frontFace?1:-1));const scale=m.normalScale??[1,1];n=unit(add(add(mul(tan,(nm[0]*2-1)*scale[0]),mul(bit,(nm[1]*2-1)*scale[1])),mul(n,nm[2]*2-1)));if(dot(n,g)<0)n=g;
 }}
 if(dot(n,ray.direction)>0)n=g;
 return {m,n,g,frontFace,point:add(ray.origin,mul(ray.direction,h.t))};
}
function surfaceHit(scene,ray,rng,limit=Infinity){
 let current=ray,travel=0;
 for(let i=0;i<64;i++){const h=intersectTrace(scene,current,limit-travel);if(!h)return null;const s=materialAt(scene,current,h);const opacity=s.m.opacity??1;
 if((s.m.alphaTest??0)>0?opacity>=s.m.alphaTest:opacity>=1||rng()<opacity||s.m.transmission>0)return {...h,...s,t:h.t+travel};
 travel+=h.t+eps; current={origin:add(current.origin,mul(current.direction,h.t+eps)),direction:current.direction};if(travel>=limit)return null;
 }return null;
}
function offset(s,dir){return add(s.point,mul(s.g,dot(s.g,dir)>0?eps:-eps))}
function powerHeuristic(a,b){const x=a*a,y=b*b;return x/(x+y||1)}
function lightPdf(scene,tri,from,to){if(!scene.emissive.includes(tri))return 0;const d=sub(to,from),r2=dot(d,d),cos=Math.abs(dot(tri.normal,unit(d)));return cos>0?r2/(tri.area*cos*scene.emissive.length):0}
function volumeSegment(volume,ray,tMax=Infinity){
 if(!volume)return null;let near=0,far=tMax;
 for(let i=0;i<3;i++){const o=ray.origin[i],d=ray.direction[i];if(Math.abs(d)<1e-15){if(o<volume.min[i]||o>volume.max[i])return null;continue}const a=(volume.min[i]-o)/d,b=(volume.max[i]-o)/d;near=Math.max(near,Math.min(a,b));far=Math.min(far,Math.max(a,b));if(far<=near)return null;}
 return [near,far];
}
function shadowTransmittance(scene,ray,dist){const segment=volumeSegment(scene.volume,ray,dist);return segment?Math.exp(-scene.volume.extinction*(segment[1]-segment[0])):1}
function sampleDeltaLight(l,p){
 if(l.type==='directional')return {wi:unit(l.direction),li:l.color,dist:Infinity};
 const d=sub(l.position,p),dist=Math.hypot(...d);if(dist<eps)return null;const wi=mul(d,1/dist);let attenuation=1/(dist*dist);
 if(l.type==='spot'){const cos=dot(unit(l.direction),mul(wi,-1)),outer=Math.cos(l.angle),inner=Math.cos(l.angle*(1-(l.penumbra??0)));if(cos<outer)return null;const x=inner>outer?Math.min(1,(cos-outer)/(inner-outer)):1;attenuation*=x*x*(3-2*x)}
 return {wi,li:mul(l.color,attenuation),dist};
}
function directVolume(scene,p,direction,rng){
 let result=[0,0,0];for(const l of scene.lights){const sample=sampleDeltaLight(l,p);if(!sample)continue;const {wi,li,dist}=sample;
 const ray={origin:add(p,mul(wi,eps)),direction:wi};if(surfaceHit(scene,ray,rng,dist-eps))continue;
 result=add(result,mul(li,phaseHG(dot(direction,wi),scene.volume.g)*shadowTransmittance(scene,ray,dist)));
 }return result;
}
function direct(scene,s,wo,rng){
 let result=[0,0,0];for(const l of scene.lights){const sample=sampleDeltaLight(l,s.point);if(!sample)continue;const {wi,li,dist}=sample;
 const cos=dot(s.n,wi);if(cos<=0||surfaceHit(scene,{origin:offset(s,wi),direction:wi},rng,dist-eps))continue;const {f}=evalBSDF(s.m,s.n,wo,wi,s);result=add(result,mul(prod(f,li),cos*shadowTransmittance(scene,{origin:offset(s,wi),direction:wi},dist)));
 }
 if(scene.emissive.length){const t=scene.emissive[Math.min(scene.emissive.length-1,Math.floor(rng()*scene.emissive.length))],q=Math.sqrt(rng()),r=rng(),p=add(add(mul(t.p[0],1-q),mul(t.p[1],q*(1-r))),mul(t.p[2],q*r)),d=sub(p,s.point),dist=Math.hypot(...d),wi=unit(d),cos=dot(s.n,wi),pdf=lightPdf(scene,t,s.point,p);
 if(cos>0&&pdf>0&&dist>eps&&!surfaceHit(scene,{origin:offset(s,wi),direction:wi},rng,dist-eps*4)){const b=evalBSDF(s.m,s.n,wo,wi,s),li=scene.materials[t.material].emission;result=add(result,mul(prod(b.f,li),cos*powerHeuristic(pdf,b.pdf)/pdf*shadowTransmittance(scene,{origin:offset(s,wi),direction:wi},dist)))}
 }
 const env=sampleEnvironmentLight(scene,rng);if(env){const wi=env.direction,cos=dot(s.n,wi),ray={origin:offset(s,wi),direction:wi};if(cos>0&&env.pdf>0&&!surfaceHit(scene,ray,rng)){const b=evalBSDF(s.m,s.n,wo,wi,s);result=add(result,mul(prod(b.f,env.radiance),cos*powerHeuristic(env.pdf,b.pdf)/env.pdf*shadowTransmittance(scene,ray,Infinity)))}}
 return result;
}
// A bounded tangent-disk projection approximates spatial diffuse transport.
// Only same-object, same-material surfaces with similar orientation are eligible;
// no cross-object bleed. This is not a random-walk BSSRDF.
export function sampleSubsurfaceExit(scene,s,rng){
 const amount=s.m.subsurface??0,radius=s.m.subsurfaceRadius??0;if(!(amount>0&&radius>0&&Number.isFinite(radius)))return null;
 const disk=sampleSSSDisk(s.g,radius,rng);if(disk.distance>radius*12)return null;
 const span=radius*3,point=add(s.point,disk.offset),ray={origin:add(point,mul(s.g,span)),direction:mul(s.g,-1)};
 const h=intersectTrace(scene,ray,span*2);if(!h||h.triangle.objectId!==s.triangle.objectId||h.triangle.material!==s.triangle.material)return null;
 const exit=materialAt(scene,ray,h);if(dot(exit.g,s.g)<.25||Math.abs(dot(sub(exit.point,s.point),s.g))>span)return null;
 return {...h,...exit};
}
function spatialDirect(scene,s,wo,rng){
 const a=Math.min(1,Math.max(0,s.m.subsurface??0))*(1-s.m.metalness)*(1-(s.m.transmission??0));
 if(!(a>0&&s.m.subsurfaceRadius>0))return direct(scene,s,wo,rng);
 const exit=sampleSubsurfaceExit(scene,s,rng);if(!exit)return direct(scene,{...s,m:{...s.m,subsurface:0}},wo,rng);
 // A black tint removes the scattered share of the diffuse light and keeps the shine whole.
 const ordinary=direct(scene,{...s,m:{...s.m,subsurfaceColor:[0,0,0]}},wo,rng);
 const tint=s.m.subsurfaceColor??[1,.5,.35],diff={...exit,m:{...exit.m,subsurface:0,baseColor:prod(exit.m.baseColor,tint),metalness:0,transmission:0,roughness:1}};
 return add(ordinary,mul(direct(scene,diff,diff.n,rng),a));
}
function buildEnvironmentDistribution(scene){
 const map=scene.environmentMap;if(!map)return null;const {width,height}=map;if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width*height>4194304)throw Error('Invalid HDR environment dimensions');
 const cdf=new Float64Array(width*height),rotation=(scene.environmentRotation??0)/(2*Math.PI);let sum=0;
 for(let y=0;y<height;y++){const lo=Math.sin(Math.PI*(y/height-.5)),hi=Math.sin(Math.PI*((y+1)/height-.5)),solid=(hi-lo)*2*Math.PI/width;
 for(let x=0;x<width;x++){const c=sampleTexture({...map,wrapS:1000},[(x+.5)/width,(y+.5)/height]);const rgb=c.slice(0,3).map((v,i)=>v*(scene.environmentIntensity??1)+scene.environment[i]);
 sum+=(Math.max(0,dot(rgb,[.2126,.7152,.0722]))+1e-6)*solid;cdf[y*width+x]=sum;}}
 return {width,height,cdf,sum,rotation};
}
function envCellDistribution(scene,dir){
 const d=scene.environmentDistribution;if(!d)return null;let u=.5+Math.atan2(dir[2],dir[0])/(2*Math.PI)+d.rotation;u-=Math.floor(u);const v=.5+Math.asin(Math.max(-1,Math.min(1,dir[1])))/Math.PI;const x=Math.min(d.width-1,Math.floor(u*d.width)),y=Math.min(d.height-1,Math.floor(v*d.height));return {d,x,y};
}
export function environmentDirectionPdf(scene,dir){
 const cell=envCellDistribution(scene,dir);if(!cell)return 0;const {d,x,y}=cell,i=y*d.width+x,p=(d.cdf[i]-(i?d.cdf[i-1]:0))/d.sum,solid=(Math.sin(Math.PI*((y+1)/d.height-.5))-Math.sin(Math.PI*(y/d.height-.5)))*2*Math.PI/d.width;return p/solid;
}
export function sampleEnvironmentLight(scene,rng){
 const d=scene.environmentDistribution;if(!d)return null;let lo=0,hi=d.cdf.length-1,target=rng()*d.sum;while(lo<hi){const mid=(lo+hi)>>1;if(d.cdf[mid]>target)hi=mid;else lo=mid+1}
 const x=lo%d.width,y=Math.floor(lo/d.width),u=(x+rng())/d.width,phi=(u-.5-d.rotation)*2*Math.PI,low=Math.sin(Math.PI*(y/d.height-.5)),high=Math.sin(Math.PI*((y+1)/d.height-.5)),v=low+(high-low)*rng(),r=Math.sqrt(Math.max(0,1-v*v)),direction=[r*Math.cos(phi),v,r*Math.sin(phi)];
 return {direction,pdf:environmentDirectionPdf(scene,direction),radiance:environmentRadiance(scene,direction)};
}
function environmentRadiance(scene,dir){
 if(!scene.environmentMap)return scene.environment;
 const u=.5+Math.atan2(dir[2],dir[0])/(2*Math.PI)+(scene.environmentRotation??0)/(2*Math.PI),v=.5+Math.asin(Math.max(-1,Math.min(1,dir[1])))/Math.PI;
 const c=sampleTexture({...scene.environmentMap,wrapS:1000},[u,v]);return c.slice(0,3).map((x,i)=>x*(scene.environmentIntensity??1)+scene.environment[i]);
}
function trace(scene,ray,rng,maxDepth){
 let result=[0,0,0],throughput=[1,1,1],last=null,medium=null,covered=false;
 for(let depth=0;depth<maxDepth;depth++){const s=surfaceHit(scene,ray,rng);
 const seg=volumeSegment(scene.volume,ray,s?.t??Infinity);
 if(seg){const event=sampleHomogeneousSegment(scene.volume,seg[1]-seg[0],rng);if(event.scattered){
  const p=add(ray.origin,mul(ray.direction,seg[0]+event.distance));covered=true;throughput=prod(throughput,event.weight);if(Math.max(...throughput)<1e-8)break;
  result=add(result,prod(throughput,directVolume(scene,p,ray.direction,rng)));const phase=sampleHG(ray.direction,scene.volume.g??0,rng);ray={origin:add(p,mul(phase.direction,eps)),direction:phase.direction};last={delta:true};continue;
 }}
 if(!s){const pdf=environmentDirectionPdf(scene,ray.direction),w=!last||last.delta||!pdf?1:powerHeuristic(last.pdf,pdf);result=add(result,mul(prod(throughput,environmentRadiance(scene,ray.direction)),w));break}covered=true;
 if(medium)throughput=prod(throughput,beerLambert(medium,s.t));
 const m=s.m,wo=mul(ray.direction,-1),weight=!last||last.delta?1:powerHeuristic(last.pdf,lightPdf(scene,s.triangle,last.point,s.point));
 result=add(result,mul(prod(throughput,m.emission),weight));
 result=add(result,prod(throughput,spatialDirect(scene,s,wo,rng)));
 const b=sampleBSDF(m,s.n,wo,rng,s);if(!b||!finite(b.weight,3)||!finite(b.direction,3))break;
 throughput=prod(throughput,b.weight);if(throughput.some(v=>!Number.isFinite(v)||v<0))break;
 if(b.transmission)medium=s.frontFace?(m.absorption??[0,0,0]):null;
 if(depth>=3){const survival=Math.min(.95,Math.max(...throughput));if(survival<=0||rng()>=survival)break;throughput=mul(throughput,1/survival)}
 if(Math.max(...throughput)<1e-8)break;last={point:s.point,pdf:b.pdf,delta:b.delta};ray={origin:offset(s,b.direction),direction:b.direction};
 }return [...result,scene.transparentBackground&&!covered?0:1];
}
function traceAO(scene,s,samples,distance,rng){
 const n=s.g,t=unit(cross(Math.abs(n[2])>.99?[0,1,0]:[0,0,1],n)),b=cross(n,t);
 let visible=0;for(let i=0;i<samples;i++){const z=Math.sqrt(rng()),r=Math.sqrt(1-z*z),phi=2*Math.PI*rng(),wi=add(mul(n,z),add(mul(t,r*Math.cos(phi)),mul(b,r*Math.sin(phi))));
 if(!surfaceHit(scene,{origin:offset(s,wi),direction:wi},rng,distance))visible++}
 return visible/samples;
}
export class PathTraceSession{
 constructor(packet,{width,height,seed=1,maxDepth=6,adaptive=null,memoryBudget=256*1024*1024,region=null,aoSamples=0,aoDistance=1}={}){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>16384||height>16384||!Number.isInteger(maxDepth)||maxDepth<1||maxDepth>32)throw Error('Invalid render dimensions/depth');
 const area=region??{x:0,y:0,width,height};if(![area.x,area.y,area.width,area.height].every(Number.isInteger)||area.x<0||area.y<0||area.width<1||area.height<1||area.x+area.width>width||area.y+area.height>height||area.width*area.height>maxPixels)throw Error('Invalid render region');
 if(!Number.isInteger(aoSamples)||aoSamples<0||aoSamples>1024||!Number.isFinite(aoDistance)||aoDistance<=0)throw Error('Invalid AO settings');
 const size=area.width*area.height;
 // Includes accumulator, AOVs, variance, final copies plus conservative triangle BVH estimate.
 const textureBytes=new Set();let bytes=0;for(const m of packet.materials??[])for(const k of ['map','roughnessMap','metalnessMap','normalMap','emissiveMap','alphaMap'])if(m[k]?.data&&!textureBytes.has(m[k].data)){textureBytes.add(m[k].data);bytes+=m[k].data.byteLength}
 if(packet.environmentMap?.data&&!textureBytes.has(packet.environmentMap.data))bytes+=packet.environmentMap.data.byteLength+packet.environmentMap.width*packet.environmentMap.height*8;
 const estimatedBytes=size*180+(packet.triangles?.length??0)*1200+bytes;
 if(!Number.isSafeInteger(memoryBudget)||memoryBudget<1||estimatedBytes>memoryBudget)throw Error('Path trace memory budget exceeded');
 if(adaptive&&(!Number.isInteger(adaptive.minSamples)||adaptive.minSamples<4||adaptive.minSamples>4096||!Number.isFinite(adaptive.relativeError)||adaptive.relativeError<.001||adaptive.relativeError>1||!Number.isFinite(adaptive.absoluteError??.001)||(adaptive.absoluteError??.001)<0||(adaptive.absoluteError??.001)>1))throw Error('Invalid adaptive settings');
 this.adaptive=adaptive;this.estimatedBytes=estimatedBytes;this.scene=createTraceScene(packet);this.width=area.width;this.height=area.height;this.frameWidth=width;this.frameHeight=height;this.originX=area.x;this.originY=area.y;this.aoSamples=aoSamples;this.aoDistance=aoDistance;this.ao=aoSamples?new Float32Array(size):null;this.seed=seed>>>0;this.maxDepth=maxDepth;
 this.sums=new Float64Array(size*4);this.count=new Uint32Array(size);this.depth=new Float32Array(size);this.normals=new Float32Array(size*3);this.albedo=new Float32Array(size*4);this.emission=new Float32Array(size*4);this.objectIds=new Uint32Array(size);this.aovDone=new Uint8Array(size);this.mean=new Float64Array(size);this.m2=new Float64Array(size);this.converged=new Uint8Array(size);this.convergedPixels=0;
 }
 renderPass({samples=1,tile={x:0,y:0,width:this.width,height:this.height},signal}={}){
 const {x,y,width,height}=tile;if(![x,y,width,height,samples].every(Number.isInteger)||x<0||y<0||width<1||height<1||x+width>this.width||y+height>this.height||samples<1||samples>4096)throw Error('Invalid tile or sample count');
 for(let j=y;j<y+height;j++)for(let i=x;i<x+width;i++){if(signal?.aborted)throw Error('Render aborted');const p=j*this.width+i,gx=i+this.originX,gy=j+this.originY,gp=gy*this.frameWidth+gx;
 if(!this.aovDone[p]){const ray=primaryRay(this.scene.camera,gx,gy,this.frameWidth,this.frameHeight,()=>.5),h=surfaceHit(this.scene,ray,()=>.5);if(h){this.depth[p]=h.t;this.normals.set(h.n,p*3);this.albedo.set([...h.m.baseColor,1],p*4);this.emission.set([...h.m.emission,1],p*4);this.objectIds[p]=h.triangle.objectId;if(this.ao)this.ao[p]=traceAO(this.scene,h,this.aoSamples,this.aoDistance,rngFor(this.seed^0x75693d,gp,0))}else if(this.ao)this.ao[p]=1;this.aovDone[p]=1}
 for(let s=0;s<samples&&!this.converged[p];s++){if(signal?.aborted)throw Error('Render aborted');const rng=rngFor(this.seed,gp,this.count[p]),ray=primaryRay(this.scene.camera,gx,gy,this.frameWidth,this.frameHeight,rng),color=trace(this.scene,ray,rng,this.maxDepth);for(let c=0;c<4;c++)this.sums[p*4+c]+=color[c];this.count[p]++;const lum=.2126*color[0]+.7152*color[1]+.0722*color[2],d=lum-this.mean[p];this.mean[p]+=d/this.count[p];this.m2[p]+=d*(lum-this.mean[p]);
 if(this.adaptive&&this.count[p]>=this.adaptive.minSamples){const se=Math.sqrt(Math.max(0,this.m2[p])/(this.count[p]-1)/this.count[p]);if(1.96*se<=(this.adaptive.absoluteError??.001)+Math.abs(this.mean[p])*this.adaptive.relativeError){this.converged[p]=1;this.convergedPixels++}}
 }
 }return this;
 }
 result(){const beauty=new Float32Array(this.sums.length),variance=new Float32Array(this.count.length);let samples=Infinity,maxSamples=0,totalSamples=0;for(let p=0;p<this.count.length;p++){samples=Math.min(samples,this.count[p]);maxSamples=Math.max(maxSamples,this.count[p]);totalSamples+=this.count[p];variance[p]=this.count[p]>1?Math.max(0,this.m2[p])/(this.count[p]-1):0;for(let c=0;c<4;c++)beauty[p*4+c]=this.sums[p*4+c]/(this.count[p]||1)}
 return {width:this.width,height:this.height,frameWidth:this.frameWidth,frameHeight:this.frameHeight,x:this.originX,y:this.originY,...(this.ao?{ao:this.ao.slice()}:{}),samples,maxSamples,meanSamples:totalSamples/this.count.length,convergedPixels:this.convergedPixels,estimatedBytes:this.estimatedBytes,sampleCounts:this.count.slice(),variance,beauty,depth:this.depth.slice(),normals:this.normals.slice(),albedo:this.albedo.slice(),emission:this.emission.slice(),objectIds:this.objectIds.slice()};
 }
}
// Measure reference agreement in linear RGB; ignore alpha, require finite data.
// PSNR requires explicit peak for HDR reference conventions.
export function compareRenderQuality(actual,reference,{peak=1}={}){
 if(!actual||!reference||actual.width!==reference.width||actual.height!==reference.height||!Number.isInteger(actual.width)||!Number.isInteger(actual.height)||actual.width<1||actual.height<1||!Number.isFinite(peak)||peak<=0)throw Error('Invalid render comparison');
 const a=actual.beauty,b=reference.beauty,n=actual.width*actual.height;
 if(a?.length!==n*4||b?.length!==a.length)throw Error('Invalid render buffers');
 let mse=0,absolute=0,max=0,energy=0;
 for(let i=0;i<a.length;i++){if(i%4===3)continue;if(!Number.isFinite(a[i])||!Number.isFinite(b[i]))throw Error('Nonfinite render pixel');const d=Math.abs(a[i]-b[i]);mse+=d*d;absolute+=d;max=Math.max(max,d);energy+=b[i]*b[i]}
 mse/=n*3;return {mse,rmse:Math.sqrt(mse),mae:absolute/(n*3),maxError:max,relativeRmse:energy>0?Math.sqrt(mse*n*3/energy):null,psnr:mse===0?Infinity:10*Math.log10(peak*peak/mse),peak};
}
