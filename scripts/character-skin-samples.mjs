// Emit the generator's actual indexed skin for independent Blender inspection.
import {createCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {FEATURES} from '../app/src/main/assets/js/facial.mjs';
import {auditCharacterSkin} from '../app/src/main/assets/js/character-skin-audit.mjs';
import {BODY_TYPES} from '../app/src/main/assets/js/anatomy.mjs';

for(const bodyType of Object.keys(BODY_TYPES)){
  for(const setting of [0,-1,1,'blinkFixture']){
    const face=setting==='blinkFixture'
      ? {eyeSize:1,eyeSpacing:-1,noseWidth:-1,noseLength:1,cheekFullness:1}
      : Object.fromEntries(Object.keys(FEATURES).map(k=>[k,setting]));
    const character=createCharacter({bodyType,face,detailHands:true,hair:{strands:1}});
    const {positions,indices}=character.meshes[0];
    auditCharacterSkin(character.meshes[0],character.facePoints);
    console.log(JSON.stringify({bodyType,setting,positions:Array.from(positions),indices:Array.from(indices)}));
  }
}
