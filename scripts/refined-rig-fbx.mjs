import {writeFileSync} from 'node:fs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {startLevels,subdivide} from '../app/src/main/assets/js/multires.mjs';
import {GLTFExporter} from '../app/src/main/assets/vendor/three/examples/jsm/exporters/GLTFExporter.js';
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
const output=process.argv[2]||'/tmp/refined-rig.fbx';
const extra=output.endsWith('.glb')||process.argv.includes('--eight');
const stride=extra?8:4;
const refined=refineCharacterWeights(state,joints,weights,character.rig.bones.length,{slots:stride});
const geometry=state.levels[state.active].geometry;
function setAttributes(nameJoints,nameWeights,offset){
 const count=geometry.attributes.position.count;
 const ids=new Uint16Array(count*4),values=new Float32Array(count*4);
 for(let i=0;i<count;i++){
  ids.set(refined.joints.subarray(stride*i+offset,stride*i+offset+4),4*i);
  values.set(refined.weights.subarray(stride*i+offset,stride*i+offset+4),4*i);
 }
 geometry.setAttribute(nameJoints,new T.BufferAttribute(ids,4));
 geometry.setAttribute(nameWeights,new T.BufferAttribute(values,4));
}
setAttributes('skinIndex','skinWeight',0);
if(extra)setAttributes('JOINTS_1','WEIGHTS_1',4);
body.geometry=geometry;
for(const part of root.children.slice())if(part!==body)part.removeFromParent();
const details=[]; body.traverse(part=>{if(part.isMesh&&part!==body)details.push(part);});
for(const part of details)part.removeFromParent();
console.log(JSON.stringify({vertices:geometry.attributes.position.count,triangles:geometry.index.count/3,
 packedBytes:refined.joints.byteLength+refined.weights.byteLength,evaluationMs:performance.now()-before}));
if(output.endsWith('.glb')){
 globalThis.FileReader=class {
  readAsArrayBuffer(blob){
   blob.arrayBuffer().then(result=>{this.result=result;this.onloadend?.();},error=>this.onerror?.(error));
  }
 };
 const result=await new GLTFExporter().parseAsync(root,{binary:true,animations:clips});
 writeFileSync(output,new Uint8Array(result));
}else writeFileSync(output,binaryFbx(root,clips));
