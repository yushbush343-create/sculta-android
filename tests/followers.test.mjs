import './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {follow,bindFollowers,driveFollowers,followerTracks,movePivot,validFollowers} from '../app/src/main/assets/js/followers.mjs';
import {animateCharacter,createCharacter,rigCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';

const turn=(axis,degrees)=>new T.Quaternion().setFromAxisAngle(new T.Vector3(...axis).normalize(),degrees*Math.PI/180);
const same=(a,b,limit=1e-6)=>assert.ok(Math.abs(Math.abs(a.dot(b))-1)<limit,`${a.toArray()} against ${b.toArray()}`);
export function full(spec={}){
  const {root,clips}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({rig:'full',...spec})))),body=root.getObjectByName('Body');
  root.updateMatrixWorld(true);
  return {root,clips,body,bone:id=>body.skeleton.bones.find(b=>b.userData.scultaBoneId===id||b.name===id),links:bindFollowers(body)};
}
const pose=(c,turns)=>{for(const [id,q] of Object.entries(turns)) c.bone(id).quaternion.copy(q);driveFollowers(c.links);c.root.updateMatrixWorld(true);c.body.skeleton.update();};
function volume(mesh){
  const ix=mesh.geometry.index.array,p=Array.from({length:mesh.geometry.attributes.position.count},(_,i)=>mesh.getVertexPosition(i,new T.Vector3()));let v=0;
  for(let i=0;i<ix.length;i+=3) v+=p[ix[i]].dot(p[ix[i+1]].clone().cross(p[ix[i+2]]));
  return v/6;
}

test('a half bone turns half as far, a twist bone keeps only the roll, a roll bone keeps the swing',()=>{
  same(follow({kind:'half',share:.5},turn([1,2,0],90)),turn([1,2,0],45));
  const swing=turn([0,1,0],50),twist=turn([1,0,0],70),q=swing.clone().multiply(twist);
  same(follow({kind:'twist',axis:[1,0,0],share:.6},q),turn([1,0,0],42));
  same(follow({kind:'roll',axis:[1,0,0],share:.5},q),swing.clone().multiply(turn([1,0,0],35)));
});

test('the collarbone takes a third of a lift, little of a drop, and mirrors',()=>{
  const lift=side=>({kind:'lift',side,up:.35,down:.12,forward:.22});
  same(follow(lift(1),turn([0,0,1],60)),turn([0,0,1],21));same(follow(lift(-1),turn([0,0,1],-60)),turn([0,0,1],-21));
  same(follow(lift(1),turn([0,0,1],-60)),turn([0,0,1],-7.2));same(follow(lift(1),turn([0,1,0],-50)),turn([0,1,0],-11));
  same(follow(lift(1),turn([1,0,0],80)),new T.Quaternion());
});

test('the full skeleton rests exactly, follows live and returns to rest',()=>{
  const c=full(),p=c.body.geometry.attributes.position,rest=new T.Vector3(),now=new T.Vector3();
  assert.equal(c.links.length,20);
  const drift=()=>{let most=0;for(let i=0;i<p.count;i++) most=Math.max(most,c.body.getVertexPosition(i,now).distanceTo(rest.fromBufferAttribute(p,i)));return most;};
  assert.ok(drift()<1e-6);
  pose(c,{'elbow.L':turn([0,1,0],-120),'shoulder.R':turn([0,0,1],-60),'knee.L':turn([1,0,0],100),'hand.L':turn([1,0,0],60),'index1.L':turn([0,0,1],-40),'toes.L':turn([1,0,0],-30)});
  assert.ok(drift()>.2);
  same(c.bone('elbowHalf.L').quaternion,turn([0,1,0],-60));same(c.bone('forearmTwist.L').quaternion,turn([1,0,0],36));
  pose(c,Object.fromEntries(['elbow.L','shoulder.R','knee.L','hand.L','index1.L','toes.L'].map(id=>[id,new T.Quaternion()])));
  assert.ok(drift()<1e-6);
});

test('deep bends keep more volume than the light skeleton on every body type',()=>{
  for(const bodyType of ['average','heavy','child']) for(const [id,axis,degrees,gain] of [['hip.L',[1,0,0],-90,.002],['elbow.L',[0,1,0],-120,0],['knee.L',[1,0,0],120,0]]){
    const [light,rich]=['light','full'].map(rig=>{const c=full({rig,bodyType}),before=volume(c.body);pose(c,{[id]:turn(axis,degrees)});return volume(c.body)/before;});
    assert.ok(rich>light+gain,`${bodyType} ${id}: ${rich.toFixed(4)} against ${light.toFixed(4)}`);
  }
});

test('a raised arm crushes far less skin at the shoulder than the light skeleton',()=>{
  // Both arms end at the same height. Compare how much shoulder skin shrinks below 40% of its area.
  const crushed=rig=>{
    const c=full({rig}),hand=c.bone('hand.L'),shoulder=c.bone('shoulder.L'),s0=shoulder.getWorldPosition(new T.Vector3()),w=new T.Vector3(),s=new T.Vector3();let low=0,high=120;
    for(let i=0;i<24;i++){
      const a=(low+high)/2;pose(c,{'shoulder.L':turn([0,0,1],a)});hand.getWorldPosition(w);shoulder.getWorldPosition(s);
      if(Math.atan2(w.y-s.y,w.x-s.x)*180/Math.PI<85) low=a;else high=a;
    }
    const p=c.body.geometry.attributes.position,ix=c.body.geometry.index.array,rest=i=>new T.Vector3().fromBufferAttribute(p,i),now=i=>c.body.getVertexPosition(i,new T.Vector3());
    const area=(at,i)=>at(ix[i+1]).sub(at(ix[i])).cross(at(ix[i+2]).sub(at(ix[i]))).length();let lost=0,total=0;
    for(let i=0;i<ix.length;i+=3){const m=rest(ix[i]);if(m.x<.05||m.x>s0.x+.12||m.y<s0.y-.35||m.y>s0.y+.1) continue;const a=area(rest,i);total+=a;if(area(now,i)<.4*a) lost+=a;}
    return lost/total;
  };
  const light=crushed('light'),rich=crushed('full');
  assert.ok(rich<light*.35,`${(rich*100).toFixed(2)}% against ${(light*100).toFixed(2)}%`);
});

test('exported tracks match the live followers at every time',()=>{
  const c=full(),clip=c.clips[0],tracks=followerTracks(c.links,bone=>clip.tracks.find(t=>t.name===bone.uuid+'.quaternion'));
  assert.ok(tracks.length>=4,'shoulder and elbow drive several bones');
  for(const t of [.13,.5,.77,1.4]){
    for(const id of ['shoulder.L','elbow.L']) c.bone(id).quaternion.fromArray(clip.tracks.find(k=>k.name===c.bone(id).uuid+'.quaternion').createInterpolant().evaluate(t)).normalize();
    driveFollowers(c.links);
    for(const track of tracks){const bone=c.body.skeleton.bones.find(b=>track.name.startsWith(b.uuid));same(new T.Quaternion().fromArray(track.createInterpolant().evaluate(t)).normalize(),bone.quaternion,2e-5);}
  }
});

test('saved follower settings are checked against the skeleton',()=>{
  const {body}=full(),good=body.userData.scultaFollowers;
  assert.equal(validFollowers(good,body.skeleton.bones),true);
  for(const bad of [null,{},[{}],[{...good[0],of:'nobody'}],[{...good[0],kind:'spin'}],[{...good[1],share:Infinity}],[{...good[0],of:good[0].id}],Array(65).fill(good[0])]) assert.equal(validFollowers(bad,body.skeleton.bones),false);
});

test('a moved elbow pivot takes its half bone along',()=>{
  const c=full(),link=c.links.find(l=>l.def.id==='elbowHalf.L'),old=c.bone('elbow.L').position.toArray();
  movePivot(c.links,'elbow.L',old,[old[0]+.01,old[1],old[2]]);
  assert.ok(Math.abs(link.bone.position.x-old[0]-.01)<1e-9);
  assert.equal(c.links.find(l=>l.def.id==='forearmTwist.L').bone.position.x,c.links.find(l=>l.def.id==='forearmTwist.L').def.rest[0]);
});
