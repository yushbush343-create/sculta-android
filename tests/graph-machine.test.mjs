import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {compileMachine,bakeMachine} from '../app/src/main/assets/js/graph-machine.mjs';

const clips=[0,10,20].map(x=>new T.AnimationClip('constant',2,[
  new T.NumberKeyframeTrack('face.value',[0,2],[x,x])
]));
function machine() {
  return {duration:2,fps:8,initial:'idle',parameters:{speed:0},
    states:['idle','walk','run'].map((id,clip)=>({id,clip})),
    transitions:[
      {from:'idle',to:'walk',duration:1,exit:0.5,when:{param:'speed',op:'>=',value:1}},
      {from:'walk',to:'run',duration:0.5,when:{param:'speed',op:'>',value:1}}
    ]};
}
const speed=(time,value)=>({time,param:'speed',value});
const samples=(m,events)=>[...bakeMachine(m,clips,events).tracks[0].values];

test('exit time waits for condition and gives same-time parameter events priority',()=>{
  const m=machine();
  assert.equal(samples(m,[speed(0,1)])[8],5);
  assert.equal(samples(m,[speed(0,1),speed(0.5,0)])[8],0);
  assert.equal(samples(m,[speed(1,1)])[12],5);
});

test('interruption starts from the outgoing composite, without a pose jump',()=>{
  const m=machine(), events=[speed(0,1),speed(1,2)];
  const before=JSON.stringify([m,events]);
  const values=samples(m,events);
  assert.equal(values[8],5);
  assert.equal(values[10],13.75);
  assert.equal(values[12],20);
  assert.deepEqual(samples(m,events),values);
  assert.equal(JSON.stringify([m,events]),before);
});

test('timed cycles progress and instantaneous cycles fail',()=>{
  const m=machine();
  m.transitions=[{from:'idle',to:'walk',exit:0.5,duration:0.25},
    {from:'walk',to:'idle',exit:0.5,duration:0.25}];
  assert.deepEqual(samples(m).filter((_,i)=>i%4===0),[0,0,10,0,10]);
  for(const t of m.transitions) t.exit=0;
  assert.throws(()=>compileMachine(m),/cycle/i);
  m.transitions[0].exit=0.001;
  assert.throws(()=>compileMachine(m),/limit/i);
});

test('invalid rules, unknown variables, ambiguous events and unsorted times fail',()=>{
  for(const change of [{to:'missing'},{exit:-1},{duration:0},{when:{param:'speed',op:'?',value:0}}]){
    const m=machine();
    Object.assign(m.transitions[1],change);
    assert.throws(()=>compileMachine(m));
  }
  for(const events of [[speed(1,0),speed(1,1)],[speed(2,0),speed(0,1)],
    [speed(3,1)],[speed(0,NaN)],[{time:0,param:'bad',value:0}]])
    assert.throws(()=>compileMachine(machine(),events));
});
