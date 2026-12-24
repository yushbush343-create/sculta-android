import test from 'node:test';
import assert from 'node:assert/strict';
import {generateSurfaceTexture} from '../app/src/main/assets/js/ai-texture-surface.mjs';
const attr=(a,n)=>({count:a.length/n,itemSize:n,getX:i=>a[i*n],getY:i=>a[i*n+1],getZ:i=>a[i*n+2]});
const geometry={attributes:{position:attr([0,0,0,1,0,0,0,1,0,1,0,0,1,1,0,0,1,0],3),uv:attr([.05,.05,.45,.05,.05,.95,.55,.05,.95,.95,.55,.95],2)}};
test('surface recipe maps same geometric point across split UV charts with bounded coverage',()=>{
 const result=generateSurfaceTexture(geometry,{prompt:'weathered copper',size:128,seed:3});
 assert.equal(result.method,'surface-procedural');
 assert.ok(result.surfaceMetrics.covered>5000);
 assert.ok(result.surfaceMetrics.seamMeasurements>0);
 console.log(result.surfaceMetrics);
 assert.ok(result.surfaceMetrics.meanSeamDelta<5);
 const n=result.maps.normalMap;
 for(let i=0;i<n.length;i+=4)assert.ok(Math.abs(Math.hypot(n[i]/127.5-1,n[i+1]/127.5-1,n[i+2]/127.5-1)-1)<.015);
});
test('curved split charts preserve unit normals, scale invariant color, and reject overlapping UV writes',()=>{
 const points=[0,0,0,1,0,0,0,1,0,1,0,0,1,1,.4,0,1,0],uvs=[.05,.05,.45,.05,.05,.95,.55,.05,.95,.95,.55,.95];
 const geo=s=>({attributes:{position:attr(points.map(v=>v*s),3),uv:attr(uvs,2)}});
 const input={prompt:'rough stone',size:128,seed:3},base=generateSurfaceTexture(geo(1),input),tiny=generateSurfaceTexture(geo(1e-9),input),large=generateSurfaceTexture(geo(1e9),input);
 assert.deepEqual(base.maps,tiny.maps);assert.deepEqual(base.maps,large.maps);
 assert.ok(base.surfaceMetrics.meanSeamDelta<5);
 const n=base.maps.normalMap;for(let i=0;i<n.length;i+=4)assert.ok(Math.abs(Math.hypot(n[i]/127.5-1,n[i+1]/127.5-1,n[i+2]/127.5-1)-1)<.015);
 const overlap=geo(1);overlap.attributes.uv=attr([...uvs.slice(0,6),...uvs.slice(0,6)],2);
 assert.throws(()=>generateSurfaceTexture(overlap,input),/No valid UV texels/);
});
test('Float32 max-scale geometry has finite normalized surface, overflowing extent refuses',()=>{
 const p=[0,0,0,1,0,0,0,1,0,1,0,0,1,1,.4,0,1,0],uv=[.05,.05,.45,.05,.05,.95,.55,.05,.95,.95,.55,.95],make=q=>({attributes:{position:attr(q,3),uv:attr(uv,2)}});
 const input={prompt:'rough stone',size:128,seed:5},big=generateSurfaceTexture(make(Array.from(Float32Array.from(p,x=>x*3.4e38))),input);
 assert.ok(big.surfaceMetrics.covered>5000&&Number.isFinite(big.surfaceMetrics.meanSeamDelta));
 assert.throws(()=>generateSurfaceTexture(make([-Number.MAX_VALUE,0,0,Number.MAX_VALUE,0,0,0,1,0,...p.slice(9)]),input),/Degenerate surface/);
 assert.ok(big.surfaceMetrics.maxNormalLengthError<.015);
 assert.ok(big.surfaceMetrics.meanNormalLengthError<.01);
});
