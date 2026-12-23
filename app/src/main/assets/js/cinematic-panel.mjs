// Camera sequence editor. Appends itself to the animation panel; the sequence lives on view.cinematic.
import {Sphere,Vector3} from '../vendor/three/build/three.module.js';
import {empty,sample,shotIndex,addKey,removeKey,addCamera,removeCamera,setShot,removeShot,normalize,
  frame,bake,audioTime,fovToFocal,EASING} from './cinematic.mjs';
import {visibleBounds} from './visible-bounds.mjs';
import {createAnimationLod} from './animation-lod.mjs';
import {runCinematicTool} from './cinematic-tools.mjs';
import {renderOutput} from './render.mjs';
import {AnimationPNG} from './render-core.mjs';

const MAX_RENDER_FRAMES=240;

// The orbit target doubles as the focal point, which the studio renderer already uses for blur.
function applyShot(view,shot){
  const {camera,controls}=view;
  camera.position.fromArray(shot.position);
  const forward=new Vector3().fromArray(shot.target).sub(camera.position).normalize();
  controls.target.copy(camera.position).addScaledVector(forward,shot.focus);
  camera.up.set(0,1,0);
  camera.lookAt(controls.target);
  camera.fov=shot.fov;
  camera.updateProjectionMatrix();
}
// Borrow the viewport camera; the returned function gives it back.
function borrowCamera(view){
  const {camera,controls}=view;
  const saved={position:camera.position.clone(),quaternion:camera.quaternion.clone(),up:camera.up.clone(),fov:camera.fov,
    target:controls.target.clone(),min:controls.minDistance,max:controls.maxDistance,enabled:controls.enabled};
  controls.minDistance=0;controls.maxDistance=Infinity;controls.enabled=false;
  const give=()=>{
    camera.position.copy(saved.position);camera.quaternion.copy(saved.quaternion);camera.up.copy(saved.up);
    camera.fov=saved.fov;camera.updateProjectionMatrix();
    controls.target.copy(saved.target);
    Object.assign(controls,{minDistance:saved.min,maxDistance:saved.max,enabled:saved.enabled});
  };
  give.view={position:saved.position.toArray(),target:saved.target.toArray()};
  return give;
}

function renderSequence(view,sequence,dialog){
  const fps=view.studio.options.fps,count=Math.floor(sequence.duration*fps)+1;
  if(count>MAX_RENDER_FRAMES) throw Error('Over '+MAX_RENDER_FRAMES+' frames. Lower the render frame rate or shorten the sequence.');
  const encoder=new AnimationPNG(count,fps);
  let give;
  return renderOutput(view,true,dialog,{
    first:0,last:count-1,
    async prepare(){give=borrowCamera(view);},
    advance(){},
    pose(i){applyShot(view,sample(sequence,i/fps));},
    async capture(canvas){
      const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('PNG encoding failed.'))));
      encoder.add(new Uint8Array(await blob.arrayBuffer()));
      return blob;
    },
    finish:()=>encoder.finish(),
    restore(){give?.();}
  });
}

export function installCinematic({getView,save,notify,saveFile,dialog}){
  const panel=document.createElement('details');
  panel.id='cinematic';
  panel.innerHTML=`<summary>Camera sequence</summary>
    <p class="graph-help">Frame the model in the viewport, then add a camera. Keys and cuts use the time below.</p>
    <div class="graph-fields">
      <label>Time (s)<input data-c="time" type="number" min="0" step="0.05" value="0"></label>
      <label>Length (s)<input data-c="duration" type="number" min="0.1" max="600" step="0.5"></label>
      <label>Frame rate<select data-c="fps"><option>24</option><option>30</option><option>60</option></select></label>
      <label>Path<select data-c="path"><option value="smooth">Smooth</option><option value="linear">Straight</option></select></label>
      <label>Camera<select data-c="camera"></select></label>
      <label>Focal length (mm)<input data-c="focal" type="number" min="8" max="300" step="1" value="35"></label>
      <label>Focus distance (blank: target)<input data-c="focus" type="number" min="0" step="any"></label>
      <label>Ease to next key<select data-c="ease">${EASING.map(e=>`<option${e==='inout'?' selected':''}>${e}</option>`).join('')}</select></label>
    </div>
    <div class="graph-actions">
      <button data-do="camera">+ Camera from view</button><button data-do="key">Key view on camera</button>
      <button data-do="frame">Frame model</button><button data-do="cut">Cut to camera here</button>
      <button data-do="unkey">Delete key</button><button data-do="uncut">Delete this shot</button>
      <button data-do="drop">Delete camera</button><button data-do="undo">Undo camera edit</button>
    </div>
    <div class="graph-fields">
      <label>Audio guide<input data-c="audio" type="file" accept="audio/*"></label>
      <label>Audio starts at (s)<input data-c="offset" type="number" min="0" step="0.05" value="0"></label>
    </div>
    <div class="graph-actions">
      <button data-do="play">Preview</button><button data-do="stop">Stop preview</button>
      <button data-do="render">Render animated PNG</button><button data-do="bake">Export camera bake</button>
      <button data-do="cancel" disabled>Cancel bake</button><button data-do="roblox">Check clip for Roblox</button>
    </div>
    <label><input data-c="avatar" type="checkbox"> Roblox avatar (R15) rules</label>
    <label><input data-c="lod" type="checkbox"> Pose small or off-screen characters less often during playback</label>
    <ol data-c="summary"></ol>
    <output role="status"></output>`;
  for(const field of panel.querySelectorAll('.graph-fields input,.graph-fields select'))
    Object.assign(field.style,{width:'100%',minWidth:'0',boxSizing:'border-box'});
  document.querySelector('.animation-panel').append(panel);
  const el=name=>panel.querySelector(`[data-c=${name}]`),status=panel.querySelector('output');
  const history=[];
  let selected='',preview=null,controller=null,audio=null,buffer=null,bufferRoot=null;

  const view=()=>{
    const v=getView();
    if(!v?.modelRoot) throw Error('Build or import a scene first.');
    return v;
  };
  const current=()=>getView()?.cinematic??empty();
  const time=()=>Math.max(0,Number(el('time').value)||0);
  function commit(next){
    const v=view();
    history.push({root:v.modelRoot,value:v.cinematic??null});
    if(history.length>32) history.shift();
    v.cinematic=next;
    v.hasEdits=true;
    save();
    refresh();
  }
  function refresh(){
    const sequence=current();
    el('duration').value=sequence.duration;el('fps').value=sequence.fps;el('path').value=sequence.path;
    if(sequence.audio) el('offset').value=sequence.audio.offset;
    if(!sequence.cameras.some(c=>c.id===selected)) selected=sequence.cameras[0]?.id??'';
    el('camera').replaceChildren(...sequence.cameras.map(c=>new Option(c.id+' · keys: '+c.keys.length,c.id)));
    el('camera').value=selected;
    el('summary').replaceChildren(...sequence.shots.map(shot=>{
      const item=document.createElement('li');
      item.textContent=shot.start.toFixed(2)+' s · '+shot.camera;
      return item;
    }));
  }
  function keyFromView(at){
    const v=view();
    const focus=el('focus').value.trim();
    return {time:at,position:v.camera.position.toArray(),target:v.controls.target.toArray(),
      focal:Number(el('focal').value),focus:focus?Number(focus):null,ease:el('ease').value};
  }
  function stopPreview(){
    if(!preview) return;
    cancelAnimationFrame(preview.id);
    preview.source?.stop();
    // A replaced scene keeps its own camera.
    if(preview.root===getView()?.modelRoot) preview.give();
    preview=null;
  }
  function play(){
    const v=view(),sequence=current();
    if(!sequence.shots.length) throw Error('Add a camera first.');
    stopPreview();
    v.stopAnimation();
    const from=time()<sequence.duration?time():0;
    const give=borrowCamera(v);
    preview={root:v.modelRoot,give,saved:give.view,id:0,source:null};
    if(buffer&&bufferRoot===v.modelRoot&&sequence.audio){
      const at=audioTime(sequence,from),wait=Math.max(0,sequence.audio.offset-from);
      if(at!==null||wait){
        audio.resume();
        preview.source=audio.createBufferSource();
        preview.source.buffer=buffer;
        preview.source.connect(audio.destination);
        preview.source.start(audio.currentTime+wait,at??0);
      }
    }
    const started=performance.now();
    const step=now=>{
      if(!preview) return;
      if(preview.root!==getView()?.modelRoot||v.renderingFilm) return stopPreview();
      const t=Math.min(sequence.duration,from+Math.max(0,now-started)/1000);
      v.seekAnimation(t);
      applyShot(v,sample(sequence,t));
      el('time').value=t.toFixed(2);
      status.textContent='Shot '+(shotIndex(sequence,t)+1)+' · '+t.toFixed(2)+' s';
      if(t>=sequence.duration) return stopPreview();
      preview.id=requestAnimationFrame(step);
    };
    step(started);
  }

  const actions={
    camera(){
      const next=addCamera(current(),keyFromView(current().shots.length?time():0));
      selected=next.cameras.at(-1).id;
      commit(next);
      status.textContent='Added '+selected+'.';
    },
    key(){commit(addKey(current(),selected,keyFromView(time())));status.textContent='Keyed '+selected+'.';},
    unkey(){commit(removeKey(current(),selected,time()));status.textContent='Key deleted.';},
    drop(){commit(removeCamera(current(),selected));status.textContent='Camera deleted.';},
    cut(){
      if(!selected) throw Error('Add a camera first.');
      commit(setShot(current(),time(),selected));
      status.textContent='Cut to '+selected+'.';
    },
    uncut(){
      const sequence=current();
      if(!sequence.shots.length) throw Error('No shots.');
      commit(removeShot(sequence,shotIndex(sequence,time())));
      status.textContent='Shot deleted.';
    },
    frame(){
      const v=view();
      const sphere=visibleBounds(v.modelRoot).getBoundingSphere(new Sphere());
      const focal=Number(el('focal').value);
      const direction=v.camera.position.clone().sub(v.controls.target).toArray();
      const pose=frame(sphere.center.toArray(),sphere.radius,focal,v.camera.aspect,direction);
      stopPreview();
      applyShot(v,{...pose,fov:2*Math.atan(12/focal)*180/Math.PI,focus:new Vector3(...pose.position).distanceTo(sphere.center)});
      status.textContent='Framed. Add or key a camera to keep this view.';
    },
    undo(){
      const v=view(),last=history.pop();
      if(!last||last.root!==v.modelRoot) throw Error('Nothing to undo.');
      v.cinematic=last.value;v.hasEdits=true;save();refresh();
      status.textContent='Undone.';
    },
    play,
    stop(){stopPreview();status.textContent='Preview stopped.';},
    async render(){
      stopPreview();
      status.textContent='Rendering…';
      const blob=await renderSequence(view(),current(),dialog);
      saveFile('camera-sequence.png','image/png',new Uint8Array(await blob.arrayBuffer()));
      status.textContent='Rendered '+Math.round(blob.size/1024)+' KiB.';
    },
    async bake(){
      controller=new AbortController();
      const cancel=panel.querySelector('[data-do=cancel]');
      cancel.disabled=false;
      try{
        const result=await bake(current(),{signal:controller.signal,onProgress:p=>status.textContent='Baking '+Math.round(p*100)+'%'});
        saveFile('camera-bake.json','application/json',new TextEncoder().encode(JSON.stringify(result)));
        status.textContent='Baked '+result.frames.length+' frames.';
      }finally{cancel.disabled=true;controller=null;}
    },
    cancel(){controller?.abort();},
    async roblox(){
      const v=view();
      const report=await runCinematicTool(v,'sculta_roblox_animation_preflight',
        {clip:v.importedClips?.[v.importedClip]?.name??'',kind:el('avatar').checked?'avatar':'model'});
      status.textContent=[report.errors.length?'Blocked':'No blocking errors',...report.errors,...report.warnings].join('\n');
    }
  };
  for(const button of panel.querySelectorAll('[data-do]')) button.onclick=async()=>{
    try{await actions[button.dataset.do]();}
    catch(error){status.textContent=error.message;notify?.(error.message,true);}
  };
  status.style.whiteSpace='pre-line';
  el('camera').onchange=()=>{selected=el('camera').value;};
  for(const name of ['duration','fps','path','offset']) el(name).onchange=()=>{
    try{
      const sequence=current();
      if(name==='offset'&&!sequence.audio) return;
      const value=name==='path'?el(name).value:Number(el(name).value);
      commit(normalize(name==='offset'?{...sequence,audio:sequence.audio&&{...sequence.audio,offset:value}}
        :{...sequence,[name]:value}));
    }catch(error){refresh();status.textContent=error.message;}
  };
  el('audio').onchange=async()=>{
    const file=el('audio').files[0];
    el('audio').value='';
    if(!file) return;
    try{
      const v=view(),root=v.modelRoot;
      if(file.size>8*1024*1024) throw Error('Choose audio up to 8 MiB.');
      audio??=new AudioContext();
      const decoded=await audio.decodeAudioData(await file.arrayBuffer());
      if(root!==getView()?.modelRoot) return;
      buffer=decoded;bufferRoot=root;
      commit(normalize({...current(),audio:{name:file.name.slice(0,128),offset:Number(el('offset').value)||0,duration:Math.min(600,decoded.duration)}}));
      status.textContent=decoded.duration.toFixed(2)+' s audio attached for preview. Reattach after reopening.';
    }catch(error){status.textContent=error.message;}
  };
  el('lod').onchange=()=>{const v=getView();if(v) v.animationLod=el('lod').checked?createAnimationLod():null;};
  panel.addEventListener('toggle',()=>{
    if(!panel.open) return stopPreview();
    refresh();
    el('lod').checked=!!getView()?.animationLod;
  });
  // MCP edits and project loads change the sequence behind the panel.
  // savedView keeps a project save during preview from storing the shot camera.
  return {refresh(){if(panel.open&&!preview) refresh();},
    savedView:()=>preview?.root===getView()?.modelRoot?preview?.saved:null};
}
