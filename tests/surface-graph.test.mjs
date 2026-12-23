import test from 'node:test';
import assert from 'node:assert/strict';
import {node,graph,validateGraph,editGraph,shader,GraphHistory,registry} from '../app/src/main/assets/js/surface-graph.mjs';

const sample=()=>graph([
  node('surface','out',440,0,{}, {map:'pigment',roughnessMap:'grain',normalMap:'grain'}),
  node('ramp','pigment',220,0,{}, {factor:'grain'}),
  node('noise','grain',0,0,{seed:86})
]);
test('typed shader graph round trips out of order, shares subexpressions and trims orphan nodes',()=>{
  const g=sample();
  g.nodes.push(node('image','unused'));
  const original=JSON.stringify(g);
  const plan=shader(JSON.parse(original),'map');
  assert.deepEqual(plan.order,['grain','pigment']);
  assert.equal(plan.image,false);
  assert.match(plan.source,/^#version 300 es/);
  assert.equal(shader(g,'roughnessMap').order.length,1);
  assert.match(shader(g,'normalMap').source,/normalize/);
  assert.equal(JSON.stringify(g),original);
  assert.throws(()=>shader(g,'aoMap'),/connect/i);
});
test('node edits fail atomically with useful port and cycle diagnostics, even on detached branches',()=>{
  let g=sample();
  const change=op=>editGraph(g,op);
  assert.throws(()=>change({id:'out',port:'map',from:'grain'}),/out.map.*color/);
  assert.throws(()=>change({id:'out',port:'roughnessMap',from:'missing'}),/missing/);
  assert.throws(()=>change({id:'out',port:'__proto__',from:'grain'}),/port/);
  assert.deepEqual(g,sample());
  g=change({add:node('add','a')});
  g=change({add:node('multiply','b')});
  g=change({id:'a',port:'a',from:'b'});
  assert.throws(()=>change({id:'b',port:'b',from:'a'}),/cycle/i);
  g=change({id:'out',port:'map',from:null});
  assert.equal(g.nodes[0].links.map,undefined);
  g=change({remove:'grain'});
  assert.deepEqual(g.nodes[0].links,{});
  assert.deepEqual(g.nodes[1].links,{});
  assert.throws(()=>change({remove:'out'}),/surface/i);
});
test('reject untrusted graph data before creating shader code, including unknown versions and excessive work',()=>{
  for(const corrupt of [
    g=>g.version=2,g=>g.nodes[1].id='out',g=>g.nodes[1].id='constructor',
    g=>g.nodes[1].params.low='red; discard;',g=>g.nodes[2].params.seed=Infinity,
    g=>g.nodes[2].params.scale=-1,g=>g.nodes[1].type='toString',g=>g.nodes[0].x=NaN,
    g=>g.nodes[2].params.octaves=9,g=>g.nodes[1].extra='string',
    g=>g.nodes.push(...Array.from({length:100},(_,i)=>node('value','n'+i)))
  ]){
    const g=sample();corrupt(g);
    assert.throws(()=>shader(g,'map'));
  }
  assert.throws(()=>shader(sample(),'constructor'));
});
test('history records moves, bounds retained edits and discards redo after a fork',()=>{
  const h=new GraphHistory(sample(),2);
  for(const x of [1,2,3])h.edit({id:'grain',x,y:0});
  assert.equal(h.undo(),true);
  assert.equal(h.value.nodes[2].x,2);
  assert.equal(h.undo(),true);
  assert.equal(h.undo(),false);
  assert.equal(h.redo(),true);
  h.edit({id:'grain',param:'seed',value:101});
  assert.equal(h.redo(),false);
  assert.equal(h.value.nodes[2].params.seed,101);
  assert.throws(()=>h.edit({id:'grain',param:'seed',value:-2}));
  assert.equal(h.value.nodes[2].params.seed,101);
});
test('every registered operation can be instantiated and compiled into a typed path',()=>{
  for(const [type,def] of Object.entries(registry)){
    if(type==='surface')continue;
    const g=sample(),n=node(type,'added');
    g.nodes.push(n);
    if(def.output==='uv')g.nodes[2].links.uv=n.id;
    else if(def.output==='scalar')g.nodes[1].links.factor=n.id;
    else g.nodes[0].links.map=n.id;
    validateGraph(g);
    assert(shader(g,'map').order.includes(n.id),type);
  }
});
