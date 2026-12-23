// Terrain read from triangles. Tolerances fixed before the implementation: heights within 1 mm, soles within 1% of leg height.
import test from 'node:test';
import assert from 'node:assert/strict';
import {heightField} from '../app/src/main/assets/js/procedural-terrain.mjs';
import {proceduralMotion} from '../app/src/main/assets/js/procedural-motion.mjs';
import {createRig,sampleRigPose} from '../app/src/main/assets/js/rigging-core.mjs';
import {transformPoint,worldPoseMatrices} from '../app/src/main/assets/js/rig-contract.mjs';

// Two triangles for a quad whose corners go anticlockwise seen from above.
const quad=(a,b,c,d)=>[...a,...b,...c,...a,...c,...d];
const ramp=(z0,z1,y0,y1)=>quad([-2,y0,z0],[-2,y1,z1],[2,y1,z1],[2,y0,z0]);
const scene=[...ramp(1,3,0,.4),...ramp(3,8,.4,.4),...ramp(0,8,5,5),...quad([-2,3,2],[2,3,2],[2,3,4],[-2,3,4])];

test('the highest walkable surface below the ceiling is the ground',()=>{
  const at=heightField(scene,{ceiling:1});
  assert.ok(Math.abs(at(0,2)-.2)<.001&&Math.abs(at(1,5)-.4)<.001);
  assert.equal(at(0,.5),0,'nothing there, so the flat floor');
  assert.equal(at(50,50),0);
  assert.ok(Math.abs(heightField(scene,{ceiling:10})(0,5)-5)<.001);
  assert.equal(heightField(quad([0,.5,0],[1,.5,0],[1,.5,1],[0,.5,1]),{ceiling:1})(.5,.5),0,'a face turned down is not ground');
  assert.equal(heightField(quad([0,0,0],[0,0,1],[0,.9,1],[0,.9,0]),{ceiling:1})(0,.5),0,'a wall is not ground');
  assert.throws(()=>heightField([1,2,3],{ceiling:1}),/triangles/i);
  assert.throws(()=>heightField(new Array(9*300001).fill(0),{ceiling:1}),/too many/i);
});

test('a walk follows scene geometry with feet on it and reports the highest step',()=>{
  const bone=(id,parentId,position)=>({id,name:id,parentId,restTransform:{position,quaternion:[0,0,0,1],scale:[1,1,1]}});
  const rig=createRig([bone('hips',null,[0,1,0]),...[['.L',1],['.R',-1]].flatMap(([s,x])=>[bone('hip'+s,'hips',[.1*x,0,0]),bone('knee'+s,'hip'+s,[0,-.46,.01]),bone('foot'+s,'knee'+s,[0,-.46,-.01])])]);
  const height=heightField(scene,{ceiling:1}),made=proceduralMotion(rig,{segments:[{duration:6,speed:.8}],terrain:{kind:'scene'}},{height});
  let low=Infinity,end;
  for(let t=0;t<=6;t+=1/30){
    const M=worldPoseMatrices(rig,new Map(sampleRigPose(rig,made.tracks,t).map(p=>[p.boneId,p.transform]))),at=id=>transformPoint(M[rig.boneIndexById.get(id)],[0,0,0]);
    for(const f of ['foot.L','foot.R']){const p=at(f);low=Math.min(low,p[1]-height(p[0],p[2])-.08);}
    end=at('hips');
  }
  assert.ok(low>=-.01*.92,'sinks '+low);
  assert.ok(end[2]>3.5&&end[1]>1.2,'climbed '+end);
  assert.ok(made.report.stepUp>0&&made.report.stepUp<.3,'step '+made.report.stepUp);
  assert.throws(()=>proceduralMotion(rig,{segments:[{duration:1,speed:1}],terrain:{kind:'scene'}}),/scene/i);
});
