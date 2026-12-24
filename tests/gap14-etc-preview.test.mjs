import test from 'node:test';
import assert from 'node:assert/strict';
import {compareRgb,validateETCPreview} from '../app/src/main/assets/js/ai-texture-etc-preview.mjs';
test('ETC preview refuses incomplete chains and measures RGB fidelity',()=>{
 const levels=[];for(let n=128;n;n>>=1)levels.push({width:n,height:n,data:new Uint8Array(8*Math.ceil(n/4)**2)});
 assert.equal(validateETCPreview(levels,128),10936);
 assert.throws(()=>validateETCPreview(levels.slice(1),128));
 assert.throws(()=>compareRgb(new Float32Array([NaN,0,0,255]),new Float32Array(4)),/RGBA/);
 assert.throws(()=>compareRgb(new Uint8Array(256*256*4+4),new Uint8Array(256*256*4+4)),/RGBA/);
 assert.deepEqual(compareRgb(new Uint8Array([20,30,40,255,50,60,70,255]),new Uint8Array([20,40,40,255,50,60,70,255])),{meanAbsolute:10/6,maxAbsolute:10,rmse:Math.sqrt(100/6),pixels:2});
});
test('unrelated compressed levels cannot be considered acceptable and invalid source input fails before renderer',async()=>{
 const {compareETCPreview}=await import('../app/src/main/assets/js/ai-texture-etc-preview.mjs');
 const levels=[];for(let n=128;n;n>>=1)levels.push({width:n,height:n,data:new Uint8Array(8*Math.ceil(n/4)**2)});
 await assert.rejects(compareETCPreview({}, {size:128,maps:{map:new Uint8Array(4)},etcPreview:levels},{rendererFactory:()=>{throw Error('renderer should not be created');}}),/source pixels/);
});
