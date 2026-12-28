// Gap 20 items 34 to 38: clothes on many bodies and in hard poses, muscles under the skin, and the rig after reopening.
import test from 'node:test';
import assert from 'node:assert/strict';
import {file,readWear} from './human-base.mjs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {loadHuman,loadWear,wearNeeds,shapePoints,buildHuman,pinnedPoints,wearFile} from '../app/src/main/assets/js/human.mjs';
import {dressHuman,shownIndices} from '../app/src/main/assets/js/human-wear.mjs';
import {createCharacter,rigCharacter,animateCharacter,saveCharacter,openCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {bindFollowers,driveFollowers} from '../app/src/main/assets/js/followers.mjs';
import {bakeSprings,clipPose,surfaceOf} from '../app/src/main/assets/js/springs.mjs';
import {CATALOGUE} from '../app/src/main/assets/js/human-catalogue.mjs';
import {PEOPLE} from '../app/src/main/assets/js/people.mjs';

await loadHuman(file);await loadWear(CATALOGUE.map(i=>i.id),readWear);
const spec=(figure,extra)=>({name:'Person',bodyType:'average',heightMeters:1.75,face:{},surface:512,rig:'full',skinColor:'#c18a62',build:{figure},...extra});
const TURNS=[['elbow.L',[0,1,0],-120],['knee.L',[1,0,0],120],['hip.L',[1,0,0],-100],['shoulder.L',[0,0,1],80]];
function build(character){
  const {root,clips:[clip]}=buildCharacterExport(character),body=root.getObjectByName('Body'),links=bindFollowers(body);
  root.updateMatrixWorld(true);
  const posed=turns=>{
    for(const b of body.skeleton.bones) if(!b.userData.scultaFollower) b.quaternion.identity();
    for(const [id,axis,degrees] of turns) body.skeleton.bones.find(b=>b.userData.scultaBoneId===id).quaternion.setFromAxisAngle(new T.Vector3(...axis),degrees*Math.PI/180);
    driveFollowers(links);root.updateMatrixWorld(true);body.skeleton.update();
    return Array.from({length:body.geometry.attributes.position.count},(_,i)=>body.getVertexPosition(i,new T.Vector3()));
  };
  return {root,clip,body,posed};
}
const make=s=>animateCharacter(rigCharacter(createCharacter(s)),{preset:'walk'});

test('no whole garment leaves a small island of skin inside it, such as an armpit',()=>{
  for(const {id,kind} of CATALOGUE.filter(i=>['top','bottom','dress'].includes(i.kind))){
    const s=spec(0,{wear:[{id}]}),shape=shapePoints(s),{body}=buildHuman(s,shape),{hidden}=dressHuman(s,shape,body),shown=shownIndices(body.indices,hidden),up=new Map();
    const top=a=>{while(up.has(a)&&up.get(a)!==a) a=up.get(a);return a;};
    for(let i=0;i<shown.length;i+=3){const [a,b,c]=[0,1,2].map(k=>top(body.rows[shown[i+k]]));up.set(a,a);up.set(b,a);up.set(c,a);}
    const size=new Map();for(const r of up.keys()) size.set(top(r),(size.get(top(r))??0)+1);
    // An island of eight inner points and its ring is about thirty points; a hand or a foot has hundreds.
    assert.ok(Math.min(...size.values())>40,`${id} (${kind}): ${[...size.values()]}`);
  }
});

test('the front of a skirt stays level with its sides on every figure',()=>{
  for(const figure of [-1,-.5,0,.5,1]){
    const q=pinnedPoints(wearFile('skirt'),shapePoints(spec(figure))),low=near=>{let y=Infinity;for(let i=0;i<q.length;i+=3) if(near(q[i],q[i+2])) y=Math.min(y,q[i+1]);return y;};
    const front=low((x,z)=>Math.abs(x)<.03&&z>0),side=low(x=>Math.abs(x)>.12);
    assert.ok(Math.abs(front-side)<.01,`figure ${figure}: front ${front.toFixed(3)}, side ${side.toFixed(3)}`);
  }
});

test('muscles move only their own patch of skin and slide it little',()=>{
  const plain=build(make(spec(0,{build:{figure:0,muscle:1}}))),strong=build(make(spec(0,{build:{figure:0,muscle:1},muscles:1}))),{skinIndex,skinWeight}=strong.body.geometry.attributes;
  const flex=new Set(strong.body.skeleton.bones.flatMap((b,i)=>strong.body.userData.scultaFollowers.some(d=>d.kind==='flex'&&d.id===(b.userData.scultaBoneId??b.name))?[i]:[]));
  assert.ok(flex.size>0);
  for(const turn of TURNS){
    const a=plain.posed([turn]),b=strong.posed([turn]),g=new T.BufferGeometry().setFromPoints(a),n=new T.Vector3();g.setIndex(plain.body.geometry.index);g.computeVertexNormals();
    let slide=0,drift=0;
    a.forEach((p,i)=>{
      const d=b[i].clone().sub(p),out=d.dot(n.fromBufferAttribute(g.attributes.normal,i));slide=Math.max(slide,d.addScaledVector(n,-out).length());
      if(![0,1,2,3].some(k=>flex.has(skinIndex.getComponent(i,k))&&skinWeight.getComponent(i,k)>0)) drift=Math.max(drift,b[i].distanceTo(p));
    });
    console.log(`# ${turn[0]} ${turn[2]}: skin slides at most ${(1000*slide).toFixed(1)} mm, skin outside the muscles moves ${(1000*drift).toFixed(3)} mm`);
    assert.ok(drift<1e-5&&slide<.016,`${turn[0]}: drift ${drift}, slide ${slide}`);
  }
});

test('a reopened person has the same bind, rest and corrected poses',()=>{
  for(const who of ['Investigator','Grandmother','Survivor']){
    const saved=make({name:who,rig:'full',...PEOPLE[who]}),a=build(saved),b=build(openCharacter(saveCharacter(saved)));
    assert.deepEqual(b.body.userData.scultaFollowers,a.body.userData.scultaFollowers);
    b.body.skeleton.boneInverses.forEach((m,i)=>assert.deepEqual(m.elements,a.body.skeleton.boneInverses[i].elements));
    const rest=b.posed([]),p=b.body.geometry.attributes.position;rest.forEach((v,i)=>assert.ok(v.distanceTo(new T.Vector3().fromBufferAttribute(p,i))<1e-5));
    const one=a.posed(TURNS),two=b.posed(TURNS);assert.ok(one.every((v,i)=>v.distanceTo(two[i])<1e-6),who);
  }
});

test('a walk at double speed lets few hem points into the legs',()=>{
  const {root,clip,body}=build(make({name:'Student',rig:'full',...PEOPLE.Student})),skirt=root.getObjectByName('Skirt'),play=clipPose(root,clip),p=skirt.geometry.attributes.position,v=new T.Vector3();
  let hem=Infinity;for(let i=0;i<p.count;i++) hem=Math.min(hem,p.getY(i));
  const sunk=speed=>{
    const pose=t=>play(speed*t%clip.duration),length=clip.duration/speed,baked=bakeSprings(body,pose,length);let deep=0,worst=0;
    for(let k=0;k<20;k++){
      pose(length*k/20);for(const {bone,times,turns} of baked.bones) bone.quaternion.fromArray(turns,4*Math.round(k/20*(times.length-1)));
      root.updateMatrixWorld(true);root.traverse(o=>o.skeleton?.update());const gap=surfaceOf([body]).at();
      for(let i=0;i<p.count;i++){if(p.getY(i)>hem+.14) continue;skirt.applyBoneTransform(i,v.fromBufferAttribute(p,i)).applyMatrix4(skirt.matrixWorld);const d=-gap(v.x,v.y,v.z);if(d>.006) deep++;worst=Math.max(worst,d);}
    }
    console.log(`# speed ${speed}: ${deep} hem points inside the legs, deepest ${(1000*worst).toFixed(0)} mm`);
    return {deep,worst};
  };
  const slow=sunk(1),fast=sunk(2);
  // Measured 3 points and 9 mm, then 7 points and 16 mm.
  assert.ok(slow.deep<=4&&slow.worst<.01&&fast.deep<=10&&fast.worst<.018,JSON.stringify({slow,fast}));
});
