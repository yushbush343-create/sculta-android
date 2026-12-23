import './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {baseMesh} from '../app/src/main/assets/js/bases.mjs';
import {readVoice,deltas,insertBlink,envelope,correct,validPoints} from '../app/src/main/assets/js/performance-face.mjs';
for(const kind of ['human','stylized','creature']) test(kind+' landmarks isolate eyes, lips and body',()=>{
 const m=baseMesh({kind,head:125,legs:75});
 const marks=m.userData.scultaLandmarks;
 const targets=deltas(m.geometry,marks);
 assert.equal(targets.length,10);
 const p=m.geometry.attributes.position;
 for(const t of targets){
   assert.ok(t.array.every(Number.isFinite)&&t.array.some(v=>Math.abs(v)>.001));
   for(let i=0;i<p.count;i++) if(p.getY(i)<marks.mouth[1]-.4) assert.equal(Math.abs(t.getY(i)),0);
 }
 for(let i=0;i<p.count;i++) assert.ok(!targets[0].getY(i)||!targets[1].getY(i));
});
test('blink merges with existing expression and respects key budget',()=>{
 const values=Array(10).fill(0); values[3]=.8;
 const clip={keyframes:[{time:.1,values}]};
 const keys=insertBlink(clip,0,0,values);
 assert.equal(keys[1].values[0],1);
 assert.equal(keys[1].values[3],.8);
 assert.equal(keys.at(-1).values[1],0);
 assert.equal(values[0],0);
 assert.throws(()=>insertBlink(clip,3600,0,values));
 assert.equal(validPoints({left:[0,0,0],right:[0,0,0],mouth:[0,0,0]}),false);
});
test('speech envelope holds silence and activates jaw, smile corrective follows mix',()=>{
 const audio=new Float32Array(12000);
 audio.fill(.33,4000,8000);
 const samples=envelope(audio,12000);
 assert.equal(samples[0].value,0);
 assert.ok(samples.some(k=>k.value>.8));
 assert.equal(samples.at(-1).value,0);
 const values=[0,0,0,.8,0,.5,0,0,0,0];
 correct(values,0);
 assert.equal(values[9],.4);
});

test('audio parser rejects compressed, truncated and oversized audio',()=>{
 assert.throws(()=>readVoice(new Uint8Array(10)));
 const wav=new Uint8Array(48);
 const view=new DataView(wav.buffer);
 for(const [i,tag] of [[0,'RIFF'],[8,'WAVE'],[12,'fmt '],[36,'data']]) wav.set(new TextEncoder().encode(tag),i);
 for(const [i,n] of [[16,16],[20,1],[22,1],[24,8000],[34,16],[40,4],[44,16384]]) view.setUint16(i,n,true);
 assert.equal(readVoice(wav).samples[0],.5);
 assert.throws(()=>readVoice(wav.slice(0,46)));
 wav[20]=3;
 assert.throws(()=>readVoice(wav));
 assert.throws(()=>readVoice(new Uint8Array(7*1024*1024)));
});

test('Original Character manual landmarks accept owned eye/lip layers and retain the fitted scale',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {bindActing,pickLandmark}=await import('../app/src/main/assets/js/acting.mjs');
 const {faces}=await import('../app/src/main/assets/js/morph.mjs');
 const {animateCharacter,createCharacter,rigCharacter}=await import('../app/src/main/assets/js/character-workflow.mjs');
 const {buildCharacterExport}=await import('../app/src/main/assets/js/character-workflow-export.mjs');
 const {root}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({face:{eyeSpacing:-1,eyeSize:1}}))));
 root.updateMatrixWorld(true);
 const mesh=root.getObjectByName('Body'),landmarks=mesh.userData.scultaLandmarks;
 const view={selectedObject:mesh,modelRoot:root,componentMode:'object',modifierStacks:new Map(),
  stopAnimation(){},updateSculptMaskDisplay(){}};
 const nodes=new Map(),element=()=>({open:true,append(){},getClientRects:()=>[{}]});
 const before=globalThis.document,beforeWindow=globalThis.window;
 globalThis.window={};
 globalThis.document={createElement:element,getElementById:key=>{
  if(!nodes.has(key))nodes.set(key,element());
  return nodes.get(key);
 }};
 try{
  bindActing(()=>view,()=>{});
  nodes.get('acting-pick').onclick();
  const point=k=>mesh.localToWorld(new T.Vector3(...landmarks[k]));
  pickLandmark(view,[{object:new T.Mesh(),point:point('left')}]);
  assert.match(nodes.get('acting-status').textContent,/Tap the selected face/);
  // A strand of hair in front of the eye does not catch the tap.
  pickLandmark(view,[{object:new T.Mesh(),point:point('right')},{object:root.getObjectByName('Eyes'),point:point('left')}]);
  assert.match(nodes.get('acting-status').textContent,/screen-right eye/);
  pickLandmark(view,[{object:root.getObjectByName('Teeth'),point:point('right')}]);
  pickLandmark(view,[{object:root.getObjectByName('Lashes'),point:point('mouth')}]);
  nodes.get('acting-fit').onclick();
  assert.match(nodes.get('acting-status').textContent,/Fitted ten shapes/);
  assert.equal(faces.get(mesh).performance.points.fitScale,landmarks.fitScale);
 } finally { globalThis.document=before; globalThis.window=beforeWindow; }
});
