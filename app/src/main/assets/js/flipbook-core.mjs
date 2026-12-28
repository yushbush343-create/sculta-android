// Frame-by-frame drawing. A drawing is a list of strokes in 3D: x to the right, y up, z toward you, with the page 1 tall and centred on 0.
// A point may have a 4th number: how much of the width is drawn there, from pen pressure or thin ends.
// Nothing here changes its input, so undo can keep old states.
import {Color,ShapeUtils,Vector2,Vector3} from '../vendor/three/build/three.core.js';
import {check,within} from './make-core.mjs';
import {tube} from './sketch-core.mjs';
import {getAudioPreset,renderAudioPreset} from './vfx-audio-library.mjs';

// `total` counts the points of different strokes: a stroke that many frames share is stored once.
export const FLIP_LIMITS={frames:6000,strokes:400,points:600,total:150000,uses:600000,hold:60,layers:12,tracks:12,sceneTriangles:200000,sceneDrawings:300};
export const PAGES={wide:16/9,square:1,tall:9/16};
/** The layers of a new flipbook, from the back to the front. */
export const LAYERS=[{id:'back',name:'Back'},{id:'middle',name:'Middle'},{id:'front',name:'Front'}];
export const KINDS=['dialogue','effects','ambience'];
/** `bytes` is all sound files together, as they were picked; `total` is their seconds together, because playing them needs memory. */
export const SOUND={rate:48000,seconds:600,total:900,bytes:9*1024*1024};
const HEX=/^#[0-9a-f]{6}$/i,round=x=>Math.round(x*1e4)/1e4;

const clean=new WeakSet(); // strokes and tracks that passed the checks; they never change, so they pass again and stay shared
function stroke(s,layers) {
  if(clean.has(s)) { check(layers.some(l=>l.id===s.layer),'Choose a layer: '+layers.map(l=>l.id).join(', ')+'.'); return s; }
  check(s&&typeof s==='object'&&Array.isArray(s.points)&&s.points.length,'Every stroke needs points.');
  check(s.points.length<=FLIP_LIMITS.points,`Use up to ${FLIP_LIMITS.points} points in a stroke.`);
  const color=s.color??'#222222'; check(HEX.test(color),'Color looks like #ff8800.');
  const layer=s.layer??(layers.find(l=>l.id==='middle')??layers[0]).id; check(layers.some(l=>l.id===layer),'Choose a layer: '+layers.map(l=>l.id).join(', ')+'.');
  const pressed=s.points.some(p=>p?.length===4),points=s.points.map(p=>{
    check(Array.isArray(p)&&p.length>=2&&p.length<=4&&p.every(n=>Number.isFinite(n)&&Math.abs(n)<=20),'Every point needs x, y and maybe z, from -20 to 20.');
    return [round(p[0]),round(p[1]),round(p[2]??0),...(pressed?[round(within(p[3]??1,.05,1,'Pressure'))]:[])];
  });
  const made={points,color:color.toLowerCase(),width:within(s.width??.012,.001,.5,'Width'),layer,...(s.fill===true?{fill:true}:{})}; clean.add(made); return made;
}
export function frameOf(f,layers=LAYERS) {
  check(f&&typeof f==='object'&&Array.isArray(f.strokes),'Every frame needs a list of strokes.');
  check(f.strokes.length<=FLIP_LIMITS.strokes,`Use up to ${FLIP_LIMITS.strokes} strokes in a frame.`);
  if(f.sound) getAudioPreset(f.sound);
  const strokes=f.strokes.map(s=>stroke(s,layers));
  return {hold:Math.round(within(f.hold??1,1,FLIP_LIMITS.hold,'Hold')),strokes:strokes.every((s,i)=>s===f.strokes[i])?f.strokes:strokes,...(f.sound?{sound:f.sound}:{})};
}
export const newFlipbook=()=>({version:2,fps:12,page:'wide',paper:'#ffffff',layers:LAYERS,frames:[{hold:1,strokes:[]}],tracks:[],cue:1});
export const isEmpty=book=>!book.tracks.length&&book.frames.every(f=>!f.strokes.length&&!f.sound);
const base64=text=>typeof text==='string'&&text.length>0&&text.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(text);
/** A sound of your own: the picked file as it was, in base64, playing from second `from` to `to` of itself, `start` seconds into the film. */
export function trackOf(t) {
  if(clean.has(t)) return t;
  check(t&&typeof t==='object'&&/^[\w-]{1,40}$/.test(t.id)&&typeof t.name==='string'&&KINDS.includes(t.kind)&&base64(t.data)&&t.data.length<=Math.ceil(SOUND.bytes/3)*4,'A sound in this flipbook is broken or too long.');
  const seconds=within(t.seconds,.001,SOUND.seconds,'Sound length'),from=within(t.from??0,0,seconds,'Trim start'),to=within(t.to??seconds,0,seconds,'Trim end'); check(to>from,'The trim must end after it starts.');
  const made={id:t.id,name:t.name.slice(0,80),kind:t.kind,start:within(t.start??0,0,36000,'Start'),from,to,gain:within(t.gain??1,0,2,'Level'),...(t.mute===true?{mute:true}:{}),seconds,data:t.data}; clean.add(made); return made;
}
// Version 1 kept one sound as bare 16-bit mono samples at 16 kHz. A WAV header makes it a file like any other.
function oldMusic(m) {
  check(typeof m==='object'&&typeof m.name==='string'&&base64(m.data),'The sound in this flipbook is broken or too long.');
  const pcm=atob(m.data),size=pcm.length&~1,head=new DataView(new ArrayBuffer(44)); check(size,'The sound in this flipbook is broken or too long.');
  [...'RIFF    WAVEfmt '].forEach((c,i)=>head.setUint8(i,c.charCodeAt())); [...'data'].forEach((c,i)=>head.setUint8(36+i,c.charCodeAt()));
  for(const [at,x,wide] of [[4,36+size,1],[16,16,1],[20,1],[22,1],[24,16000,1],[28,32000,1],[32,2],[34,16],[40,size,1]]) wide?head.setUint32(at,x,true):head.setUint16(at,x,true);
  return {id:'music',name:m.name,kind:'ambience',seconds:size/32000,data:btoa(String.fromCharCode(...new Uint8Array(head.buffer))+pcm.slice(0,size))};
}
function layersOf(list) {
  check(Array.isArray(list)&&list.length>=1&&list.length<=FLIP_LIMITS.layers,`Use 1 to ${FLIP_LIMITS.layers} layers.`);
  const layers=list.map(l=>{ check(/^[\w-]{1,40}$/.test(l?.id)&&typeof l.name==='string'&&l.name.trim()&&l.name.length<=40,'A layer needs a name of up to 40 letters.'); return {id:l.id,name:l.name.trim(),...(l.hidden===true?{hidden:true}:{})}; });
  check(new Set(layers.map(l=>l.id)).size===layers.length,'Two layers share an id.'); return layers;
}
export function normalizeFlipbook(input) {
  check(input&&typeof input==='object'&&[1,2].includes(input.version),'This flipbook is from another version.');
  const old=input.version===1;
  check(Object.hasOwn(PAGES,input.page),'Choose a page: '+Object.keys(PAGES).join(', ')+'.'); check(HEX.test(input.paper),'Color looks like #ff8800.');
  check(Array.isArray(input.frames)&&input.frames.length>=1&&input.frames.length<=FLIP_LIMITS.frames,`Use 1 to ${FLIP_LIMITS.frames} frames.`);
  const layers=old?LAYERS:layersOf(input.layers);let frames=input.frames;
  if(!old&&input.strokes!==undefined) { // packed: frames hold numbers into one list of strokes
    check(Array.isArray(input.strokes)&&input.strokes.length<=FLIP_LIMITS.total,'This flipbook is full. Use fewer or shorter strokes.');
    const list=input.strokes.map(s=>stroke(s,layers)),same=new Map();
    frames=frames.map(f=>{
      check(Array.isArray(f?.strokes)&&f.strokes.length<=FLIP_LIMITS.strokes&&f.strokes.every(i=>Number.isInteger(i)&&i>=0&&i<list.length),'A frame points to a stroke that is missing.');
      const key=f.strokes.join(); if(!same.has(key)) same.set(key,f.strokes.map(i=>list[i])); return {...f,strokes:same.get(key)};
    });
  }
  const tracks=(old?(input.music?[oldMusic(input.music)]:[]):input.tracks??[]); check(Array.isArray(tracks),'A sound in this flipbook is broken or too long.');
  return limit({version:2,fps:Math.round(within(input.fps,1,30,'Frames per second')),page:input.page,paper:input.paper.toLowerCase(),layers,frames:frames.map(f=>frameOf(f,layers)),tracks:tracks.map(trackOf),cue:within(input.cue??1,0,2,'Level')});
}
/** The form that is saved: every stroke once, however many frames show it. */
export function packFlipbook(book) {
  const strokes=[],at=new Map();
  return {...book,strokes,frames:book.frames.map(f=>({...f,strokes:f.strokes.map(s=>{ if(!at.has(s)) at.set(s,strokes.push(s)-1); return at.get(s); })}))};
}
export function limit(book) {
  check(book.frames.length>=1&&book.frames.length<=FLIP_LIMITS.frames,`Use 1 to ${FLIP_LIMITS.frames} frames.`);
  let n=0,uses=0;const seen=new Set(); for(const f of book.frames) { check(f.strokes.length<=FLIP_LIMITS.strokes,`Use up to ${FLIP_LIMITS.strokes} strokes in a frame.`); uses+=f.strokes.length; for(const s of f.strokes) if(!seen.has(s)) { seen.add(s); n+=s.points.length; } }
  check(n<=FLIP_LIMITS.total&&uses<=FLIP_LIMITS.uses,'This flipbook is full. Use fewer or shorter strokes.');
  check(book.tracks.length<=FLIP_LIMITS.tracks,`Use up to ${FLIP_LIMITS.tracks} sounds.`); check(new Set(book.tracks.map(t=>t.id)).size===book.tracks.length,'Two sounds share an id.');
  check(book.tracks.reduce((n,t)=>n+t.data.length*.75,0)<=SOUND.bytes+3*FLIP_LIMITS.tracks,'The sounds are too big together. Use up to 9 MB; MP3 and M4A are small.');
  check(book.tracks.reduce((n,t)=>n+t.seconds,0)<=SOUND.total,'The sounds are too long together. Use up to 15 minutes.');
  return book;
}
/** Adds a layer in front (no id), or changes one: name, place from 1 at the back, hidden, or remove with everything drawn on it. */
export function editLayer(book,id,{name,place,hidden,remove}={}) {
  let layers=[...book.layers],frames=book.frames;
  if(id===undefined) { let n=layers.length+1; while(layers.some(l=>l.id==='layer-'+n)) n++; id='layer-'+n; layers.push({id,name:name??'Layer '+n}); }
  const from=layers.findIndex(l=>l.id===id); check(from>=0,'Choose a layer: '+layers.map(l=>l.id).join(', ')+'.');
  const [layer]=layers.splice(from,1);
  if(remove) { const left=new Map(),keep=list=>{ if(!left.has(list)) left.set(list,list.some(s=>s.layer===id)?list.filter(s=>s.layer!==id):list); return left.get(list); }; frames=frames.map(f=>({...f,strokes:keep(f.strokes)})); }
  else layers.splice(place===undefined?from:Math.round(within(place,1,layers.length+1,'Place'))-1,0,{...layer,name:name??layer.name,hidden:hidden??layer.hidden});
  return limit({...book,layers:layersOf(layers),frames});
}
/** Changes one sound: name, kind, start, from, to, gain, mute, or remove. */
export function editTrack(book,id,{remove,...change}) {
  check(book.tracks.some(t=>t.id===id),book.tracks.length?'Choose a sound: '+book.tracks.map(t=>t.id).join(', ')+'.':'There is no sound of yours yet.');
  return limit({...book,tracks:remove?book.tracks.filter(t=>t.id!==id):book.tracks.map(t=>t.id===id?trackOf({...t,...change}):t)});
}
/** Which drawing shows on each tick, with held drawings repeated. */
export const timeline=book=>book.frames.flatMap((f,i)=>Array(f.hold).fill(i));
/** Ticks before frame `end`, or in the whole film. */
export const ticksTo=(book,end=book.frames.length)=>{ let n=0; for(let i=0;i<end;i++) n+=book.frames[i].hold; return n; };

/** Rubs out everything within `radius` of `at`. `flat` turns a point into screen [x,y]. Fills go as a whole. */
export function erase(strokes,at,radius,flat=p=>p) {
  let changed=false;
  const next=strokes.flatMap(s=>{
    const reach=radius+s.width/2,points=[];
    // Long straight pieces need points in between, or the rubber would miss them.
    s.points.forEach((p,i)=>{ const q=s.points[i-1]; if(q) { const n=Math.min(200,Math.ceil(Math.hypot(...p.map((x,k)=>x-q[k]))/Math.max(radius/2,.004))); for(let j=1;j<n;j++) points.push(q.map((x,k)=>x+(p[k]-x)*j/n)); } points.push(p); });
    const keep=points.map(p=>{ const f=flat(p); return Math.hypot(f[0]-at[0],f[1]-at[1])>reach; });
    if(keep.every(Boolean)) return [s];
    changed=true; if(s.fill) return [];
    const parts=[[]]; points.forEach((p,i)=>{ if(keep[i]) parts.at(-1).push(p.map(round)); else if(parts.at(-1).length) parts.push([]); });
    return parts.filter(p=>p.length>1).flatMap(p=>{ const thin=straight(p); return thin.length<=FLIP_LIMITS.points?[{...s,points:thin}]:[{...s,points:thin.slice(0,FLIP_LIMITS.points)},{...s,points:thin.slice(FLIP_LIMITS.points-1,2*FLIP_LIMITS.points-1)}]; });
  });
  return changed?next:strokes;
}
/** Drops points that a straight line already covers (Ramer-Douglas-Peucker). */
export function straight(points,slack=.0015) {
  if(points.length<3) return points;
  if(points[0].length===4) points=points.map(p=>[...p.slice(0,3),p[3]*.03]); // a change in pressure matters less than one in place
  return thin(points,slack).map(p=>p.length===4?[p[0],p[1],p[2],round(p[3]/.03)]:p);
}
function thin(points,slack) {
  if(points.length<3) return points;
  const a=points[0],b=points.at(-1),d=b.map((x,k)=>x-a[k]),l=Math.hypot(...d);let far=0,at=0;
  points.forEach((p,i)=>{ const v=p.map((x,k)=>x-a[k]),t=l?Math.min(1,Math.max(0,v.reduce((n,x,k)=>n+x*d[k],0)/l/l)):0,off=Math.hypot(...v.map((x,k)=>x-t*d[k])); if(off>far) { far=off; at=i; } });
  return far<=slack?[a,b]:[...thin(points.slice(0,at+1),slack).slice(0,-1),...thin(points.slice(at),slack)];
}
/** A line that starts and ends thin, like ink. */
export function taper(points) {
  const n=Math.min(FLIP_LIMITS.points,Math.max(16,points.length));
  return points.length<2?points:even(points,n).map((p,i)=>[p[0],p[1],p[2],round((p[3]??1)*Math.max(.1,Math.min(1,4*Math.min(i,n-1-i)/(n-1))))]);
}

function even(points,n) { // n points at equal distances
  const at=[0]; for(let i=1;i<points.length;i++) at.push(at[i-1]+Math.hypot(...points[i].map((x,k)=>x-points[i-1][k])));
  let i=1; return Array.from({length:n},(_,j)=>{
    const d=at.at(-1)*j/(n-1); while(i<at.length-1&&at[i]<d) i++;
    if(points.length<2||!at.at(-1)) return points[0];
    const t=(d-at[i-1])/((at[i]-at[i-1])||1); return points[i-1].map((x,k)=>x+(points[i][k]-x)*Math.min(1,t));
  });
}
/** Draws `count` frames between two others. Strokes pair up in the order they were drawn. */
export function between(a,b,count) {
  count=Math.round(within(count,1,24,'In-betweens'));
  const mix=(x,y,t)=>x+(y-x)*t,hue=(x,y,t)=>'#'+[1,3,5].map(i=>Math.round(mix(parseInt(x.slice(i,i+2),16),parseInt(y.slice(i,i+2),16),t)).toString(16).padStart(2,'0')).join('');
  const pairs=Array.from({length:Math.max(a.strokes.length,b.strokes.length)},(_,i)=>[a.strokes[i],b.strokes[i]]).map(([s,e])=>{
    if(!s||!e) return [s,e];
    const n=Math.max(2,Math.min(80,2*Math.max(s.points.length,e.points.length))); const both=s.points[0].length===4||e.points[0].length===4,full=p=>both&&p[0].length<4?p.map(q=>[...q,1]):p; return [s,e,even(full(s.points),n),even(full(e.points),n)];
  });
  return Array.from({length:count},(_,k)=>{
    const t=(k+1)/(count+1);
    return {hold:1,strokes:pairs.flatMap(([s,e,p,q])=>p?[{...(t<.5?s:e),color:hue(s.color,e.color,t),width:mix(s.width,e.width,t),points:p.map((v,i)=>v.map((x,j)=>round(mix(x,q[i][j],t))))}]:(t<.5?s:e)?[t<.5?s:e]:[])};
  });
}

/** The page seen from a turn and a tilt in degrees. Point to [x,y,depth], and back at a chosen depth. */
export function camera(turn=0,tilt=0) {
  const a=turn*Math.PI/180,b=tilt*Math.PI/180,right=[Math.cos(a),0,-Math.sin(a)],toward=[Math.sin(a)*Math.cos(b),Math.sin(b),Math.cos(a)*Math.cos(b)];
  const up=[toward[1]*right[2]-toward[2]*right[1],toward[2]*right[0]-toward[0]*right[2],toward[0]*right[1]-toward[1]*right[0]],dot=(p,q)=>p[0]*q[0]+p[1]*q[1]+p[2]*q[2];
  return {see:p=>[dot(p,right),dot(p,up),dot(p,toward)],place:(x,y,depth=0)=>[0,1,2].map(k=>right[k]*x+up[k]*y+toward[k]*depth)};
}
const sharp=(a,b,c)=>{ const u=[b[0]-a[0],b[1]-a[1]],v=[c[0]-b[0],c[1]-b[1]]; return u[0]*v[0]+u[1]*v[1]<.5*Math.hypot(...u)*Math.hypot(...v); }; // a turn of 60 degrees or more is a corner
/** Draws strokes on a 2D canvas context that is `height` pixels tall. */
export function paintStrokes(ctx,strokes,{width,height,view=camera(),tint,alpha=1,layers=LAYERS}) {
  ctx.save(); ctx.globalAlpha=alpha; ctx.lineCap=ctx.lineJoin='round';
  const order=new Map(layers.map((l,i)=>[l.id,l.hidden?-1:i])),list=strokes.filter(s=>order.get(s.layer)>=0).map((s,i)=>{ const p=s.points.map(view.see); return {s,i,p,depth:p.reduce((n,q)=>n+q[2],0)/p.length}; });
  list.sort((a,b)=>order.get(a.s.layer)-order.get(b.s.layer)||(Math.abs(a.depth-b.depth)>1e-3?a.depth-b.depth:0)||a.i-b.i);
  for(const {s,p} of list) {
    const at=p.map(q=>[width/2+q[0]*height,height/2-q[1]*height]);
    ctx.fillStyle=ctx.strokeStyle=tint??s.color; ctx.beginPath(); ctx.moveTo(...at[0]);
    if(s.fill) { for(const q of at) ctx.lineTo(...q); ctx.closePath(); ctx.fill(); continue; }
    if(s.points[0].length===4&&alpha===1&&at.length>1) { at.slice(1).forEach((q,i)=>{
      const a=s.width*height*s.points[i][3],b=s.width*height*s.points[i+1][3],n=Math.min(40,Math.ceil(Math.abs(a-b))+1),on=t=>at[i].map((x,k)=>x+(q[k]-x)*t);
      for(let j=0;j<n;j++) { ctx.lineWidth=Math.max(.5,a+(b-a)*(j+.5)/n); ctx.beginPath(); ctx.moveTo(...on(j/n)); ctx.lineTo(...on((j+1)/n)); ctx.stroke(); }
    }); continue; }
    ctx.lineWidth=Math.max(.5,s.width*height*(s.points[0][3]===undefined?1:s.points.reduce((n,q)=>n+q[3],0)/s.points.length));
    if(at.length===1) ctx.lineTo(at[0][0]+.01,at[0][1]);
    for(let i=1;i<at.length-1;i++) if(sharp(at[i-1],at[i],at[i+1])) { ctx.lineTo(...at[i]); ctx.lineTo((at[i][0]+at[i+1][0])/2,(at[i][1]+at[i+1][1])/2); } else ctx.quadraticCurveTo(...at[i],(at[i][0]+at[i+1][0])/2,(at[i][1]+at[i+1][1])/2);
    if(at.length>1) ctx.lineTo(...at.at(-1));
    ctx.stroke();
  }
  ctx.restore();
}

/** One drawing as a mesh with vertex colours: tubes for lines, flat two-sided sheets for fills. */
export function drawingMesh(strokes,size=1,layers=LAYERS) {
  const out={positions:[],normals:[],colors:[],indices:[]},lift=Object.fromEntries(layers.map((l,i)=>[l.id,(i-1)*.012]));
  const put=(part,s)=>{
    const base=out.positions.length/3,c=new Color(s.color);
    for(let i=0;i<part.positions.length;i+=3) { out.positions.push(part.positions[i]*size,part.positions[i+1]*size,(part.positions[i+2]+lift[s.layer])*size); out.colors.push(c.r,c.g,c.b); }
    for(const x of part.normals) out.normals.push(x); for(const i of part.indices) out.indices.push(i+base);
  };
  strokes.filter(s=>!layers.find(l=>l.id===s.layer).hidden).forEach((s,order)=>{
    const kept=s.points.filter((p,i,all)=>!i||Math.hypot(...[0,1,2].map(k=>p[k]-all[i-1][k]))>5e-4),points=kept.map(p=>new Vector3(p[0],p[1],p[2])),radii=kept.map(p=>s.width/2*(p[3]??1));
    if(!s.fill) {
      if(points.length===1) { points.push(points[0].clone().add(new Vector3(s.width*.5,0,0))); radii.push(radii[0]); }
      return put(tube(points,radii,false,6),s);
    }
    const normal=new Vector3(); points.forEach((p,i)=>{ const q=points[(i+1)%points.length]; normal.x+=(p.y-q.y)*(p.z+q.z); normal.y+=(p.z-q.z)*(p.x+q.x); normal.z+=(p.x-q.x)*(p.y+q.y); });
    if(points.length<3||normal.length()<1e-7) return;
    normal.normalize(); if(normal.z<0) normal.negate();
    const u=new Vector3(Math.abs(normal.x)<.9?1:0,Math.abs(normal.x)<.9?0:1,0).cross(normal).normalize(),v=normal.clone().cross(u),part={positions:[],normals:[],indices:[]};
    // Later fills sit a hair in front, or they would flicker where they overlap.
    for(const side of [1,-1]) for(const p of points) { part.positions.push(...p.clone().addScaledVector(normal,order*2e-4).toArray()); part.normals.push(...normal.clone().multiplyScalar(side).toArray()); }
    for(const t of ShapeUtils.triangulateShape(points.map(p=>new Vector2(p.dot(u),p.dot(v))),[])) {
      const [a,b,c]=t.map(i=>points[i]),front=b.clone().sub(a).cross(c.clone().sub(a)).dot(normal)>0?t:[t[0],t[2],t[1]],n=points.length;
      part.indices.push(...front,front[0]+n,front[2]+n,front[1]+n);
    }
    put(part,s);
  });
  return out;
}

/** Keys that show a part from tick `from` to `to` out of `total`, and hide it the rest of the time. */
export function showKeys(spans,total,fps,position) {
  const keys=new Map(),put=(tick,on)=>keys.set(tick,{time:tick/fps,transform:{position,quaternion:[0,0,0,1],scale:Array(3).fill(on?1:1e-5)}});
  put(0,false); for(const [from,to] of spans) { put(from,true); put(to,to===total); }
  if(!keys.has(total)) put(total,false);
  return [...keys.values()].sort((a,b)=>a.time-b.time);
}

const heard=new Map();
/**
 * Every sound of the film in stereo, made block by block so a long film never sits in memory as a whole. Null when nothing sounds.
 * `pcmOf(track)` gives {rate, channels}: one or two Float32Array or Int16Array.
 */
export function mixer(book,pcmOf,rate=SOUND.rate) {
  const length=Math.round(ticksTo(book)/book.fps*rate),clips=[];let tick=0;
  for(const f of book.frames) {
    if(f.sound&&book.cue) {
      const key=f.sound+rate; if(!heard.has(key)) heard.set(key,renderAudioPreset(getAudioPreset(f.sound),{sampleRate:rate}));
      const samples=heard.get(key); clips.push({l:samples,r:samples,at:Math.round(tick/book.fps*rate),count:samples.length,skip:0,step:1,gain:book.cue});
    }
    tick+=f.hold;
  }
  for(const t of book.tracks) if(!t.mute&&t.gain) {
    const pcm=pcmOf(t),l=pcm.channels[0],step=pcm.rate/rate; clips.push({l,r:pcm.channels[1]??l,at:Math.round(t.start*rate),count:Math.round((t.to-t.from)*rate),skip:t.from*pcm.rate,step,gain:t.gain*(l instanceof Int16Array?1/32768:1)});
  }
  if(!clips.length) return null;
  return {rate,length,block(first,n) {
    const left=new Float32Array(n),right=new Float32Array(n);
    for(const c of clips) for(let i=Math.max(0,c.at-first),end=Math.min(n,c.at+c.count-first);i<end;i++) {
      const t=c.skip+(first+i-c.at)*c.step,k=Math.floor(t),w=t-k; if(k>=c.l.length) break;
      left[i]+=c.gain*(w?c.l[k]*(1-w)+(c.l[k+1]??0)*w:c.l[k]); right[i]+=c.gain*(w?c.r[k]*(1-w)+(c.r[k+1]??0)*w:c.r[k]);
    }
    for(let i=0;i<n;i++) { left[i]=Math.max(-1,Math.min(1,left[i])); right[i]=Math.max(-1,Math.min(1,right[i])); }
    return {left,right};
  }};
}
/** The loudest sample, from 0 to 1, in each of `bins` equal parts between two seconds of a sound. */
export function loudness({rate,channels:[data]},from,to,bins) {
  const scale=data instanceof Int16Array?1/32768:1;
  return Array.from({length:bins},(_,b)=>{ const at=k=>Math.floor((from+(to-from)*k/bins)*rate);let top=0; for(let i=Math.max(0,at(b)),end=Math.min(data.length,at(b+1));i<end;i++) top=Math.max(top,Math.abs(data[i])); return top*scale; });
}
