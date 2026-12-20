import test from 'node:test';
import assert from 'node:assert/strict';
import {createCharacter,rigCharacter,animateCharacter,saveCharacter,openCharacter} from '../app/src/main/assets/js/character-workflow.mjs';

test('lip, palm and sole tints remain local on welded skin across presets and reload',()=>{
  for(const bodyType of ['average','slim','athletic','heavy','petite','child']){
    const spec={detailHands:true,bodyType};
    const original=createCharacter(spec).meshes[0];
    const c=createCharacter({...spec,lipTint:'#00ffff',palmTint:'#ff00ff',soleTint:'#ffff00'});
    const {positions:p,indices,colors}=c.meshes[0];
    assert.deepEqual(p,original.positions);
    assert.deepEqual(indices,original.indices);
    const counts=[0,0,0],sides=[0,0,0];
    for(let i=0;i<p.length;i+=3){
      for(let k=0;k<3;k++){
        if(colors[i+k]===original.colors[i+k])continue;
        counts[k]++;
        sides[k]|=p[i]>0?1:2;
        if(!k)assert.ok(original.colors[i+1]<1);
        if(k===1)assert.ok(p[i+2]>0&&Math.abs(p[i])>c.marks['shoulder.L'][0]);
        if(k===2)assert.ok(p[i+1]<c.marks['ankle.L'][1]*.5);
      }
    }
    assert.equal(counts[0],52);
    assert.ok(counts[1]>20&&counts[2]>=24);
    assert.deepEqual(sides,[3,3,3]);
    const saved=openCharacter(saveCharacter(animateCharacter(rigCharacter(c))));
    assert.deepEqual(saved.meshes[0].colors,colors);
  }
  assert.throws(()=>createCharacter({lipTint:'pink'}),/color/);
});
