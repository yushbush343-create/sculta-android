import test from 'node:test';
import assert from 'node:assert/strict';
import {createTraceScene,intersectTrace,intersectBrute,PathTraceSession} from '../app/src/main/assets/js/pathtrace-core.mjs';
const tri=(z,material=0,objectId=1)=>({positions:[-5,-5,z,5,-5,z,0,5,z],material,objectId});
const camera={position:[0,0,2],forward:[0,0,-1],up:[0,1,0],fov:40};
const base={triangles:[tri(0)],materials:[{baseColor:[.8,.7,.6],roughness:1,metalness:0}],lights:[],environment:[.3,.3,.3],camera};
test('BVH agrees with brute force on randomized shots including axis-aligned and misses',()=>{
 const scene=createTraceScene({...base,triangles:Array.from({length:100},(_,i)=>({positions:[i%10-5,Math.floor(i/10)-5,-i/30,i%10-4.4,Math.floor(i/10)-5,-i/30,i%10-5,Math.floor(i/10)-4.4,-i/30],material:0,objectId:i+1}))});
 let state=32;const rnd=()=>((state=Math.imul(1664525,state)+1013904223|0)>>>0)/4294967296;
 for(let i=0;i<250;i++){const o=[rnd()*12-6,rnd()*12-6,3],d=[i%2?rnd()*.2-.1:0,i%2?rnd()*.2-.1:0,-1]; const ray={origin:o,direction:d}; const a=intersectTrace(scene,ray),b=intersectBrute(scene,ray);assert.equal(a?.index,b?.index);if(a)assert.ok(Math.abs(a.t-b.t)<1e-8)}
});
test('deterministic progressive render, tiled order independent, AOVs and cancellation',()=>{
 const options={width:12,height:9,seed:42,maxDepth:3};
 const a=new PathTraceSession(base,options);a.renderPass({samples:4});
 const b=new PathTraceSession(base,options);for(let i=0;i<4;i++){b.renderPass({tile:{x:6,y:0,width:6,height:9}});b.renderPass({tile:{x:0,y:0,width:6,height:9}})}
 const x=a.result(),y=b.result();assert.deepEqual(x.beauty,y.beauty);assert.equal(x.samples,4);assert.ok(x.beauty.some(v=>v>0));assert.ok(x.depth.some(v=>v>1));assert.ok(x.objectIds.includes(1));assert.equal(x.beauty.length,432);assert.equal(x.normals.length,324);
 const ac=new AbortController(); ac.abort();assert.throws(()=>a.renderPass({signal:ac.signal}),/abort/i);assert.equal(a.result().samples,4);
});
test('emissive geometry primary and secondary light transport and finite data',()=>{
 const source={...base,materials:[{baseColor:[0,0,0],emission:[3,1,.25]}],environment:[0,0,0]};
 const a=new PathTraceSession(source,{width:5,height:5,seed:2});a.renderPass(); const o=a.result();assert.ok(o.beauty[0]>2);assert.ok(o.emission[0]>2);
 assert.throws(()=>createTraceScene({...base,triangles:[{...tri(0),positions:[0,0,0,0,0,0,0,0,0]}]}),/degenerate/i);
 assert.throws(()=>createTraceScene({...base,triangles:[tri(0,2)]}),/material/i);
});
test('bounded homogeneous fog transmission follows Beer-Lambert reference',()=>{
 const packet={...base,materials:[{baseColor:[0,0,0],emission:[1,1,1]}],environment:[0,0,0],volume:{min:[-10,-10,0],max:[10,10,1],extinction:1,albedo:[0,0,0],g:0}};
 const r=new PathTraceSession(packet,{width:1,height:1,seed:1,maxDepth:4});r.renderPass({samples:3000});const x=r.result().beauty[0];assert.ok(Math.abs(x-Math.exp(-1))<.035,'measured '+x);
});
test('bounded homogeneous fog scatters directional light even without surfaces',()=>{
 const packet={...base,triangles:[],environment:[0,0,0],lights:[{type:'directional',direction:[1,0,0],color:[8,8,8]}],volume:{min:[-1,-1,0],max:[1,1,1],extinction:1,albedo:[1,1,1],g:0}};
 const r=new PathTraceSession(packet,{width:3,height:3,seed:2,maxDepth:4});r.renderPass({samples:32});assert.ok(r.result().beauty.some((v,i)=>i%4!==3&&v>.01));
});
test('worker request emits bounded progress and deterministic result, can cancel mid-render',async()=>{
 const {runPathTraceRequest}=await import('../app/src/main/assets/js/pathtrace-worker.mjs');
 const options={width:8,height:8,samples:3,tileSize:4,seed:7};const progress=[];const a=await runPathTraceRequest({id:1,packet:base,options},p=>progress.push(p),{yieldControl:()=>Promise.resolve()});
 const b=new PathTraceSession(base,options).renderPass({samples:3}).result();assert.deepEqual(a.beauty,b.beauty);assert.equal(progress.at(-1).completed,12);assert.equal(progress.at(-1).total,12);assert.ok(progress.every((v,i)=>i===0||v.completed>progress[i-1].completed));
 const stop=new AbortController();await assert.rejects(runPathTraceRequest({id:2,packet:base,options},()=>{}, {signal:stop.signal,yieldControl:()=>{stop.abort();return Promise.resolve()}}),/abort/i);
});
test('spot angle bounds actual direct lighting, invalid light and camera rejected',()=>{
 const spot={type:'spot',position:[0,0,1],direction:[0,0,-1],angle:.25,penumbra:.1,color:[12,12,12]};
 const packet={...base,environment:[0,0,0],lights:[spot]};const camera={position:[0,0,2],forward:[0,0,-1],up:[0,1,0],fov:.1};const a=new PathTraceSession({...packet,camera},{width:1,height:1,seed:8}).renderPass({samples:16}).result();const b=new PathTraceSession({...packet,camera,lights:[{...spot,direction:[0,0,1]}]},{width:1,height:1,seed:8}).renderPass({samples:16}).result();assert.ok(a.beauty[0]>.01);assert.equal(b.beauty[0],0);
 assert.throws(()=>createTraceScene({...base,lights:[{type:'point',position:[0,0,NaN],color:[1,1,1]}]}),/light/i);
 assert.throws(()=>new PathTraceSession({...base,camera:{...base.camera,position:[NaN,0,0]}},{width:1,height:1}),/camera/i);
});
test('adaptive sampling stops constant pixels and reports finite variance',()=>{
 const packet={...base,materials:[{baseColor:[0,0,0],emission:[.5,.5,.5]}],environment:[0,0,0]};
 const a=new PathTraceSession(packet,{width:4,height:4,seed:1,maxDepth:2,adaptive:{minSamples:4,relativeError:.05}}).renderPass({samples:32}).result();
 assert.equal(a.samples,4);assert.equal(a.maxSamples,4);assert.equal(a.convergedPixels,16);assert.equal(a.sampleCounts[0],4);assert.equal(a.variance[0],0);
 assert.throws(()=>new PathTraceSession(base,{width:4,height:4,memoryBudget:100}),/memory/i);
});
test('motion shutter packet averages actual scene samples and central AOV',async()=>{
 const {runPathTraceRequest}=await import('../app/src/main/assets/js/pathtrace-worker.mjs');
 const packets=[0,1,2].map(i=>({...base,materials:[{baseColor:[0,0,0],emission:[i,0,0]}],environment:[0,0,0],triangles:[tri(i===1?0:-.2,0,i+2)]}));
 const r=await runPathTraceRequest({id:4,packet:packets[1],packets,options:{width:1,height:1,samples:3,tileSize:1}},()=>{}, {yieldControl:()=>Promise.resolve()});assert.equal(r.beauty[0],1);assert.equal(r.objectIds[0],3);assert.equal(r.shutterPackets,3);
});
test('spatial SSS samples same-object displaced exit and rejects other objects',async()=>{
 const {sampleSubsurfaceExit}=await import('../app/src/main/assets/js/pathtrace-core.mjs');
 const material={baseColor:[.9,.7,.5],subsurface:.5,subsurfaceRadius:.1};const scene=createTraceScene({...base,materials:[material]});const t=scene.triangles[0];const s={point:[0,0,0],g:[0,0,1],triangle:t,m:scene.materials[0]};const exit=sampleSubsurfaceExit(scene,s,()=>.4);
 assert.ok(exit);assert.ok(Math.hypot(...exit.point)>.01);assert.equal(exit.triangle.objectId,1);
 assert.equal(sampleSubsurfaceExit(scene,{...s,triangle:{...t,objectId:99}},()=>.4),null);
 const lit={...base,materials:[material],lights:[{type:'directional',direction:[.2,0,1],color:[2,2,2]}]};const a=new PathTraceSession(lit,{width:2,height:2}).renderPass({samples:8}).result();assert.ok(a.beauty.every(Number.isFinite));
});
test('linear HDR reference metrics have exact analytical error and reject invalid buffers',async()=>{
 const {compareRenderQuality}=await import('../app/src/main/assets/js/pathtrace-core.mjs');
 const x={width:1,height:1,beauty:Float32Array.of(0,0,0,1)},y={width:1,height:1,beauty:Float32Array.of(1,1,1,0)};
 const m=compareRenderQuality(x,y,{peak:2});assert.equal(m.mse,1);assert.equal(m.rmse,1);assert.equal(m.mae,1);assert.equal(m.relativeRmse,1);assert.ok(Math.abs(m.psnr-6.020599913)<1e-9);
 assert.equal(compareRenderQuality(x,x).psnr,Infinity);assert.throws(()=>compareRenderQuality(x,{...y,beauty:[NaN,0,0,1]}),/nonfinite/i);
});
test('HDR environment importance distribution normalized and strongly favors bright pixels',async()=>{
 const {sampleEnvironmentLight,environmentDirectionPdf}=await import('../app/src/main/assets/js/pathtrace-core.mjs');
 const env={width:2,height:1,channels:3,data:Float32Array.of(10,10,10,1,1,1)};
 const scene=createTraceScene({...base,environmentMap:env,environment:[0,0,0]});let state=12;const rng=()=>((state=Math.imul(1664525,state)+1013904223|0)>>>0)/4294967296;let bright=0;
 for(let i=0;i<5000;i++){const x=sampleEnvironmentLight(scene,rng);if(x.direction[2]<0)bright++;assert.ok(Math.abs(x.pdf-environmentDirectionPdf(scene,x.direction))<1e-8)}
 assert.ok(bright/5000>.8&&bright/5000<.96,bright/5000);
});
test('region render matches whole-frame exact coordinates and samples without seams',()=>{
 const opts={width:12,height:6,seed:17,maxDepth:3,aoSamples:4};const complete=new PathTraceSession(base,opts).renderPass({samples:3}).result();
 for(const region of [{x:0,y:0,width:6,height:6},{x:6,y:0,width:6,height:6}]){
 const r=new PathTraceSession(base,{...opts,region}).renderPass({samples:3}).result();
 assert.equal(r.width,6);assert.equal(r.height,6);assert.equal(r.frameWidth,12);
 for(let y=0;y<6;y++){assert.deepEqual(r.beauty.subarray(y*24,(y+1)*24),complete.beauty.subarray((y*12+region.x)*4,(y*12+region.x+6)*4));assert.deepEqual(r.ao.subarray(y*6,(y+1)*6),complete.ao.subarray(y*12+region.x,y*12+region.x+6));}}
 const high=new PathTraceSession(base,{width:7680,height:4320,region:{x:7000,y:4000,width:32,height:32},memoryBudget:4*1024*1024});assert.ok(high.estimatedBytes<4*1024*1024);high.renderPass();
});
test('traced AO separate pass, occluding geometry lowers visibility but does not alter beauty when toggled',()=>{
 const plate={positions:[-5,-5,.5,0,5,.5,5,-5,.5],material:0,objectId:2};
 const packet={...base,camera:{position:[0,0,.25],forward:[0,0,-1],up:[0,1,0],fov:20},triangles:[tri(0),plate]};
 const opts={width:4,height:4,seed:1,maxDepth:3};const a=new PathTraceSession(packet,{...opts,aoSamples:64,aoDistance:1}).renderPass({samples:4}).result(),b=new PathTraceSession(packet,opts).renderPass({samples:4}).result();
 assert.deepEqual(a.beauty,b.beauty);assert.ok(a.ao.every(v=>v<.5));assert.equal(b.ao,undefined);
});
test('streamed scanline strips preserve exact full render bytes and await sink backpressure',async()=>{
 const {renderPathTraceStrips}=await import('../app/src/main/assets/js/pathtrace-worker.mjs');const options={width:7,height:5,samples:3,seed:3,tileSize:2};
 const full=new PathTraceSession(base,options).renderPass({samples:3}).result();const bytes=[];let expectedY=0,inSink=false;
 const metrics=await renderPathTraceStrips({id:1,packet:base,options},async r=>{assert.equal(inSink,false);inSink=true;assert.equal(r.y,expectedY);expectedY+=r.height;await Promise.resolve();bytes.push(...r.beauty);inSink=false},{stripHeight:2,yieldControl:()=>Promise.resolve()});
 assert.deepEqual(Float32Array.from(bytes),full.beauty);assert.equal(metrics.strips,3);assert.equal(metrics.height,5);
});
test('finite emissive area geometry casts penumbra while delta point casts a hard shadow',()=>{
 const quad=(x0,x1,y0,y1,z,material,objectId)=>[
 {positions:[x0,y0,z,x1,y0,z,x1,y1,z],material,objectId},
 {positions:[x0,y0,z,x1,y1,z,x0,y1,z],material,objectId}];
 const camera={position:[0,0,.5],forward:[0,0,-1],up:[0,1,0],orthographic:true,orthoWidth:4,orthoHeight:.2};
 const mats=[{baseColor:[.9,.9,.9],roughness:1},{baseColor:[0,0,0],roughness:1},{baseColor:[0,0,0],emission:[15,15,15]}];
 const surfaces=[...quad(-5,5,-5,5,0,0,1),...quad(-5,0,-5,5,1,1,2)];
 const source={camera,materials:mats,environment:[0,0,0],lights:[],triangles:[...surfaces,...quad(-1,1,-1,1,2,2,3)]};
 const options={width:9,height:1,seed:23,maxDepth:1};
 const area=new PathTraceSession(source,options).renderPass({samples:1024}).result().beauty;
 const point=new PathTraceSession({...source,triangles:surfaces,lights:[{type:'point',position:[0,0,2],color:[40,40,40]}]},options).renderPass({samples:1024}).result().beauty;
 assert.ok(area[0]<.01);assert.ok(area[32]>.1);assert.ok(area[12]>.05&&area[12]<area[20],JSON.stringify(Array.from(area).filter((_,i)=>i%4===0)));assert.ok(point[8]<.01);assert.ok(point[24]>.1);
});
