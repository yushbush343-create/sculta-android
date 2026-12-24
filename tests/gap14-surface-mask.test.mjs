import test from 'node:test';
import assert from 'node:assert/strict';
import {generateSurfaceTexture,blendSurfaceRegion} from '../app/src/main/assets/js/ai-texture-surface.mjs';
const attr=(a,n)=>({count:a.length/n,itemSize:n,getX:i=>a[i*n],getY:i=>a[i*n+1],getZ:i=>a[i*n+2]});
const geometry={attributes:{position:attr([0,0,0,1,0,0,0,1,0,1,0,0,1,1,.4,0,1,0],3),uv:attr([.05,.05,.45,.05,.05,.95,.55,.05,.95,.95,.55,.95],2)}};
test('surface region preserves protected bytes and geometry-aware metadata',()=>{
 const input={prompt:'wood',size:128},base=generateSurfaceTexture(geometry,input),next=generateSurfaceTexture(geometry,{...input,prompt:'rough stone'});
 const mask=new Uint8ClampedArray(128*128);mask.fill(255,128*5,128*120);
 const result=blendSurfaceRegion(geometry,base,next,mask);
 assert.equal(result.method,'surface-regional-blend');assert.ok(result.surfaceMetrics.changed>0);
 for(const key of Object.keys(result.maps))for(let p=0;p<mask.length;p++)if(!mask[p])assert.deepEqual(result.maps[key].slice(p*4,p*4+4),base.maps[key].slice(p*4,p*4+4));
 assert.ok(result.surfaceMetrics.meanSeamDelta<=Math.max(base.surfaceMetrics.meanSeamDelta,next.surfaceMetrics.meanSeamDelta)+1);
});
