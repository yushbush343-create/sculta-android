// Camera sequence editor. Appends itself to the animation panel; the sequence lives on view.cinematic.
import {Sphere,Vector3} from '../vendor/three/build/three.module.js';
import {empty,sample,shotIndex,addKey,removeKey,addCamera,removeCamera,setShot,removeShot,normalize,
  frame,bake,audioTime,EASING,
  checkAudioFile,checkAudioDuration,trimHistory} from './cinematic.mjs';
import {cameraGlbInWorker,soundtrack} from './cinematic-export.mjs';
import {createStrip} from './cinematic-strip.mjs';
import {cameraGizmo,disposeGizmo} from './cinematic-gizmo.mjs';
import {movie} from './avi.mjs';
import {visibleBounds} from './visible-bounds.mjs';
import {createAnimationLod} from './animation-lod.mjs';
import {runCinematicTool} from './cinematic-tools.mjs';
import {renderOutput} from './render.mjs';
import {AnimationPNG} from './render-core.mjs';
import {prepareClothPlayback,cancelClothPreparation} from './cloth-bake.mjs';

const MAX_RENDER_FRAMES=240;
const MAX_RENDER_BYTES=25*1024*1024;

const toBase64=bytes=>{
  let text='';
  for(let i=0;i<bytes.length;i+=0x8000) text+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
  return btoa(text);
};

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

// With decoded audio the render is a Motion JPEG AVI with sound, otherwise a silent animated PNG.
function renderSequence(view,sequence,dialog,pcm){
  const fps=view.studio.options.fps,count=Math.floor(sequence.duration*fps)+1;
  if(count>MAX_RENDER_FRAMES) throw Error('Over '+MAX_RENDER_FRAMES+' frames. Lower the render frame rate or shorten the sequence.');
  const wav=pcm&&soundtrack(sequence,pcm,count,fps);
  const encoder=pcm?null:new AnimationPNG(count,fps),frames=[];
  let give,bytes=0;
  return renderOutput(view,true,dialog,{
    first:0,last:count-1,
    async prepare(){give=borrowCamera(view);},
    advance(){},
    pose(i){applyShot(view,sample(sequence,i/fps));},
    async capture(canvas){
      const type=pcm?'image/jpeg':'image/png';
      const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?.type===type?resolve(b):reject(Error('Frame encoding failed.')),type,.93));
      bytes+=blob.size;
      if(bytes>MAX_RENDER_BYTES) throw Error('Render exceeds 25 MiB. Shorten the sequence.');
      if(encoder) encoder.add(new Uint8Array(await blob.arrayBuffer()));
      else frames.push(blob);
      return blob;
    },
    finish:(w,h)=>encoder?encoder.finish():movie(frames,w,h,fps,wav),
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
    <p class="graph-help">Drag to retime: keys of this camera above, cuts below. Tap one to jump to it.</p>
    <div data-c="stripbox"></div>
    <label><input data-c="gizmo" type="checkbox"> Show this camera's path</label>
    <div class="graph-fields">
      <label>Audio guide<input data-c="audio" type="file" accept="audio/*"></label>
      <label>Audio starts at (s)<input data-c="offset" type="number" min="0" step="0.05" value="0"></label>
    </div>
    <p data-c="audioinfo" class="graph-help"></p>
    <div class="graph-actions">
      <button data-do="play">Preview</button><button data-do="stop">Stop preview</button>
      <button data-do="render">Render sequence</button><button data-do="bake">Export camera bake</button>
      <button data-do="glb">Export camera GLB</button><button data-do="unaudio">Remove audio</button>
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
  let selected='',preview=null,controller=null,audio=null,buffer=null,bufferData=null,gizmo=null,playing=0,preparing=null;

  const view=()=>{
    const v=getView();
    if(!v?.modelRoot) throw Error('Build or import a scene first.');
    return v;
  };
  const current=()=>getView()?.cinematic??empty();
  const time=()=>Math.max(0,Number(el('time').value)||0);
  function commit(next){
    const v=view();
    history.push({root:v.modelRoot,value:v.cinematic??null,made:next});
    trimHistory(history);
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
    const track=sequence.audio;
    el('audioinfo').textContent=!track?'':track.name+' · '+track.duration.toFixed(2)+' s · '+
      (track.data?'saved in the project':'not stored, attach it again');
    strip.draw();
    showGizmo();
  }
  // Rebuilt only when the sequence, camera or scene changes.
  function showGizmo(){
    const v=getView(),sequence=current();
    const wanted=panel.open&&el('gizmo').checked&&!preview&&!!v?.modelRoot;
    if(wanted&&gizmo?.sequence===sequence&&gizmo.id===selected&&gizmo.root===v.modelRoot) return;
    disposeGizmo(gizmo?.group);
    gizmo=null;
    if(!wanted) return;
    const group=cameraGizmo(sequence,selected);
    if(!group) return;
    v.scene.add(group);
    gizmo={group,sequence,id:selected,root:v.modelRoot};
  }
  // Decodes the stored file once per distinct file.
  async function decoded(data){
    if(bufferData===data) return buffer;
    audio??=new AudioContext();
    const result=await audio.decodeAudioData(Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer);
    buffer=result;bufferData=data;
    return result;
  }
  function keyFromView(at){
    const v=view();
    const focus=el('focus').value.trim();
    return {time:at,position:v.camera.position.toArray(),target:v.controls.target.toArray(),
      focal:Number(el('focal').value),focus:focus?Number(focus):null,ease:el('ease').value};
  }
  function stopPreview(){
    playing++;
    if(preparing){
      const v=preparing.view;v.cinematicPreparing=false;v.cancelCinematicCloth=null;
      cancelClothPreparation(v);preparing=null;
    }
    if(!preview) return;
    const shown=getView();
    if(shown) shown.cinematicPlaying=false;
    cancelAnimationFrame(preview.id);
    preview.source?.stop();
    // A replaced scene keeps its own camera.
    if(preview.root===getView()?.modelRoot) preview.give();
    preview=null;
    showGizmo();
  }
  async function play(){
    const v=view(),sequence=current();
    if(!sequence.shots.length) throw Error('Add a camera first.');
    stopPreview();
    const turn=playing,data=sequence.audio?.data;
    if(data){
      audio??=new AudioContext();
      audio.resume();
      await decoded(data);
      if(turn!==playing||v.modelRoot!==getView()?.modelRoot||sequence!==current()) return;
    }
    v.stopAnimation();
    const from=time()<sequence.duration?time():0;
    // Prepare the exact cloth clip before starting the cinematic clock or attached audio.
    // The timeline and cinematic share the same cache, but never advance both clocks.
    if(v.hasWardrobe){
      const pending={view:v,root:v.modelRoot};preparing=pending;v.cinematicPreparing=true;
      v.cancelCinematicCloth=stopPreview;
      try{
        while(turn===playing&&pending.root===v.modelRoot&&sequence===current()&&!v.renderingFilm){
          await new Promise(resolve=>requestAnimationFrame(resolve));
          if(turn!==playing||pending.root!==v.modelRoot||sequence!==current()||v.renderingFilm) break;
          if(v.savingWardrobe) continue;
          const {pending:more,progress}=prepareClothPlayback(v);
          if(!more) break;
          status.textContent='Preparing cloth '+Math.round(progress*100)+'%…';
        }
      }finally{
        if(preparing===pending){
          v.cinematicPreparing=false;v.cancelCinematicCloth=null;preparing=null;
          cancelClothPreparation(v);
        }
      }
      if(turn!==playing||pending.root!==v.modelRoot||sequence!==current()||v.renderingFilm) return;
    }
    const give=borrowCamera(v);
    preview={root:v.modelRoot,give,saved:give.view,id:0,source:null};
    v.cinematicPlaying=true;
    showGizmo();
    if(data){
      const at=audioTime(sequence,from),wait=Math.max(0,sequence.audio.offset-from);
      if(at!==null||wait){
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
      const v=view(),last=history.at(-1);
      if(!last||last.root!==v.modelRoot) throw Error('Nothing to undo.');
      // MCP sets the sequence without this panel; restoring an older copy would discard it.
      if(last.made!==v.cinematic) throw Error('The camera sequence was changed outside this panel, so undoing would lose that change.');
      history.pop();
      v.cinematic=last.value;v.hasEdits=true;save();refresh();
      status.textContent='Undone.';
    },
    play,
    stop(){stopPreview();status.textContent='Preview stopped.';},
    async render(){
      stopPreview();
      status.textContent='Rendering…';
      const v=view(),sequence=current();
      if(!sequence.shots.length) throw Error('Add a camera first.');
      const pcm=sequence.audio?.data?await decoded(sequence.audio.data):null;
      const blob=await renderSequence(v,sequence,dialog,pcm&&{rate:pcm.sampleRate,
        channels:Array.from({length:Math.min(2,pcm.numberOfChannels)},(_,i)=>pcm.getChannelData(i))});
      saveFile(pcm?'camera-sequence.avi':'camera-sequence.png',pcm?'video/x-msvideo':'image/png',new Uint8Array(await blob.arrayBuffer()));
      status.textContent='Rendered '+Math.round(blob.size/1024)+' KiB'+(pcm?' AVI with sound.':' animated PNG.')+
        (sequence.audio&&!pcm?' The audio file is not stored; attach it again to include sound.':'');
    },
    async glb(){
      status.textContent='Exporting camera GLB…';
      const {bytes,zoom}=await cameraGlbInWorker(current(),{aspect:view().camera.aspect});
      saveFile('camera.glb','model/gltf-binary',bytes);
      status.textContent='Exported camera GLB.'+(zoom?' glTF cannot animate focal length; values are in the camera extras.':'');
    },
    unaudio(){
      if(!current().audio) throw Error('No audio attached.');
      stopPreview();
      commit(normalize({...current(),audio:null}));
      status.textContent='Audio removed.';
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
  const strip=createStrip({sequence:current,camera:()=>selected,
    commit(next){stopPreview();commit(next);status.textContent='Retimed.';},
    pick(at){el('time').value=String(Math.round(at*1000)/1000);status.textContent='Time set to '+el('time').value+' s.';},
    report(message){status.textContent=message;}});
  el('stripbox').append(strip.element);
  el('camera').onchange=()=>{selected=el('camera').value;refresh();};
  el('gizmo').onchange=showGizmo;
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
      const root=view().modelRoot;
      checkAudioFile(file.size);
      const data=toBase64(new Uint8Array(await file.arrayBuffer()));
      const pcm=await decoded(data);
      if(root!==getView()?.modelRoot) return;
      checkAudioDuration(pcm.duration);
      stopPreview();
      commit(normalize({...current(),audio:{name:file.name.slice(0,128),offset:Number(el('offset').value)||0,duration:pcm.duration,data}}));
      status.textContent=pcm.duration.toFixed(2)+' s audio saved with the project.';
    }catch(error){status.textContent=error.message;}
  };
  el('lod').onchange=()=>{const v=getView();if(v) v.animationLod=el('lod').checked?createAnimationLod():null;};
  panel.addEventListener('toggle',()=>{
    if(!panel.open){stopPreview();return showGizmo();}
    refresh();
    el('lod').checked=!!getView()?.animationLod;
  });
  // MCP edits and project loads change the sequence behind the panel.
  // savedView keeps a project save during preview from storing the shot camera.
  return {refresh(){if(panel.open&&!preview) refresh();},
    savedView:()=>preview?.root===getView()?.modelRoot?preview?.saved:null};
}
