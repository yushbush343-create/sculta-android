// Same Math24 chain as reference.py. Host build and validation only.
import assert from 'node:assert/strict';
import {node,graph,shader} from '../../app/src/main/assets/js/surface-graph.mjs';

const times=[];
for(let trial=0;trial<12;trial++){
  const start=performance.now();
  const list=Array.from({length:24},(_,i)=>node(i%2?'add':'multiply','op'+i,
    i*190,0,{a:.25,b:i%2?.01:.9},i?{a:'op'+(i-1)}:{}));
  list.push(node('surface','out',4600,0,{}, {roughnessMap:'op23'}));
  const plan=shader(graph(list),'roughnessMap');
  times.push(performance.now()-start);
  assert.equal(plan.order.length,24);
}
console.log('Sculta Math24 host build / validate / GLSL emit (ms)',times.slice(1).sort((a,b)=>a-b)[5]);
