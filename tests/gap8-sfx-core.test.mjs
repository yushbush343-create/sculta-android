import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeSfx,cuesBetween} from '../app/src/main/assets/js/vfx-sfx.mjs';
const a={id:'a',sound:'flame'},b={id:'b',sound:'ice',time:.049},silent={id:'z',sound:'wind',enabled:false};
test('defaults and legacy',()=>{assert.deepEqual(normalizeSfx(undefined,1),[]);assert.deepEqual(normalizeSfx([a],1),[{...a,time:0,gain:1,pitch:1,enabled:true}])});
test('reject malformed',()=>{for(const c of [{sound:'bad'}, {id:';'}, {time:NaN}, {time:1}, {gain:1.1},{pitch:.4},{enabled:0}])assert.throws(()=>normalizeSfx([{...a,...c}],1));assert.throws(()=>normalizeSfx([a,a],1));assert.throws(()=>normalizeSfx(Array(33).fill(a),1));});
test('clamped frame at end and loop crossing',()=>{assert.deepEqual(cuesBetween([a,b],0,1/60,.055,true).map(x=>[x.cue.id,x.time]),[['a',0]]);assert.deepEqual(cuesBetween([a,b],1/60,3/60,.055,true).map(x=>[x.cue.id,x.time]),[['b',2/60]]);assert.deepEqual(cuesBetween([a,b],3/60,4/60,.055,true).map(x=>[x.cue.id,x.time]),[['a',.05]]);assert.deepEqual(cuesBetween([a,b],3/60,4/60,.055,false),[])});
test('half-open adjacent intervals yield exact continuous order',()=>{const all=[a,b,silent,{id:'c',sound:'metal',time:.049}];const whole=cuesBetween(all,0,3,.055,true),partition=[];for(let i=0;i<180;i++)partition.push(...cuesBetween(all,i/60,(i+1)/60,.055,true));assert.deepEqual(whole,partition);assert.equal(whole.length,180);});
test('nonloop and backward/equal',()=>{assert.deepEqual(cuesBetween([a],.1,.02,1,true),[]);assert.deepEqual(cuesBetween([a],.1,.1,1,true),[]);assert.equal(cuesBetween([a],0,10,1,false).length,1);});
test('bounded loop interval',()=>{assert.throws(()=>cuesBetween([a],0,600,.05,true),/Too many/);assert.throws(()=>cuesBetween([a],0,Infinity,.05,true));});
test('round-robin sound alternatives and seeded gain/pitch variations are stable across loop intervals',()=>{
 const cue={id:'v',sound:'flame',gain:.5,pitch:1,variation:{mode:'roundRobin',sounds:['ice','metal','wind'],pitchSpread:.2,gainSpread:.1,seed:42}};
 const all=cuesBetween([cue],0,7,1,true);
 assert.deepEqual(all.map(x=>x.cue.sound),['ice','metal','wind','ice','metal','wind','ice']);
 assert.ok(all.every(x=>x.cue.pitch>=.8&&x.cue.pitch<=1.2&&x.cue.gain>=.4&&x.cue.gain<=.6));
 const pieces=[];for(let i=0;i<7;i++)pieces.push(...cuesBetween([cue],i,i+1,1,true));
 assert.deepEqual(all,pieces);assert.deepEqual(all,cuesBetween([cue],0,7,1,true));
 assert.notEqual(all[0].cue.pitch,all[1].cue.pitch);
 assert.equal(cue.sound,'flame');assert.equal(cue.gain,.5);
});
test('random variants are seeded, clamped and legacy objects unchanged',()=>{
 const cue={id:'v',sound:'ice',gain:.98,pitch:1.99,variation:{mode:'random',sounds:['ice','metal'],pitchSpread:1,gainSpread:1,seed:5}};
 const r=cuesBetween([cue],0,20,1,true);
 assert.equal(new Set(r.map(x=>x.cue.sound)).size,2);
 assert.ok(r.every(x=>x.cue.gain>=0&&x.cue.gain<=1&&x.cue.pitch>=.5&&x.cue.pitch<=2));
 assert.notDeepEqual(r,cuesBetween([{...cue,variation:{...cue.variation,seed:6}}],0,20,1,true));
 assert.equal(Object.hasOwn(normalizeSfx([a],1)[0],'variation'),false);
 for(const variation of [{sounds:['bad']},{sounds:Array(9).fill('ice')},{pitchSpread:NaN},{gainSpread:-1},{seed:-1},{mode:'bad'},{sounds:['ice','ice']}])assert.throws(()=>normalizeSfx([{...cue,variation}],1));
});
