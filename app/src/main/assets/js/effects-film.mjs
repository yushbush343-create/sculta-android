import {Box3,Vector3,Quaternion,DirectionalLight} from '../vendor/three/build/three.module.js';
import {tier,indirect,ShadowGovernor} from './lighting-core.mjs';
import {grade} from './post-core.mjs';
import {TIERS,createSmoke} from './fluid-core.mjs';
import {createSystem,preset} from './particles-core.mjs';
import {createParticleKernel} from './gap18-particle-gpu.mjs';
import {mix,timeline,toWav} from './audio-core.mjs';
import {decode} from './effects-core.mjs';
import {mixContactSounds} from './physics-contact-audio.mjs';
import {movie} from './avi.mjs';

async function simulate(config,last,fps,captureContacts=false,captureContactMotion=false,signal){
  const worker=new Worker(new URL('./effects-worker.mjs',import.meta.url),{type:'module'});
  let timer,onAbort;
  try{
    signal?.throwIfAborted();
    return await new Promise((resolve,reject)=>{
      onAbort=()=>reject(signal.reason??new DOMException('Preview cancelled.','AbortError'));
      signal?.addEventListener('abort',onAbort,{once:true});
      timer=setTimeout(()=>reject(Error('Jolt timed out.')),20000);
      worker.onerror=e=>reject(Error(e.message||'Jolt worker unavailable.'));
      worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data);
      worker.postMessage({config,last,fps,captureContacts,captureContactMotion});
    });
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',onAbort);worker.terminate();}
}

function layers(o){
  const systems=[],kernel=o.particleBackend==='gpu'?createParticleKernel():null;
  const options=kernel?{integrate:kernel}:{};
  if(o.preset!=='off'){
    const e=preset(o.preset,'Main');
    if(o.shape!=='preset') e.shape=o.shape;
    e.lifetime=[o.life,o.life];
    e.size.at(-1)[1]=o.endSize;
    if(o.count){
      e.duration=Math.max(e.duration,o.burstAt);
      e.bursts=[{time:o.burstAt,count:o.count}];
    }
    systems.push(createSystem({...e,trail:o.trail,max:o.limit},options));
  }
  if(o.smoke==='sprites') systems.push(createSystem(preset('dust','Smoke'),options));
  const grid=TIERS.find(t=>t.name===o.smoke);
  const smoke=grid?.size?createSmoke(grid):null;
  const tile=document.createElement('canvas');
  tile.width=tile.height=grid?.size||1;
  let ticks=0;
  function advance(time){
    while(ticks<Math.round(time*48)){
      for(const s of systems) s.step(1/48);
      if(smoke){
        smoke.addBlob(.5+.04*Math.sin(ticks*.12),.15,.065,smoke.size*.035);
        smoke.addVelocity(.5,.15,Math.sin(ticks*.2)*.05,.4);
        smoke.step(1/48);
      }
      ticks++;
    }
  }
  function draw(ctx,camera,origin,scale){
    const {width:w,height:h}=ctx.canvas;
    const point=new Vector3();
    function project(offset){
      point.fromArray(offset).multiplyScalar(scale).add(origin).project(camera);
      if(Math.abs(point.z)>1) return null;
      return [(point.x+1)*w/2,(1-point.y)*h/2];
    }
    ctx.globalCompositeOperation='source-over';
    ctx.globalAlpha=1;
    const center=project([0,0,0]);
    if(smoke&&center){
      const c=tile.getContext('2d'),img=c.createImageData(tile.width,tile.height);
      smoke.pixels().forEach((a,i)=>img.data.set([202,211,221,a],4*i));
      c.putImageData(img,0,0);
      ctx.save();
      ctx.translate(...center);
      ctx.drawImage(tile,-w*.25,-w*.425,w*.5,w*.5);
      ctx.restore();
    }
    for(const s of systems){
      const glow=s.glow()??1;
      for(const p of s.particles()){
        ctx.fillStyle='rgb('+p.color.map(x=>Math.round(255*x*glow)).join(',')+')';
        for(const sample of [...p.trail,p]){
          const xy=project(sample.position);
          if(!xy||!p.size) continue;
          ctx.globalAlpha=sample.alpha;
          ctx.beginPath();ctx.arc(...xy,p.size*h*.25,0,Math.PI*2);ctx.fill();
        }
      }
    }
    const pixels=ctx.getImageData(0,0,w,h);
    grade(pixels.data,w,h,o);
    ctx.putImageData(pixels,0,0);
  }
  return {advance,draw,dispose:()=>kernel?.dispose(),particleMetrics:()=>kernel?.metrics()};
}

function soundtrack(o,camera,fps,positions,contacts=[]){
  const assets=new Map();
  const tracks=o.tracks.map((t,i)=>{
    const id='Track '+(i+1);
    assets.set(id,decode(t.data));
    const spatial=t.source==='stereo'?null:{object:'Body',model:t.source,ref:t.ref};
    return {id,pan:t.pan,gain:t.gain,spatial,clips:[{id,asset:id,start:t.start}]};
  });
  const listener={position:camera.position.toArray(),forward:camera.getWorldDirection(new Vector3()).toArray(),
    up:new Vector3(0,1,0).applyQuaternion(camera.quaternion).toArray()};
  const rate=24000;
  const {left,right}=mix(timeline({tracks,listener},assets),assets,{rate,duration:(o.last+1)/fps,
    positionAt:(_,t)=>positions[Math.min(o.last,Math.max(o.first,Math.floor(t*fps)))]});
  mixContactSounds({left,right,rate},contacts,o,listener);
  const start=o.first*rate/fps,end=(o.last+1)*rate/fps;
  return toWav(left.subarray(start,end),right.subarray(start,end),rate);
}

function physicsSetup(view,mesh,o){
  const {studio}=view;
  mesh.updateWorldMatrix(true,true);
  const box=new Box3().setFromObject(mesh),center=box.getCenter(new Vector3());
  const half=box.getSize(new Vector3()).multiplyScalar(.5).max(new Vector3(.005,.005,.005));
  const offset=mesh.getWorldPosition(new Vector3()).sub(center),initial=mesh.getWorldQuaternion(new Quaternion());
  const position=center.clone();position.y+=o.lift*half.length();
  if(o.collider==='sphere') half.setScalar(Math.max(...half.toArray()));
  if(o.collider==='capsule') half.y=Math.max(.001,half.y-half.x);
  const bodies=[{id:'Body',shape:o.collider,mass:o.mass,restitution:o.bounce,size:half.toArray(),position:position.toArray(),
    linearVelocity:[o.contactSlideSpeed??0,0,0],angularVelocity:[0,0,o.contactSpinSpeed??0]},
    {id:'Ground',motion:'static',size:[10000,.1,10000],position:[center.x,studio.floor.position.y-.1,center.z],surface:o.contactSurface}];
  const constraints=o.joint==='none'?[]:[{id:'Pivot',type:o.joint,a:'Body',point:position.add(new Vector3(half.x,half.y,0)).toArray()}];
  return {config:{bodies,constraints,fps:120},offset,initial};
}
function posePhysics(mesh,body,offset,initial){
  if(!body)return;
  const q=new Quaternion().fromArray(body.rotation),world=offset.clone().applyQuaternion(q).add(new Vector3(...body.position));
  mesh.position.copy(mesh.parent.worldToLocal(world));
  mesh.quaternion.copy(mesh.parent.getWorldQuaternion(new Quaternion()).invert().multiply(q).multiply(initial));
  mesh.updateMatrixWorld(true);
}
function contactFlags(o){return [o.contactSound!=='off',o.contactFrictionGain>0||o.contactRollingGain>0];}
async function simulatePhysics(setup,o,fps,solve,signal){
  const flags=contactFlags(o),simulation=await solve(setup.config,o.last,fps,...flags,signal);
  if(flags.some(Boolean)&&!simulation.contactEventsSupported)throw Error('Jolt contact sound is unavailable on this build.');
  return simulation;
}
// This is real rigid-body state baked by the existing Jolt worker, then played
// on the 3D mesh in-place. It is not a live physics solver or a scene edit.
export async function preparePhysicsPreview(view,mesh,o,{simulate:solve=simulate,signal}={}){
  if(o.collider==='off'||!mesh.parent)throw Error('Choose a rigid-body collider and scene mesh.');
  const {fps}=view.studio.options;if(o.first>o.last||o.last-o.first>=120)throw Error('Choose 1–120 consecutive frames.');
  const setup=physicsSetup(view,mesh,o),simulation=await simulatePhysics(setup,o,fps,solve,signal);
  signal?.throwIfAborted();
  const originalPosition=mesh.position.clone(),originalRotation=mesh.quaternion.clone(),positions=simulation.poses.map(p=>p.position);
  const wav=soundtrack(o,view.camera,fps,positions,simulation.contacts);
  return {wav,contacts:simulation.contacts,duration:(o.last-o.first+1)/fps,fps,
    pose(seconds){const i=Math.min(o.last,Math.max(o.first,o.first+Math.floor(seconds*fps)));posePhysics(mesh,simulation.poses[i],setup.offset,setup.initial);},
    restore(){mesh.position.copy(originalPosition);mesh.quaternion.copy(originalRotation);mesh.updateMatrixWorld(true);}};
}

export function film(view,mesh,o){
  const {camera,scene,studio}=view,{fps}=studio.options;
  if(o.first>o.last||o.last-o.first>=120) throw Error('Choose 1–120 consecutive frames.');
  const {draw,advance,dispose,particleMetrics}=layers(o),frames=[],positions=[];
  const sun=studio.lights[0],shadow=sun.shadow;
  const size=shadow.mapSize.clone(),radius=shadow.radius,cast=sun.castShadow;
  const governor=o.quality==='auto'&&cast?new ShadowGovernor({start:'medium',window:5,budgetMs:1000/fps}):null;
  const hemi=studio.hemi.intensity,env=scene.environmentIntensity;
  const bounce=new DirectionalLight(0xffe6ce);
  const setup=o.collider==='off'?null:physicsSetup(view,mesh,o);
  let simulation,bytes=0,elapsed=0,start;
  function resize(width,r){
    if(shadow.mapSize.x!==width){
      shadow.map?.dispose();shadow.map=null;
      shadow.mapSize.set(width,width);
    }
    shadow.radius=r;
  }
  return {
    first:o.first,last:o.last,
    async prepare(){
      if(setup) simulation=await simulatePhysics(setup,o,fps,simulate);
      const light=indirect({indirect:o.indirect,bounce:o.groundBounce},{ground:studio.floor.visible});
      studio.hemi.intensity=light.hemisphere;
      scene.environmentIntensity=light.environment;
      bounce.position.set(0,-1,0);bounce.intensity=light.bounce;scene.add(bounce);
      const quality=governor?.current??tier(o.quality==='auto'?'low':o.quality);
      sun.castShadow=cast&&!!quality.map;
      if(sun.castShadow) resize(quality.map,quality.radius);
    },
    advance(i){advance(i/fps);},
    pose(i){
      start=performance.now();
      const pos=mesh.position.clone(),rot=mesh.quaternion.clone();
      const body=simulation?.poses[i];
      if(body) posePhysics(mesh,body,setup.offset,setup.initial);
      positions[i]=new Box3().setFromObject(mesh).getCenter(new Vector3()).toArray();
      return ()=>{mesh.position.copy(pos);mesh.quaternion.copy(rot);mesh.updateMatrixWorld(true);};
    },
    async capture(canvas,i){
      draw(canvas.getContext('2d'),camera,new Vector3(...positions[i]),(i+1)/fps);
      const jpeg=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.93));
      if(!jpeg||jpeg.type!=='image/jpeg') throw Error('JPEG encoding failed.');
      bytes+=jpeg.size;
      if(bytes>25*1024*1024) throw Error('Film exceeds 25 MiB. Shorten the range.');
      frames.push(jpeg);
      const ms=performance.now()-start;
      elapsed+=ms;
      const next=governor?.record(ms);
      if(next) resize(next.map,next.radius);
    },
    finish(w,h){
      const wav=soundtrack(o,camera,fps,positions,simulation?.contacts);
      const avi=movie(frames,w,h,fps,wav);
      if(avi.size>25*1024*1024) throw Error('Film exceeds 25 MiB. Shorten the range.');
      const stats=frames.length+' frames at '+fps+' fps · '+Math.round(elapsed/frames.length)+' ms/frame'+(governor?' · auto shadows '+governor.current.name:'')+
        (simulation?' · Jolt '+simulation.step.toFixed(3)+' ms/step'+(simulation.heap?' · '+Math.round(simulation.heap/1048576)+' MiB heap':'')+' · '+simulation.readMetrics.wasmCalls+' pose reads':'')+
        (particleMetrics()?' · '+(particleMetrics().gpuSteps?'WebGL2 particles':'CPU particle fallback')+' · '+particleMetrics().gpuSteps+' GPU / '+particleMetrics().cpuSteps+' CPU steps':'');
      return {avi,wav,frames,fps,stats};
    },
    restore(){
      dispose();
      scene.remove(bounce);studio.hemi.intensity=hemi;scene.environmentIntensity=env;
      sun.castShadow=cast;resize(size.x,radius);
    }
  };
}
