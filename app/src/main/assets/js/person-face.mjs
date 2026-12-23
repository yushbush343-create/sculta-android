// The face of a generated person beyond the ten shared shapes: a wider set of expressions, gaze with limits, and a version on
// bones for Roblox, which plays bones but no shape keys.
import {Bone,BufferGeometry,Float32BufferAttribute,InterpolateDiscrete,Matrix4,PropertyBinding,Quaternion,QuaternionKeyframeTrack,Skeleton,Uint16BufferAttribute,Vector3} from '../vendor/three/build/three.module.js';
import {faceRig,PERFORMANCE} from './human.mjs';
import {faces} from './morph.mjs';
import {eachOriginalFaceDetail,grownBeard} from './original-face-motion.mjs';
import {fittedSlots} from './performance-face.mjs';

const both=(n,v)=>({['Left'+n]:v,['Right'+n]:v}),lips=(n,v)=>({['MouthLeft'+n]:v,['MouthRight'+n]:v});
// Lids turn with the eyes; the eyeballs themselves are bones.
const lids=(n,v)=>Object.fromEntries(Object.entries(both(n,v)).map(([k,w])=>[k+'/lids',w]));
// Names say left and right as the person's own.
export const WIDE=Object.freeze([
  ['Inner brows up',both('InnerBrowUp',.65)],['Brows down',{...both('BrowDown',1),NoseWrinkler:.25}],
  ['Wide eyes',{...both('UpperLidOpen',1),...both('OuterBrowUp',.35),...both('InnerBrowUp',.35)}],['Squint',{...both('LowerLidUp',1),...both('UpperLidClosed',.3),...both('CheekUp',.7)}],
  ['Nose wrinkle',{NoseWrinkler:1,UpperLipUp:.6,NasolabialDeepener:.6,...both('BrowDown',.4)}],['Snarl',{UpperLipUp:1,NoseWrinkler:.8,...both('BrowDown',.8),...lips('PullUp',.3)}],
  ['Smile left',{MouthLeftPullUp:.8,MouthLeftPullSide:.35,LeftCheekUp:.5}],['Smile right',{MouthRightPullUp:.8,MouthRightPullSide:.35,RightCheekUp:.5}],
  ['Pucker',{LipsKiss:1}],['Pout',{lowerLipForward:.6,lowerLipUp:1}],['Lower lip down',{lowerLipDown:.7,JawDrop:.12}],
  ['Cheeks puffed',{CheeksPump:1}],['Cheeks sucked in',{CheeksSuck:1}],
  ['Jaw left',{ChinLeft:1}],['Jaw right',{ChinRight:1}],['Jaw forward',{ChinForward:1}],['Mouth left',{MouthMoveLeft:1}],['Mouth right',{MouthMoveRight:1}],
  ['Scream',{JawDropStretched:.85,...both('LowerLidUp',.4),...both('InnerBrowUp',.5),...both('UpperLidOpen',.6)}],['Neck strain',lips('Platysma',1)],
  ['Lids down',lids('EyeDown',1)],['Lids up',{...lids('EyeUp',.8),...both('UpperLidOpen',.35)}],['Lids left',lids('EyeturnLeft',1.3)],['Lids right',lids('EyeturnRight',1.3)],
  // New shapes go at the end: sets fitted earlier keep their shorter count.
  ['Lip to teeth',{lowerLipUp:.7,lowerLipBackward:.8,UpperLipUp:.45}],['Tongue up',{TongueUp:.5,TonguePointUp:.5}],['Upper lip up',{UpperLipUp:1}],
  ['Brow up left',{LeftInnerBrowUp:.6,LeftOuterBrowUp:.8}],['Brow up right',{RightInnerBrowUp:.6,RightOuterBrowUp:.8}],
  ['Brow down left',{LeftBrowDown:1}],['Brow down right',{RightBrowDown:1}],['Cheek up left',{LeftCheekUp:1}],['Cheek up right',{RightCheekUp:1}]
]);
export const wideMixes=WIDE.map(([,mix])=>mix);

// Degrees an eye turns at the end of each slider. Larger turns hide the pupil behind a lid.
export const GAZE=Object.freeze({side:26,up:15,down:20});
const clamp=v=>Math.min(1,Math.max(-1,v||0)),rad=Math.PI/180;
// side: 1 is the person's left. rise: 1 is up.
export function gazeTurn(side,rise){
  const yaw=clamp(side)*GAZE.side*rad,pitch=-clamp(rise)*(rise>0?GAZE.up:GAZE.down)*rad;
  return new Quaternion().setFromAxisAngle(new Vector3(0,1,0),yaw).multiply(new Quaternion().setFromAxisAngle(new Vector3(1,0,0),pitch));
}
export function gazeOf(q){
  const d=new Vector3(0,0,1).applyQuaternion(q),pitch=Math.asin(Math.min(1,Math.max(-1,d.y)))/rad;
  return [clamp(Math.atan2(d.x,d.z)/rad/GAZE.side),clamp(pitch/(pitch>0?GAZE.up:GAZE.down))];
}
export function gazeLids(side,rise){
  const s=clamp(side),r=clamp(rise),out={'Lids down':Math.max(0,-r),'Lids up':Math.max(0,r),'Lids left':Math.max(0,s),'Lids right':Math.max(0,-s)};
  return Object.fromEntries(Object.entries(out).filter(([,v])=>v));
}

const RATE=30,keyOf=b=>b.userData.scultaBoneId??b.name;
// Largest four shares of a vertex, as whole weights.
function strongest(shares){
  const best=[...shares].filter(([,w])=>w>1e-4).sort((x,y)=>y[1]-x[1]).slice(0,4),total=best.reduce((s,[,w])=>s+w,0)||1;
  while(best.length<4) best.push([0,0]);
  return best.map(([b,w])=>[b,w/total]);
}
function clipTimes(track){
  const times=new Set(track.times);
  if(track.getInterpolation()!==InterpolateDiscrete) for(let i=1;i<track.times.length;i++) for(let t=track.times[i-1]+1/RATE;t<track.times[i]-1e-4;t+=1/RATE) times.add(Math.fround(t));
  return [...times].sort((a,b)=>a-b);
}
const nodeOf=track=>PropertyBinding.parseTrackName(track.name);

// Whether expressions on this body can go onto bones.
export const canMoveOnBones=body=>Boolean(faces.get(body)?.performance&&body.userData.scultaRecipe?.spec?.base==='human'&&body.isSkinnedMesh&&body.skeleton.bones.some(b=>keyOf(b)==='jaw'));

// Replaces shape keys with bones below the head, for the time of one export. The human base must be loaded.
export function faceToBones(root,clips){
  const undo=[],turned=[];
  root.traverse(body=>{
    if(!canMoveOnBones(body)) return;
    const {performance}=faces.get(body),{spec}=body.userData.scultaRecipe,slots=fittedSlots(performance),mixes=[...PERFORMANCE,...wideMixes].slice(0,slots.length);
    const rig=faceRig(spec,mixes,grownBeard(body)?.roots),parts=new Map([['Body',body]]);eachOriginalFaceDetail(body,(part,kind)=>{if(rig.rows[kind]) parts.set(kind,part);});
    if([...parts].some(([kind,m])=>rig.rows[kind].length!==m.geometry.attributes.position.count)) return;
    const old=body.skeleton,index=id=>old.bones.findIndex(b=>keyOf(b)===id),head=index('head'),jaw=index('jaw'),restOf=i=>new Vector3().setFromMatrixPosition(old.boneInverses[i].clone().invert());
    // The jaw is already a bone of the skeleton. The other face bones hang below it or the head.
    const slot=new Map(),bones=[...old.bones],inverses=[...old.boneInverses],hung=[];
    rig.bones.forEach((b,i)=>{
      if(b.id==='jaw'){slot.set(i,jaw);return;}
      const parent=b.parent<0?head:slot.get(b.parent),bone=new Bone(),place=new Vector3(...b.at),from=parent===head||parent===jaw?restOf(parent):new Vector3(...rig.bones[b.parent].at);
      bone.name='Face_'+b.id.replace(/\W/g,'_');bone.userData.scultaBoneId=bone.name;bone.position.copy(place).sub(from);
      slot.set(i,bones.length);inverses.push(new Matrix4().makeTranslation(place.clone().sub(restOf(head)).negate()).multiply(old.boneInverses[head]));
      bones[parent].add(bone);bones.push(bone);hung.push(bone);
    });
    const skeleton=new Skeleton(bones,inverses),kept=[];
    for(const [kind,mesh] of parts){
      const {geometry}=mesh,{skinIndex:j,skinWeight:w}=geometry.attributes,joints=[],weights=[];
      rig.rows[kind].forEach((row,v)=>{
        // The face bones keep the share the artist gave them; what is left stays where the body had it. The jaw's own share is among them.
        const shares=new Map(row.map(([b,x])=>[slot.get(b),x])),left=1-row.reduce((sum,[,x])=>sum+x,0);
        for(let k=0;k<4;k++){let b=j.getComponent(v,k);const x=w.getComponent(v,k)*left;if(!x) continue;if(b===jaw&&row.length) b=head;shares.set(b,(shares.get(b)??0)+x);}
        for(const [b,x] of strongest(shares)){joints.push(b);weights.push(x);}
      });
      const g=new BufferGeometry();g.setIndex(geometry.index);g.userData=geometry.userData;
      for(const [name,a] of Object.entries(geometry.attributes)) g.setAttribute(name,a);
      g.setAttribute('skinIndex',new Uint16BufferAttribute(joints,4));g.setAttribute('skinWeight',new Float32BufferAttribute(weights,4));
      kept.push([mesh,{geometry,skeleton:mesh.skeleton,morphTargetInfluences:mesh.morphTargetInfluences,morphTargetDictionary:mesh.morphTargetDictionary}]);
      Object.assign(mesh,{geometry:g,skeleton,morphTargetInfluences:undefined,morphTargetDictionary:undefined});
    }
    undo.push(()=>{for(const [mesh,state] of kept){mesh.geometry.dispose();Object.assign(mesh,state);}for(const b of hung) b.removeFromParent();});
    turned.push({body,meshes:[...parts.values()],mixes,slots,rig,bones:rig.bones.map((_,i)=>bones[slot.get(i)])});
  });
  const moved=clips.map(clip=>{
    let tracks=clip.tracks;
    for(const {body,meshes,mixes,slots,rig,bones} of turned){
      const of=(t,m)=>{const n=nodeOf(t);return n.nodeName===m.uuid||n.nodeName===m.name;},shapes=tracks.filter(t=>nodeOf(t).propertyName==='morphTargetInfluences'&&meshes.some(m=>of(t,m)));
      const source=shapes.find(t=>of(t,body)&&!nodeOf(t).propertyIndex);
      tracks=tracks.filter(t=>!shapes.includes(t));
      if(!source) continue;
      const read=source.createInterpolant(),stepped=source.getInterpolation()===InterpolateDiscrete;
      const poseAt=t=>{const v=read.evaluate(t),mix={};slots.forEach((slot,i)=>{if(v[slot]) for(const [unit,k] of Object.entries(mixes[i])) mix[unit]=(mix[unit]??0)+v[slot]*k;});return rig.pose(mix);};
      const times=clipTimes(source),poses=times.map(poseAt);
      bones.forEach((bone,i)=>{
        // The jaw may move on its own as well.
        const own=tracks.find(t=>{const n=nodeOf(t);return n.propertyName==='quaternion'&&(n.nodeName===bone.uuid||n.nodeName===bone.name);}),base=own?.createInterpolant();
        const list=own?[...new Set([...times,...clipTimes(own)])].sort((x,y)=>x-y):times;
        const turns=list.map((t,k)=>{const q=new Quaternion(...(own?poseAt(t):poses[k])[i]);return base?new Quaternion().fromArray(base.evaluate(t)).multiply(q):q;});
        if(!own&&turns.every(q=>Math.abs(q.w)>1-1e-9)) return;
        for(let k=1;k<turns.length;k++) if(turns[k].dot(turns[k-1])<0) turns[k].set(-turns[k].x,-turns[k].y,-turns[k].z,-turns[k].w);
        const track=new QuaternionKeyframeTrack(bone.uuid+'.quaternion',list,turns.flatMap(q=>q.toArray()));
        if(stepped) track.setInterpolation(InterpolateDiscrete);
        tracks=[...tracks.filter(t=>t!==own),track];
      });
    }
    return tracks===clip.tracks?clip:Object.assign(clip.clone(),{tracks});
  });
  return {clips:moved,count:turned.length,restore(){for(const f of undo.reverse()) f();undo.length=0;}};
}
