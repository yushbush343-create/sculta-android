import test from 'node:test';
import assert from 'node:assert/strict';
import Jolt from 'jolt-physics/wasm-compat';
import {settings,createWorld,replay,reset,body,joint} from '../app/src/main/assets/js/physics-core.mjs';

const J=await Jolt();
const floor={id:'Floor',shape:'box',size:[20,.5,20],motion:'static',position:[0,-.5,0]};

test('invalid colliders, mass and constraints are rejected',()=>{
  assert.throws(()=>body({id:'a',mass:0}));
  assert.throws(()=>body({id:'a',size:[0,1,1]}));
  assert.throws(()=>body({id:'a',position:[NaN,0,0]}));
  assert.throws(()=>body({id:'a',rotation:[0,0,0,0]}));
  assert.throws(()=>joint({id:'j',type:'hinge',limits:[1,-1]}));
  assert.throws(()=>settings({bodies:[{id:'a'},{id:'a'}]}));
  assert.throws(()=>settings({bodies:[{id:'a'}],constraints:[{id:'j',a:'a',b:'missing'}]}));
  assert.throws(()=>settings({bodies:[floor],constraints:[{id:'j',a:'Floor'}]}),/dynamic/);
  assert.throws(()=>settings({bodies:Array.from({length:257},(_,i)=>({id:'b'+i}))}),/at most 256/);
});

test('a dropped box lands on the floor and mass does not change fall speed',()=>{
  const frames=replay(J,{bodies:[floor,{id:'Light',mass:1,position:[-2,3,0]},{id:'Heavy',mass:500,position:[2,3,0]}]},120);
  const last=frames.at(-1);
  for(const id of ['Light','Heavy']){
    const y=last.get(id).position[1];
    assert.ok(Math.abs(y-.5)<.05,`${id} rests on floor, y=${y}`);
  }
  const mid=frames[30];
  assert.ok(Math.abs(mid.get('Light').position[1]-mid.get('Heavy').position[1])<1e-3);
});

test('restitution changes bounce height',()=>{
  const run=r=>replay(J,{bodies:[floor,{id:'Ball',shape:'sphere',size:[.25,.25,.25],restitution:r,position:[0,3,0]}]},150).map(f=>f.get('Ball').position[1]);
  const peak=ys=>{const hit=ys.findIndex((y,i)=>i>2&&ys[i-1]>y&&y<.4);return Math.max(...ys.slice(hit+2));};
  assert.ok(peak(run(.9))>peak(run(0))+.5);
});

test('replay is deterministic and reset restores authored poses exactly',()=>{
  const config={bodies:[floor,{id:'Cube',position:[0,2,0],rotation:[.1,.2,.3,.9]}]};
  const a=replay(J,config,60),b=replay(J,config,60);
  assert.deepEqual(a.at(-1).get('Cube'),b.at(-1).get('Cube'));
  const start=reset(config).get('Cube');
  assert.deepEqual(start.position,[0,2,0]);
  assert.ok(Math.abs(Math.hypot(...start.rotation)-1)<1e-9);
  assert.deepEqual(a[0].get('Cube').position.map(x=>+x.toFixed(4)),[0,2,0]);
});

test('a pinned world hinge swings but stays on its pivot, and a fixed joint holds',()=>{
  const world=createWorld(J,{bodies:[
    {id:'Bar',size:[1,.1,.1],position:[1,5,0],mass:2},
    {id:'Block',position:[4,5,0]},{id:'Pin',position:[5.2,5,0],size:[.1,.1,.1]}],
    constraints:[{id:'Door',type:'hinge',a:'Bar',b:null,point:[0,5,0],axis:[0,0,1],limits:[-1,1]},
      {id:'Glue',type:'fixed',a:'Block',b:'Pin'}]});
  try{
    for(let i=0;i<180;i++) world.step();
    const t=world.transforms(),bar=t.get('Bar').position;
    assert.ok(Math.abs(Math.hypot(bar[0],bar[1]-5)-1)<.05,`bar centre stays 1 m from the pivot: ${bar}`);
    assert.ok(Math.abs(bar[2])<.02);
    assert.ok(bar[1]<5,'gravity swung the bar down');
    const gap=Math.hypot(...t.get('Block').position.map((x,i)=>x-t.get('Pin').position[i]));
    assert.ok(Math.abs(gap-1.2)<.02,`fixed pair keeps its offset: ${gap}`);
  } finally { world.dispose(); }
});

test('limits and distance constraints are enforced',()=>{
  const world=createWorld(J,{bodies:[{id:'Weight',shape:'sphere',size:[.2,.2,.2],position:[0,3,0]}],
    constraints:[{id:'Rope',type:'distance',a:'Weight',b:null,point:[0,5,0],distance:[0,2]}]});
  try{
    for(let i=0;i<240;i++) world.step();
    // The rope attaches 2 m above the weight's centre, so the centre stops 2 m below the anchor's reach: y = 1.
    const [x,y,z]=world.transforms().get('Weight').position;
    assert.ok(Math.abs(y-1)<.05&&Math.abs(x)<.05&&Math.abs(z)<.05,`weight hangs at the rope length: ${[x,y,z]}`);
  } finally { world.dispose(); }
  assert.throws(()=>replay(J,{bodies:[]},0));
  assert.throws(()=>replay(J,{bodies:[]},1801));
});
