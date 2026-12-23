// Compare exact position recomposition only; excludes normal/GPU work.
import assert from 'node:assert/strict';
import {compose,composeLayerVertices} from '../app/src/main/assets/js/sculpt-layers.mjs';
const n=40000,base=Float32Array.from({length:n*3},(_,i)=>Math.sin(i));
const state={base,items:Array.from({length:8},(_,layer)=>({opacity:.9,
 delta:Float32Array.from(base,(v,i)=>i%7===layer%7?v/1024:0)}))};
const vertices=Uint32Array.from({length:128},(_,i)=>i*307);
const runs=[[],[]],full=compose(state),local=full.slice();
let result;
for(let i=-10;i<41;i++)for(const k of (i%2?[1,0]:[0,1])){
 const start=performance.now();
 if(k)composeLayerVertices(local,state,vertices);
 else result=compose(state);
 if(i>=0)runs[k].push(performance.now()-start);
}
assert.deepEqual(local,result);
console.log(JSON.stringify({vertices:n,touched:vertices.length,exact:true,
 medianMs:runs.map(a=>+a.sort((x,y)=>x-y)[20].toFixed(3))}));
