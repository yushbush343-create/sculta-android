import test from 'node:test';
import assert from 'node:assert/strict';
import {bindVoice,syncVoice,followVoice} from '../app/src/main/assets/js/voice-guide.mjs';
import {faces} from '../app/src/main/assets/js/morph.mjs';

test('moving the playhead plays a short grain of the loaded audio',t=>{
  const controls={},starts=[],stops=[];
  globalThis.document={getElementById:id=>controls[id]??={}};
  globalThis.window={NativeBridge:{chooseVoice(){}}};
  globalThis.AudioContext=class{
    currentTime=0;destination={};
    resume(){}
    createBuffer(c,length,rate){return {duration:length/rate,copyToChannel(){}};}
    createBufferSource(){return {connect(){},start:(...a)=>starts.push(a),stop:()=>stops.push(1)};}
  };
  t.after(()=>{delete globalThis.document;delete globalThis.window;delete globalThis.AudioContext;});
  const clip={keyframes:[]},mesh={};
  faces.set(mesh,{active:0,clips:[clip],performance:{start:0}});
  const view={selectedObject:mesh,modelRoot:{},animationCurrentTime:0,animationPlaying:false};
  bindVoice(()=>view,()=>{});
  controls['acting-audio'].onclick();
  const wav=Buffer.alloc(44+16000);
  wav.write('RIFF');wav.writeUInt32LE(36+16000,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(16000,40);
  window.onNativeVoice(wav.toString('base64'));
  syncVoice(view);
  assert.equal(starts.length,0,'no sound without movement');
  view.animationCurrentTime=.5;syncVoice(view);
  assert.deepEqual(starts,[[0,.5,.08]]);
  syncVoice(view);
  assert.equal(starts.length,1);
  assert.equal(stops.length,0,'a redraw does not cut the grain');
  view.animationCurrentTime=5;syncVoice(view);
  assert.equal(starts.length,1,'silent past the end');
  const next={keyframes:[]};
  faces.get(mesh).clips.push(next);faces.get(mesh).active=1;
  followVoice(mesh,next);
  view.animationCurrentTime=.25;syncVoice(view);
  assert.equal(starts.length,2);
  view.animationPlaying=true;syncVoice(view);
  assert.deepEqual(starts.at(-1),[0,.25],'playback runs to the end of the take');
  view.animationPlaying=false;syncVoice(view);
  assert.equal(stops.length,3,'stopping playback silences it');
});
