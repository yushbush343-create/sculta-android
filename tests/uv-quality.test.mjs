import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry,PlaneGeometry,BufferGeometry,Float32BufferAttribute} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {edgeId,unwrap,overlaps,pack} from '../app/src/main/assets/js/uv.mjs';
import {createModifier,evaluateModifierStack} from '../app/src/main/assets/js/modifier-core.mjs';
import {sharpSeams,uvReport,correctUV} from '../app/src/main/assets/js/uv-quality.mjs';

test('angle cuts find real folded edges across split positions and preserve manual seams',()=>{
  const box=new BoxGeometry(3,2,1),manual=edgeId(box,0,1);
  const seams=sharpSeams(box,50);
  assert.equal(seams.length,12);
  assert.equal(unwrap(box,seams).charts.length,6);
  const more=sharpSeams(box,50,[...seams,manual]);
  assert.equal(more.length,13);
  assert.equal(unwrap(box,more).charts.length,7);
  assert.equal(unwrap(box,more.filter(s=>s!==manual)).charts.length,6);
  assert.equal(sharpSeams(box,105).length,0);
  assert.throws(()=>sharpSeams(box,NaN),/angle/);
});

test('remove shear, retain winding, preserve island boundaries and leave source untouched',()=>{
  const g=new PlaneGeometry(2,1,3,2).rotateX(.48).rotateY(.28);
  const {uv,charts}=unwrap(g);
  const original=uv.map((v,i)=>i%2?v*.5:1-(v*.52+uv[i+1]*.32));
  const copy=original.slice();
  const before=uvReport(g,original,charts,512);
  assert.ok(before.stretch>1.6);
  const out=correctUV(g,original,charts,512);
  assert.deepEqual(original,copy);
  assert.ok(uvReport(g,out,charts,512).stretch<1.00001);
  const det=(uv,i)=>(uv[i+2]-uv[i])*(uv[i+5]-uv[i+1])-(uv[i+3]-uv[i+1])*(uv[i+4]-uv[i]);
  for(let i=0;i<out.length;i+=6) assert.ok(det(original,i)*det(out,i)>0);
  assert.equal(overlaps(out),0);
  assert.throws(()=>correctUV(g,original.fill(0),charts,512),/Collapsed/);
});

test('nonuniform box retains padding, density and exact subdivision UV chart area',()=>{
  const g=new BoxGeometry(3,2,1).rotateY(.44),{uv,charts}=unwrap(g);
  const fixed=correctUV(g,uv,charts,512), report=uvReport(g,fixed,charts,512);
  assert.ok(report.stretch<1.00001);
  assert.ok(report.maxDensity/report.minDensity<1.00001);
  assert.ok(report.padding>=1.9999);
  assert.ok(report.coverage>.80);
  assert.equal(report.overlaps,0);
  const flat=g.toNonIndexed();
  const model=evaluateModifierStack({positions:flat.attributes.position.array,indices:Array.from({length:fixed.length/2},(_,i)=>i),uv:fixed},[createModifier('subdivision','subdivision')]);
  const child=new BufferGeometry().setIndex(Array.from(model.indices));
  child.setAttribute('position',new Float32BufferAttribute(model.positions,3));
  child.setAttribute('uv',new Float32BufferAttribute(model.uv,2));
  const layout=unwrap(child,[],true);
  assert.equal(layout.charts.length,6);
  const split=uvReport(child,layout.uv,layout.charts,512);
  assert.equal(split.overlaps,0);
  assert.ok(Math.abs(split.coverage-report.coverage)<1e-6);
});

test('diagonal cuts and a rotated irregular L shape improve on plain shelf packing',()=>{
  const g=new PlaneGeometry(2,2,2,2).rotateZ(.64);
  g.setIndex(Array.from(g.index.array.slice(0,18)));
  const {uv,charts}=unwrap(g);
  const before=uvReport(g,pack(uv,charts,512),charts,512);
  const after=uvReport(g,correctUV(g,uv,charts,512),charts,512);
  assert.ok(after.coverage>before.coverage+.12);
  assert.ok(after.stretch<1.00001);
  assert.equal(after.overlaps,0);
});
