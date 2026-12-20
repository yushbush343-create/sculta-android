import test from 'node:test';
import assert from 'node:assert/strict';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {startLevels,subdivide,packLevels,unpackLevels} from '../app/src/main/assets/js/multires.mjs';

test('detailed character rest copy supports two smooth levels within the scene budget',()=>{
  const c=animateCharacter(rigCharacter(createCharacter({detailHands:true,palmTint:'#aa8866'})));
  const rig=buildCharacterExport(c).root.getObjectByName('Body');
  const g=rig.geometry.clone();
  g.deleteAttribute('skinWeight');
  g.deleteAttribute('skinIndex');
  const options={characterRest:true};
  const state=startLevels(g,undefined,options);
  for(const count of [13288,53152]){
    subdivide(state,'smooth');
    const {geometry}=state.levels.at(-1);
    assert.equal(geometry.index.count/3,count);
    assert.equal(geometry.attributes.color.count,geometry.attributes.position.count);
    assert.ok(geometry.attributes.position.array.every(Number.isFinite));
  }
  const packed=packLevels(state,{compactDetail:true});
  const restored=unpackLevels(packed,options);
  for(let i=0;i<=2;i++){
    const {geometry}=restored.levels[i];
    for(const key of ['position','color'])assert.deepEqual(geometry.attributes[key].array,state.levels[i].geometry.attributes[key].array);
  }
  assert.throws(()=>subdivide(state,'smooth'),/limit/i);
  assert.throws(()=>unpackLevels(packed),/limit/i);
});
