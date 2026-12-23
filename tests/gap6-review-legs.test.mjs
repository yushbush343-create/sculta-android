import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {detectPlants} from '../app/src/main/assets/js/nla-feet.mjs';

// Legs of two bones: the joint two above a foot is the hips, which carry the whole body.
test('a short leg does not claim the spine or the other leg',()=>{
  const bone=(name,parent,y)=>{const b=new T.Bone();b.name=name;b.position.y=y;parent.add(b);return b;};
  const root=new T.Group(),hips=bone('Hips',root,1);
  bone('Spine',hips,.3);
  for(const side of ['Left','Right']) bone(side+'Foot',bone(side+'Leg',hips,-.5),-.5);
  const lift=(side,values)=>new T.VectorKeyframeTrack(side+'Foot.position',[0,.25,.5,.75,1],values.flatMap(y=>[0,y,0]));
  const clip=new T.AnimationClip('walk',1,[lift('Left',[-.5,-.5,-.5,-.3,-.5]),lift('Right',[-.5,-.3,-.5,-.5,-.5])]);
  const {limbs}=detectPlants(T,root,clip);
  assert.deepEqual(limbs.map(l=>[...l.nodes].sort()).sort(),[['LeftFoot','LeftLeg'],['RightFoot','RightLeg']]);
});
