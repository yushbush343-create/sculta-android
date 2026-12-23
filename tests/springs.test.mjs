// Loose parts on chains of bones: a neutral rest, lag, gravity, contact, loops and what ends up in the file.
import test from 'node:test';
import assert from 'node:assert/strict';
import {file,readWear} from './human-base.mjs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {loadHuman,loadWear,wearNeeds} from '../app/src/main/assets/js/human.mjs';
import {createCharacter,rigCharacter,animateCharacter,saveCharacter,openCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {PEOPLE} from '../app/src/main/assets/js/people.mjs';
import {bakeSprings,bindSprings,clipPose,surfaceOf,validSprings} from '../app/src/main/assets/js/springs.mjs';

await loadHuman(file);
export const person=async extra=>{
  const spec={name:'Person',base:'human',bodyType:'average',detail:'game',surface:512,rig:'full',heightMeters:1.7,build:{figure:.8},swing:.6,wear:[{id:'tee'},{id:'skirt'}],...extra,hair:{seed:1,id:'strands',...extra?.hair},groom:{length:.4,style:'middle',density:.9,...extra?.groom}};
  await loadWear(wearNeeds(spec),async id=>readWear(id));
  return animateCharacter(rigCharacter(createCharacter(spec)));
};
const bone=(body,id)=>body.skeleton.bones.find(b=>b.userData.scultaBoneId===id),turnY=a=>new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),a),turnX=a=>new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),a);
const deformed=(mesh,i)=>{const v=new T.Vector3().fromBufferAttribute(mesh.geometry.attributes.position,i);mesh.applyBoneTransform(i,v);return v.applyMatrix4(mesh.matrixWorld);};
// Plays baked motion at one time.
const show=(baked,pose,t)=>{pose(t);for(const {bone,times,turns} of baked.bones){const k=Math.round(t/times.at(-1)*(times.length-1));bone.quaternion.fromArray(turns,4*k);}};

test('a person at rest is exactly as modelled, and old recipes get no extra bones',async()=>{
  const c=await person(),{root}=buildCharacterExport(c),body=root.getObjectByName('Body'),hair=root.getObjectByName('Hair'),skirt=root.getObjectByName('Skirt');
  assert.ok(validSprings(body.userData.scultaSprings,body.skeleton.bones));
  const {chains}=body.userData.scultaSprings,links=chains.reduce((s,c)=>s+c.ids.length,0);assert.ok(chains.length>=8&&links<=64,`${chains.length} chains, ${links} links`);
  root.updateMatrixWorld(true);
  for(const mesh of [hair,skirt]){let most=0;for(let i=0;i<mesh.geometry.attributes.position.count;i+=5) most=Math.max(most,deformed(mesh,i).distanceTo(new T.Vector3().fromBufferAttribute(mesh.geometry.attributes.position,i)));assert.ok(most<1e-6);}
  // Holding still keeps it so: the modelled shape is the balance under gravity.
  const baked=bakeSprings(body,()=>{},1);for(const {turns} of baked.bones) for(let k=0;k<turns.length;k+=4) assert.ok(Math.abs(turns[k+3])>1-1e-9,'hair moves without a reason');
  assert.ok(!('scultaSprings' in buildCharacterExport(await person({swing:undefined})).root.getObjectByName('Body').userData));
});

test('hair and skirt lag, hang down, stay off the body and close their loops',async()=>{
  const c=await person(),{root}=buildCharacterExport(c),body=root.getObjectByName('Body'),hair=root.getObjectByName('Hair'),skirt=root.getObjectByName('Skirt'),head=bone(body,'head'),neck=bone(body,'neck');
  const wave=(a,T0)=>t=>a*Math.sin(2*Math.PI*t/T0);
  // Head shake.
  const shake=t=>{head.quaternion.copy(turnY(wave(.7,1.2)(t)));},baked=bakeSprings(body,shake,1.2);
  assert.ok(baked.loop&&baked.error<.03,`cycles differ by ${baked.error} m`);
  for(const {turns} of baked.bones) for(let k=0;k<4;k++) assert.ok(Math.abs(Math.abs(turns[k])-Math.abs(turns[turns.length-4+k]))<1e-6,'the loop does not close');
  // Chains keep their length by construction; here the skin around them must not stretch either.
  const {points}=surfaceOf([body,...root.children.filter(m=>m.isSkinnedMesh&&!['Body','Hair','Eyes','Teeth','Lashes'].includes(m.name))]);assert.ok(points>800);
  // Depth beyond what a point had at rest, where hair may lie on the skin.
  const tee=root.children.find(m=>m.userData.scultaWear?.id==='tee'),p=hair.geometry.attributes.position;root.updateMatrixWorld(true);const g0=surfaceOf([body,tee]).at(),own=Float32Array.from({length:p.count},(_,i)=>Math.min(0,g0(p.getX(i),p.getY(i),p.getZ(i))));
  const under=springs=>{
    let deep=0,n=0,worst=0;
    for(const t of [0,.3,.6,.9]){
      if(springs) show(baked,shake,t);else{shake(t);for(const {bone} of baked.bones) bone.quaternion.identity();}
      root.updateMatrixWorld(true);root.traverse(o=>o.skeleton?.update());
      const gap=surfaceOf([body,tee]).at();
      for(let i=0;i<p.count;i+=3){const g=gap(...deformed(hair,i).toArray())-own[i];n++;if(g<-.005){deep++;worst=Math.max(worst,-g);}}
    }
    return {share:deep/n,worst};
  };
  const loose=under(true),stiff=under(false);
  console.log('# head shake, hair points under skin or shirt:',(loose.share*100).toFixed(2)+'%',(loose.worst*1000).toFixed(0)+' mm, without springs',(stiff.share*100).toFixed(2)+'%',(stiff.worst*1000).toFixed(0)+' mm');
  assert.ok(loose.share<.02&&loose.share<stiff.share);
  // The tips come later than the head.
  const tip=baked.bones.filter(b=>b.bone.name.startsWith('Hair')).at(-1),angle=k=>new T.Quaternion().fromArray(tip.turns,4*k);
  assert.ok(Math.max(...Array.from({length:tip.times.length},(_,k)=>2*Math.acos(Math.min(1,Math.abs(angle(k).w)))))>.15,'the tips do not lag');
  // Bowing: long hair turns towards the ground instead of pointing with the head.
  const bow=()=>{neck.quaternion.copy(turnX(.5));head.quaternion.copy(turnX(.6));},hung=bakeSprings(body,bow,1);
  const down=s=>{if(s) show(hung,bow,1);else{bow();for(const {bone} of hung.bones) bone.quaternion.identity();}root.updateMatrixWorld(true);
    const {chains}=bindSprings(body),d=new T.Vector3(),a=new T.Vector3(),b=new T.Vector3();let sum=0,n=0;for(const c of chains.filter(c=>c.bones[0].name.startsWith('Hair'))){c.bones[0].getWorldPosition(a);b.copy(c.tip).applyMatrix4(c.bones.at(-1).matrixWorld);sum+=-d.subVectors(b,a).normalize().y;n++;}return sum/n;};
  assert.ok(down(true)>down(false)+.08,`${down(true)} against ${down(false)}`);
  // A lifted knee pushes the skirt instead of coming through it.
  head.quaternion.identity();neck.quaternion.identity();
  const hip=bone(body,'hip.L'),knee=bone(body,'knee.L'),step=t=>{hip.quaternion.copy(turnX(-.9*Math.sin(Math.PI*t)**2));knee.quaternion.copy(turnX(1.1*Math.sin(Math.PI*t)**2));},walk=bakeSprings(body,step,1);
  show(walk,step,.5);root.updateMatrixWorld(true);root.traverse(o=>o.skeleton?.update());
  const gap=surfaceOf([body]).at();let deep=0,n=0;for(let i=0;i<skirt.geometry.attributes.position.count;i++){const g=gap(...deformed(skirt,i).toArray());n++;if(g<-.006) deep++;}
  console.log('# lifted knee, skirt points under the skin:',(100*deep/n).toFixed(2)+'%');assert.ok(deep/n<.05);
});

test('the clip, the project and every detail level carry the same chains',async()=>{
  const c=await person(),{root,clips}=buildCharacterExport(c),body=root.getObjectByName('Body'),names=new Set(body.userData.scultaSprings.chains.flatMap(c=>c.ids)),uuid=new Map(body.skeleton.bones.map(b=>[b.uuid,b.name]));
  const moving=clips[0].tracks.filter(t=>names.has(uuid.get(t.name.split('.')[0])));assert.equal(moving.length,names.size);
  for(const t of moving) assert.ok(t.times.at(-1)===Math.fround(clips[0].duration)&&t.values.every(Number.isFinite));
  // Weights: four at most, and only hair and skirt use the new bones.
  const first=body.skeleton.bones.findIndex(b=>names.has(b.name));
  root.traverse(m=>{if(!m.isSkinnedMesh) return;const {skinIndex:j,skinWeight:w}=m.geometry.attributes;let uses=false;for(let i=0;i<j.count;i++){let s=0;for(let k=0;k<4;k++){s+=w.getComponent(i,k);if(w.getComponent(i,k)&&j.getComponent(i,k)>=first&&names.has(body.skeleton.bones[j.getComponent(i,k)].name)) uses=true;}assert.ok(Math.abs(s-1)<1e-4);}assert.equal(uses,['Hair','Skirt'].includes(m.name),m.name);});
  const again=openCharacter(saveCharacter(c)),re=buildCharacterExport(again).root.getObjectByName('Body').userData.scultaSprings;assert.deepEqual(re,body.userData.scultaSprings);
  // Levels are scaled to the exact height each, under a millimetre apart, so their chains nearly coincide.
  const light=buildCharacterExport(await person({detail:'light'})).root.getObjectByName('Body').userData.scultaSprings,line=c=>c.rest.concat([c.tip]).flat();
  assert.deepEqual(light.chains.map(c=>c.ids),body.userData.scultaSprings.chains.map(c=>c.ids));
  light.chains.forEach((c,i)=>line(c).forEach((v,k)=>assert.ok(Math.abs(v-line(body.userData.scultaSprings.chains[i])[k])<.006,`${c.ids[0]} differs by ${v-line(body.userData.scultaSprings.chains[i])[k]}`)));
  // Artist hair and dresses work too, and short hair needs no chains.
  for(const [extra,want] of [[{hair:{id:'hair-ponytail'},wear:[{id:'shift-dress'}]},true],[{hair:{id:'hair-long'},wear:[]},true],[{hair:{id:'hair-crop'},wear:[{id:'jeans'}]},false]]){
    const s=buildCharacterExport(await person(extra)).root.getObjectByName('Body').userData.scultaSprings;assert.equal(Boolean(s?.chains.some(c=>c.ids[0].startsWith('Hair'))),want,JSON.stringify(extra));
  }
  // The light skeleton can have them as well.
  assert.ok(buildCharacterExport(await person({rig:'light'})).root.getObjectByName('Body').userData.scultaSprings.chains.length>=8);
});

test('walking in a skirt, the knees stay behind the hem',async()=>{
  for(const who of ['Student','Grandmother']){
    await loadWear(wearNeeds(PEOPLE[who]),async id=>readWear(id));
    const {root,clips:[clip]}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter(PEOPLE[who])),{preset:'walk'})),body=root.getObjectByName('Body'),skirt=root.getObjectByName('Skirt'),pose=clipPose(root,clip),v=new T.Vector3(),p=skirt.geometry.attributes.position;
    let hem=Infinity;for(let i=0;i<p.count;i++) hem=Math.min(hem,p.getY(i));
    let deep=0,worst=0;
    for(let k=0;k<31;k++){
      pose(clip.duration*k/31);root.updateMatrixWorld(true);root.traverse(o=>o.skeleton?.update());const gap=surfaceOf([body]).at();
      for(let i=0;i<p.count;i++){if(p.getY(i)>hem+.14) continue;skirt.applyBoneTransform(i,v.fromBufferAttribute(p,i)).applyMatrix4(skirt.matrixWorld);const d=-gap(v.x,v.y,v.z);if(d>.006) deep++;worst=Math.max(worst,d);}
    }
    console.log(`# ${who} walking, hem points inside the legs: ${deep}, deepest ${(1000*worst).toFixed(0)} mm`);
    assert.ok(deep<3&&worst<.008,`${who}: ${deep} points, ${(1000*worst).toFixed(0)} mm`);
  }
});

// One chain pushed out by a leg while the next one hangs shows as a point in front of the leg or as a flap standing off a dress.
test('walking, the cloth of a skirt or dress does not stretch between its chains',async()=>{
  for(const who of ['Student','Grandmother','The drowned']){
    await loadWear(wearNeeds(PEOPLE[who]),async id=>readWear(id));
    const {root,clips:[clip]}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter(PEOPLE[who])),{preset:'walk'})),pose=clipPose(root,clip),skirt=root.children.find(m=>['skirt','shift-dress'].includes(m.userData.scultaWear?.id));
    const p=skirt.geometry.attributes.position,ix=skirt.geometry.index,now=Array.from({length:p.count},()=>new T.Vector3()),ratios=[],at=i=>new T.Vector3().fromBufferAttribute(p,i);
    let hem=Infinity,top=-Infinity;for(let i=0;i<p.count;i++){hem=Math.min(hem,p.getY(i));top=Math.max(top,p.getY(i));}
    // Edges of the lower half, long enough to see.
    const edges=[];for(let f=0;f<ix.count;f+=3) for(let k=0;k<3;k++){const a=ix.getX(f+k),b=ix.getX(f+(k+1)%3),long=at(a).distanceTo(at(b));if(a<b&&long>.006&&(p.getY(a)+p.getY(b))/2<(hem+top)/2) edges.push([a,b,long]);}
    for(let k=0;k<31;k++){
      pose(clip.duration*k/31);root.updateMatrixWorld(true);root.traverse(o=>o.skeleton?.update());
      for(let i=0;i<p.count;i++) skirt.applyBoneTransform(i,now[i].copy(at(i))).applyMatrix4(skirt.matrixWorld);
      for(const [a,b,long] of edges) ratios.push(now[a].distanceTo(now[b])/long);
    }
    ratios.sort((a,b)=>a-b);const most=ratios[Math.floor(.99*(ratios.length-1))];
    console.log(`# ${who} walking, ${edges.length} hem edges, 99th percentile stretch ${most.toFixed(2)}`);
    assert.ok(edges.length>100&&most<2,`${who}: ${most.toFixed(2)}`);
  }
});
