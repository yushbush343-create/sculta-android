import test from 'node:test';
import assert from 'node:assert/strict';
import {WIDE} from '../app/src/main/assets/js/person-face.mjs';
import {createRig,sampleRigPose} from '../app/src/main/assets/js/rigging-core.mjs';
import {bakeBoneFace,shapesBesideBones,movePoint,coarticulate,sampleCurve,setPoint,createPerformance,edit,validatePerformance,TOLERANCE} from '../app/src/main/assets/js/face-performance.mjs';
import {sample,validate} from '../app/src/main/assets/js/morph.mjs';

// Fitted channels start at slot 1; slot 0 and 11 stand for shapes that are not facial (body correctives).
const AA=6,EE=7,OH=8,MBP=9,GRIN=4,BROW=3;
const fitted={start:1};
const rest=[.2,0,0,0,0,0,0,0,0,0,0,.8];
const cue=(start,end,value)=>({start,end,value});
const json=c=>JSON.stringify({mouthCues:c});
const speech=[cue(0,.5,'X'),cue(.5,.7,'D'),cue(.7,.78,'A'),cue(.78,.98,'D'),cue(.98,1.2,'F'),cue(2,2.3,'C')];
const blank=()=>({name:'Expression',step:false,keyframes:[]});

test('coarticulation closes lips, rests in silence and anticipates rounding',()=>{
  const {curves,dense}=coarticulate(json(speech));
  const at=(n,t)=>sampleCurve(curves[n],t);
  assert.ok(at('MBP',.74)>=.95,'closure '+at('MBP',.74));
  assert.ok(at('AA',.74)<=.05,'jaw '+at('AA',.74));
  for(const t of [0,.1,1.6]) for(const n of ['AA','EE','OH','MBP','speaking']) assert.ok(at(n,t)<=1e-9,n+' silent at '+t);
  assert.ok(at('OH',.93)>.05,'rounding starts before F');
  // A vowel next to a vowel keeps the jaw moving instead of returning to rest.
  assert.ok(at('AA',.5+.2+.08+.1)>.6);
  for(const [n,points] of Object.entries(curves)){
    assert.ok(points.length<dense.times.length/2,n+' is sparse');
    dense.times.forEach((t,i)=>assert.ok(Math.abs(sampleCurve(points,t)-dense[n][i])<=TOLERANCE+1e-9));
  }
});
test('the same cue differs with its neighbours',()=>{
  const mid=next=>sampleCurve(coarticulate(json([cue(0,.2,'C'),cue(.2,.4,next)])).curves.OH,.17);
  assert.ok(mid('F')-mid('D')>.05);
});
test('bad cues fail',()=>{
  for(const c of [[],[cue(0,1,'Z')],[cue(0,31,'A')],[cue(0,1,'A'),cue(.5,2,'B')],[null]]) assert.throws(()=>coarticulate(json(c)),/cue/i);
  assert.throws(()=>coarticulate('{'),/JSON/);
});
test('emotion layers mix with speech without opening closed lips or touching other shapes',()=>{
  const clip=createPerformance(json(speech),blank(),fitted,rest);
  edit(clip,fitted,p=>p.layers.push({preset:'Surprised',weight:1,start:0,end:2.3,fade:.2},{preset:'Happy',weight:.5,start:0,end:2.3,fade:.2}));
  const at=t=>sample(clip,t);
  assert.ok(at(.3)[AA]>.1&&at(.3)[BROW]>.9&&at(.3)[GRIN]>.2,'emotion shows in silence');
  assert.ok(at(.74)[MBP]>=.95&&at(.74)[AA]<=.05,'closure survives surprise');
  for(const k of clip.keyframes){assert.equal(k.values[0],.2);assert.equal(k.values[11],.8);assert.ok(k.values.every(v=>v>=0&&v<=1));}
  validate({active:0,clips:[clip],recipes:rest.map((_,i)=>i>0&&i<11?['performance',1,.5,1,[0,0,0]]:['custom',1,.5,1,[0,0,0]]),
    performance:{start:1,points:{left:[-1,1,0],right:[1,1,0],mouth:[0,0,0]}}},12);
});
test('edited curves and hand-keyed corrections survive a rebuild and a JSON round trip',()=>{
  let clip=createPerformance(json(speech),blank(),fitted,rest);
  edit(clip,fitted,p=>setPoint(p.speech.EE,.3,.4));
  assert.ok(Math.abs(sample(clip,.3)[EE]-.4)<1e-6);
  // A key recorded by the existing Key expression button.
  const values=sample(clip,1.5);values[GRIN]=.9;
  clip.keyframes.push({time:1.5,values});clip.keyframes.sort((a,b)=>a.time-b.time);
  clip=JSON.parse(JSON.stringify(clip));
  edit(clip,fitted,p=>p.layers.push({preset:'Sad',weight:1,start:0,end:2.3,fade:.1}));
  assert.ok(Math.abs(sample(clip,1.5)[GRIN]-.9)<1e-6,'correction kept');
  assert.ok(Math.abs(sample(clip,.3)[EE]-.4)<1e-6,'curve edit kept');
  edit(clip,fitted,p=>p.corrections=[],false);
  assert.ok(Math.abs(sample(clip,1.5)[GRIN]-.9)>.1,'corrections can be discarded');
  const again=structuredClone(clip.keyframes);edit(clip,fitted);
  assert.deepEqual(clip.keyframes,again,'rebuild is stable');
});
test('source clip keys stay, wider slots pad with zero and damaged layer data is refused',()=>{
  const base={name:'B',step:false,keyframes:[{time:0,values:rest.map((v,i)=>i===GRIN?.7:v)}]};
  const copy=structuredClone(base);
  const clip=createPerformance(json(speech),base,fitted,rest);
  assert.deepEqual(base,copy);
  assert.ok(Math.abs(sample(clip,.1)[GRIN]-.7)<1e-6);
  edit(clip,fitted,p=>p.layers.push({preset:'Surprised',weight:1,start:0,end:2.3,fade:.1}));
  // 'Wide eyes' is fitted afterwards, with three slots of the wider set.
  clip.keyframes.forEach(k=>k.values.push(0,0,0));
  const wider={start:1,more:{start:12,count:3}};
  edit(clip,wider);
  assert.equal(clip.keyframes[0].values.length,15);
  assert.ok(sample(clip,.3)[14]>.6,'newly fitted shape follows the layer');
  assert.equal(clip.perf.corrections.length,0);
  const before=structuredClone(clip);
  assert.throws(()=>edit(clip,wider,p=>p.layers.push({preset:'Nope'})),/performance/i);
  assert.deepEqual(clip,before,'failed edit changes nothing');
  for(const damage of [p=>p.speech.AA=[[0,NaN]],p=>p.layers=[{preset:'__proto__',weight:1,start:0,end:1,fade:.1}],p=>p.corrections=[{time:-1,slot:2,value:0}],p=>delete p.base]){
    const bad=structuredClone(clip.perf);damage(bad);
    assert.throws(()=>validatePerformance(bad),/performance/i);
  }
});

const wideAt=name=>10+1+WIDE.findIndex(([n])=>n===name),wider={start:1,more:{start:11,count:WIDE.length}};
const long=[...rest.slice(0,11),...Array(WIDE.length).fill(0),.8];
test('F/V and L get teeth and tongue shapes where the wider set is fitted, and keep the four-channel stand-in elsewhere',()=>{
  const c=json([cue(0,.4,'G'),cue(.6,1,'H')]);
  const wide=createPerformance(c,blank(),wider,long),narrow=createPerformance(c,blank(),fitted,rest);
  assert.ok(sample(wide,.2)[wideAt('Lip to teeth')]>=.99&&sample(wide,.2)[MBP]<.01&&sample(wide,.2)[EE]<.01,'teeth on lip, lips not closed');
  assert.ok(sample(wide,.8)[wideAt('Tongue up')]>=.99&&sample(wide,.8)[AA]>.4,'tongue up behind an open jaw');
  assert.ok(Math.abs(sample(narrow,.2)[MBP]-.45)<.02&&Math.abs(sample(narrow,.2)[EE]-.25)<.02);
  // Projects saved before the two curves existed still load and rebuild.
  const old=structuredClone(narrow);delete old.perf.speech.FV;delete old.perf.speech.L;
  assert.doesNotThrow(()=>edit(old,fitted));
  // A wider set fitted before the new shapes existed has no slot for them.
  const stale={start:1,more:{start:11,count:24}},kept=createPerformance(c,blank(),stale,long);
  assert.ok(Math.abs(sample(kept,.2)[MBP]-.45)<.02);
});
test('a dragged point stays between its neighbours and in range',()=>{
  const points=[[0,0],[.5,1],[1,0]];
  movePoint(points,1,.7,.4);assert.deepEqual(points,[[0,0],[.7,.4],[1,0]]);
  movePoint(points,1,9,2);assert.deepEqual(points[1],[.983,1]);
  movePoint(points,1,-1,-1);assert.deepEqual(points[1],[.017,0]);
  movePoint(points,2,40,.5);assert.deepEqual(points[2],[30,.5]);
  assert.throws(()=>movePoint(points,3,0,0));assert.throws(()=>movePoint(points,1,NaN,0));
});

test('brows and cheeks move one side at a time, from layers to the fitted slots',()=>{
  const clip=createPerformance(json([cue(0,2,'X')]),blank(),wider,long);
  edit(clip,wider,p=>p.layers.push({preset:'Skeptical',weight:1,start:0,end:2,fade:.1}));
  const v=sample(clip,1);
  assert.ok(v[wideAt('Brow up left')]>.9&&v[wideAt('Brow down right')]>.5&&v[wideAt('Cheek up right')]>.3);
  for(const n of ['Brow up right','Brow down left','Cheek up left']) assert.equal(v[wideAt(n)],0);
});

// A face made of bones only, as face-rig.mjs expects it.
const bone=(id,parentId,position)=>({id,parentId,restTransform:{position,quaternion:[0,0,0,1],scale:[1,1,1]}});
const boneRig=createRig([bone('head',null,[0,0,0]),bone('jaw','head',[0,-.03,0]),bone('eye.L','head',[.03,.03,.05]),
  bone('brow.L','head',[.03,.05,.08]),bone('brow.R','head',[-.03,.05,.08]),bone('lip_corner.L','jaw',[.02,0,.08])]);
test('a performance drives face-rig bones: jaw follows speech, closure shuts it, one brow rises alone',()=>{
  const clip=createPerformance(json([cue(0,.4,'D'),cue(.4,.5,'A'),cue(.5,1.5,'X')]),blank(),wider,long);
  edit(clip,wider,p=>p.layers.push({preset:'Skeptical',weight:1,start:.6,end:1.5,fade:.1}));
  const tracks=bakeBoneFace(clip,boneRig),at=(id,t)=>sampleRigPose(boneRig,tracks,t).find(p=>p.boneId===id).transform;
  const jaw=t=>2*Math.asin(at('jaw',t).quaternion[0]);
  assert.ok(Math.abs(jaw(.2)-.55)<.01,'open '+jaw(.2));
  assert.ok(Math.abs(jaw(.45))<.02,'closed '+jaw(.45));
  assert.ok(at('brow.L',1).position[1]>.05+.008,'left brow up');
  assert.ok(at('brow.R',1).position[1]<.05-.004,'right brow down');
  assert.ok(!tracks.some(t=>t.objectId==='eye.L'),'untouched bones get no track');
  assert.throws(()=>bakeBoneFace(clip,createRig([bone('head',null,[0,0,0])])),/face bones/);
  assert.throws(()=>bakeBoneFace(blank(),boneRig),/performance/i);
});

test('bones added in the rig editor are found by name, and shapes give up only what they move',()=>{
  const clip=createPerformance(json([cue(0,.4,'D'),cue(.4,1,'E')]),blank(),wider,long);
  edit(clip,wider,p=>p.layers.push({preset:'Skeptical',weight:1,start:0,end:1,fade:.1}));
  const named=(uuid,name,parentId,position)=>({...bone(uuid,parentId,position),name});
  // A lone right brow must not be read as the left one.
  const rig=createRig([bone('head',null,[0,0,0]),bone('jaw','head',[0,-.03,0]),named('a1','Brow.R','head',[-.03,.05,.08])]);
  const tracks=bakeBoneFace(clip,rig);
  assert.deepEqual(tracks.map(t=>t.objectId).sort(),['a1','jaw']);
  assert.ok(sampleRigPose(rig,tracks,.5).find(p=>p.boneId==='a1').transform.position[1]<.05-.004,'right brow goes down');
  const shapes=shapesBesideBones(clip,rig,tracks),v=sample({keyframes:shapes},.2);
  assert.equal(v[AA],0,'the jaw bone replaces the jaw shape');
  assert.ok(v[wideAt('Brow down right')]>.5,'one brow bone does not take over the brow shapes');
  assert.ok(sample({keyframes:shapes},.8)[OH]>.3,'rounding stays a shape');
  assert.ok(sample(clip,.2)[AA]>.5,'the performance clip is untouched');
});
