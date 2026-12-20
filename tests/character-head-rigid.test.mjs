import test from 'node:test';
import assert from 'node:assert/strict';
import {createCharacter,rigCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {BODY_TYPES} from '../app/src/main/assets/js/anatomy.mjs';

// Eyes, teeth, tongue and hair are attached rigidly to the head bone, so the
// face skin around them must follow the head too. Before this fix the skin at
// the mouth was about 40% head, 39% neck and 17-23% chest, and the inner parts
// came out through the lips and eye corners whenever the neck or chest moved.
const HEAD=4;
const headWeight=e=>e.boneIndices.reduce((s,b,k)=>s+(b===HEAD?e.weights[k]:0),0);

for(const bodyType of Object.keys(BODY_TYPES))for(const face of [{},{eyeSize:1,eyeSpacing:-1,noseLength:1,noseWidth:-1,cheekFullness:1}]){
  test(`${bodyType} ${Object.keys(face).length?'extreme':'neutral'} face skin moves with the head`,()=>{
    const plain=createCharacter({bodyType,face,hair:{strands:1}});
    const c=rigCharacter(plain),p=c.meshes[0].positions,chin=c.marks.chin[1],crown=c.marks.crown[1],hh=crown-chin;
    let checked=0;
    for(let i=0;i<p.length/3;i++){
      const e=c.influences[i],sum=e.weights.reduce((s,w)=>s+w,0);
      assert.ok(Math.abs(sum-1)<1e-5,'weights stay normalized');
      if(p[3*i+1]>chin+.15*hh&&e.boneIndices.reduce((s,b,k)=>s+(b===HEAD||b===HEAD-1?e.weights[k]:0),0)>.5){
        checked++;
        assert.ok(headWeight(e)>.999,`vertex ${i} at ${(p[3*i+1]-chin).toFixed(3)} m above the chin: head ${headWeight(e).toFixed(3)}`);
      }
    }
    assert.ok(checked>500,`${checked} head vertices checked`);
  });
}

test('the neck below the chin keeps its blended weights',()=>{
  const c=rigCharacter(createCharacter({hair:{strands:1}})),p=c.meshes[0].positions,chin=c.marks.chin[1],hh=c.marks.crown[1]-chin;
  let blended=0;
  for(let i=0;i<p.length/3;i++)if(p[3*i+1]<chin-.12*hh&&p[3*i+1]>chin-.4*hh){
    const h=headWeight(c.influences[i]);if(h<.999&&h>0||c.influences[i].boneIndices.includes(HEAD-1))blended++;
  }
  assert.ok(blended>20,`${blended} neck vertices still blend toward the neck bone`);
});
