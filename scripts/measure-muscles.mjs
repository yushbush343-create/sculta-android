// Girth and volume of a body while its joints bend, with and without moving muscles. Usage: node scripts/measure-muscles.mjs [strength]
import '../tests/human-base.mjs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {bindFollowers,driveFollowers} from '../app/src/main/assets/js/followers.mjs';
import {animateCharacter,createCharacter,rigCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';

const strength=Number(process.argv[2]??1),rad=Math.PI/180;
function person(build,muscles){
  const {root}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({rig:'full',...build,muscles})))),body=root.getObjectByName('Body');root.updateMatrixWorld(true);
  const bone=id=>body.skeleton.bones.find(b=>b.userData.scultaBoneId===id),links=bindFollowers(body);
  return {body,bone,pose(turns){for(const b of body.skeleton.bones) if(!b.userData.scultaFollower) b.quaternion.identity();for(const [id,axis,d] of turns) bone(id).quaternion.setFromAxisAngle(new T.Vector3(...axis),d*rad);driveFollowers(links);root.updateMatrixWorld(true);body.skeleton.update();
    const n=body.geometry.attributes.position.count;return Array.from({length:n},(_,i)=>body.getVertexPosition(i,new T.Vector3()));}};
}
const volume=(p,ix)=>{let v=0;for(let i=0;i<ix.length;i+=3) v+=p[ix[i]].dot(p[ix[i+1]].clone().cross(p[ix[i+2]]));return v/6;};
// Length of the cut through one limb by a plane across its bone. `own` marks the triangles of that limb.
function girth(p,ix,own,origin,way){
  let sum=0;const n=way.clone().normalize();
  for(const i of own){
    const t=[0,1,2].map(k=>p[ix[i+k]]),h=t.map(v=>v.clone().sub(origin).dot(n)),cut=[];
    for(let k=0;k<3;k++){const j=(k+1)%3;if(h[k]<0!==h[j]<0) cut.push(t[k].clone().lerp(t[j],h[k]/(h[k]-h[j])));}
    if(cut.length===2) sum+=cut[0].distanceTo(cut[1]);
  }
  return sum;
}
const SITES={arm:['shoulder.L','elbow.L',.6],forearm:['elbow.L','hand.L',.24],thigh:['hip.L','knee.L',.52],calf:['knee.L','foot.L',.27]};
const MOVES=[['elbow 45','elbow.L',[0,1,0],-45,['arm','forearm']],['elbow 90','elbow.L',[0,1,0],-90,['arm','forearm']],['elbow 120','elbow.L',[0,1,0],-120,['arm','forearm']],['arm up 60','shoulder.L',[0,0,1],60,['arm']],['arm down 70','shoulder.L',[0,0,1],-70,['arm']],
  ['hip 90','hip.L',[1,0,0],-90,['thigh']],['knee 60','knee.L',[1,0,0],60,['thigh','calf']],['knee 110','knee.L',[1,0,0],110,['thigh','calf']],['toes down 35','foot.L',[1,0,0],35,['calf']],['trunk forward 40','chest',[1,0,0],40,[]]];
const BUILDS={'Athletic man':{bodyType:'athletic',build:{figure:-.9,muscle:.6}},'Average man':{build:{figure:-1}},'Average woman':{build:{figure:.8}}};
const share=(a,b)=>((a/b-1)*100).toFixed(1)+'%';
for(const [label,build] of Object.entries(BUILDS)){
  const on=person(build,strength),off=person(build,0),ix=on.body.geometry.index.array,flat=off.pose([]),spot=id=>off.bone(id).getWorldPosition(new T.Vector3()),own={};
  for(const [name,[a,b]] of Object.entries(SITES)){
    // Triangles within the outer 90% of the bone at rest, on its own side of the body.
    const from=spot(a),way=spot(b).sub(from),long=way.length();own[name]=[];
    for(let i=0;i<ix.length;i+=3){const c=flat[ix[i]].clone().add(flat[ix[i+1]]).add(flat[ix[i+2]]).divideScalar(3).sub(from),t=c.dot(way)/long/long;if(t>.1&&t<1&&c.addScaledVector(way,-t).length()<.14&&flat[ix[i]].x>0) own[name].push(i);}
  }
  const read=(c,turns)=>{const p=c.pose(turns),w=id=>c.bone(id).getWorldPosition(new T.Vector3());return {volume:volume(p,ix),...Object.fromEntries(Object.entries(SITES).map(([n,[a,b,t]])=>{const from=w(a),to=w(b);return [n,girth(p,ix,own[n],from.clone().lerp(to,t),to.clone().sub(from))];}))};};
  const rest=read(off,[]);
  console.log(`\n${label}, rest girth in cm: `+Object.keys(SITES).map(n=>`${n} ${(rest[n]*100).toFixed(1)}`).join(', ')+'\n\n| Move | Girth, muscles off → on | Body volume, off → on |\n|---|---|---|');
  for(const [name,id,axis,d,sites] of MOVES){const [a,b]=[off,on].map(c=>read(c,[[id,axis,d]]));console.log(`| ${name} | ${sites.map(n=>`${n} ${share(a[n],rest[n])} → ${share(b[n],rest[n])}`).join(', ')||'—'} | ${share(a.volume,rest.volume)} → ${share(b.volume,rest.volume)} |`);}
}
