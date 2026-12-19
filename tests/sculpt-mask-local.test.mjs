import test from 'node:test';
import assert from 'node:assert/strict';
import {PlaneGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {SculptSpatialIndex} from '../app/src/main/assets/js/sculpt-spatial.mjs';
import {applySculptMaskSample,beginSculptStroke} from '../app/src/main/assets/js/sculpt-core.mjs';

test('indexed mirrored mask paint and erase match a full scan and report only changed vertices',()=>{
 const g=new PlaneGeometry(2,2,80,80),positions=g.attributes.position.array;
 const mask=new Float32Array(positions.length/3),other=mask.slice(),radius=.11;
 const spatialIndex=new SculptSpatialIndex(positions,radius);
 for(const mode of ['paint','erase']){
  const args={positions,center:[.32,.29,0],radius,strength:.5,symmetry:['x','y'],mode};
  const dirty=[];
  applySculptMaskSample({...args,mask,stroke:beginSculptStroke('reference')});
  const result=applySculptMaskSample({...args,mask:other,stroke:beginSculptStroke('indexed'),
   spatialIndex,onMaskChanged:v=>dirty.push(v)});
  assert.deepEqual(other,mask);
  assert.ok(dirty.length>0&&dirty.length===result.changedCount);
  assert.equal(new Set(dirty).size,dirty.length);
  assert.ok(result.visitedCandidates<mask.length/6);
 }
 assert.throws(()=>applySculptMaskSample({mask,positions:positions.slice(),center:[0,0,0],radius,
  stroke:beginSculptStroke('bad'),spatialIndex}),/spatial index must match/i);
});

test('indexed mask painting still covers the exact hit face on tiny dabs',()=>{
 const positions=Float32Array.of(.75,0,0,1.75,0,0,.75,1,0,-.75,0,0,-1.75,0,0,-.75,1,0);
 const expected=new Float32Array(6),mask=expected.slice(),locked=Uint8Array.of(0,0,0,0,1,0);
 const settings={positions,center:[1,.25,0],radius:.05,face:{a:0,b:1,c:2},locked,symmetry:['x']};
 applySculptMaskSample({...settings,mask:expected,stroke:beginSculptStroke('reference')});
 applySculptMaskSample({...settings,mask,stroke:beginSculptStroke('indexed'),spatialIndex:new SculptSpatialIndex(positions,.05)});
 assert.deepEqual(mask,expected);
 assert.deepEqual(mask,Float32Array.of(1,1,1,1,0,1));
});
