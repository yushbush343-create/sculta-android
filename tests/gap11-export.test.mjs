import test from 'node:test';
import assert from 'node:assert/strict';
import {splitForStudio} from '../app/src/main/assets/js/pg-export.mjs';
test('triangle cap splits by actual referenced vertices, retaining UV and RGB values',()=>{
 const count=21003,n=count*3,p=new Float32Array(n*3),uv=new Float32Array(n*2), colors=new Float32Array(n*3), ix=Uint32Array.from({length:n},(_,i)=>i);
 for(let i=0;i<n;i++){p[i*3]=Math.floor(i/3);p[i*3+1]=i%3===1?1:0;p[i*3+2]=i%3===2?1:0;uv[i*2]=i%3/2;colors[i*3+1]=i%3/2;}
 const part={positions:p,indices:ix,uv,colors,material:'terrain'};
 const out=splitForStudio({parts:[part],metadata:{seed:2}});
 assert.equal(out.parts.length,2);assert.equal(out.parts.reduce((n,p)=>n+p.indices.length/3,0),count);
 assert.ok(out.parts.every(p=>p.indices.length/3<=20000&&p.uv.length===p.positions.length/3*2));
 assert.deepEqual(out.parts[1].colors.slice(0,9),colors.slice(20000*9,20000*9+9));assert.equal(out.metadata.seed,2);
});
