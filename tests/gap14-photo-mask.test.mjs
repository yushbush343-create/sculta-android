import test from 'node:test';
import assert from 'node:assert/strict';
import {projectPhotographs} from '../app/src/main/assets/js/ai-texture-projection.mjs';
const attr=(a,n)=>({count:a.length/n,itemSize:n,getX:i=>a[i*n],getY:i=>a[i*n+1],getZ:i=>a[i*n+2]});
const geo={attributes:{position:attr([0,0,0,1,0,0,0,1,0,1,0,0,1,1,.4,0,1,0],3),uv:attr([.05,.05,.45,.05,.05,.95,.55,.05,.95,.95,.55,.95],2)}};
const im=(r,g,b)=>({width:32,height:32,data:Uint8ClampedArray.from({length:32*32*4},(_,i)=>[r,g,b,255][i%4])});
test('masked projected colors preserve protected pixels and restrict paired seam edits',()=>{
 const size=128,base=new Uint8ClampedArray(size*size*4).fill(47),mask=new Uint8ClampedArray(size*size);
 for(let y=5;y<120;y++)for(let x=0;x<55;x++)mask[y*size+x]=255;
 const cam={position:[.5,.5,3],right:[1,0,0],up:[0,1,0],forward:[0,0,-1],fx:1.5,fy:1.5,cx:.5,cy:.5},views=[{axis:'+Z',image:im(240,20,10),calibration:cam},{axis:'+X',image:im(10,20,240),calibration:{...cam,position:[.6,.5,3]}}];
 const result=projectPhotographs(geo,size,base,views,{mask,equalizeSeams:true});
 assert.ok(result.metrics.changedTexels>1000&&result.metrics.seamRestricted>0);
 for(let i=0;i<mask.length;i++)if(!mask[i])assert.deepEqual(result.data.slice(i*4,i*4+4),base.slice(i*4,i*4+4));
 assert.throws(()=>projectPhotographs(geo,size,base,views,{mask:new Float32Array(size*size)}),/mask/i);
});
