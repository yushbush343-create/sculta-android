import {file} from './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHuman} from '../app/src/main/assets/js/human.mjs';

// Eyes, teeth, tongue and hair hang rigidly from the head bone, so the skin around them must follow it fully too,
// or the inner parts come out through the lips and lids when the neck moves.
test('lips, lids and the inside of the mouth move with the head bone alone',()=>{
  const {arrays:a,skin,points,joints}=parseHuman(file),p=a.points,joint=n=>{const i=points-joints.length+joints.indexOf(n);return p.slice(3*i,3*i+3);};
  const eyes=[joint('eye.L'),joint('eye.R')],jaw=joint('game:head')[1]-.6,head=4;let checked=0;
  for(let i=0;i<skin;i++){
    const q=p.slice(3*i,3*i+3),near=eyes.some(e=>Math.hypot(...q.map((v,k)=>v-e[k]))<.35);
    if(!near&&a.masks[6*i+1]<60&&!(a.masks[6*i]>240&&q[1]>jaw)) continue;
    checked++;
    assert.equal(a.joints[4*i],head);assert.equal(a.weights[4*i],255);
  }
  assert.ok(checked>800,String(checked));
});
