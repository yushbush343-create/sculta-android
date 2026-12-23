// How loose hair and skirts behave on their bones: points under the skin with and without springs, how far one cycle is from the
// next, cost, and how far the detail levels are apart while they play. Usage: node scripts/measure-springs.mjs
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {file,readWear} from '../tests/human-base.mjs';
import {loadHuman,loadWear,wearNeeds} from '../app/src/main/assets/js/human.mjs';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {bakeSprings,bindSprings,clipPose,playSprings,prepareSprings,surfaceOf} from '../app/src/main/assets/js/springs.mjs';
import {overlay,thin} from '../app/src/main/assets/js/contact.mjs';

await loadHuman(file);
const make=async (extra={},preset='wave')=>{
  const spec={name:'Person',base:'human',bodyType:'average',detail:'game',surface:512,rig:'full',heightMeters:1.7,build:{figure:.8},swing:.6,...extra,wear:extra.wear??[{id:'tee'},{id:'jeans'}],hair:{seed:1,id:'strands',...extra.hair},groom:{length:.4,style:'middle',density:.9,...extra.groom}};
  await loadWear(wearNeeds(spec),async id=>readWear(id));
  const c=animateCharacter(rigCharacter(createCharacter(spec)),{preset}),{root,clips:[clip]}=buildCharacterExport(c);root.updateMatrixWorld(true);
  return {root,clip,body:root.getObjectByName('Body'),bone:id=>root.getObjectByName('Body').skeleton.bones.find(b=>b.userData.scultaBoneId===id)};
};
const spin=(x,y)=>new T.Quaternion().setFromEuler(new T.Euler(x,y,0)),v=new T.Vector3();
const at=(m,i)=>{m.applyBoneTransform(i,v.fromBufferAttribute(m.geometry.attributes.position,i));return v.applyMatrix4(m.matrixWorld);};
const put=(baked,share)=>{for(const {bone,turns} of baked.bones){const k=Math.round(share*(turns.length/4-1));bone.quaternion.fromArray(turns,4*k);}};
const moves={shake:({bone})=>[t=>bone('head').quaternion.copy(spin(0,.7*Math.sin(2*Math.PI*t/1.2))),1.2],nod:({bone})=>[t=>{const a=.45*Math.sin(2*Math.PI*t);bone('neck').quaternion.copy(spin(a*.5,0));bone('head').quaternion.copy(spin(a*.5,0));},1],walk:({root,clip})=>[clipPose(root,clip),clip.duration]};

// Share of points of a part that sink more than `deep` below skin and clothes, beyond where they were made.
function sunk(p,part,over,pose,duration,baked,loose){
  const surface=surfaceOf(over),q=part.geometry.attributes.position;p.body.skeleton.pose();p.root.updateMatrixWorld(true);
  const g0=surface.at(),own=Float32Array.from({length:q.count},(_,i)=>Math.min(0,g0(q.getX(i),q.getY(i),q.getZ(i))));let bad=0,n=0,worst=0,most=0;
  for(let k=0;k<8;k++){
    pose(duration*k/8);if(loose) put(baked,k/8);else for(const {bone} of baked.bones) bone.quaternion.identity();
    p.root.updateMatrixWorld(true);p.root.traverse(o=>o.skeleton?.update());const gap=surface.at();let here=0,seen=0;
    for(let i=0;i<q.count;i+=5){const g=gap(...at(part,i).toArray())-own[i];seen++;if(g<-.005){here++;worst=Math.max(worst,-g);}}
    bad+=here;n+=seen;most=Math.max(most,here/seen);
  }
  return `${(100*bad/n).toFixed(2)}% (worst moment ${(100*most).toFixed(1)}%, ${(1000*worst).toFixed(0)} mm)`;
}

// Share of the skin a skirt covers that comes out through it by more than 3 mm. Only the outer side of the cloth counts.
export function poking(p,part,pose,duration,baked,loose){
  const {position:q,normal:m}=part.geometry.attributes,{position:s}=p.body.geometry.attributes,skin=surfaceOf([p.body]);p.body.skeleton.pose();p.root.updateMatrixWorld(true);p.root.traverse(o=>o.skeleton?.update());
  const g0=skin.at(),inside=new Set();for(let i=0;i<q.count;i++){g0(q.getX(i),q.getY(i),q.getZ(i));if(g0.up[0]*m.getX(i)+g0.up[1]*m.getY(i)+g0.up[2]*m.getZ(i)<.2) inside.add(i);}
  const cloth=()=>{const a=new Float32Array(3*q.count),b=new Float32Array(3*q.count),n=new T.Vector3();for(let i=0;i<q.count;i++){if(inside.has(i)) continue;const o=at(part,i).toArray(a,3*i);v.fromBufferAttribute(q,i).addScaledVector(n.fromBufferAttribute(m,i),.01);part.applyBoneTransform(i,v);b.set([(v.x-a[3*i])*100,(v.y-a[3*i+1])*100,(v.z-a[3*i+2])*100],3*i);}return overlay(thin([{points:a,normals:b,skip:i=>inside.has(i)}],.012).rows,.03).gap;};
  const rest=cloth(),covered=[];for(let i=0;i<s.count;i++){const g=rest(s.getX(i),s.getY(i),s.getZ(i));if(g<0&&g>-.12) covered.push(i);}
  let out=0,n=0,most=0,worst=0;
  for(let k=0;k<8;k++){
    pose(duration*k/8);if(loose) put(baked,k/8);else for(const {bone} of baked.bones) bone.quaternion.identity();p.root.updateMatrixWorld(true);p.root.traverse(o=>o.skeleton?.update());
    const gap=cloth();let here=0;for(const i of covered){const g=gap(...at(p.body,i).toArray());n++;if(g>.003&&g<.1){here++;worst=Math.max(worst,g);}}out+=here;most=Math.max(most,here/covered.length);
  }
  return `${(100*out/n).toFixed(2)}% (worst moment ${(100*most).toFixed(1)}%, ${(1000*worst).toFixed(0)} mm)`;
}
if(process.argv[2]==='skirts'){await skirts();process.exit();}
async function skirts(){
  for(const [name,extra] of [['skirt',{wear:[{id:'tee'},{id:'skirt'}]}],['skirt, petite',{bodyType:'petite',heightMeters:1.6,wear:[{id:'tee'},{id:'skirt'}]}],['skirt, heavy',{bodyType:'heavy',wear:[{id:'tee'},{id:'skirt'}]}],['shift dress',{wear:[{id:'shift-dress'}]}],['halter dress',{wear:[{id:'halter-dress'}]}]]){
    const p=await make(extra,'walk'),[pose,duration]=moves.walk(p),part=p.root.children.find(m=>m.userData.scultaWear&&['skirt','shift-dress','halter-dress'].includes(m.userData.scultaWear.id));p.body.skeleton.pose();p.root.updateMatrixWorld(true);
    const start=performance.now(),baked=bakeSprings(p.body,pose,duration);console.log(`${name} walk, covered skin that comes through: ${poking(p,part,pose,duration,baked,false)} -> ${poking(p,part,pose,duration,baked,true)}; cloth under skin ${sunk(p,part,[p.body],pose,duration,baked,false)} -> ${sunk(p,part,[p.body],pose,duration,baked,true)}; ${(performance.now()-start).toFixed(0)} ms`);
  }
}
console.log('Points more than 5 mm deeper than modelled, stiff -> loose; difference between cycles; bake time');
const styles={middle:{groom:{length:.4,style:'middle'}},natural:{groom:{length:.3,style:'natural'}},back:{groom:{length:.55,style:'back'}},ponytail:{hair:{id:'hair-ponytail'}},long:{hair:{id:'hair-long'}},braid:{hair:{id:'hair-braid'}},bob:{hair:{id:'hair-bob'}}};
for(const [name,extra] of Object.entries(styles)) for(const move of ['shake','nod','walk']){
  const p=await make(extra,move==='walk'?'walk':'wave'),[pose,duration]=moves[move](p),hair=p.root.getObjectByName('Hair'),over=[p.body,...p.root.children.filter(m=>m.isSkinnedMesh&&m.userData.scultaWear&&m.userData.scultaWear.kind!=='hair')];
  if(!p.body.userData.scultaSprings){console.log(name,'has no loose hair');break;}
  p.body.skeleton.pose();p.root.updateMatrixWorld(true);
  const start=performance.now(),ready=prepareSprings(p.body),prepared=performance.now(),baked=bakeSprings(p.body,pose,duration,ready),done=performance.now();
  console.log(`${name} ${move}: ${sunk(p,hair,over,pose,duration,baked,false)} -> ${sunk(p,hair,over,pose,duration,baked,true)}; ${(1000*baked.error).toFixed(1)} mm; ${(prepared-start).toFixed(0)}+${(done-prepared).toFixed(0)} ms`);
}
await skirts();

// Playback: the clip is worked out once, then each frame only reads it.
{
  const p=await make(),state={springs:bindSprings(p.body),tracks:new Map()},[pose]=moves.shake(p);playSprings(p.body,state,pose,1.2,0);
  const start=performance.now();for(let i=0;i<20000;i++) playSprings(p.body,state,pose,1.2,1.2*(i%997)/997);
  console.log(`Playback: ${((performance.now()-start)/20000*1000).toFixed(1)} microseconds a frame for ${state.springs.chains.length} chains, ${state.springs.chains.reduce((s,c)=>s+c.bones.length,0)} bones`);
}

// The same motion at every detail level: worked out for each level alone, and one clip used for all of them, as a game does.
for(const move of ['shake','walk']){
  const levels=[];
  for(const detail of ['light','game','high']){
    const p=await make({detail,wear:[{id:'tee'},{id:'skirt'}]},move==='walk'?'walk':'wave'),[pose,duration]=moves[move](p);p.body.skeleton.pose();p.root.updateMatrixWorld(true);
    levels.push({detail,p,duration,baked:bakeSprings(p.body,pose,duration)});
  }
  const spots=({p,duration},baked)=>{
    p.body.skeleton.pose();const [pose]=moves[move](p),out=[],bones=new Map(p.body.skeleton.bones.map(b=>[b.name,b])),own={bones:baked.bones.map(b=>({...b,bone:bones.get(b.bone.name)}))};
    for(let k=0;k<12;k++){pose(duration*k/12);put(own,k/12);p.root.updateMatrixWorld(true);for(const c of bindSprings(p.body).chains){for(const b of c.bones) out.push(b.getWorldPosition(new T.Vector3()));out.push(c.tip.clone().applyMatrix4(c.bones.at(-1).matrixWorld));}}
    return out;
  };
  const game=levels[1],wanted=spots(game,game.baked);
  for(const level of [levels[0],levels[2]]) for(const [how,baked] of [['own clip',level.baked],["game level's clip",game.baked]]){
    const d=spots(level,baked).map((a,k)=>a.distanceTo(wanted[k])).sort((a,b)=>a-b);console.log(`${move}: ${level.detail} with its ${how}, chain joints ${(1000*d[d.length>>1]).toFixed(1)} mm from the game level in the middle, ${(1000*d[Math.floor(.95*d.length)]).toFixed(1)} mm for 95%, ${(1000*d.at(-1)).toFixed(1)} mm at most`);
  }
}
