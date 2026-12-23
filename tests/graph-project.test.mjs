import test from 'node:test';
import assert from 'node:assert/strict';
import {createProject,updateProject,serializeProject,parseProject} from '../app/src/main/assets/js/project-core.mjs';
const graphDraft={version:1,nodes:[{id:'a',type:'clip',clip:0,x:8,y:8}],output:'a',name:'Mix',duration:1,fps:30};
test('project restores editable graph independently and supports clearing',()=>{
 const p=createProject({name:'Mix',script:'box(1,1,1)',graphDraft});
 assert.deepEqual(parseProject(serializeProject(p)).graphDraft,graphDraft);
 assert.equal(updateProject(p,{graphDraft:null}).graphDraft,undefined);
 assert.throws(()=>updateProject(p,{graphDraft:{...graphDraft,version:7}}),/graph/i);
 assert.throws(()=>updateProject(p,{graphDraft:{...graphDraft,nodes:Array(1000).fill(graphDraft.nodes[0])}}),/graph/i);
});

test('draft rejects unusable blend fields from projects',()=>{
 const nodes=[...graphDraft.nodes,{id:'b',type:'blend',a:'a',b:'a',weight:'oops',x:1,y:1}];
 assert.throws(()=>createProject({name:'Mix',script:'box(1,1,1)',graphDraft:{...graphDraft,nodes}}),/graph/i);
});

test('two-state graph bakes timed changes and preserves source clips',async()=>{
 const {compileDraft}=await import('../app/src/main/assets/js/compile-draft.mjs');
 const {bakeGraph}=await import('../app/src/main/assets/js/clip-graph.mjs');
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const clips=[0,1].map(x=>new T.AnimationClip('source',1,[new T.NumberKeyframeTrack('hip.value',[0,1],[x,x])]));
 const draft={...graphDraft,output:'m',nodes:[...graphDraft.nodes,{id:'b',type:'clip',clip:1,x:0,y:50},
   {id:'m',type:'machine',a:'a',b:'b',x:120,y:30,start:.2,exit:.3,duration:.2,stop:.7}]};
 const graph=compileDraft(draft);
 const values=bakeGraph(graph,clips).tracks[0].values;
 assert.equal(values[6],0);
 assert.ok(Math.abs(values[12]-.5)<1e-6);
 assert.equal(values[18],1);
 assert.equal(values[30],0);
 assert.equal(draft.nodes[2].type,'machine');
 assert.throws(()=>compileDraft({...draft,nodes:draft.nodes.map(n=>n.id==='m'?{...n,b:'m'}:n)}),/clip/i);
});
