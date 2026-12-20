import {writeFileSync} from 'node:fs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {startLevels,subdivide} from '../app/src/main/assets/js/multires.mjs';
import {binaryFbx} from '../app/src/main/assets/js/binary-fbx.mjs';
import {refineCharacterWeights} from './refine-character-weights.mjs';

const character=animateCharacter(rigCharacter(createCharacter({detailHands:true,hair:{strands:1}})));
const {root,clips}=buildCharacterExport(character);
const body=root.getObjectByName('Body'),source=body.geometry,rest=source.clone();
const joints=source.attributes.skinIndex.array,weights=source.attributes.skinWeight.array;
rest.deleteAttribute('skinIndex');rest.deleteAttribute('skinWeight');
const state=startLevels(rest,undefined,{characterRest:true});
subdivide(state,'smooth');subdivide(state,'smooth');
const before=performance.now();
const refined=refineCharacterWeights(state,joints,weights,character.rig.bones.length);
const geometry=state.levels[state.active].geometry;
geometry.setAttribute('skinIndex',new T.BufferAttribute(refined.joints,4));
geometry.setAttribute('skinWeight',new T.BufferAttribute(refined.weights,4));
body.geometry=geometry;
for(const part of root.children.slice())if(part!==body)part.removeFromParent();
const details=[]; body.traverse(part=>{if(part.isMesh&&part!==body)details.push(part);});
for(const part of details)part.removeFromParent();
console.log(JSON.stringify({vertices:geometry.attributes.position.count,triangles:geometry.index.count/3,
 packedBytes:refined.joints.byteLength+refined.weights.byteLength,evaluationMs:performance.now()-before}));
writeFileSync(process.argv[2]||'/tmp/refined-rig.fbx',binaryFbx(root,clips));
