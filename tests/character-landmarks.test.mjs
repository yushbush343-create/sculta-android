import './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createCharacter,rigCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {BODY_TYPES} from '../app/src/main/assets/js/anatomy.mjs';

// Center of the limb or trunk cross-section that contains the joint.
function section({positions:p,indices:ix},axis,value,keep){
  const lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9];
  for(let i=0;i<ix.length;i+=3) for(let k=0;k<3;k++){
    const a=3*ix[i+k],b=3*ix[i+(k+1)%3],h=p[a+axis]-value,g=p[b+axis]-value;
    if(h<0===g<0) continue;
    const q=[0,1,2].map(c=>p[a+c]+h/(h-g)*(p[b+c]-p[a+c]));
    if(keep(q)) q.forEach((v,c)=>{lo[c]=Math.min(lo[c],v);hi[c]=Math.max(hi[c],v);});
  }
  return {center:lo.map((v,c)=>(v+hi[c])/2),radius:Math.min(...[0,1,2].filter(c=>c!==axis).map(c=>(hi[c]-lo[c])/2))};
}

let worst=0;
test('spine and limb joints sit inside the body they bend, limbs near their axis, on every body type',()=>{
  for(const bodyType of Object.keys(BODY_TYPES)) for(const proportions of [{},{legs:80,arms:80},{hips:120,shoulders:120}]){
    const c=rigCharacter(createCharacter({bodyType,proportions}));
    const world={};
    for(const b of c.rig.bones) world[b.id]=b.restTransform.position.map((v,i)=>v+(world[b.parentId]?.[i]??0));
    for(const [id,axis,keep] of [['knee.L',1,q=>q[0]>.01],['foot.L',1,q=>q[0]>.01],['knee.R',1,q=>q[0]<-.01],['foot.R',1,q=>q[0]<-.01],
      ['elbow.L',0,()=>true],['hand.L',0,()=>true],['elbow.R',0,()=>true],['hand.R',0,()=>true],['neck',1,q=>Math.abs(q[0])<.12],['chest',1,q=>Math.abs(q[0])<.3]]){
      const joint=world[id],{center,radius}=section(c.meshes[0],axis,joint[axis],keep);
      const miss=Math.hypot(...joint.map((v,i)=>i===axis?0:v-center[i]));
      // As in a real body, the spine runs along the back and the elbow and ankle pivots sit a little off the axis.
      assert.ok(miss<radius*(id==='chest'?.85:.45),`${bodyType} ${JSON.stringify(proportions)} ${id} is ${(miss*1000).toFixed(1)} mm off center, radius ${(radius*1000).toFixed(0)}`);
      worst=Math.max(worst,miss/radius);
    }
    assert.ok(world.hips[1]<world.spine[1]&&world.spine[1]<world.chest[1]&&world.chest[1]<world.neck[1]&&world.neck[1]<world.head[1]);
  }
  console.log('# worst joint offset '+(worst*100).toFixed(0)+'% of the limb radius');
});
