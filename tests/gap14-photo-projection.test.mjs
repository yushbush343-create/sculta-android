import test from 'node:test';
import assert from 'node:assert/strict';
import {projectPhotographs} from '../app/src/main/assets/js/ai-texture-projection.mjs';
const im=(r,g,b)=>({width:16,height:16,data:Uint8ClampedArray.from({length:1024},(_,i)=>[r,g,b,255][i%4])});
const attr=(a,n)=>({count:a.length/n,itemSize:n,getX:i=>a[i*n],getY:i=>a[i*n+1],getZ:i=>a[i*n+2]});
const mesh=(p,u)=>({attributes:{position:attr(p,3),uv:attr(u,2)}});
const p=[0,0,1,1,0,1,0,1,1,0,0,0,1,0,0,0,1,0],uv=[.05,.05,.45,.05,.05,.95,.55,.05,.95,.05,.55,.95];
test('front view projects visible triangle, leaves occluded surface untouched',()=>{
 const base=new Uint8ClampedArray(128*128*4).fill(27);
 const out=projectPhotographs(mesh(p,uv),128,base,[{axis:'+Z',image:im(240,20,10)}],{padding:0});
 assert.equal(out.data[(20*128+20)*4],240);
 assert.equal(out.data[(20*128+90)*4],27);
 assert.ok(out.metrics.projectedTexels>2000);
 assert.ok(out.metrics.unobservedTexels>2000);
 assert.equal(base[(20*128+20)*4],27);
});
test('opposite geometric normals and overlapping charts are guarded',()=>{
 const reversed=[...p.slice(0,9),0,0,0,0,1,0,1,0,0];
 const out=projectPhotographs(mesh(reversed,[...uv.slice(0,6),...uv.slice(0,6)]),128,new Uint8ClampedArray(65536),[{axis:'+Z',image:im(255,0,0)}]);
 assert.ok(out.metrics.overlapTexels>2000);
 assert.equal(out.metrics.projectedTexels,0);
 assert.throws(()=>projectPhotographs(mesh(p,uv),128,new Uint8ClampedArray(65536),[{axis:'bad',image:im(1,2,3)}]));
});
test('two visible orthographic photos blend by squared incidence and respect transparent source',()=>{
 const geometry=mesh([0,0,0,0,1,0,-1,0,1],[0,0,1,0,0,1]);
 const base=new Uint8ClampedArray(65536);
 const views=[{axis:'+X',image:im(200,0,0)},{axis:'+Z',image:im(0,0,200)}];
 let out=projectPhotographs(geometry,128,base,views,{padding:0});
 assert.deepEqual(Array.from(out.data.slice((10*128+10)*4,(10*128+10)*4+4)),[100,0,100,255]);
 for(let i=3;i<views[0].image.data.length;i+=4)views[0].image.data[i]=0;
 out=projectPhotographs(geometry,128,base,views,{padding:0});
 assert.deepEqual(Array.from(out.data.slice((10*128+10)*4,(10*128+10)*4+4)),[0,0,200,255]);
});
test('calibrated perspective uses exact occlusion and frame rejection',()=>{
 const base=new Uint8ClampedArray(128*128*4).fill(27);
 const geometry=mesh(p,uv);
 const calibration={position:[.5,.5,3],right:[1,0,0],up:[0,1,0],forward:[0,0,-1],fx:1.5,fy:1.5,cx:.5,cy:.5};
 const out=projectPhotographs(geometry,128,base,[{axis:'+Z',image:im(240,20,10),calibration}],{padding:0});
 assert.equal(out.data[(20*128+20)*4],240);
 assert.equal(out.data[(20*128+90)*4],27);
 assert.ok(out.metrics.projectedTexels>1000);
 assert.throws(()=>projectPhotographs(geometry,128,base,[{axis:'+Z',image:im(240,20,10),calibration:{...calibration,right:[1,1,0]}}]));
});
test('explicit seam equalization touches only mutually observed chart pairs',()=>{
 const geometry=mesh([0,0,0,1,0,0,0,1,0,1,0,0,1,1,0,0,1,0],[.05,.05,.45,.05,.05,.95,.55,.05,.95,.95,.55,.95]);
 const image=im(200,0,0);for(let i=0;i<image.data.length;i+=4){image.data[i]=i%60;image.data[i+1]=200;}
 const result=projectPhotographs(geometry,128,new Uint8ClampedArray(65536),[{axis:'+Z',image}],{padding:0,equalizeSeams:true});
 assert.ok(result.metrics.seamPairs>0);
 const a=result.metrics;
 assert.ok(a.seamTexels>0);
 assert.equal(a.overlapTexels,0);
});
test('indexed vertex-buffer storage is bounded independently of triangle count',()=>{
 const position={count:90001,itemSize:3,getX:i=>i===1?1:0,getY:i=>i===2?1:0,getZ:()=>0};
 const uv={count:position.count,itemSize:2,getX:position.getX,getY:position.getY};
 const g={attributes:{position,uv},index:{count:3,getX:i=>i}};
 assert.throws(()=>projectPhotographs(g,128,new Uint8ClampedArray(65536),[{axis:'+Z',image:im(1,2,3)}]),/bounded/i);
});
