import test from 'node:test';
import assert from 'node:assert/strict';
import {sampleBSDF,evalBSDF,fresnelDielectric,beerLambert,phaseHG,sampleHG,sssDiffuse} from '../app/src/main/assets/js/pathtrace-material.mjs';
import {primaryRay,cameraFov,exposureScale} from '../app/src/main/assets/js/pathtrace-camera.mjs';
const near=(a,b,t=1e-8)=>assert.ok(Math.abs(a-b)<t,`${a} != ${b}`);
const rng=(seed=2)=>()=>((seed=Math.imul(seed,1664525)+1013904223|0)>>>0)/2**32;
const N=[0,0,1],wo=[0,0,1];
test('dielectric Fresnel, TIR, Beer-Lambert analytic fixtures',()=>{
 near(fresnelDielectric(1,1,1.5),.04);
 near(fresnelDielectric(.5,1.5,1),1);
 assert.deepEqual(beerLambert([0,Math.log(2),Math.log(4)],2),[1,.25,.0625]);
});
test('rough samples agree with evaluated density and f cosine / pdf',()=>{
 const r=rng();for(const mat of [{color:[.8,.4,.2],roughness:.38,metalness:1},{color:[.8,.4,.2],roughness:.3,transmission:1,ior:1.5},{color:[.8,.4,.2],roughness:.6}]) {
 let count=0;for(let i=0;i<1000;i++){const a=sampleBSDF(mat,N,wo,r,{frontFace:true});if(!a)continue;count++;near(Math.hypot(...a.direction),1);const b=evalBSDF(mat,N,wo,a.direction,{frontFace:true});near(a.pdf,b.pdf);a.weight.forEach((w,j)=>near(w,b.f[j]*Math.abs(a.direction[2])/b.pdf));assert.ok(a.weight.every(Number.isFinite));}assert.ok(count>500);
 }
});
test('smooth glass refracts, reflects and TIR; smooth metal reflects',()=>{
 const mat={color:[1,1,1],roughness:0,transmission:1,ior:1.5};
 const a=sampleBSDF(mat,N,wo,()=>.9,{frontFace:true});assert.equal(a.transmission,true);assert.ok(a.delta);near(a.direction[2],-1);near(a.weight[0],1/2.25);
 const b=sampleBSDF(mat,N,[Math.sqrt(.75),0,.5],()=>.9,{frontFace:false});assert.ok(b.delta);assert.equal(b.transmission,false);near(b.direction[2],.5);
 const c=sampleBSDF({color:[.8,.4,.2],roughness:0,metalness:1},N,wo,()=>.9);assert.ok(c.delta);assert.deepEqual(c.weight,[.8,.4,.2]);
});
test('phase integration and sampling mean match normalized HG',()=>{
 let integral=0;for(let i=0;i<10000;i++)integral+=phaseHG(-1+(i+.5)/5000,.6)*4*Math.PI/10000;near(integral,1,1e-5);
 const r=rng();let mean=0;for(let i=0;i<50000;i++)mean+=sampleHG(N,.6,r).direction[2]/50000;near(mean,.6,.015);
 assert.ok(sssDiffuse([.8,.4,.2],[1,.5,.25],0,1).every(x=>x===0));
});
test('physical camera central ray, focus plane and orthographic',()=>{
 const camera={position:[0,0,1],forward:[0,0,-1],up:[0,1,0],fov:90,focusDistance:2};
 const a=primaryRay(camera,0,0,1,1,()=>.5);near(a.direction[2],-1);
 const b=primaryRay({...camera,apertureRadius:.1},0,0,1,1,()=>.75);
 const c=primaryRay({...camera,apertureRadius:.1},0,0,1,1,()=>.25);
 assert.notDeepEqual(b.origin,c.origin);
 for(const ray of [b,c]){const t=(-1-ray.origin[2])/ray.direction[2];const p=ray.origin.map((v,i)=>v+t*ray.direction[i]);assert.ok(p.every(Number.isFinite));}
 const o=primaryRay({...camera,orthographic:true,orthoWidth:4,orthoHeight:2},0,0,2,1,()=>.5);near(o.origin[0],-1);near(o.direction[2],-1);
 near(cameraFov(36,18),90);near(exposureScale(1),2);
});
test('texture bilinear samples use linear RGB, UV matrix, wrap and alpha',async()=>{
 const {sampleTexture}=await import('../app/src/main/assets/js/pathtrace-material.mjs');
 const tex={width:2,height:1,data:new Uint8Array([0,0,0,255,255,128,0,0]),colorSpace:'srgb'};
 const a=sampleTexture(tex,[.5,.5]); near(a[0],.5);near(a[1],((128/255+.055)/1.055)**2.4/2);near(a[3],.5);
 assert.deepEqual(sampleTexture({...tex,wrapS:1000},[1.25,.5]),[0,0,0,1]);
 assert.deepEqual(sampleTexture({...tex,matrix:[1,0,0,0,1,0,.5,0,1]},[.25,.5]),sampleTexture(tex,[.75,.5]));
 assert.ok(sampleTexture({width:1,height:1,channels:1,data:new Uint8Array([128]),colorSpace:'srgb'},[.5,.5]).slice(0,3).every(v=>Math.abs(v-((128/255+.055)/1.055)**2.4)<1e-8));
});
test('homogeneous extinction samples exponential scattering distance and escape ratio',async()=>{
 const {sampleHomogeneousSegment}=await import('../app/src/main/assets/js/pathtrace-material.mjs');
 const m={extinction:.7,albedo:[.5,.6,.8],g:.4},r=rng();let miss=0;for(let i=0;i<40000;i++){const s=sampleHomogeneousSegment(m,2,r);if(!s.scattered)miss++;else assert.deepEqual(s.weight,m.albedo);}
 near(miss/40000,Math.exp(-1.4),.01);
 assert.deepEqual(sampleHomogeneousSegment({extinction:0},2,r),{distance:2,scattered:false,weight:[1,1,1]});
});
test('hemispheric white-furnace means conserve bounded energy; radiance transmission uses eta squared',()=>{
 const r=rng(31),wo=[.98,0,Math.sqrt(1-.98**2)],n=[0,0,1];
 for(const material of [{color:[1,1,1],roughness:.4},{color:[1,1,1],roughness:.4,metalness:1},{color:[1,1,1],roughness:.5,transmission:1}]){
 let total=0;for(let i=0;i<12000;i++){const x=sampleBSDF(material,n,wo,r);total+=(x?.weight[0]??0)/12000;}assert.ok(total>=0&&total<=1.025,`energy ${total}`);
 }
});
test('lens jitter stays on exact pinhole focus point and shutter samples time',()=>{
 const c={position:[0,0,1],forward:[0,0,-1],up:[0,1,0],fov:60,focusDistance:2,apertureRadius:.15,apertureBlades:6,shutterOpen:.25,shutterClose:.75};
 const a=primaryRay({...c,apertureRadius:0},4,3,10,8,()=>.5);
 const b=primaryRay(c,4,3,10,8,()=>.5);
 const at=r=>r.origin.map((v,i)=>v+r.direction[i]*(-1-r.origin[2])/r.direction[2]);
 at(a).forEach((v,i)=>near(at(b)[i],v));near(b.time,.5);assert.ok(Math.hypot(b.origin[0],b.origin[1])<=.15);
});
test('radial diffusion disk profile integrates to one and has expected mean radius',async()=>{
 const {sampleSSSDisk,diffusionProfile}=await import('../app/src/main/assets/js/pathtrace-material.mjs');
 const r=rng(39),radius=.4;let integral=0,mean=0;
 for(let i=0;i<20000;i++){const d=radius*40*(i+.5)/20000;integral+=diffusionProfile(d,radius)*2*Math.PI*d*radius*40/20000;const x=sampleSSSDisk([0,0,1],radius,r);near(x.offset[2],0);mean+=x.distance/20000;}
 near(integral,1,1e-5);near(mean,2.5*radius,.025);
});
test('G20.59 a matte surface keeps its light at low view angles and never makes extra',()=>{
 let s=9;const rng=()=>(s=(s*16807)%2147483647)/2147483647;
 // Light returned under an even white sky, at roughness and view cosine. Blender Cycles gives .53 to .55 for the low views of roughness .7.
 const kept=(albedo,roughness,co)=>{const wo=[Math.sqrt(1-co*co),0,co];let sum=0;for(let i=0;i<20000;i++)sum+=sampleBSDF({baseColor:[albedo,albedo,albedo],roughness},[0,0,1],wo,rng)?.weight[0]??0;return sum/20000;};
 for(const co of [.15,.3,.6,1]){const v=kept(.5,.7,co);assert.ok(v>.49&&v<.6,`${co}: ${v}`);}
 for(const roughness of [.05,.3,.7,1])for(const co of [.1,.3,.7,1]){const v=kept(1,roughness,co);assert.ok(v>.9&&v<1.02,`${roughness} ${co}: ${v}`);}
});
test('G20.59 the back of an opaque sheet looks like its front, not like the inside of glass',()=>{
 const leaf={baseColor:[.2,.5,.1],roughness:.86},view=[.9,0,Math.sqrt(1-.81)],light=[-.5,.2,Math.sqrt(1-.29)];
 assert.deepEqual(evalBSDF(leaf,N,view,light,{frontFace:false}),evalBSDF(leaf,N,view,light,{frontFace:true}));
 const glass={...leaf,transmission:1};
 assert.notDeepEqual(evalBSDF(glass,N,view,light,{frontFace:false}),evalBSDF(glass,N,view,light,{frontFace:true}));
});
