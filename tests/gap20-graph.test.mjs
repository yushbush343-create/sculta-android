// G20.28 and G20.29: large graphs re-run only what changed, and bad links are refused without losing the graph.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createEvaluator,normalizeGraph,GRAPH_LIMITS} from '../app/src/main/assets/js/pg-runtime.mjs';
import {registry} from '../app/src/main/assets/js/pg-registry.mjs';
import {createProject,parseProject,serializeProject} from '../app/src/main/assets/js/project-core.mjs';
import {createPgHistory,wireGraph} from '../app/src/main/assets/js/pg-editor.mjs';

const chain=n=>{
  const nodes=[{id:'n0',type:'box',params:{}}],edges=[];
  for(let i=1;i<n;i++){nodes.push({id:'n'+i,type:'transform',params:{translation:[.001,0,0]}});edges.push({from:['n'+(i-1),'geometry'],to:['n'+i,'geometry']});}
  return {version:1,seed:1,nodes,edges,output:['n'+(n-1),'geometry']};
};
const wide=(joins,fan)=>{ // One value feeds every scalar input of many boxes.
  const nodes=[{id:'v',type:'scalar',params:{value:1}}],edges=[];
  for(let i=0;i<joins;i++){nodes.push({id:'b'+i,type:'box',params:{}});for(const port of ['width','height','depth'])if(edges.length<fan)edges.push({from:['v','value'],to:['b'+i,port]});}
  return {version:1,seed:1,nodes,edges,output:['b0','geometry']};
};

for(const n of [129,256,GRAPH_LIMITS.nodes]) test(`${n} nodes: an edit re-runs only the nodes after it`,()=>{
  const g=chain(n),e=createEvaluator(registry); e.evaluate(g);
  const next=structuredClone(g); next.nodes[n-3].params.translation=[1,0,0];
  const cold=e.stats.misses,out=e.evaluate(next);
  assert.equal(cold,n); assert.equal(e.stats.misses-cold,3);
  assert.deepEqual(out,createEvaluator(registry).evaluate(next));
});
test('links past the old 1,024 work and the caps hold',()=>{
const big=wide(400,1000); big.nodes.push({id:'w',type:'scalar',params:{value:2}}); for(let i=334;i<400;i++) big.edges.push({from:['w','value'],to:['b'+i,'width']});
  assert.equal(big.edges.length,1066); assert.equal(normalizeGraph(big,registry).edges.length,1066);
  assert.equal(normalizeGraph(wide(342,GRAPH_LIMITS.fanOut),registry).edges.length,GRAPH_LIMITS.fanOut);
  assert.throws(()=>normalizeGraph(wide(342,GRAPH_LIMITS.fanOut+1),registry),e=>e.diagnostics[0].code==='fan-out'&&e.diagnostics[0].nodeId==='v');
  assert.throws(()=>normalizeGraph(chain(GRAPH_LIMITS.nodes+1),registry),/exceeds budget/);
});
test('a refused edit keeps the graph and its history',()=>{
  const full=chain(GRAPH_LIMITS.nodes),h=createPgHistory(full,g=>normalizeGraph(g,registry,{allowIncomplete:true})),before=h.get(),last='n'+(GRAPH_LIMITS.nodes-1);
  const link=(from,to)=>({...full,edges:[...full.edges.filter(e=>e.to[0]!==to[0]),{from,to}]});
  assert.throws(()=>h.commit(chain(GRAPH_LIMITS.nodes+1)),/exceeds budget/);
  assert.throws(()=>h.commit(link([last,'geometry'],['n1','geometry'])),/cycle/);
  assert.throws(()=>wireGraph(full,[last,'geometry'],['n1','geometry']),/cycle/);
  assert.throws(()=>h.commit(link(['n0','nope'],['n5','geometry'])),/Unknown socket/);
  assert.throws(()=>h.commit(link(['n0','geometry'],['n5','translation'])),/type mismatch/);
  assert.deepEqual(h.get(),before); assert.equal(h.canUndo(),false);
});
test('a full graph survives saving and reopening the project',()=>{
  const g=normalizeGraph(chain(GRAPH_LIMITS.nodes),registry),p=createProject({name:'Large',script:'box(1,1,1)',proceduralGraph:g});
  assert.deepEqual(parseProject(serializeProject(p)).proceduralGraph,g);
});
