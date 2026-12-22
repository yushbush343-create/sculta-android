import {file} from './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHuman} from '../app/src/main/assets/js/human.mjs';

// Eyes, teeth, tongue and hair hang rigidly from the head bone, so the skin around them must follow it fully too,
// or the inner parts come out through the lips and lids when the neck moves.
test('lips, lids and the inside of the mouth move with the head bone alone',()=>{
  const {arrays:a,drawn:[skin],points,joints,rig}=parseHuman(file),p=a.points,joint=n=>{const i=points-joints.length+joints.indexOf(n);return p.slice(3*i,3*i+3);};
  const eyes=[joint('eye.L'),joint('eye.R')],jaw=joint('game:head')[1]-.6,head=4;let checked=0;
  for(let i=0;i<skin;i++){
    const q=p.slice(3*i,3*i+3),near=eyes.some(e=>Math.hypot(...q.map((v,k)=>v-e[k]))<.35);
    if(!near&&a.masks[6*i+1]<60&&!(a.masks[6*i]>240&&q[1]>jaw)) continue;
    checked++;
    assert.equal(a.lightJoints[4*i],head);assert.equal(a.lightWeights[4*i],255);
    // The full skeleton splits the head into skull, jaw and eyes, and nothing else may pull here.
    for(let k=4*i;k<4*i+4;k++) assert.ok(!a.weights[k]||['head','jaw','eye.L','eye.R'].includes(rig.bones[a.joints[k]][0]));
  }
  assert.ok(checked>800,String(checked));
});
