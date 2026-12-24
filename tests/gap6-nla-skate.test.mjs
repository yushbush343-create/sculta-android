// G6.10: foot skating of Walk/Run blends on the timeline, unsynced, synced by landings only and synced by stances.
// Tolerance, set before any sync change: a planted foot drifts less than 1% of the body's longest dimension
// (the limit tests/gait.test.mjs holds the source clips to). Drift is taken over the whole of each stance of the
// leading Walk, so a blend cannot pass by hovering, at whichever ground speed suits it best.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {file,readWear} from './human-base.mjs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {monster} from '../app/src/main/assets/js/monster.mjs';
import {clipPose} from '../app/src/main/assets/js/springs.mjs';
import {loadHuman,loadWear,wearNeeds} from '../app/src/main/assets/js/human.mjs';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {proceduralMotion} from '../app/src/main/assets/js/procedural-motion.mjs';
import * as N from '../app/src/main/assets/js/nla-core.mjs';
import {detectPlants} from '../app/src/main/assets/js/nla-feet.mjs';
import {lockPlants} from '../app/src/main/assets/js/nla-lock.mjs';

const TOL=.01;

// The lowest skin points that hang on each foot (and its toes).
function soles(root,body,feet){
  const {position:p,skinIndex:j,skinWeight:w}=body.geometry.attributes,bones=body.skeleton.bones;
  root.updateMatrixWorld(true);body.skeleton.update();
  const size=new T.Box3().setFromObject(body).getSize(new T.Vector3());
  return {body,long:Math.max(size.x,size.y,size.z),feet:feet.map(names=>{
    const own=new Set(names),list=[];
    for(let i=0;i<p.count;i++) for(let k=0;k<4;k++) if(own.has(bones[j.getComponent(i,k)].name)&&w.getComponent(i,k)>.6){list.push(i);break;}
    const low=Math.min(...list.map(i=>p.getY(i)));
    return list.filter(i=>p.getY(i)<low+.012);
  })};
}

async function creature(kind){
  const {root,clips}=await monster({kind,size:100,bulk:100,detail:'mobile'});
  const body=root.getObjectByName('Body'),names=body.skeleton.bones.map(b=>b.name);
  const feet=names.filter(n=>/(Left|Right)(Mid|Low)?(Foot|Hand)$/.test(n)&&(n.endsWith('Foot')||kind!=='Demon'));
  return {kind,root,walk:clips.find(c=>c.name==='Walk'),run:clips.find(c=>c.name==='Run'),sole:soles(root,body,feet.map(n=>[n]))};
}

// A generated person: the app's own walk, and one steady cycle of a procedural run taken in place.
async function person(){
  await loadHuman(file);
  const spec={name:'P',base:'human',bodyType:'average',detail:'game',surface:512,rig:'full',heightMeters:1.75,hair:{seed:1,id:'hair-side'}};
  await loadWear(wearNeeds(spec),async id=>readWear(id));
  const rigged=rigCharacter(createCharacter(spec)),c=animateCharacter(rigged,{preset:'walk'}),{root,clips:[walk]}=buildCharacterExport(c);
  walk.name='Walk';
  const body=root.getObjectByName('Body'),bone=id=>body.skeleton.bones.find(b=>b.userData.scultaBoneId===id);
  const speed=3,made=proceduralMotion(rigged.rig,{segments:[{duration:8,speed}],fps:60});
  // A step is a heel contact then a flat one, so a step starts where no other contact of this foot ends.
  const foot=made.report.plants.filter(p=>p.bone==='foot.L'),lands=foot.filter(p=>p.from>4&&!foot.some(q=>q.to===p.from)).map(p=>p.from).sort((a,b)=>a-b),from=lands[0],period=lands[1]-lands[0],frames=Math.round(period*60);
  const tracks=[];
  for(const track of made.tracks){
    const object=bone(track.objectId);if(!object) continue;
    const times=[],turns=[],places=[],keys=track.keyframes;
    for(let k=0;k<=frames;k++){
      const t=from+period*(k%frames)/frames,i=Math.max(1,keys.findIndex(key=>key.time>=t)),a=keys[i-1],b=keys[i],u=(t-a.time)/(b.time-a.time);
      const q=new T.Quaternion(...a.transform.quaternion).slerp(new T.Quaternion(...b.transform.quaternion),u);
      const p=new T.Vector3(...a.transform.position).lerp(new T.Vector3(...b.transform.position),u);
      if(object.name===bone('hips').name) p.z-=speed*t;
      times.push(period*k/frames);turns.push(...q.toArray());places.push(...p.toArray());
    }
    tracks.push(new T.QuaternionKeyframeTrack(object.uuid+'.quaternion',times,turns),new T.VectorKeyframeTrack(object.uuid+'.position',times,places));
  }
  const run=new T.AnimationClip('Run',period,tracks);
  const names=side=>['foot'+side,'toes'+side].map(bone).filter(Boolean).map(b=>b.name);
  return {kind:'Person',root,walk,run,sole:soles(root,body,['.L','.R'].map(names))};
}

// Where each foot's sole goes, sampled at 120 Hz.
function paths({root,sole},clip,to){
  const pose=clipPose(root,clip),{body,feet}=sole,v=new T.Vector3(),step=1/120,out=feet.map(()=>[]);
  for(let k=0;k*step<=to+1e-9;k++){
    pose(Math.min(k*step,clip.duration));root.updateMatrixWorld(true);body.skeleton.update();
    feet.forEach((list,i)=>{
      const sum=new T.Vector3();
      for(const n of list){v.fromBufferAttribute(body.geometry.attributes.position,n);body.applyBoneTransform(n,v);sum.add(v.applyMatrix4(body.matrixWorld));}
      sum.divideScalar(list.length);out[i].push([sum.x,sum.y,sum.z,k*step]);
    });
  }
  return out;
}

// When each foot is meant to be down: the stances of the walk that leads, laid end to end over `cycles` of it.
function plan(who,cycles=4){
  const T0=who.walk.duration;
  return paths(who,who.walk,T0).map(path=>{
    path=path.slice(0,-1);
    const floor=Math.min(...path.map(p=>p[1])),down=path.map(p=>p[1]<floor+.0035*who.sole.long),n=path.length,spans=[];
    for(let k=0;k<n;k++) if(down[k]&&!down[(k+n-1)%n]){let m=1;while(m<n&&down[(k+m)%n]) m++;if(m>n/10) for(let c=0;c<cycles;c++) spans.push([path[k][3]+c*T0,path[k][3]+c*T0+(m-1)/n*T0]);}
    return {floor,spans};
  });
}

// Over each planned stance: how far the foot drifts while the ground passes at the one speed that suits the clip best,
// and how far it floats above or sinks below the floor the walk stands on.
function skate(who,clip,windows=plan(who)){
  const {long}=who.sole,end=Math.max(...windows.flatMap(w=>w.spans.map(s=>s[1]))),all=paths(who,clip,Math.min(end,clip.duration));
  const stances=[];let float=0;
  windows.forEach(({floor,spans},i)=>{
    for(const [a,b] of spans){
      // A source clip repeats; a timeline bake is long enough to hold every window.
      const s=[];
      for(let t=a;t<=b+1e-9;t+=1/120){const p=all[i][Math.round((t%(clip.duration))*120)%all[i].length];s.push([p[0],p[1],p[2],t]);float=Math.max(float,Math.abs(p[1]-floor));}
      stances.push(s);
    }
  });
  const worst=speed=>Math.max(...stances.map(s=>Math.max(...s.map(p=>Math.hypot(p[0]-s[0][0],p[2]-s[0][2]+speed*(p[3]-s[0][3]))))));
  let low=0,high=15*long;
  for(let n=0;n<60;n++){const a=low+(high-low)/3,b=high-(high-low)/3;if(worst(a)<worst(b)) high=b;else low=a;}
  return {slide:worst(low)/long,float:float/long,speed:low};
}

const fastest=clip=>Math.max(...clip.tracks.filter(t=>t.name.endsWith('.quaternion')).map(t=>{
  let worst=0;const a=new T.Quaternion(),b=new T.Quaternion();
  for(let i=1;i<t.times.length;i++) if(t.times[i]-t.times[i-1]>1e-3)
    worst=Math.max(worst,a.fromArray(t.values,4*i-4).angleTo(b.fromArray(t.values,4*i))/(t.times[i]-t.times[i-1]));
  return worst;
}));

// Walk on the bottom layer, Run over it at a weight: what a walk-to-run blend looks like at one instant.
function blend({root,walk,run},weight,sync,mark,lock){
  const clips=[walk,run],cycles=6,marks=clips.map(c=>mark?mark(root,c):{});
  const strip=(i,repeat)=>({clip:{index:i,name:clips[i].name},out:clips[i].duration,sync:sync?'gait':'',repeat,...marks[i]});
  let doc=N.addStrip(N.addTrack(N.emptyNla()),'t1',strip(0,cycles));
  doc=N.addStrip(N.addTrack(doc,{weight}),'t3',strip(1,sync?cycles:Math.ceil(cycles*walk.duration/run.duration)));
  const names=new Map();root.traverse(o=>names.set(o.uuid,o.userData.scultaBoneId||o.name));
  const baked=N.compileNla(T,doc,clips,id=>names.get(id)??id).bake('blend');
  if(!lock) return baked;
  const locked=lockPlants(T,root,doc,clips,baked);
  // The pop limit of gap6-nla-lock: no joint turns over 1.5 times faster than the fastest of the unlocked bake.
  assert.ok(fastest(locked)<=1.5*fastest(baked),'a joint pops at '+weight+': '+fastest(locked)/fastest(baked));
  return locked;
}
const measureBlend=(who,weight,sync,mark,lock)=>skate(who,blend(who,weight,sync,mark,lock));

const landings=(root,clip)=>({plants:detectPlants(T,root,clip).times});
const stances=(root,clip)=>{const found=detectPlants(T,root,clip);return {plants:found.times,limbs:found.limbs};};
const percent=v=>(100*v).toFixed(2)+'%';
const WEIGHTS=[.25,.5,.75,1];
// Stance matching alone leaves some bodies over the tolerance; foot locking has to bring every weight within it.
// The same 1% bounds how far a locked sole may float above or sink below the walk's floor.
for(const kind of ['Person','Spider','Demon','Hound','Crawler']) test(`${kind}: Walk and Run blends keep planted feet`,async t=>{
  const who=kind==='Person'?await person():await creature(kind),own=skate(who,who.walk);
  assert.ok(own.slide<TOL,'the measure fails the walk on its own: '+percent(own.slide));
  for(const weight of WEIGHTS){
    const [off,land,full,locked]=[[false,landings],[true,landings],[true,stances],[true,stances,true]].map(([sync,mark,lock])=>measureBlend(who,weight,sync,mark,lock));
    t.diagnostic(`weight ${weight}: drift unsynced ${percent(off.slide)}, landings ${percent(land.slide)}, stances ${percent(full.slide)}, locked ${percent(locked.slide)}; off the floor ${percent(full.float)} to ${percent(locked.float)}; speed ${locked.speed.toFixed(3)}`);
    assert.ok(full.slide<land.slide&&land.slide<off.slide,'stance matching did not reduce drift at '+weight);
    assert.ok(locked.slide<TOL,'drift at '+weight+': '+percent(locked.slide));
    assert.ok(locked.float<TOL,'height at '+weight+': '+percent(locked.float));
  }
});
