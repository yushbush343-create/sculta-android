import './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {Vector3} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {BODY_TYPES} from '../app/src/main/assets/js/anatomy.mjs';

// The base bends on its painted weights alone. Reach is how far the outside of the joint stands from the pivot,
// compared with the straight limb; run is the share of the limb that curves (a hose bends over a long stretch).
export function bendShape(bodyType,joint,degrees,detail='game'){
  const {root}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({bodyType,detail,hair:{strands:1}})))),body=root.getObjectByName('Body');
  const bone=body.skeleton.bones.find(b=>b.userData.scultaBoneId===joint),arm=joint.startsWith('elbow'),side=joint.endsWith('L')?1:-1;
  root.updateMatrixWorld(true);
  const pivot=bone.getWorldPosition(new Vector3()),end=bone.children[0].getWorldPosition(new Vector3()),down=end.clone().sub(pivot),length=down.length();down.normalize();
  const p=body.geometry.attributes.position,rest=[],v=new Vector3();
  for(let i=0;i<p.count;i++){v.fromBufferAttribute(p,i);if((arm?v.x*side>0:v.x*side>0&&v.y<pivot.y+length)&&v.distanceTo(pivot)<length*.8) rest.push([i,v.clone().sub(pivot)]);}
  const outer=new Vector3(0,0,arm?-1:1),reach=list=>Math.max(...list);
  const straight=reach(rest.filter(([,q])=>Math.abs(q.dot(down))<length*.12).map(([,q])=>q.dot(outer)));
  if(arm) bone.rotation.y=-side*degrees*Math.PI/180; else bone.rotation.x=degrees*Math.PI/180;
  root.updateMatrixWorld(true);body.skeleton.update();
  const far=end.clone().sub(pivot).normalize().applyQuaternion(bone.quaternion),out=down.clone().negate().add(far).normalize().negate();
  const moved=rest.map(([i,q])=>[q,body.getVertexPosition(i,new Vector3()).sub(pivot),i]);
  // Skin beyond a tenth of the limb from the joint must already follow its own bone.
  let stray=0;
  for(const [q,m] of moved){const t=q.dot(down)/length;if(Math.abs(t)<.22) continue;const own=t>0?q.clone().applyQuaternion(bone.quaternion):q;stray=Math.max(stray,own.distanceTo(m)/length);}
  return {reach:reach(moved.map(([,m])=>m.dot(out)))/straight,stray};
}

test('elbows and knees bend at the joint, not along a hose, and keep a bony point',()=>{
  for(const bodyType of Object.keys(BODY_TYPES)) for(const joint of ['elbow.L','elbow.R','knee.L','knee.R']) for(const degrees of [60,100,130]){
    const {reach,stray}=bendShape(bodyType,joint,degrees),label=`${bodyType} ${joint} ${degrees}: reach ${reach.toFixed(2)} stray ${stray.toFixed(3)}`;
    assert.ok(reach>{60:.65,100:.45,130:.28}[degrees],label);
    assert.ok(stray<.1,label);
  }
});
