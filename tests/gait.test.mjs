// Creature and human motion, measured on the finished clips: planted feet, closed loops, joints that stay whole.
import test from 'node:test';
import assert from 'node:assert/strict';
import {file,readWear} from './human-base.mjs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {monster,monsterKinds,monsterPresets} from '../app/src/main/assets/js/monster.mjs';
import {clipPose} from '../app/src/main/assets/js/springs.mjs';
import {looseCreature} from '../app/src/main/assets/js/gait.mjs';
import {buried,posed} from '../scripts/measure-creatures.mjs';
import {loadHuman,loadWear,wearNeeds} from '../app/src/main/assets/js/human.mjs';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';

const make=o=>monster({size:100,bulk:100,detail:'mobile',...o}),place=b=>b.getWorldPosition(new T.Vector3());
const parts=root=>{const body=root.getObjectByName('Body'),bones=new Map(body.skeleton.bones.map(b=>[b.name,b]));return {body,bones,size:new T.Box3().setFromObject(body).getSize(new T.Vector3())};};
// Where the soles are: the lowest skin points that hang on each foot.
function soles(body,feet){
  const {position:p,skinIndex:j,skinWeight:w}=body.geometry.attributes,out=new Map(feet.map(f=>[f,[]]));
  for(let i=0;i<p.count;i++) for(let k=0;k<4;k++){const name=body.skeleton.bones[j.getComponent(i,k)].name;if(w.getComponent(i,k)>.95&&out.has(name)) out.get(name).push(i);}
  for(const [f,list] of out){const low=Math.min(...list.map(i=>p.getY(i)));out.set(f,list.filter(i=>p.getY(i)<low+.012).slice(0,12));}
  return out;
}
const at=(body,i)=>{const v=new T.Vector3().fromBufferAttribute(body.geometry.attributes.position,i);body.applyBoneTransform(i,v);return v.applyMatrix4(body.matrixWorld);};

// Each stance is found from the clip itself: the stretches in which a sole is on the ground.
function contact(root,clip,feet,speed,long){
  const {body}=parts(root),pose=clipPose(root,clip),list=soles(body,feet),N=60,stats={slide:0,sink:0,share:1,steps:0};
  const tracks=new Map(feet.map(f=>[f,[]]));
  for(let k=0;k<=N;k++){
    const t=clip.duration*k/N;pose(t);root.updateMatrixWorld(true);body.skeleton.update();
    for(const f of feet){const m=new T.Vector3();for(const i of list.get(f)) m.add(at(body,i));m.divideScalar(list.get(f).length);tracks.get(f).push([m.x,m.y,m.z+speed*t]);}
  }
  for(const [f,path] of tracks){
    const floor=Math.min(...path.map(p=>p[1])),down=path.map(p=>p[1]<floor+.0035*long);stats.sink=Math.min(stats.sink,floor);stats.share=Math.min(stats.share,down.filter(Boolean).length/path.length);
    for(let k=1;k<path.length;k++) if(down[k]&&down[k-1]){let s=k-1;while(s>0&&down[s-1]) s--;stats.slide=Math.max(stats.slide,Math.hypot(path[k][0]-path[s][0],path[k][2]-path[s][2]));}
    stats.steps++;
  }
  return stats;
}
const closes=(clip,skip=()=>false)=>clip.tracks.forEach(t=>{const n=t.getValueSize();if(skip(t)) return;for(let c=0;c<n;c++) assert.ok(Math.abs(Math.abs(t.values[c])-Math.abs(t.values[t.values.length-n+c]))<1e-4,`${clip.name} ${t.name} does not close`);});

test('every kind has the clips that fit its body, and they loop',async()=>{
  const want={Crawler:['Idle','Walk','Run','Attack'],Hound:['Idle','Walk','Run','Attack'],Demon:['Idle','Walk','Run','Attack'],Spider:['Idle','Walk','Run','Attack'],Faceless:['Idle','Glide','Attack'],Spectre:['Idle','Glide','Attack']};
  for(const kind of Object.keys(monsterKinds)){
    const {root,clips}=await make({kind}),{body}=parts(root);
    assert.deepEqual(clips.map(c=>c.name),want[kind],kind);assert.ok(clips.every(c=>c.userData.loop===(c.name!=='Attack')&&(c.userData.speed>0)===['Walk','Run','Glide'].includes(c.name)));
    for(const c of clips){assert.ok(c.duration>.3&&c.duration<=5&&c.validate());closes(c);for(const t of c.tracks) assert.ok(t.values.every(Number.isFinite));}
  }
  const {clips}=await make({kind:'Demon',wings:'bat',pairs:0});assert.ok(clips.some(c=>c.name==='Fly'));
  // A body with one short side still walks in pairs, so its feet land by turns.
  const walk=async o=>(await make({kind:'Hound',...o})).clips[1].userData.speed,plain=await walk(),uneven=await walk({asymmetry:60});assert.ok(Math.abs(uneven/plain-1)<.15,`${plain} ${uneven}`);
});

test('feet stay planted while walking, running, idling and attacking',async()=>{
  const feet={Crawler:['LeftHand','RightHand','LeftFoot','RightFoot'],Hound:['LeftHand','RightHand','LeftFoot','RightFoot'],Demon:['LeftFoot','RightFoot'],Spider:['LeftHand','RightHand','LeftMidHand','RightMidHand','LeftLowHand','RightLowHand','LeftFoot','RightFoot']};
  for(const [kind,list] of Object.entries(feet)) for(const extra of [{},{size:160,legs:kind==='Spider'?130:85,arms:120}]){
    const {root,clips}=await make({kind,...extra}),{size}=parts(root),long=Math.max(size.x,size.y,size.z);
    for(const clip of clips){
      const {speed=0,planted}=clip.userData,s=contact(root,clip,clip.name==='Attack'?planted:list,speed,long);
      console.log(`# ${kind}${extra.size?' large':''} ${clip.name}: slide ${(100*s.slide/long).toFixed(2)}% of ${long.toFixed(2)} m, lowest ${(s.sink*1000).toFixed(1)} mm, on the ground ${(100*s.share).toFixed(0)}%, ${speed.toFixed(2)} m/s`);
      assert.ok(s.slide<.01*long,`${kind} ${clip.name} slides ${s.slide} m`);assert.ok(s.sink>-.012*long,`${kind} ${clip.name} sinks ${s.sink}`);
      assert.ok(s.share>(clip.name==='Run'?.25:clip.name==='Walk'?.5:.9),`${kind} ${clip.name} stands ${s.share}`);
    }
  }
});

test('presets move without tearing their joints or pushing limbs into the body, and loose parts trail',async()=>{
  for(const [name,spec] of Object.entries(monsterPresets)){
    const {root,clips}=await make(spec),{body,bones}=parts(root),rest=new Map([...bones].map(([k,b])=>[k,b.position.clone()]));
    const inside=buried(body,posed(body),{samples:350}).share,loose=new Set(looseCreature(body).flatMap(c=>c.ids)),swing=new Map([...loose].map(id=>[id,0]));
    for(const clip of clips){
      const pose=clipPose(root,clip);let most=0;
      for(let k=0;k<12;k++){pose(clip.duration*k/12);root.updateMatrixWorld(true);
        if(k%2){const b=buried(body,posed(body),{samples:350});assert.ok(b.share<inside+.02,`${name} ${clip.name} at ${k}/12: ${(100*b.share).toFixed(1)}% inside another part, ${b.where}`);}
        for(const id of loose) swing.set(id,Math.max(swing.get(id),2*Math.acos(Math.min(1,Math.abs(bones.get(id).quaternion.w)))));
        for(const [id,b] of bones) if(!['Hips','Root'].includes(id)) assert.ok(b.position.distanceTo(rest.get(id))<1e-6,`${name}: ${id} leaves its joint`);
        // No joint turns further than a living one would.
        for(const [id,b] of bones) most=Math.max(most,2*Math.acos(Math.min(1,Math.abs(b.quaternion.w))));}
      assert.ok(most<2.5,`${name} ${clip.name} turns a joint by ${(most*57.3).toFixed(0)} degrees`);
    }
    body.skeleton.pose();
    if(spec.tail==='whip'||spec.tentacles||['Hound'].includes(spec.kind)) assert.ok(loose.size>=3,name+' has nothing loose');
    for(const [id,angle] of swing) assert.ok(angle>.03&&angle<1.6,`${name}: ${id} swings ${angle.toFixed(2)}`);
  }
});

test('a person walks with planted feet, swinging arms and a level head',async()=>{
  await loadHuman(file);
  for(const extra of [{},{bodyType:'heavy',heightMeters:1.9},{bodyType:'child',heightMeters:1.2},{rig:'light'}]){
    const spec={name:'P',base:'human',bodyType:'average',detail:'game',surface:512,rig:'full',heightMeters:1.75,hair:{seed:1,id:'hair-side'},...extra};await loadWear(wearNeeds(spec),async id=>readWear(id));
    const c=animateCharacter(rigCharacter(createCharacter(spec)),{preset:'walk'}),{root,clips:[clip]}=buildCharacterExport(c),body=root.getObjectByName('Body'),H=c.marks.height,find=id=>body.skeleton.bones.find(b=>b.userData.scultaBoneId===id);
    closes(clip);const pose=clipPose(root,clip),{speed}=c.motion,N=80,heads=[],hands=[];
    // Ball and heel of each foot, taken from the skin.
    const {position:p,skinIndex:j,skinWeight:w}=body.geometry.attributes;let worst=0,deep=0;
    for(const side of ['.L','.R']){
      const own=new Set(['foot'+side,'toes'+side].map(find).filter(Boolean)),list=[];for(let i=0;i<p.count;i++) if(p.getY(i)<.012*H&&[0,1,2,3].some(k=>w.getComponent(i,k)>.6&&own.has(body.skeleton.bones[j.getComponent(i,k)]))) list.push(i);
      assert.ok(list.length>8);const front=list.reduce((a,b)=>p.getZ(a)>p.getZ(b)?a:b),back=list.reduce((a,b)=>p.getZ(a)<p.getZ(b)?a:b),ball=list.reduce((a,b)=>Math.abs(p.getZ(a)-mixz(p,back,front))<Math.abs(p.getZ(b)-mixz(p,back,front))?a:b);
      for(const i of [back,ball]){
        let from=null;
        for(let k=0;k<=N;k++){const t=clip.duration*k/N;pose(t);root.updateMatrixWorld(true);body.skeleton.update();const v=at(body,i);v.z+=speed*t;deep=Math.min(deep,v.y);if(v.y<p.getY(i)+.0035*H){from??=v.clone();worst=Math.max(worst,Math.hypot(v.x-from.x,v.z-from.z));}else from=null;}
      }
    }
    for(let k=0;k<N;k++){pose(clip.duration*k/N);root.updateMatrixWorld(true);heads.push(place(find('head')));hands.push(place(find('hand.L')).sub(place(find('hips'))));}
    const span=(l,a)=>Math.max(...l.map(v=>v[a]))-Math.min(...l.map(v=>v[a]));
    console.log(`# person ${JSON.stringify(extra)}: ${speed.toFixed(2)} m/s, slide ${(100*worst/H).toFixed(2)}% of height, lowest ${(deep*1000).toFixed(0)} mm, head bobs ${(span(heads,'y')*1000).toFixed(0)} mm, hand swings ${(span(hands,'z')*1000).toFixed(0)} mm`);
    assert.ok(worst<.012*H,'the foot slides '+worst);assert.ok(deep>-.012*H);assert.ok(span(heads,'y')<.035*H&&span(hands,'z')>.12*H);
    assert.ok(speed>.5*H&&speed<1.1*H);
  }
});
const mixz=(p,a,b)=>p.getZ(a)+.62*(p.getZ(b)-p.getZ(a));
