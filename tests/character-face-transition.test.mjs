import test from 'node:test';
import assert from 'node:assert/strict';
import {faceTransition} from '../app/src/main/assets/js/character-face-transition.mjs';

test('raised and recessed borders ease into skin without moving the fixed rings', () => {
  const original=[-1,-1,0,1,-1,0,1,1,0,-1,1,0];
  const indices=[0,1,2,0,2,3], outer=[0,1,2,3];
  for(const height of [-.1,.1]){
    const inner=outer.map((id)=>({id:id+4,point:[original[id*3]/2,original[id*3+1]/2,height]}));
    const reference=structuredClone(inner);
    const {added,faces}=faceTransition(original,indices,outer,inner,8);
    assert.equal(added.length,24);
    assert.equal(faces.length,72);
    for(let i=0;i<4;i++){
      for(const [row,t] of [[0,.65],[1,.32]]){
        const k=row*12+3*i,u=1-t;
        assert.ok(Math.abs(added[k+2]-height*u*u*(3-2*u))<1e-12,'border relief tapers across both supports');
        assert.ok(Math.abs(added[k]-original[i*3]*(.5+.5*t))<1e-12);
      }
    }
    assert.deepEqual(inner,reference);
    assert.deepEqual(original,[-1,-1,0,1,-1,0,1,1,0,-1,1,0]);
  }
});
