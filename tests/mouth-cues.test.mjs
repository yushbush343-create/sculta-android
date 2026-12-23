import test from 'node:test';
import assert from 'node:assert/strict';
import {bakeMouthCues} from '../app/src/main/assets/js/mouth-cues.mjs';
import {sample} from '../app/src/main/assets/js/morph.mjs';

const cue=(start,end,value)=>({start,end,value});
const values=[.2,0,0,0,.6,0,0,1,0,0,0,.8];
const base={name:'Smile',keyframes:[{time:0,values},{time:.25,values:[.2,1,1,...values.slice(3)]}]};
const bake=(mouthCues,clip=base)=>bakeMouthCues(JSON.stringify({mouthCues}),clip,1,values);
test('aligned closures, jaw and silence preserve non-speech channels and source keys',()=>{
  const original=structuredClone(base);
  const result=bake([cue(0,.125,'A'),cue(.125,.375,'D'),cue(.5,.75,'X')]);
  const at=t=>sample(result,t);
  assert.deepEqual(at(.0625).slice(6,10),[0,0,0,1]);
  assert.ok(Math.abs(at(.125)[6]-.5)<1e-6);
  assert.ok(Math.abs(at(.125)[9]-.5)<1e-6);
  assert.deepEqual(at(.25),[.2,1,1,0,.6,0,1,0,0,0,.6,.8]);
  for(const t of [.4375,.6,.75]) assert.deepEqual(at(t).slice(6,11),[0,0,0,0,0]);
  assert.deepEqual(base,original);
});
test('short and extended cues reach bounded peaks then release',()=>{
  for(const value of 'ABCDEFGH'){
    const clip=bake([cue(0,.02,value)],{keyframes:[]});
    const mouth=sample(clip,.01).slice(6,10);
    assert.ok(mouth.some(Boolean)&&mouth.every(x=>x>=0&&x<=1));
    assert.deepEqual(sample(clip,.02).slice(6,10),[0,0,0,0]);
  }
});
test('invalid timings, unknown shapes, stepped bases and excessive keys fail before baking',()=>{
  for(const cues of [[],[null],[cue(0,1,'Z')],[cue(0,0,'D')],[cue(-1,.1,'A')],
    [cue(0,31,'A')],[cue(0,1,'A'),cue(.9,2,'B')]]) assert.throws(()=>bake(cues),/cue/i);
  assert.throws(()=>bake([cue(0,1,'D')],{...base,step:true}),/step/i);
  assert.throws(()=>bake(Array.from({length:550},(_,i)=>cue(i/100,(i+1)/100,'A'))),/limit|keys/i);
  assert.throws(()=>bakeMouthCues('{',base,1,values),/JSON/);
});

test('voice panel rejects stale file reads and creates a separate editable clip from pasted cues',async t=>{
  const {bindVoice}=await import('../app/src/main/assets/js/voice-guide.mjs');
  const {faces,active}=await import('../app/src/main/assets/js/morph.mjs');
  const controls={};
  globalThis.document={getElementById:id=>controls[id]??={}};
  globalThis.window={};
  t.after(()=>{delete globalThis.document;delete globalThis.window;});
  const mesh={morphTargetInfluences:values.slice()};
  const data={active:0,clips:[structuredClone(base)],performance:{start:1}};
  faces.set(mesh,data);
  const view={selectedObject:mesh,stopAnimation(){},seekAnimation(){}};
  let changes=0;
  bindVoice(()=>view,()=>changes++);
  const json=JSON.stringify({mouthCues:[cue(0,.5,'F')]});
  const pending=controls['acting-cues'].onchange({target:{files:[{size:json.length,text:async()=>json}]}});
  view.selectedObject={};
  await pending;
  assert.equal(data.clips.length,1);
  assert.match(controls['acting-guide'].textContent,/changed/);
  view.selectedObject=mesh;
  document.getElementById('acting-cue-text').value=json;
  await controls['acting-paste'].onclick();
  assert.equal(changes,1);
  assert.equal(active(mesh).name,'Cues 1');
  assert.equal(sample(active(mesh),.25)[8],1);
  active(mesh).keyframes[0].values[4]=0;
  assert.deepEqual(data.clips[0],base);
});
