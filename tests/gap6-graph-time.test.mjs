import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {bakeGraph} from '../app/src/main/assets/js/clip-graph.mjs';
import {compileDraft} from '../app/src/main/assets/js/compile-draft.mjs';
import {graphDraft} from '../app/src/main/assets/js/graph-draft.mjs';

// Tolerances are fixed here, before implementation.
const EPS=1e-5;
const near=(a,b,m='')=>assert.ok(Math.abs(a-b)<=EPS,`${m} ${a} != ${b}`);
const still=x=>new T.AnimationClip('c'+x,2,[new T.NumberKeyframeTrack('u.value',[0,2],[x,x])]);
const clipNode=(id,clip,extra={})=>({id,type:'clip',clip,x:0,y:0,...extra});
const draft=(nodes,extra={})=>({version:1,name:'Mix',duration:2,fps:30,output:nodes.at(-1).id,nodes,...extra});
const bake=(d,clips)=>bakeGraph(compileDraft(graphDraft(d).graphDraft),clips);
const curve=(...keys)=>keys.map(([time,value])=>({time,value}));

test('a 1D blend space follows a parameter curve across several cells',()=>{
  const clips=[0,10,30].map(still),nodes=[0,1,2].map(i=>clipNode('abc'[i],i));
  const d=draft([...nodes,{id:'s',type:'space',px:'p',xs:[0,1,2],rows:[['a','b','c']],x:0,y:0}],
    {parameters:{p:0},curves:{p:curve([.5,0],[1.5,2])}});
  const out=bake(d,clips).tracks[0].values;
  for(let i=0;i<out.length;i++){
    const p=Math.min(2,Math.max(0,(i/30-.5)*2));
    near(out[i],p<=1?10*p:10+20*(p-1),'frame '+i);
  }
});

test('2D space and blend weight also follow curves',()=>{
  const clips=[0,10,20,30].map(still),nodes=[0,1,2,3].map(i=>clipNode('abcd'[i],i));
  const two=draft([...nodes,{id:'s',type:'space',px:'p',py:'q',xs:[0,1],ys:[0,1],rows:[['a','b'],['c','d']],x:0,y:0}],
    {parameters:{p:0,q:0},curves:{p:curve([0,0],[2,1]),q:curve([0,1],[2,0])}});
  const v=bake(two,clips).tracks[0].values;
  near(v[0],20);near(v[30],15);near(v.at(-1),10);
  const mix=draft([...nodes.slice(0,2),{id:'m',type:'blend',a:'a',b:'b',weight:'w',x:0,y:0}],
    {parameters:{w:0},curves:{w:curve([0,0],[2,1])}});
  near(bake(mix,clips).tracks[0].values[15],2.5);
});

test('phase sync integrates a changing cycle length without jumps',()=>{
  const phase=d=>new T.AnimationClip('p'+d,d,[new T.NumberKeyframeTrack('u.value',[0,d],[0,1])]);
  const d=draft([clipNode('a',0),clipNode('b',1),{id:'s',type:'space',px:'v',xs:[0,1],rows:[['a','b']],phase:true,x:0,y:0}],
    {duration:4,parameters:{v:0},curves:{v:curve([0,0],[4,1])}});
  const out=bake(d,[phase(1),phase(.5)]).tracks[0].values;
  // cycle(t) = 1 - t/8, so phase(t) = -8 ln(1 - t/8).
  for(let i=1;i<out.length;i++){
    const exact=(-8*Math.log(1-i/30/8))%1,d2=Math.abs(out[i]-exact);
    assert.ok(Math.min(d2,1-d2)<=1e-4,`phase at ${i}: ${out[i]} ${exact}`);
  }
});

test('curves are validated, and refused where they would be ignored',()=>{
  const clips=[still(0),still(1)],nodes=[clipNode('a',0),clipNode('b',1)];
  const blend={id:'m',type:'blend',a:'a',b:'b',weight:'w',x:0,y:0};
  const make=(curves,n=blend)=>draft([...nodes,n],{parameters:{w:0},curves});
  assert.throws(()=>graphDraft(make({w:curve([1,0],[1,1])})),/draft/);
  assert.throws(()=>graphDraft(make({nope:curve([0,0])})),/draft/);
  assert.throws(()=>bake(make({w:curve([0,0],[1,2])}),clips),/Weight/);
  assert.throws(()=>bake(make({w:curve([0,0])},{id:'m',type:'transition',a:'a',b:'b',start:'w',duration:1,x:0,y:0}),clips),/over time|draft/);
  const states={id:'m',type:'states',inputs:['a','b'],initial:'a',x:0,y:0,events:[],
    transitions:[{from:'a',to:'b',exit:0,duration:1,when:{param:'w',op:'>',value:0}}]};
  assert.throws(()=>bake(make({w:curve([0,0])},states),clips),/over time/);
});

const Z=new T.Vector3(0,0,1),deg=Math.PI/180;
const spin=(name,angles,signs=angles.map(()=>1))=>new T.AnimationClip(name,2,[new T.QuaternionKeyframeTrack('u.quaternion',
  angles.map((_,i)=>2*i/(angles.length-1)),
  angles.flatMap((a,i)=>new T.Quaternion().setFromAxisAngle(Z,a*deg).toArray().map(v=>v*signs[i])))]);
function steps(clip){
  const v=clip.tracks[0].values,q=[];
  for(let i=0;i<v.length;i+=4)q.push(new T.Quaternion().fromArray(v,i));
  return {q,max:Math.max(...q.slice(1).map((n,i)=>n.angleTo(q[i])/deg))};
}

test('rotations crossing 180 degrees apart do not flip, in blends and additive layers',()=>{
  const clips=[spin('rest',[0,0]),spin('sweep',[170,180,190]),spin('noisy',[170,180,190],[1,-1,1]),spin('ref',[0,170,190])];
  const node=(type,b)=>draft([clipNode('a',0),clipNode('b',b),{id:'m',type,a:'a',b:'b',weight:.5,x:0,y:0}]);
  for(const [type,b] of [['blend',1],['blend',2],['additive',3]]){
    const {q,max}=steps(bake(node(type,b),clips));
    assert.ok(max<=3,`${type} ${b} jumps ${max} degrees`);
    near(q.at(-1).angleTo(new T.Quaternion().setFromAxisAngle(Z,95*deg)),0,type+' end');
  }
});
