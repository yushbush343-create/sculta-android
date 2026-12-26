// Camera sequence data: cameras hold timed keys, shots cut between cameras. Pure; no scene access.
// Key times and shot starts share one clock in seconds. Focal length assumes a 24 mm tall sensor.
export const SENSOR_HEIGHT=24;
export const LIMITS={seconds:600,cameras:16,keys:256,shots:64,audioChars:4194304}; // base64 of a 3 MiB file
// Attached audio is saved in the project, so its size, length and undo copies are bounded.
export const HISTORY_AUDIO_CHARS=8*1024*1024; // about two different audio files
export function checkAudioFile(bytes){
  if(bytes>3*1024*1024) throw Error('Choose audio up to 3 MiB so it can be saved in the project.');
}
export function checkAudioDuration(seconds){
  if(!(seconds<=120)) throw Error('Choose audio up to 2 minutes.');
}
export function trimHistory(history){
  const chars=()=>[...new Set(history.map(h=>h.value?.audio?.data))].reduce((n,d)=>n+(d?.length??0),0);
  while(history.length>32||history.length>1&&chars()>HISTORY_AUDIO_CHARS) history.shift();
}
const FPS=[24,30,60],PATHS=['linear','smooth'];
const EASES={linear:u=>u,in:u=>u*u,out:u=>u*(2-u),inout:u=>u*u*(3-2*u),hold:()=>0,
  strongin:u=>u**4,strongout:u=>1-(1-u)**4,strong:u=>u<.5?8*u**4:1-8*(1-u)**4,
  bounce(u) { // lands, then hops twice
    for(const [start,width,height] of [[1/2.75,0,0],[2/2.75,1.5,.75],[2.5/2.75,2.25,.9375],[Infinity,2.625,.984375]])
      if(u<start) return 7.5625*(u-width/2.75)**2+height;
  }};
export const EASING=Object.keys(EASES);
export const ease=(name,u)=>EASES[name](u);

export const focalToFov=mm=>2*Math.atan(SENSOR_HEIGHT/2/mm)*180/Math.PI;
export const fovToFocal=degrees=>SENSOR_HEIGHT/2/Math.tan(degrees*Math.PI/360);

function check(ok,message){if(!ok) throw new RangeError('Camera sequence: '+message);}
const within=(n,low,high)=>Number.isFinite(n)&&n>=low&&n<=high;
const vector=v=>Array.isArray(v)&&v.length===3&&v.every(n=>within(n,-1e9,1e9));
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);

export const empty=()=>({version:1,duration:5,fps:24,path:'smooth',audio:null,cameras:[],shots:[]});

// Returns a clean copy, so callers never share arrays with their input.
export function normalize(value){
  check(value?.version===1,'unsupported version.');
  const {duration,fps,path,audio=null,cameras,shots}=value;
  check(within(duration,.1,LIMITS.seconds),'duration must be 0.1 to 600 s.');
  check(FPS.includes(fps),'frame rate must be 24, 30 or 60.');
  check(PATHS.includes(path),'unknown path type.');
  check(Array.isArray(cameras)&&cameras.length<=LIMITS.cameras,'at most 16 cameras.');
  const ids=new Set();
  const cleanCameras=cameras.map(camera=>{
    const {id,keys}=camera??{};
    check(typeof id==='string'&&/^[\w-]{1,32}$/.test(id)&&!ids.has(id),'camera IDs must be unique words.');
    ids.add(id);
    check(Array.isArray(keys)&&keys.length>0&&keys.length<=LIMITS.keys,'a camera needs 1 to 256 keys.');
    const clean=keys.map(k=>{
      check(within(k?.time,0,3600),'invalid key time.');
      check(vector(k.position),'invalid key position.');
      check(vector(k.target)&&distance(k.position,k.target)>1e-6,'target must differ from position.');
      check(within(k.focal,8,300),'focal length must be 8 to 300 mm.');
      check(k.focus===null||within(k.focus,1e-4,1e9),'focus distance must be positive or null.');
      check(Object.hasOwn(EASES,k.ease),'unknown easing.');
      return {time:k.time,position:[...k.position],target:[...k.target],focal:k.focal,focus:k.focus,ease:k.ease};
    }).sort((a,b)=>a.time-b.time);
    check(clean.every((k,i)=>!i||k.time>clean[i-1].time),'two keys share a time.');
    return {id,keys:clean};
  });
  check(Array.isArray(shots)&&shots.length<=LIMITS.shots,'at most 64 shots.');
  const cleanShots=shots.map((shot,i)=>{
    check(ids.has(shot?.camera),'shot uses a missing camera.');
    if(!i) check(shot.start===0,'the first shot must start at 0.');
    else check(within(shot.start,0,duration)&&shot.start<duration&&shot.start>shots[i-1].start,'each shot start must follow the previous one and end before the sequence.');
    return {camera:shot.camera,start:shot.start};
  });
  if(audio!==null){
    check(typeof audio.name==='string'&&audio.name.length<=128&&
      within(audio.offset,0,LIMITS.seconds)&&within(audio.duration,0,LIMITS.seconds),'invalid audio timing.');
    check(audio.data===undefined||typeof audio.data==='string'&&audio.data.length>0&&
      audio.data.length<=LIMITS.audioChars&&/^[A-Za-z0-9+/]+={0,2}$/.test(audio.data),'stored audio must be base64 of at most 3 MiB.');
  }
  return {version:1,duration,fps,path,audio:audio&&{name:audio.name,offset:audio.offset,duration:audio.duration,
      ...(audio.data===undefined?{}:{data:audio.data})},
    cameras:cleanCameras,shots:cleanShots};
}
// Without the file bytes, for replies and bakes that only need the timing.
export function withoutAudioData(sequence){
  if(!sequence?.audio?.data) return sequence;
  const {data,...audio}=sequence.audio;
  return {...sequence,audio};
}
// An edit that echoes back the same audio without its bytes keeps the stored file.
export function keepAudioData(next,previous){
  const a=next?.audio,b=previous?.audio;
  if(!a||a.data||!b?.data||a.name!==b.name||a.duration!==b.duration) return next;
  return {...next,audio:{...a,data:b.data}};
}
// Project field: absent stays absent.
export const cinematicData=value=>value==null?{}:{cinematic:normalize(value)};

// Cubic Hermite with Catmull-Rom tangents over uneven key times, so speed stays continuous.
function spline(keys,i,u,field,axis){
  const at=n=>keys[n][field][axis],time=n=>keys[n].time;
  const slope=n=>{const a=Math.max(0,n-1),b=Math.min(keys.length-1,n+1);return (at(b)-at(a))/(time(b)-time(a));};
  const span=time(i+1)-time(i),u2=u*u,u3=u2*u;
  return (2*u3-3*u2+1)*at(i)+(u3-2*u2+u)*span*slope(i)+(3*u2-2*u3)*at(i+1)+(u3-u2)*span*slope(i+1);
}

function samplePose(keys,time,path){
  let i=0;
  while(i+2<keys.length&&time>=keys[i+1].time) i++;
  const a=keys[i],b=keys[i+1]??a;
  const raw=b===a?0:Math.min(1,Math.max(0,(time-a.time)/(b.time-a.time)));
  const u=raw===1?1:EASES[a.ease](raw);
  const mix=(x,y)=>x+(y-x)*u;
  const point=field=>[0,1,2].map(axis=>path==='smooth'&&b!==a?spline(keys,i,u,field,axis):mix(a[field][axis],b[field][axis]));
  const position=point('position'),target=point('target');
  const focus=k=>k.focus??distance(k.position,k.target);
  return {position,target,focal:mix(a.focal,b.focal),focus:mix(focus(a),focus(b))};
}

export function shotIndex(sequence,time){
  let i=0;
  while(i+1<sequence.shots.length&&time>=sequence.shots[i+1].start) i++;
  return i;
}

export function sample(sequence,time){
  if(!sequence?.shots.length) return null;
  const at=Math.min(sequence.duration,Math.max(0,time)),shot=shotIndex(sequence,at);
  const id=sequence.shots[shot].camera;
  const pose=samplePose(sequence.cameras.find(c=>c.id===id).keys,at,sequence.path);
  return {time:at,shot,camera:id,...pose,fov:focalToFov(pose.focal)};
}

const snap=(time,fps)=>Math.round(time*fps)/fps;

export function addCamera(sequence,key){
  let n=1;
  while(sequence.cameras.some(c=>c.id==='cam'+n)) n++;
  const id='cam'+n;
  return normalize({...sequence,cameras:[...sequence.cameras,{id,keys:[key]}],
    shots:sequence.shots.length?sequence.shots:[{camera:id,start:0}]});
}
export function removeCamera(sequence,id){
  const shots=sequence.shots.filter(s=>s.camera!==id).map((s,i)=>i?s:{...s,start:0});
  return normalize({...sequence,cameras:sequence.cameras.filter(c=>c.id!==id),shots});
}
function withKeys(sequence,id,change){
  check(sequence.cameras.some(c=>c.id===id),'missing camera.');
  return normalize({...sequence,cameras:sequence.cameras.map(c=>c.id===id?{id,keys:change(c.keys)}:c)});
}
export const addKey=(sequence,id,key)=>{
  const time=snap(key.time,sequence.fps);
  return withKeys(sequence,id,keys=>[...keys.filter(k=>k.time!==time),{...key,time}]);
};
export const removeKey=(sequence,id,time)=>withKeys(sequence,id,keys=>{
  const left=keys.filter(k=>Math.abs(k.time-time)>.5/sequence.fps);
  check(left.length<keys.length,'no key at this time.');
  return left;
});
// Cut to a camera at a time, or change the camera of the shot that starts there.
export function setShot(sequence,time,camera){
  const start=sequence.shots.length?snap(time,sequence.fps):0;
  const shots=[...sequence.shots.filter(s=>s.start!==start),{camera,start}].sort((a,b)=>a.start-b.start);
  return normalize({...sequence,shots});
}
export function removeShot(sequence,index){
  check(index>0||sequence.shots.length===1,'the first shot cannot be removed while others follow.');
  return normalize({...sequence,shots:sequence.shots.filter((_,i)=>i!==index)});
}

// Drag edits: a key or a cut moves to the nearest frame inside the sequence.
export function moveKey(sequence,id,from,to){
  const time=Math.min(snap(Math.max(0,to),sequence.fps),Math.floor(sequence.duration*sequence.fps)/sequence.fps);
  return withKeys(sequence,id,keys=>{
    check(keys.some(k=>k.time===from),'no key at this time.');
    return keys.map(k=>k.time===from?{...k,time}:k);
  });
}
export function moveShot(sequence,index,to){
  check(index>0&&index<sequence.shots.length,'only a cut after the first shot can move.');
  const step=1/sequence.fps,low=sequence.shots[index-1].start+step;
  const high=(sequence.shots[index+1]?.start??sequence.duration)-step;
  check(low<=high+1e-9,'no room to move this cut.');
  const start=Math.min(high,Math.max(low,snap(to,sequence.fps)));
  return normalize({...sequence,shots:sequence.shots.map((s,i)=>i===index?{...s,start}:s)});
}

// Positions and targets along one camera's keys, for drawing its path.
export function cameraPath(sequence,id,steps=96){
  const keys=sequence.cameras.find(c=>c.id===id)?.keys;
  if(!keys) return [];
  const first=keys[0].time,span=keys.at(-1).time-first;
  return Array.from({length:span?steps+1:1},(_,i)=>samplePose(keys,first+span*i/steps,sequence.path));
}

// Position a camera looking along -direction so that a sphere just fits the view.
export function frame(center,radius,focal,aspect,direction){
  const vertical=focalToFov(focal)*Math.PI/360,half=Math.min(vertical,Math.atan(Math.tan(vertical)*aspect));
  const d=Math.max(radius,1e-4)/Math.sin(half),length=Math.hypot(...direction)||1;
  return {position:center.map((n,i)=>n+direction[i]/length*d),target:[...center]};
}

// Seconds into the audio file at a sequence time, or null when it is silent there.
export function audioTime(sequence,time){
  const audio=sequence.audio,at=audio?time-audio.offset:-1;
  return at>=0&&at<audio.duration?at:null;
}

// One camera sample per frame. Yields between chunks so it can be cancelled and stays responsive.
export async function bake(sequence,{fps=sequence.fps,signal,onProgress,chunk=120}={}){
  check(FPS.includes(fps),'frame rate must be 24, 30 or 60.');
  check(sequence.shots.length,'add a camera first.');
  const count=Math.round(sequence.duration*fps)+1,frames=[];
  const stop=()=>{if(signal?.aborted) throw Error('Camera bake cancelled.');};
  for(let i=0;i<count;i++){
    stop();
    frames.push(sample(sequence,i/fps));
    if((i+1)%chunk===0){
      onProgress?.((i+1)/count);
      await new Promise(resolve=>setTimeout(resolve));
      stop();
    }
  }
  return {format:'sculta-camera-bake',version:1,fps,sensorHeight:SENSOR_HEIGHT,fovAxis:'vertical',upAxis:'Y',units:'scene',audio:withoutAudioData(sequence).audio,frames};
}
