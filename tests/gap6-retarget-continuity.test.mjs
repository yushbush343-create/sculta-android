import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadHuman } from '../app/src/main/assets/js/human.mjs';
import { createCharacter } from '../app/src/main/assets/js/character-workflow.mjs';
import { startRigSession, bindSkeleton } from '../app/src/main/assets/js/autorig.mjs';
import { loadMotion } from '../app/src/main/assets/js/motion-import.mjs';
import { retargetMotion } from '../app/src/main/assets/js/motion-retarget.mjs';
import { lockFeet } from '../app/src/main/assets/js/motion-feet.mjs';
import { quaternionBetweenDirs } from '../app/src/main/assets/js/ik-solvers.mjs';
import { quatRotateVec } from '../app/src/main/assets/js/rig-contract.mjs';
import { worldOf, poseSampler, timeGrid } from '../app/src/main/assets/js/motion-core.mjs';
const DUTY=0.56;
// Same original CC0 body and synthetic IK stride as gap6-mocap-video.py; no real captured motion.
async function fixture(){
  await loadHuman(new Uint8Array(readFileSync(new URL('../app/src/main/assets/human/base.bin',import.meta.url))));
  const { positions }=createCharacter().meshes[0];
  const {rig}=bindSkeleton(startRigSession(positions,'t'));
  const source=await loadMotion('walk.bvh',new Uint8Array(readFileSync(new URL('./fixtures/gap6-ik-stride.bvh',import.meta.url))),{scale:.01});
  return retargetMotion(source,rig);
}
function stats(motion){
  const times=timeGrid(motion.duration,motion.fps), sample=poseSampler(motion), points=times.map(t=>worldOf(motion.rig,sample(t)).positions);
  const legs=['L','R'];
  const maxAccel=part=>Math.max(...legs.flatMap(side=>points.slice(1,-1).map((p,n)=>{
    const id=`${part}.${side}`,a=points[n].get(id),b=p.get(id),c=points[n+2].get(id);return Math.hypot(...b.map((v,k)=>a[k]-2*v+c[k]));
  })));
  const drift=legs.map((side,j)=>{
    const stances=new Map();points.forEach((p,f)=>{
      const phase=f/30+j*.5,cycle=Math.floor(phase),u=phase-cycle;if(u>.04&&u<DUTY-.04){if(!stances.has(cycle))stances.set(cycle,[]);stances.get(cycle).push(p.get(`foot.${side}`));}
    });return Math.max(...[...stances.values()].flatMap(stance=>stance.map(p=>Math.hypot(p[0]-stance[0][0],p[2]-stance[0][2]))));
  });
  return { knee:maxAccel('knee'), foot:maxAccel('foot'), drift };
}
test('G6.17 synthetic retarget keeps planted contacts without adding knee/ankle acceleration peaks',async()=>{
  const base=await fixture(), out=lockFeet(base), before=stats(base), after=stats(out.motion);
  console.log({before,after,contacts:out.report,drop:out.maxPelvisDrop});
  assert.ok(Math.max(...after.drift)<=.00035, 'locked planted drift');
  assert.ok(after.knee<=before.knee,`knee acceleration ${after.knee} > source ${before.knee}`);
  assert.ok(after.foot<=before.foot,`foot acceleration ${after.foot} > source ${before.foot}`);
});

// Sub-degree rotations are necessary to avoid a small dead zone in IK target convergence.
test('G6.17 direction correction resolves sub-degree rotation instead of leaving residual ankle drift',()=>{
  const a=[0,1,0], angle=.001, b=[Math.sin(angle),Math.cos(angle),0];
  const q=quaternionBetweenDirs(a,b), got=quatRotateVec(q,a);
  assert.ok(Math.hypot(...got.map((v,k)=>v-b[k]))<1e-8);
});
