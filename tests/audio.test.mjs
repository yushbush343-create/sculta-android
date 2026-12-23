import test from 'node:test';
import assert from 'node:assert/strict';
import {parseWav,toWav,timeline,schedule,mix,peak,onset,attenuation,relative,preview,endTime,frameToTime,timeToFrame,LIMITS} from '../app/src/main/assets/js/audio-core.mjs';

const RATE=8000;
const tone=(seconds,freq=440,amp=.5)=>({rate:RATE,channels:[Float32Array.from({length:Math.round(seconds*RATE)},(_,i)=>amp*Math.sin(2*Math.PI*freq*i/RATE))]});
const click=(seconds)=>({rate:RATE,channels:[Float32Array.from({length:Math.round(seconds*RATE)},(_,i)=>i<40?.8:0)]});
const assets=new Map([['tone',tone(1)],['click',click(1)],['stereo',{rate:RATE,channels:[new Float32Array(RATE).fill(.5),new Float32Array(RATE).fill(-.25)]}]]);

test('WAV files round-trip at 16 bits and bad files are rejected',()=>{
  const wav=toWav(assets.get('tone').channels[0],assets.get('tone').channels[0],RATE);
  const back=parseWav(wav);
  assert.equal(back.rate,RATE);assert.equal(back.channels.length,2);
  assert.ok(Math.abs(back.channels[0][100]-assets.get('tone').channels[0][100])<2e-4);
  assert.throws(()=>parseWav(new Uint8Array(60)),/Not a WAV/);
  const bad=wav.slice();bad[20]=2;
  assert.throws(()=>parseWav(bad),/8, 16 or 24/);
  assert.throws(()=>toWav(new Float32Array(2),new Float32Array(3),RATE));
});

test('timeline validation covers clips, tracks, gains and missing audio',()=>{
  assert.throws(()=>timeline({tracks:[{id:'a',clips:[{id:'c',asset:'nope'}]}]},assets),/not imported/);
  assert.throws(()=>timeline({tracks:[{id:'a',gain:9}]},assets));
  assert.throws(()=>timeline({tracks:[{id:'a',pan:2}]},assets));
  assert.throws(()=>timeline({tracks:[{id:'a'},{id:'a'}]},assets),/unique/);
  assert.throws(()=>timeline({tracks:[{id:'a',clips:[{id:'c',asset:'tone',loop:true}]}]},assets),/needs a length/);
  assert.throws(()=>timeline({tracks:[{id:'a',spatial:{object:'o',ref:5,max:2}}]},assets));
  assert.throws(()=>timeline({tracks:Array.from({length:LIMITS.tracks+1},(_,i)=>({id:'t'+i}))},assets));
});

test('clips land at their start time and tracks overlap and sum',()=>{
  const tl=timeline({tracks:[{id:'A',clips:[{id:'a',asset:'click',start:.5}]},{id:'B',clips:[{id:'b',asset:'click',start:1.25}]}]},assets);
  const out=mix(tl,assets,{rate:RATE});
  assert.ok(Math.abs(onset(out.left,RATE,.1)-.5)<1/RATE*2);
  assert.ok(Math.abs(endTime(tl,assets)-2.25)<1e-9);
  assert.ok(out.left.slice(Math.round(1.25*RATE),Math.round(1.25*RATE)+40).some(x=>x>.3));
  const both=timeline({tracks:[{id:'A',clips:[{id:'a',asset:'tone',start:0}]},{id:'B',clips:[{id:'b',asset:'tone',start:0}]}]},assets);
  const one=timeline({tracks:[{id:'A',clips:[{id:'a',asset:'tone',start:0}]}]},assets);
  assert.ok(Math.abs(peak(mix(both,assets,{rate:RATE}).left)/peak(mix(one,assets,{rate:RATE}).left)-2)<.01);
});

test('mute, solo, gain, fades, offset and looping behave',()=>{
  const base={id:'A',clips:[{id:'a',asset:'tone',start:0}]};
  const level=t=>peak(mix(timeline({tracks:[t,{id:'B',clips:[{id:'b',asset:'click',start:0}]}]},assets),assets,{rate:RATE}).left.subarray(2000,6000));
  assert.ok(level(base)>.1);
  assert.equal(level({...base,mute:true}),0);
  assert.equal(level({...base,solo:false}),level(base));
  const solo=mix(timeline({tracks:[{...base,solo:true},{id:'B',clips:[{id:'b',asset:'click',start:0}]}]},assets),assets,{rate:RATE});
  assert.equal(peak(solo.left.subarray(0,40))<.4,true,'the soloed track silences the click on B');
  const half=peak(mix(timeline({tracks:[{...base,gain:.5}]},assets),assets,{rate:RATE}).left),full=peak(mix(timeline({tracks:[base]},assets),assets,{rate:RATE}).left);
  assert.ok(Math.abs(half/full-.5)<.01);
  const fade=mix(timeline({tracks:[{id:'A',clips:[{id:'a',asset:'tone',fadeIn:.5,fadeOut:.5}]}]},assets),assets,{rate:RATE}).left;
  assert.ok(peak(fade.subarray(0,400))<.1*full&&peak(fade.subarray(3000,5000))>.8*full&&peak(fade.subarray(7600))<.1*full);
  const loop=mix(timeline({tracks:[{id:'A',clips:[{id:'a',asset:'click',duration:3,loop:true}]}]},assets),assets,{rate:RATE});
  assert.ok(peak(loop.left.subarray(2*RATE,2*RATE+40))>.5,'the loop repeats the click each second');
  const offset=mix(timeline({tracks:[{id:'A',clips:[{id:'a',asset:'click',offset:.5,duration:.4}]}]},assets),assets,{rate:RATE});
  assert.equal(peak(offset.left),0,'starting past the click skips it');
});

test('pan is equal-power; stereo sources keep their balance; sample rates convert',()=>{
  const mono=pan=>mix(timeline({tracks:[{id:'A',pan,clips:[{id:'a',asset:'tone'}]}]},assets),assets,{rate:RATE});
  const c=mono(0),l=mono(-1),r=mono(1);
  assert.ok(Math.abs(peak(c.left)-peak(c.right))<1e-6);
  assert.ok(peak(l.right)<1e-6&&peak(r.left)<1e-6);
  assert.ok(Math.abs(Math.hypot(peak(c.left),peak(c.right))-Math.hypot(peak(l.left),peak(l.right)))<1e-5);
  const st=mix(timeline({tracks:[{id:'A',clips:[{id:'a',asset:'stereo'}]}]},assets),assets,{rate:RATE});
  assert.ok(Math.abs(st.left[100]-.5)<1e-5&&Math.abs(st.right[100]+.25)<1e-5);
  const up=mix(timeline({tracks:[{id:'A',clips:[{id:'a',asset:'tone'}]}]},assets),assets,{rate:16000});
  assert.ok(Math.abs(up.left.length-16000)<=2&&Math.abs(peak(up.left)-.5*Math.SQRT1_2)<.02);
});

test('schedule reports where each clip is in its source, matching the mix',()=>{
  const tl=timeline({tracks:[{id:'A',clips:[{id:'a',asset:'tone',start:1,offset:.25,duration:.5}]},{id:'B',clips:[{id:'b',asset:'click',start:0,duration:2.5,loop:true}]}]},assets);
  assert.deepEqual(schedule(tl,assets,.5).map(x=>[x.clip,x.sourceTime]),[['b',.5]]);
  const at=schedule(tl,assets,1.3);
  assert.deepEqual(at.map(x=>x.clip),['a','b']);
  assert.ok(Math.abs(at[0].sourceTime-.55)<1e-9&&Math.abs(at[1].sourceTime-.3)<1e-9);
  assert.deepEqual(schedule(tl,assets,1.6).map(x=>x.clip),['b']);
  assert.equal(frameToTime(36,24),1.5);assert.equal(timeToFrame(1.5,24),36);
  assert.throws(()=>frameToTime(1,0));
});

test('attenuation falls with distance under each model and respects limits',()=>{
  const p={ref:1,max:21,rolloff:1};
  assert.equal(attenuation('inverse',1,p),1);assert.ok(Math.abs(attenuation('inverse',3,p)-1/3)<1e-9);
  assert.equal(attenuation('linear',11,p),.5);assert.equal(attenuation('linear',100,p),0);
  assert.ok(Math.abs(attenuation('exponential',4,{...p,rolloff:2})-1/16)<1e-9);
  for(const m of ['inverse','linear','exponential']){
    assert.ok(attenuation(m,.1,p)===1,'inside the reference distance is full volume');
    let last=2;for(const d of [1,2,5,10,20]){const g=attenuation(m,d,p);assert.ok(g<=last);last=g;}
  }
  assert.throws(()=>attenuation('cubic',1,p));assert.throws(()=>attenuation('inverse',-1,p));
});

test('listener position and orientation set pan and distance',()=>{
  const L={position:[0,0,0],forward:[0,0,-1],up:[0,1,0]};
  const right=relative(L,[3,0,0]),left=relative(L,[-3,0,0]),front=relative(L,[0,0,-5]);
  assert.ok(right.pan>.99&&left.pan<-.99&&Math.abs(front.pan)<1e-9);
  assert.ok(Math.abs(front.distance-5)<1e-9);
  const turned=relative({...L,forward:[1,0,0]},[0,0,3]); // facing +x, so +z is to the right
  assert.ok(turned.pan>.99);
  assert.throws(()=>relative({...L,forward:[0,0,0]},[1,0,0]));
});

test('spatial tracks follow animated objects and the listener, and preview matches the mix',()=>{
  const tl=timeline({listener:{position:[0,0,0]},tracks:[{id:'Bird',spatial:{object:'Bird',model:'inverse',ref:1,max:40},clips:[{id:'c',asset:'tone',duration:1}]}]},assets);
  const at=(x)=>mix(tl,assets,{rate:RATE,positionAt:(o)=>o==='Bird'?[x,0,-0.001]:null});
  const near=at(1),far=at(8),leftSide=at(-4);
  assert.ok(peak(near.left)+peak(near.right)>3*(peak(far.left)+peak(far.right)));
  assert.ok(peak(at(4).right)>peak(at(4).left)*10&&peak(leftSide.left)>peak(leftSide.right)*10);
  const moving=mix(tl,assets,{rate:RATE,positionAt:(o,t)=>[-6+12*t,0,-1]});
  assert.ok(peak(moving.left.subarray(0,1000))>peak(moving.right.subarray(0,1000))*3,'starts on the left');
  assert.ok(peak(moving.right.subarray(7000))>peak(moving.left.subarray(7000))*3,'ends on the right');
  const p=preview(tl,{Bird:[3,0,-4]});
  assert.equal(p[0].distance,5);assert.ok(Math.abs(p[0].gain-attenuation('inverse',5,{ref:1,max:40,rolloff:1}))<1e-12);
  assert.deepEqual(preview(tl,{}),[{track:'Bird',missing:true}]);
});
