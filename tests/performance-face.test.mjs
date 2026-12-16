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
