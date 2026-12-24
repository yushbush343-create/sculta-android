// G6.10 foot locking beyond the steady blends of gap6-nla-skate: a crossfade, and what the lock must not change.
// Tolerances, set before this test first ran: a planted foot drifts under 1% of body size at its own speed, and no
// joint turns more than 1.5 times faster per frame than the fastest joint of the unlocked bake.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {monster} from '../app/src/main/assets/js/monster.mjs';
import {clipPose} from '../app/src/main/assets/js/springs.mjs';
import * as N from '../app/src/main/assets/js/nla-core.mjs';
import {detectPlants} from '../app/src/main/assets/js/nla-feet.mjs';
import {lockPlants} from '../app/src/main/assets/js/nla-lock.mjs';

const fastest=clip=>Math.max(...clip.tracks.filter(t=>t.name.endsWith('.quaternion')).map(t=>{
  let worst=0;const v=t.values,a=new T.Quaternion(),b=new T.Quaternion();
  for(let i=1;i<t.times.length;i++) if(t.times[i]-t.times[i-1]>1e-3)
    worst=Math.max(worst,a.fromArray(v,4*i-4).angleTo(b.fromArray(v,4*i))/(t.times[i]-t.times[i-1]));
  return worst;
}));

for(const kind of ['Hound','Crawler','Demon']) test(`${kind}: a locked Walk to Run crossfade keeps feet planted and touches only legs and hips`,async()=>{
  const {root,clips:made}=await monster({kind,size:100,bulk:100,detail:'mobile'});
  const walk=made.find(c=>c.name==='Walk'),run=made.find(c=>c.name==='Run'),clips=[walk,run];
  const strip=(clip,patch)=>{const found=detectPlants(T,root,clip);return {clip:{index:clips.indexOf(clip),name:clip.name},out:clip.duration,sync:'gait',plants:found.times,limbs:found.limbs,...patch};};
  let doc=N.addStrip(N.addTrack(N.emptyNla()),'t1',strip(walk,{repeat:6}));
  // Run fades in over two walk cycles, starting with the third.
  doc=N.addStrip(N.addTrack(doc),'t3',strip(run,{repeat:4,start:2*walk.duration,blendIn:2*walk.duration}));
  const names=new Map();root.traverse(o=>names.set(o.uuid,o.name));
  const baked=N.compileNla(T,doc,clips,id=>names.get(id)??id).bake('b'),spine=root.getObjectByName('Spine'),was=spine.parent.position.clone();
  const locked=lockPlants(T,root,doc,clips,baked);
  assert.ok(spine.parent.position.equals(was),'locking left the scene posed');
  assert.deepEqual(locked.tracks.map(t=>t.values),lockPlants(T,root,doc,clips,baked).tracks.map(t=>t.values),'not repeatable');
  const owner=t=>names.get(t.name.split('.')[0])??t.name.split('.')[0];
  const changed=locked.tracks.filter(t=>!baked.tracks.includes(t)).map(owner);
  assert.ok(changed.length&&changed.every(n=>/(Thigh|Shin|Foot|Toes?|UpperArm|Forearm|Hand)$|^Hips$/.test(n)),'changed '+changed);
  assert.ok(fastest(locked)<=1.5*fastest(baked),'a joint pops: '+fastest(locked)+' against '+fastest(baked));

  const size=new T.Box3().setFromObject(root).getSize(new T.Vector3()),long=Math.max(size.x,size.y,size.z);
  const drift=clip=>{
    const pose=clipPose(root,clip),feet=detectPlants(T,root,walk).limbs,v=new T.Vector3();
    let worst=0;
    for(const {nodes,land,lift} of feet) for(let c=0;c<5;c++){
      const from=c*walk.duration+land,length=((lift-land)/walk.duration%1+1)%1*walk.duration,s=[];
      if(from+length>clip.duration) continue;
      for(let t=0;t<=length;t+=1/120){pose(from+t);root.updateMatrixWorld(true);root.getObjectByName(nodes[0]).getWorldPosition(v);s.push([v.x,v.z,t]);}
      const at=speed=>Math.max(...s.map(p=>Math.hypot(p[0]-s[0][0],p[1]-s[0][1]+speed*p[2])));
      let low=-5*long,high=10*long;
      for(let n=0;n<60;n++){const a=low+(high-low)/3,b=high-(high-low)/3;if(at(a)<at(b)) high=b;else low=a;}
      worst=Math.max(worst,at(low)/long);
    }
    return worst;
  };
  const before=drift(baked),after=drift(locked);
  assert.ok(after<.01&&after<before,'drift '+before+' to '+after);
  // Without legs recorded on the follower there is nothing to lock.
  assert.equal(lockPlants(T,root,N.updateStrips(doc,[doc.tracks[1].strips[0].id],{limbs:[]}),clips,baked),baked);
});
