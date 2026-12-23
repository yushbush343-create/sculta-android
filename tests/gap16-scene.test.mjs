import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../app/src/main/assets/js/gap16-scene.mjs';

const nodes=[{id:'body',name:'Body',parentId:null,tags:['character']},{id:'eye',name:'Eye',parentId:'body',links:['body']},{id:'cape',name:'Cape',parentId:null,tags:['cloth'],links:['body']}];
test('normalizes stable hierarchy and provides a bounded filtered window',()=>{
  const g=new m.SceneGraph(nodes);
  assert.deepEqual(g.window({query:'character'}).rows.map(n=>n.id),['body']);
  assert.equal(g.window({offset:1,limit:1}).total,3);
  assert.deepEqual(g.window({offset:1,limit:1}).rows.map(n=>n.id),['eye']);
});
test('rejects duplicate ids, dependency cycles and missing references before mutating state',()=>{
  const g=new m.SceneGraph(nodes),initial=g.snapshot();
  assert.throws(()=>g.edit([{id:'body',changes:{parentId:'eye'}}]),/cycle/i);
  assert.throws(()=>g.edit([{id:'body',changes:{links:['cape']}}]),/cycle/i);
  assert.throws(()=>g.edit([{id:'cape',changes:{links:['missing']}}]),/missing/i);
  assert.throws(()=>new m.SceneGraph([nodes[0],nodes[0]]),/duplicate/i);
  assert.deepEqual(g.snapshot(),initial);assert.equal(g.undo(),false);
});
test('bulk groups, visibility and tags are atomic, reversible and discard redo on subsequent edits',()=>{
  const g=new m.SceneGraph(nodes);
  assert.equal(g.edit([{id:'body',changes:{collection:'Parts',locked:true}},{id:'eye',changes:{visible:false,tags:['detail']}}]),true);
  assert.deepEqual(g.window({collection:'Parts'}).rows.map(n=>n.id),['body']);
  assert.equal(g.window({visible:false}).total,1);
  assert.equal(g.undo(),true);assert.equal(g.window({visible:false}).total,0);
  assert.equal(g.redo(),true);assert.equal(g.window({visible:false}).total,1);
  g.undo();g.edit([{id:'eye',changes:{name:'New Eye'}}]);assert.equal(g.redo(),false);
});
test('large hierarchy is iteratively validated without recursive overflow',()=>{
  const g=new m.SceneGraph(Array.from({length:12000},(_,i)=>({id:'n'+i,parentId:i?'n'+(i-1):null,name:'Node '+i})), {historyBytes:1024});
  assert.equal(g.window({offset:11999,limit:1}).rows[0].depth,11999);
  assert.equal(g.edit([{id:'n11999',changes:{name:'Last'} }]),true);
  assert.equal(g.window({query:'Last'}).rows.length,1);
});
test('derived stable metadata is project-only and copied on serialization',()=>{
  const o={uuid:'e4d9',isMesh:true,userData:{},children:[]};
  const metadata=m.ensureSceneMetadata(o);assert.equal(metadata.id,'sc-e4d9');
  m.updateSceneMetadata(o,{tags:['head'],links:[]});
  const saved=m.sceneMetadataFor(o);assert.deepEqual(saved.tags,['head']);saved.tags.push('mutant');
  assert.deepEqual(m.sceneMetadataFor(o).tags,['head']);assert.equal(o.userData.scultaSceneManagement,undefined);
  const restored={uuid:'new',isMesh:true,userData:{scultaSceneManagement:m.sceneMetadataFor(o)},children:[]};
  m.restoreSceneMetadata(restored,true);assert.equal(m.sceneMetadataFor(restored).id,'sc-e4d9');assert.equal(restored.userData.scultaSceneManagement,undefined);
  const foreign={uuid:'other',isMesh:true,userData:{scultaSceneManagement:m.sceneMetadataFor(o)},children:[]};
  m.restoreSceneMetadata(foreign,false);assert.equal(m.sceneMetadataFor(foreign),undefined);
});
test('project metadata rejects duplicate IDs and dangling links',()=>{
  function obj(id,links=[]){return {uuid:id,isMesh:true,userData:{scultaSceneManagement:{version:1,id,tags:[],links}},children:[]};}
  const a=obj('a',['b']),b=obj('b');m.restoreSceneMetadata(a,true);m.restoreSceneMetadata(b,true);
  assert.equal(m.validateSceneManagement({children:[a,b]}),true);
  assert.throws(()=>m.validateSceneManagement({children:[a]}),/missing/i);
  const copy=obj('b');m.restoreSceneMetadata(copy,true);assert.throws(()=>m.validateSceneManagement({children:[b,copy]}),/duplicate/i);
});
