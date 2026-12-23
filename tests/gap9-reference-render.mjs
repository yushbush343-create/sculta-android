// Reproducible original fixtures for the actual CPU renderer, no external assets.
// node tests/gap9-reference-render.mjs /tmp/gap9-reference [width=80] [spp=24] [referenceSpp=96]
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {snapshotTraceScene} from '../app/src/main/assets/js/pathtrace-scene.mjs';
import {PathTraceSession} from '../app/src/main/assets/js/pathtrace-core.mjs';
import {evaluateCompositor} from '../app/src/main/assets/js/render-compositor.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {deflateSync} from 'node:zlib';
import assert from 'node:assert/strict';
// Thresholds established before this verification: sampling brightness agreement ≤5%;
 // noisy low-spp normalized RMSE ≤1.0 is a smoke test, NOT production convergence.
const thresholds={relativeMeanError:.05,normalizedRMSE:1};
const out=process.argv[2]??'/tmp/gap9-reference', width=Number(process.argv[3]??80), height=Math.round(width*.75),spp=Number(process.argv[4]??24),reference=Number(process.argv[5]??96);
assert.ok(width>=16&&width<=256&&spp>=4&&reference>spp&&reference<=2048);mkdirSync(out,{recursive:true});
const rgb=c=>new T.Color(...c);
function mat(color,opts={}){return new T.MeshPhysicalMaterial({color:rgb(color),roughness:.7,...opts});}
function box(s,p,size,m){const o=new T.Mesh(new T.BoxGeometry(...size),m);o.position.set(...p);s.add(o);return o;}
function ball(s,p,r,m){const o=new T.Mesh(new T.SphereGeometry(r,20,12),m);o.position.set(...p);s.add(o);return o;}
function lamp(s,p,size,emission){return box(s,p,size,mat([0,0,0],{emissive:rgb(emission),emissiveIntensity:1}));}
function cam(p=[0,1.4,6],look=[0,1.2,0]){const c=new T.PerspectiveCamera(36,width/height,.01,50);c.position.set(...p);c.lookAt(...look);return c;}
function stage(){const scene=new T.Scene();box(scene,[0,-.12,0],[8,.24,8],mat([.48,.49,.52]));box(scene,[0,2,-3],[8,4,.15],mat([.34,.39,.44]));lamp(scene,[-1.7,3.3,1],[1.8,.1,2], [7,6.1,5.3]);return scene;}
function packet(s,c){const p=snapshotTraceScene(s,c);p.environment=[.045,.055,.075];return p;}
function cornell(){const s=new T.Scene(),white=mat([.7,.7,.7]);box(s,[0,-.05,0],[4,.1,4],white);box(s,[0,4.05,0],[4,.1,4],white);box(s,[0,2,-2.05],[4,4,.1],white);box(s,[-2.05,2,0],[.1,4,4],mat([.65,.05,.04]));box(s,[2.05,2,0],[.1,4,4],mat([.05,.5,.08]));box(s,[-.65,.7,-.4],[1.1,1.4,1.1],white).rotation.y=.23;box(s,[.75,1.1,-.7],[1.1,2.2,1.1],white).rotation.y=-.27;lamp(s,[0,3.91,0],[1,.1,1.3],[13,13,13]);const p=packet(s,cam([0,2,7],[0,1.9,0]));p.environment=[0,0,0];return p;}
function spheres(type){const s=stage();box(s,[-1.4,.6,-.7],[.65,1.2,.5],mat([.76,.15,.08]));box(s,[1.5,.4,-1],[.7,.8,.5],mat([.05,.48,.6]));const m=type==='mirror'?mat([.93,.93,.93],{metalness:1,roughness:0}):type==='glass'?mat([1,1,1],{transmission:1,roughness:0,ior:1.5,attenuationDistance:1.2,attenuationColor:rgb([.55,.88,.95])}):mat([.8,.48,.19],{metalness:1,roughness:.35});ball(s,[0,.94,0],.94,m);lamp(s,[2.3,1.65,1.6],[.14,1.8,1],[3.2,3.5,4.5]);return packet(s,cam([0,1.6,5.5],[0,1.05,0]));}
function emissive(){const s=stage();ball(s,[0,.8,-.4],.8,mat([0,0,0],{emissive:rgb([1,.14,.035]),emissiveIntensity:7}));box(s,[-1,.6,.4],[.7,1.2,.7],mat([.45,.45,.45]));box(s,[1,.85,-.2],[.7,1.7,.7],mat([.45,.45,.45]));const p=packet(s,cam());p.environment=[0,0,0];return p;}
function skin(spatial=false){const s=stage();const a=ball(s,[-.7,.75,0],.74,mat([.72,.32,.21],{roughness:.45})),b=ball(s,[.8,.75,0],.74,mat([.72,.32,.21],{roughness:.45}));a.name='Unmodified diffuse';b.name='Local SSS approximation';const p=packet(s,cam());const id=p.triangles.find(t=>t.name===b.name).material;Object.assign(p.materials[id],{subsurface:.48,subsurfaceColor:[1,.62,.38],thickness:.42,...(spatial?{subsurfaceRadius:.12}:{})});return p;}
function fog(){const s=new T.Scene();box(s,[0,-.1,0],[7,.2,7],mat([.35,.4,.45]));box(s,[0,2,-2.6],[6,4,.15],mat([.36,.41,.44]));for(const x of [-1.25,0,1.25])box(s,[x,1.45,-.2],[.25,2.9,.45],mat([.1,.11,.13]));const l=new T.DirectionalLight(rgb([1,.83,.65]),6);l.position.set(-4,4,-1);s.add(l);const p=packet(s,cam([0,1.8,6],[0,1.45,-.4]));p.volume={min:[-2.6,.01,-2.5],max:[2.6,3.8,2.5],extinction:.54,albedo:[.83,.83,.8],g:.27};return p;}
function foliage(){const s=stage();const bark=mat([.15,.075,.035]);box(s,[0,1.05,0],[.25,2.1,.23],bark);const leaf=mat([.19,.52,.075],{roughness:.86,side:T.DoubleSide});for(let i=0;i<45;i++){const a=i*2.399963,r=.45+.8*Math.sqrt((i%17)/17),y=1.8+.7*Math.sin(i*.61);const o=new T.Mesh(new T.PlaneGeometry(.62,.33),leaf);o.position.set(Math.cos(a)*r,y,Math.sin(a)*r);o.rotation.set(i*.39,i*.82,i*.31);s.add(o);}return packet(s,cam([0,1.8,5.8],[0,1.2,0]));}
function dof(){const s=stage();ball(s,[-.95,.5,1.3],.5,mat([.13,.47,.74]));ball(s,[.0,.68,0],.68,mat([.72,.18,.075]));ball(s,[1,.52,-1.25],.52,mat([.12,.65,.24]));const c=cam([0,1.5,5.5],[0,.65,0]),p=packet(s,c);Object.assign(p.camera,{focusDistance:5.56,apertureRadius:.17,apertureBlades:6});return p;}
const fixtures=[
 ['cornell',cornell,'Diffuse Cornell box / indirect transport'],
 ['mirror',()=>spheres('mirror'),'Ideal conductor reflection'],
 ['glass',()=>spheres('glass'),'Dielectric transmission and absorption'],
 ['rough-metal',()=>spheres('rough'),'GGX rough metal reflection'],
 ['emissive',emissive,'Emissive geometry indirect contribution'],
 ['skin-approx',()=>skin(false),'Local diffuse tint approximation; not spatial SSS'],
 ['skin-spatial',()=>skin(true),'Bounded approximate spatial diffusion; not random-walk SSS'],
 ['fog-shafts',fog,'Single bounded homogeneous participating medium'],
 ['foliage-shadows',foliage,'Original leaves with traced area shadows'],
 ['depth-of-field',dof,'Thin lens focus and bokeh']
];
function chunk(type,data){const name=Buffer.from(type),l=Buffer.alloc(4),c=Buffer.alloc(4);l.writeUInt32BE(data.length);let crc=0xffffffff;for(const byte of Buffer.concat([name,data])){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}c.writeUInt32BE((crc^0xffffffff)>>>0);return Buffer.concat([l,name,data,c]);}
function png(path,result){const hdr=Buffer.alloc(13);hdr.writeUInt32BE(width);hdr.writeUInt32BE(height,4);hdr[8]=8;hdr[9]=2;const raw=Buffer.alloc(height*(1+width*3));for(let y=0;y<height;y++)for(let x=0;x<width;x++)for(let c=0;c<3;c++){const a=Math.max(0,result[(y*width+x)*4+c]),tone=a/(1+a);raw[y*(width*3+1)+1+x*3+c]=Math.round((tone<=.0031308?12.92*tone:1.055*tone**(1/2.4)-.055)*255);}writeFileSync(path,Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',hdr),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]));}
const metrics=[];
for(const [id,f,label] of fixtures){
 if(process.env.G9_FIXTURE&&process.env.G9_FIXTURE!==id)continue;
 const p=f();if(process.env.G9_PACKETS_ONLY==='1'){writeFileSync(join(out,id+'.json'),JSON.stringify(p));continue;}const t=performance.now();const run=new PathTraceSession(p,{width,height,seed:123,maxDepth:6});run.renderPass({samples:spp});const a=run.result();const ms=performance.now()-t;png(join(out,id+'.png'),a.beauty);
 const ref=new PathTraceSession(p,{width,height,seed:321,maxDepth:6});ref.renderPass({samples:reference});const b=ref.result();png(join(out,id+'-reference.png'),b.beauty);writeFileSync(join(out,id+'-reference.rgba32f'),new Uint8Array(b.beauty.buffer));
 const denoiseGraph={version:1,nodes:['beauty','depth','normal','albedo'].map(id=>({id,type:'pass',params:{pass:id},inputs:{}})).concat([{id:'denoise',type:'denoise',inputs:{image:'beauty',depth:'depth',normal:'normal',albedo:'albedo'},params:{radius:3,colorSigma:.4,depthSigma:.22,normalSigma:.2,albedoSigma:.18}}]),output:'denoise'};
 const tp=performance.now(),d=evaluateCompositor(denoiseGraph,{width,height,passes:{beauty:a.beauty,depth:a.depth,normal:a.normals,albedo:a.albedo}}),denoiseMs=performance.now()-tp;png(join(out,id+'-denoised.png'),d);
 let denoiseSq=0;
 let sum=0,sumRef=0,mean=0,mse=0;for(let i=0;i<a.beauty.length;i++)if(i%4!==3){assert.ok(Number.isFinite(a.beauty[i])&&a.beauty[i]>=0);sum+=a.beauty[i];sumRef+=b.beauty[i];mse+=(a.beauty[i]-b.beauty[i])**2;denoiseSq+=(d[i]-b.beauty[i])**2;mean++;}
 metrics.push({id,label,width,height,spp,referenceSpp:reference,triangles:p.triangles.length,milliseconds:Math.round(ms),meanRGB:sum/mean,referenceMeanRGB:sumRef/mean,linearRMSE:Math.sqrt(mse/mean),normalizedRMSE:Math.sqrt(mse/mean)/Math.max(.0001,sumRef/mean),relativeMeanError:Math.abs(sum-sumRef)/Math.max(.0001,sumRef),denoisedLinearRMSE:Math.sqrt(denoiseSq/mean),denoiseMs:Math.round(denoiseMs),peakProcessRSS:process.resourceUsage().maxRSS*1024,backend:'Node CPU deterministic pathtrace',referenceBackend:'same implementation, independent seed, higher sample count; not external ground truth'});
 const m=metrics.at(-1);m.smokeThresholdPass=m.relativeMeanError<=thresholds.relativeMeanError&&m.normalizedRMSE<=thresholds.normalizedRMSE;
 console.log(id,m);writeFileSync(join(out,'metrics.json'),JSON.stringify({thresholds,fixtures:metrics,unimplemented:['smoke explosion (heterogeneous/Gap8 absent)','motion blur (separate tests/gap9-pathtrace-motion.test.mjs actual native shutter snapshots; no imported mixer/cloth/springs)','animated character with VFX (Gap8 absent)']},null,2));
}
