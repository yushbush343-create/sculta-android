import test from 'node:test';
import assert from 'node:assert/strict';
import {jointFixture,jointRegion,poseJoint,measureJointPose,FLEX,LOCAL_Z} from '../scripts/joint-deformation.mjs';
import {BODY_TYPES} from '../app/src/main/assets/js/anatomy.mjs';

// Phase 3 joint bends. Defects are geometric, not triangle counts: limb skin
// crossing itself, faces turned over or folded flat, faces under 5% of their
// rest area, new slivers under 5 degrees, and any compression on the
// extensor half of the joint (lost volume). Compression on the flexor side
// is skin that must shorten there and is allowed.
const JOINTS=['elbow.L','elbow.R','knee.L','knee.R'];
const defects=m=>m.intersections+m.inverted+m.collapsed+m.slivers+m.extensorCompressedFaces;
const brief=m=>['intersections','inverted','collapsed','slivers','extensorCompressedFaces','minAreaRatio'].map(k=>`${k}=${m[k]}`).join(' ');

test('anatomical flexion is defect-free to 150 degrees on every preset and both sides',()=>{
  for(const bodyType of Object.keys(BODY_TYPES)){
    const fx=jointFixture(bodyType,{correctives:'auto'});
    for(const joint of JOINTS){
      const region=jointRegion(fx,joint);
      for(let deg=30;deg<=150;deg+=15){
        const m=measureJointPose(fx,region,poseJoint(fx,joint,FLEX[joint],deg));
        assert.equal(defects(m),0,`${bodyType} ${joint} flexion ${deg}: ${brief(m)}`);
      }
    }
  }
});

test('every bend direction around the bone is defect-free to 150 degrees',()=>{
  for(const bodyType of ['child','average']){
    const fx=jointFixture(bodyType,{correctives:'auto'});
    for(const joint of ['elbow.L','knee.L']){
      const region=jointRegion(fx,joint),f=FLEX[joint];
      // every 22.5 degrees: on and between the baked direction sectors
      for(let k=0;k<16;k++){
        const t=k*Math.PI/8,axis=[0,1,2].map(i=>Math.cos(t)*f[i]+Math.sin(t)*LOCAL_Z[i]);
        for(const deg of [90,120,135,150]){
          const m=measureJointPose(fx,region,poseJoint(fx,joint,axis,deg));
          assert.equal(defects(m),0,`${bodyType} ${joint} ${k*22.5} deg around, ${deg}: ${brief(m)}`);
        }
      }
    }
  }
});

test('the child elbow at 120 degrees keeps all compression on the flexor side',()=>{
  const fx=jointFixture('child',{correctives:'auto'}),region=jointRegion(fx,'elbow.L');
  for(const axis of [FLEX['elbow.L'],LOCAL_Z]){
    const m=measureJointPose(fx,region,poseJoint(fx,'elbow.L',axis,120));
    assert.equal(defects(m),0,brief(m));
    assert.ok(m.minAreaRatio>=.1,`no face under 10% of its rest area: ${m.minAreaRatio}`);
  }
});

test('no joint skin compresses below 35% of its rest area up to 150 degrees',()=>{
  // Owner ruling 2026-12-21: bounded inner-bend compression is allowed, but
  // faces squeezed below 35% that are not in contact are a defect. At width
  // 1.35 the child elbow had five at 120 degrees in both directions.
  for(const bodyType of Object.keys(BODY_TYPES)){
    const fx=jointFixture(bodyType,{correctives:'auto'});
    for(const joint of JOINTS){
      const region=jointRegion(fx,joint);
      for(const axis of [FLEX[joint],LOCAL_Z])for(const deg of [90,105,120,135,150]){
        const m=measureJointPose(fx,region,poseJoint(fx,joint,axis,deg));
        assert.equal(m.compressedFaces,0,`${bodyType} ${joint} ${axis} ${deg}: ${m.compressedFaces} faces, smallest ${m.minAreaRatio}`);
      }
    }
  }
});

test('bends keep joint volume, move smoothly and stretch the outer skin within bounds',async()=>{
  const {sweepSmoothness}=await import('../scripts/joint-deformation.mjs');
  const steps=Array.from({length:31},(_,i)=>i*5);
  const stretch=(fx,positions)=>{let worst=0;const ix=fx.indices,r=fx.rest;
    for(let t=0;t<ix.length;t+=3)for(let k=0;k<3;k++){const a=ix[t+k],b=ix[t+(k+1)%3];
      worst=Math.max(worst,Math.hypot(positions[3*a]-positions[3*b],positions[3*a+1]-positions[3*b+1],positions[3*a+2]-positions[3*b+2])/
        Math.hypot(r[3*a]-r[3*b],r[3*a+1]-r[3*b+1],r[3*a+2]-r[3*b+2]));}
    return worst;};
  for(const bodyType of ['child','average','heavy']){
    const plain=jointFixture(bodyType,{correctives:'none'}),fx=jointFixture(bodyType,{correctives:'auto'});
    for(const joint of ['elbow.L','knee.L']){
      const region=jointRegion(fx,joint);
      for(const [deg,share] of [[90,.5],[120,.5],[150,.75]]){
        const lbs=measureJointPose(plain,region,poseJoint(plain,joint,FLEX[joint],deg)).volumePct;
        const now=measureJointPose(fx,region,poseJoint(fx,joint,FLEX[joint],deg)).volumePct;
        // Linear blending loses 27-83% of the joint skin volume over this
        // range; the slice bend keeps it except where the two sides press.
        assert.ok(Math.abs(now)<=share*Math.abs(lbs),`${bodyType} ${joint} ${deg}: volume ${now}% vs LBS ${lbs}%`);
      }
      // The legacy radial shapes jumped 9-13 mm between 5-degree steps where
      // they eased out; C1 angle weights keep the largest second difference
      // under a third of that.
      const jerk=sweepSmoothness(fx,region,joint,FLEX[joint],steps);
      assert.ok(jerk<3.5,`${bodyType} ${joint}: ${jerk.toFixed(2)} mm`);
      // Keeping the joint thick stretches the extensor skin over it (LBS
      // shortens it instead); bound the worst edge at 150 degrees.
      const s=stretch(fx,poseJoint(fx,joint,FLEX[joint],150).positions);
      assert.ok(s<2.5,`${bodyType} ${joint}: edge stretch ${s.toFixed(2)}`);
    }
  }
});
