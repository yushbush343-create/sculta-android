import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {bakeGraph} from '../app/src/main/assets/js/clip-graph.mjs';

function clip(x) {
  return new T.AnimationClip('source',1,[
    new T.NumberKeyframeTrack('face.value',[0,1],[x,x+2]),
    new T.QuaternionKeyframeTrack('arm.quaternion',[0,1],[0,0,0,1,0,0,1,0])
  ]);
}
function graph(options={}) {
  return {name:'result',duration:1,fps:4,parameters:{w:0.5},output:'out',nodes:[
    {id:'a',type:'clip',clip:0},{id:'b',type:'clip',clip:1},
    {id:'out',type:'blend',a:'a',b:'b',weight:'w',...options}
  ]};
}
const bake = (g,clips=[clip(0),clip(10)])=>bakeGraph(g,clips);
const values = g=>[...bake(g).tracks[0].values];

test('Three interpolants blend without changing sources, including shared DAG inputs',()=>{
  const clips=[clip(0),clip(10)], before=JSON.stringify(clips);
  const g=graph();
  g.nodes.push({id:'last',type:'blend',a:'a',b:'out',weight:0.5});
  g.output='last';
  const result=bake(g,clips);
  assert.ok(result instanceof T.AnimationClip);
  assert.deepEqual([...result.tracks[0].values],[2.5,3,3.5,4,4.5]);
  assert.ok(Math.abs(result.tracks[1].values[10]-Math.SQRT1_2)<1e-6);
  assert.equal(JSON.stringify(clips),before);
});

test('additive deltas use first pose, quaternion composition and exact masks',()=>{
  const mixed=bake(graph({type:'additive'}));
  assert.equal(mixed.tracks[0].values.at(-1),3);
  assert.ok(Math.abs(mixed.tracks[1].values.at(-1)+Math.SQRT1_2)<1e-6);
  assert.deepEqual(values(graph({mask:['arm.quaternion']})),[0,0.5,1,1.5,2]);
});

test('transition boundaries, normalized time and clamped playback',()=>{
  const g=graph({type:'transition',start:0.25,duration:0.5});
  assert.deepEqual(values(g),[0,0.5,6,11.5,12]);
  g.duration=2;
  g.nodes[1].sync=true;
  assert.equal(values(g)[4],11);
});

test('piecewise 1D and bilinear 2D spaces clamp at grid edges',()=>{
  const g=graph({type:'space',x:'w',xs:[0,0.25,1],rows:[['a','b','a']]});
  assert.ok(Math.abs(values(g)[0]-20/3)<1e-5);
  Object.assign(g.nodes[2],{xs:[0,1],ys:[0,1],y:0.25,rows:[['a','b'],['b','b']]});
  assert.equal(values(g)[0],6.25);
  g.parameters.w=-10;
  assert.equal(values(g)[0],2.5);
});

test('invalid graphs and malformed or incompatible inputs fail before baking',()=>{
  for(const change of [{id:'a'},{a:'out'},{b:'missing'},{weight:2},{weight:'bad'},
    {mask:['unknown']},{type:'unknown'},{type:'transition',start:0,duration:0},
    {type:'space',x:1,xs:[1,1],rows:[['a','b']]}])
    assert.throws(()=>bake(graph(change)),JSON.stringify(change));
  for(const change of [{duration:0},{fps:Infinity},{duration:3600,fps:60}])
    assert.throws(()=>bake({...graph(),...change}));
  const bad=clip(1);
  bad.tracks.pop();
  assert.throws(()=>bake(graph(),[clip(0),bad]));
  bad.tracks[0].values[0]=NaN;
  assert.throws(()=>bake(graph(),[bad,bad]));
});
