// The cape with the old solver (PBD) and the compliant one (XPBD): how far it stretches when it hangs and when its wearer walks,
// for different passes, substeps and step lengths. Usage: node scripts/measure-cloth.mjs
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {file,readWear} from '../tests/human-base.mjs';
import {loadHuman,loadWear,wearNeeds} from '../app/src/main/assets/js/human.mjs';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {fit,advance,reset,defaults} from '../app/src/main/assets/js/wardrobe.mjs';
import {clipPose} from '../app/src/main/assets/js/springs.mjs';
import {makeWardrobeCollider} from '../app/src/main/assets/js/wardrobe-collider.mjs';

await loadHuman(file);
const spec={name:'Person',base:'human',bodyType:'average',detail:'light',surface:512,rig:'light',heightMeters:1.75,hair:{seed:1,id:'hair-crop'},wear:[{id:'tee'},{id:'jeans'}]};await loadWear(wearNeeds(spec),async id=>readWear(id));
const {root,clips:[walk]}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter(spec)),{preset:'walk'})),body=root.getObjectByName('Body'),move=clipPose(root,walk);
const pct=x=>(100*x).toFixed(2).padStart(6)+'%';
export const strain=p=>{const s=p.links.filter(l=>!l.bend&&l.weight===1).map(l=>p.points[l.i].distanceTo(p.points[l.j])/l.length-1).sort((a,b)=>a-b);const f=p.links.filter(l=>l.bend).map(l=>Math.abs(p.points[l.i].distanceTo(p.points[l.j])/l.length-1));return {mean:s.reduce((a,b)=>a+Math.abs(b),0)/s.length,high:s[Math.floor(.95*s.length)],most:s.at(-1),bend:f.reduce((a,b)=>a+b,0)/f.length};};
const surface=makeWardrobeCollider(body),v=new T.Vector3(),q=new T.Vector3();
// Points of the cape that are inside the body. A probe with no padding moves only those.
const sunk=p=>{surface.refresh();const back=p.mesh.matrix;let n=0;for(const x of p.points){v.copy(x).applyMatrix4(back);q.copy(v);if(surface.project(v,1e-4,.2)&&v.distanceTo(q)>.004) n++;}return n/p.points.length;};

function hang(solver,fabric,seconds=4){
  body.skeleton.pose();root.updateMatrixWorld(true);const state=fit(body,{...defaults,hair:'none',fabric,wind:0});state.solver=solver;
  const rate=solver.rate,[p]=state.parts;let speed=0,last;
  for(let i=0;i<seconds*rate;i++){advance(body,state,1/rate,true);if(i>(seconds-.5)*rate){if(last) speed=Math.max(speed,...p.points.map((x,k)=>x.distanceTo(last[k])*rate));last=p.points.map(x=>x.clone());}}
  return {...strain(p),hem:Math.min(...p.points.map(x=>x.y)),points:p.points.map(x=>x.clone()),speed};
}
const name=s=>`${s.kind.padEnd(4)} ${String(s.rate).padStart(3)} Hz, ${s.substeps} substeps, ${String(s.passes).padStart(2)} passes`;
const pbd=(rate,passes)=>({kind:'pbd',substeps:1,passes,rate}),xpbd=(rate,substeps,passes=1)=>({kind:'xpbd',substeps,passes,rate});

for(const fabric of ['cotton','silk','denim']){
  console.log(`\n${fabric}, hanging for 4 s without wind. Distance from the same solver with ten times the work, and the hem.`);
  for(const list of [[pbd(60,40),pbd(30,4),pbd(60,1),pbd(60,4),pbd(60,8),pbd(60,16),pbd(120,4)],[xpbd(60,40),xpbd(30,8),xpbd(60,1),xpbd(60,4),xpbd(60,8),xpbd(60,16),xpbd(60,1,4),xpbd(120,4)]]){
    const best=hang(list[0],fabric);
    for(const s of list){const r=hang(s,fabric),far=Math.sqrt(r.points.reduce((n,x,i)=>n+x.distanceToSquared(best.points[i]),0)/r.points.length);console.log(`${name(s)}: stretch ${pct(r.mean)} mean ${pct(r.high)} for 95% ${pct(r.most)} most, hem ${r.hem.toFixed(3)} m, ${(1000*far).toFixed(1).padStart(5)} mm from converged, still moving at ${(1000*r.speed).toFixed(1)} mm/s`);}
  }
}

console.log('\nWalking for 6 s with some wind, then standing still');
for(const [s,fabric] of [...[pbd(30,4),pbd(60,4),pbd(60,8),pbd(120,4),xpbd(60,2),xpbd(60,4),xpbd(60,8),xpbd(30,8)].map(s=>[s,'cotton']),[pbd(60,4),'silk'],[xpbd(60,4),'silk'],[pbd(60,4),'denim'],[xpbd(60,4),'denim'],[pbd(60,4),'leather'],[xpbd(60,4),'leather']]){
  body.skeleton.pose();move(0);root.updateMatrixWorld(true);const state=fit(body,{...defaults,hair:'none',fabric,wind:25});state.solver=s;reset(body,state);const [p]=state.parts;
  let most=0,high=0,mean=0,bend=0,n=0,under=0,ms=0,fast=0,last=null;
  for(let i=0;i<360;i++){
    move((i/60)%walk.duration);root.updateMatrixWorld(true);const t=performance.now();advance(body,state,1/60,true);ms+=performance.now()-t;
    if(i<90) continue;const r=strain(p);most=Math.max(most,r.most);high+=r.high;mean+=r.mean;bend+=r.bend;n++;if(i%10===0) under=Math.max(under,sunk(p));
    // A jump of a point from one frame to the next, seen from the chest, is what the eye takes for jitter.
    const now=p.points.map(x=>x.clone());if(last?.before) fast+=now.reduce((a,x,k)=>a+x.clone().sub(last.now[k]).sub(last.now[k].clone().sub(last.before[k])).length(),0)/now.length;last={now,before:last?.now};
  }
  // How long the swing takes to die down is the damping: it should not depend on the solver.
  state.settings.wind=0;let still=0,now=p.points.map(x=>x.clone());for(let i=0;i<600;i++){advance(body,state,1/60,true);const next=p.points.map(x=>x.clone()),v=next.reduce((a,x,k)=>a+x.distanceTo(now[k]),0)/next.length*60;now=next;if(v>.01) still=(i+1)/60;}
  console.log(`${fabric.padEnd(7)} ${name(s)}: stretch ${pct(mean/n)} mean ${pct(high/n)} for 95% ${pct(most)} most, folds ${pct(bend/n)}, still after ${still.toFixed(1)} s, points inside the body at worst ${pct(under)}, change of speed ${(1000*fast/n).toFixed(2)} mm a frame, ${(ms/360).toFixed(2)} ms a frame`);
}
