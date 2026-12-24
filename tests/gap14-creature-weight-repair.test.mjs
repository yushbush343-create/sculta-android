import test from 'node:test';
import assert from 'node:assert/strict';
import {getGap5Fixtures} from './fixtures/gap5-fixtures.mjs';
import {autoRigCreature} from '../app/src/main/assets/js/creature-autorig.mjs';
import {fitCreatureLandmarks} from '../app/src/main/assets/js/ai-character-fit.mjs';
import {refineCreatureWeights} from '../app/src/main/assets/js/ai-creature-weights.mjs';
import {validateSkinBinding} from '../app/src/main/assets/js/rig-contract.mjs';
const fixtures=getGap5Fixtures(),keys=['collapsedFaces','compressedFaces','stretchedEdges','compressedEdges'];
for(const kind of ['quadruped','spider'])test(kind+' measured automatic bind refinement never worsens sampled poses or changes influence IDs',()=>{
 const mesh=fixtures[kind].mesh,base=autoRigCreature(mesh,{template:kind}).value,fit=fitCreatureLandmarks(mesh,kind,base.extension.landmarks);
 const {rig,binding}=autoRigCreature(mesh,{template:kind,manualLandmarks:fit.joints}).value,before=binding.weights.slice(),id=kind==='spider'?'leg2.L_coxa':'fl_knee';
 const out=refineCreatureWeights(mesh,rig,binding,{joint:id,axis:[0,1,0]});
 assert.deepEqual(binding.weights,before);assert.deepEqual(out.binding.indices,binding.indices);assert.ok(validateSkinBinding(out.binding,rig).ok);
 for(const sample of out.report.samples)for(const key of keys)assert.ok(sample.after[key]<=sample.before[key]);
 if(kind==='spider'){assert.ok(out.report.changed>0);assert.ok(out.report.samples.at(-1).after.stretchedEdges<out.report.samples.at(-1).before.stretchedEdges);}
 else {assert.equal(out.report.changed,0);assert.deepEqual(out.binding.weights,before);}
 console.log(kind,out.report);
});
