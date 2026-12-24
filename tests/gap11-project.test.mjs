import test from 'node:test';
import assert from 'node:assert/strict';
import {createProject,parseProject,serializeProject,updateProject} from '../app/src/main/assets/js/project-core.mjs';
const graph={version:1,seed:8,nodes:[{id:'shape',type:'box',x:0,y:0,params:{width:3,height:1,depth:2}}],edges:[],output:['shape','geometry']};
test('procedural graph survives a graph-only SCP5 project, update and explicit removal',()=>{
 const p=createProject({name:'Procedural',script:'box(1,1,1)',proceduralGraph:graph});
 assert.deepEqual(parseProject(serializeProject(p)).proceduralGraph,graph);
 assert.deepEqual(updateProject(p,{name:'New'}).proceduralGraph,graph);
 assert.equal(updateProject(p,{proceduralGraph:null}).proceduralGraph,undefined);
});
test('bad procedural graph cannot enter project document',()=>{
 assert.throws(()=>createProject({name:'Bad',script:'box(1,1,1)',proceduralGraph:{...graph,seed:-1}}),/seed/i);
});

test('graph-only projects allow empty script, old projects still reject it',()=>{
 const p=createProject({name:'Draft',script:'',proceduralGraph:graph});
 assert.equal(parseProject(serializeProject(p)).script,'');
 assert.throws(()=>createProject({name:'Draft',script:''}),/empty/i);
 assert.throws(()=>updateProject(p,{proceduralGraph:null}),/empty/i);
});

test('projects saved before the rename still open, and motion settings keep their own name',()=>{
 const old={...parseProject(serializeProject(createProject({name:'Old',script:'',proceduralGraph:graph})))};
 old.procedural=old.proceduralGraph;delete old.proceduralGraph;
 assert.deepEqual(parseProject(JSON.stringify(old)).proceduralGraph,graph);
 const motion={version:1,saved:[{name:'walk',settings:{segments:[{duration:1}]}}]};
 const both=updateProject(createProject({name:'Both',script:'',proceduralGraph:graph}),{procedural:motion});
 assert.deepEqual(both.procedural,motion);assert.deepEqual(both.proceduralGraph,graph);
});
