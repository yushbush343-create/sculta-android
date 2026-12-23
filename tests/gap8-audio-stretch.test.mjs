import test from 'node:test';
import assert from 'node:assert/strict';
import { timeStretch,pitchShift } from '../app/src/main/assets/js/vfx-audio-stretch.mjs';
import { spectrum,measureAudio } from '../app/src/main/assets/js/vfx-audio-clip.mjs';
const sr=16000;
const tone=(freq,length=sr)=>Float32Array.from({length},(_,i)=>.5*Math.sin(2*Math.PI*freq*i/sr));
const peakFrequency=(samples,rate)=>{
 const data=spectrum(samples,rate,{fftSize:4096,offset:Math.max(0,Math.floor((samples.length-4096)/2))});
 let k=0;for(let i=1;i<data.magnitudes.length;i++)if(data.magnitudes[i]>data.magnitudes[k])k=i;
 return k*data.binHz;
};
test('independent time stretch keeps frequency while changing length up and down',()=>{
 const a=tone(440);
 for(const ratio of [.5,.75,1.5,2]){
  const b=timeStretch(a,sr,ratio);
  assert.equal(b.length,Math.round(a.length*ratio));
  assert.ok(Math.abs(peakFrequency(b,sr)-440)<8,`ratio ${ratio}: ${peakFrequency(b,sr)}Hz`);
  assert.ok(measureAudio(b).rms>.31&&measureAudio(b).rms<.38);
 }
});
test('independent pitch shift preserves duration and raises/lowers the tone',()=>{
 const a=tone(440);
 for(const semitones of [-12,-7,5,12]){
  const b=pitchShift(a,sr,semitones);
  assert.equal(b.length,a.length);
  const expected=440*2**(semitones/12);
  assert.ok(Math.abs(peakFrequency(b,sr)-expected)<10,`pitch ${semitones}: ${peakFrequency(b,sr)}Hz`);
  assert.ok(measureAudio(b).rms>.25);
 }
});
test('identity is an independent copy, bounds and short clips are explicit',()=>{
 const a=tone(440);
 assert.deepEqual(timeStretch(a,sr,1),a);assert.notEqual(timeStretch(a,sr,1),a);
 assert.deepEqual(pitchShift(a,sr,0),a);
 assert.throws(()=>timeStretch(a,sr,3),RangeError);
 assert.throws(()=>pitchShift(a,sr,13),RangeError);
 assert.throws(()=>timeStretch(new Float32Array(sr*6),sr,2),RangeError);
 assert.throws(()=>timeStretch(new Float32Array(10),sr,.8),RangeError);
 assert.throws(()=>pitchShift(new Float32Array([NaN]),sr,1),RangeError);
});
test('deterministic and bounded outputs preserve attack and do not create spikes',()=>{
 const a=tone(300);for(let i=0;i<a.length;i++)a[i]*=Math.min(1,i/(sr*.01),(a.length-1-i)/(sr*.01));
 const b=timeStretch(a,sr,1.4);
 assert.deepEqual(timeStretch(a,sr,1.4),b);
 assert.equal(b[0],0);assert.ok(Math.abs(b.at(-1))<.04);
 assert.ok(measureAudio(b).peak<=.51);
 let maxDiff=0;for(let i=1;i<b.length;i++)maxDiff=Math.max(maxDiff,Math.abs(b[i]-b[i-1]));
 assert.ok(maxDiff<.2,`spike ${maxDiff}`);
 const quiet=timeStretch(new Float32Array(sr),sr,1.5);assert.ok(quiet.every(x=>x===0));
});
test('long pitch shifts avoid oversized intermediates and retain exact length',()=>{
 const rate=8000, n=rate*6, a=Float32Array.from({length:n},(_,i)=>.3*Math.sin(2*Math.PI*220*i/rate));
 const out=pitchShift(a,rate,12);
 assert.equal(out.length,n);assert.ok(Math.abs(peakFrequency(out,rate)-440)<6);
});
test('a single impulse remains near its scaled time, with bounded amplitude',()=>{
 const a=new Float32Array(sr);a[sr/2]=1;
 for(const ratio of [.5,1.5,2]){
   const b=timeStretch(a,sr,ratio),hits=[];
   for(let i=0;i<b.length;i++)if(Math.abs(b[i])>.3)hits.push(i);
   // WSOLA may repeat a transient once because of overlapping windows.
   assert.ok(hits.length>=1&&hits.length<=2);
   assert.ok(hits.every(i=>Math.abs(i-sr*.5*ratio)<sr*.04));
   assert.ok(measureAudio(b).peak<=1);
 }
});
