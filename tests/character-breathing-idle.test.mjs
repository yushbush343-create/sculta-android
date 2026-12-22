import './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {animateCharacter,createCharacter,rigCharacter,poseAt} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';

test('breathing idle loops at the held pose without keying the planted feet or hips',()=>{
 const rig=rigCharacter(createCharacter({facialDetails:false,hair:{strands:2}}));
 const idle=animateCharacter(rig,{preset:'breathing-idle',duration:4});
 assert.equal(idle.clip.name,'breathing idle');
 assert.equal(idle.clip.duration,4);
 assert.deepEqual(idle.clip.tracks.map(t=>t.track.objectId),['chest','neck','head']);
 assert.deepEqual(poseAt(idle,0),poseAt(idle,4));
 const chest=poseAt(idle,1.6).find(pose=>pose.boneId==='chest').transform;
 assert.ok(chest.scale[0]>1&&chest.scale[0]<1.03);
 const pose=poseAt(idle,2.2),first=poseAt(idle,0);
 assert.deepEqual(pose.filter(p=>p.boneId.startsWith('foot')),first.filter(p=>p.boneId.startsWith('foot')));
 const {clips}=buildCharacterExport(idle);
 assert.equal(clips.length,1);assert.equal(clips[0].duration,4);
 assert.throws(()=>animateCharacter(rig,{preset:'unknown'}),/unknown sample motion/i);
});
