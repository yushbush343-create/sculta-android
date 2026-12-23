import test from 'node:test';
import assert from 'node:assert/strict';
import {compileBehaviour} from '../app/src/main/assets/js/procedural-behaviour.mjs';
import {proceduralMotion} from '../app/src/main/assets/js/procedural-motion.mjs';
import {createRig} from '../app/src/main/assets/js/rigging-core.mjs';
import {proceduralData} from '../app/src/main/assets/js/procedural-project.mjs';

const names=list=>list.map(s=>s.name);
const graph=[
  {name:'walk',duration:2,speed:1,next:'look:1, rest:1',on:'hit=flinch'},
  {name:'look',duration:1,speed:0,gesture:'nod',next:'walk'},
  {name:'rest',duration:1,speed:0,next:'walk'},
  {name:'flinch',duration:.8,speed:0,gesture:'flinch',next:'back'},
];

test('a plain list of steps is left alone',()=>{
  const steps=[{duration:1,speed:0},{duration:2,speed:1,turn:5}];
  assert.equal(compileBehaviour({segments:steps}),steps);
});

test('branches are chosen by weight from the seed and run for the clip length',()=>{
  const run=seed=>compileBehaviour({segments:graph,seed,length:20});
  assert.deepEqual(run(1),run(1));
  assert.ok(Math.abs(run(1).reduce((n,s)=>n+s.duration,0)-20)<1e-9);
  assert.ok(new Set([1,2,3,4,5,6].map(s=>names(run(s)).join())).size>1,'seeds differ');
  const all=[1,2,3,4,5,6].flatMap(s=>names(run(s)));assert.ok(all.includes('look')&&all.includes('rest')&&!all.includes('flinch'));
});

test('an event interrupts a step that listens for it, then goes back to what was left of it',()=>{
  const made=compileBehaviour({segments:graph,events:'hit@0.5, nothing@1',length:3.3});
  assert.deepEqual(names(made).slice(0,3),['walk','flinch','walk']);
  assert.deepEqual(made.slice(0,3).map(s=>+s.duration.toFixed(2)),[.5,.8,1.5]);
});

test('a step without "then" goes down the list, and "end" stops',()=>{
  assert.deepEqual(names(compileBehaviour({segments:[{name:'a',duration:1},{name:'b',duration:1,next:'end'},{name:'c',duration:1}],length:9,events:'x@0.1'})),['a','b']);
});

test('mistakes are named',()=>{
  const bad=(extra,re)=>assert.throws(()=>compileBehaviour({segments:[{name:'a',duration:1,...extra}]}),re);
  bad({next:'gone'},/gone/);bad({next:'a:0'},/weight/i);bad({on:'hit'},/event=step/);
  assert.throws(()=>compileBehaviour({segments:graph,events:'hit at 2'}),/name@seconds/);
  assert.throws(()=>compileBehaviour({segments:graph,length:100}),/60/);
});

test('a graph bakes and is kept in a project',()=>{
  const bone=(id,parentId,position)=>({id,name:id,parentId,restTransform:{position,quaternion:[0,0,0,1],scale:[1,1,1]}});
  const rig=createRig([bone('hips',null,[0,1,0]),...[['L',.1],['R',-.1]].flatMap(([s,x])=>[bone('hip'+s,'hips',[x,0,0]),bone('knee'+s,'hip'+s,[0,-.46,.01]),bone('foot'+s,'knee'+s,[0,-.46,-.01])])]);
  const spec={segments:graph,events:'hit@1',length:6,seed:2},made=proceduralMotion(rig,spec);
  assert.equal(made.duration,6);assert.equal(made.report.path[1],'flinch');
  assert.deepEqual(proceduralData({version:1,last:spec}).procedural.last,spec);
});

test('a step cannot be named end or back, which “Then” already means',()=>{
  for(const name of ['end','back']) assert.throws(()=>compileBehaviour({segments:[{name:'walk',duration:1,next:name},{name,duration:1}]}),/end.*back/);
});
