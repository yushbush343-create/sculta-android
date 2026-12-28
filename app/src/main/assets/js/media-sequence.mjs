// Original integer-tick nondestructive media timeline. Paths/URLs and source bytes belong to host media store.
import {normalizeMask} from './media-mask.mjs';
export const TIMEBASE=720000;
const MAX_TICK=TIMEBASE*86400,MAX_CLIPS=2048,MAX_TRACKS=64;
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const id=x=>{check(typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(x),'Invalid media identity');return x};
const int=(v,min,max,l)=>{check(Number.isSafeInteger(v)&&v>=min&&v<=max,'Invalid '+l);return v};
const number=(v,min,max,l)=>{check(Number.isFinite(v)&&v>=min&&v<=max,'Invalid '+l);return v};
const tick=(v,l)=>int(v,0,MAX_TICK,l);
function rational(v={num:1,den:1},label='rate'){let num=int(v.num,1,100000,label),den=int(v.den,1,100000,label);const gcd=(a,b)=>b?gcd(b,a%b):a,g=gcd(num,den);return{num:num/g,den:den/g};}
const hash=v=>{check(typeof v==='string'&&/^[a-f0-9]{64}$/.test(v),'Invalid media hash');return v;};
const color=(v={})=>({brightness:number(v.brightness??0,-1,1,'brightness'),contrast:number(v.contrast??1,0,4,'contrast'),saturation:number(v.saturation??1,0,4,'saturation')});
const transform=(x={})=>({x:number(x.x??0,-4,4,'translation x'),y:number(x.y??0,-4,4,'translation y'),scale:number(x.scale??1,.01,16,'scale'),rotation:number(x.rotation??0,-360,360,'rotation')});
export function frameTick(frame,fps={num:30,den:1}){int(frame,0,MAX_TICK,'frame');const f=rational(fps,'fps');return Number((BigInt(frame)*BigInt(TIMEBASE)*BigInt(f.den)+BigInt(Math.floor(f.num/2)))/BigInt(f.num));}
export function tickAtSample(sample,rate=48000){int(sample,0,Number.MAX_SAFE_INTEGER,'sample');int(rate,8000,192000,'sample rate');return Number((BigInt(sample)*BigInt(TIMEBASE)+BigInt(Math.floor(rate/2)))/BigInt(rate));}
function scaleTick(v,rate){return Number(BigInt(v)*BigInt(rate.num)/BigInt(rate.den));}
export function sourceTick(c,t){const u=Math.max(0,Math.min(c.duration-1,t-c.start)),scaled=scaleTick(u,c.rate);return c.reverse?c.sourceIn+scaleTick(c.duration,c.rate)-1-scaled:c.sourceIn+scaled;}
function keyframes(list=[],duration){check(Array.isArray(list)&&list.length<=512,'Invalid media keyframes');let previous=-1;return list.map(k=>{const at=int(k.tick,0,duration,'key time');check(at>previous,'Keyframes must increase');previous=at;const o={tick:at};if(k.opacity!==undefined)o.opacity=number(k.opacity,0,1,'opacity');if(k.gain!==undefined)o.gain=number(k.gain,0,4,'gain');if(k.transform)o.transform=transform(k.transform);if(k.color)o.color=color(k.color);return o;});}
export function normalizeSequence(raw){
 check(raw?.version===1,'Invalid media sequence version');const fps=rational(raw.fps??{num:30,den:1},'fps');number(fps.num/fps.den,1,240,'fps');
 const width=int(raw.width??1280,1,4096,'width'),height=int(raw.height??720,1,4096,'height');check(width*height<=16777216,'Frame budget exceeded');
 check(Array.isArray(raw.assets)&&raw.assets.length<=1024&&Array.isArray(raw.tracks)&&raw.tracks.length<=MAX_TRACKS,'Sequence budget exceeded');
 const assets=[],lookup=new Map();for(const a of raw.assets){const k=id(a.id);check(!lookup.has(k)&&['video','audio','image','render'].includes(a.kind),'Duplicate or invalid media asset');const duration=int(a.duration,1,MAX_TICK,'asset duration'),asset={id:k,kind:a.kind,duration,hash:hash(a.hash),name:String(a.name??k).slice(0,120)};
 if(a.hasAudio!==undefined){check(typeof a.hasAudio==='boolean','Invalid media audio flag');asset.hasAudio=a.hasAudio;}
 if(a.width!==undefined)asset.width=int(a.width,1,16384,'source width');if(a.height!==undefined)asset.height=int(a.height,1,16384,'source height');
 if(a.proxy){check(a.proxy.duration===duration&&a.proxy.originalHash===asset.hash,'Proxy timing or identity mismatch');asset.proxy={hash:hash(a.proxy.hash),originalHash:asset.hash,duration};}
 assets.push(asset);lookup.set(k,asset);}
 const tracks=[],trackIds=new Set(),ids=new Set();let total=0,maskKeys=0;
 for(const t of raw.tracks){const k=id(t.id);check(!trackIds.has(k)&&['video','audio'].includes(t.kind)&&Array.isArray(t.clips),'Invalid media track');trackIds.add(k);const clips=[];
 for(const c of t.clips){check(++total<=MAX_CLIPS,'Clip budget exceeded');const ck=id(c.id),asset=lookup.get(c.assetId);check(!ids.has(ck)&&asset&&(t.kind==='audio'?asset.kind==='audio':asset.kind!=='audio'),'Invalid clip asset or duplicate ID');ids.add(ck);
 const start=tick(c.start,'clip start'),duration=int(c.duration,1,MAX_TICK,'clip duration'),sourceIn=tick(c.sourceIn??0,'source in'),rate=rational(c.rate,'rate');number(rate.num/rate.den,.125,8,'playback rate');check(start+duration<=MAX_TICK&&sourceIn+Number((BigInt(duration)*BigInt(rate.num)+BigInt(rate.den-1))/BigInt(rate.den))<=asset.duration,'Clip exceeds source or timeline');
 const tr=c.transition??{kind:'none',duration:0};check(['none','fade','wipe'].includes(tr.kind),'Unknown transition');const transition={kind:tr.kind,duration:int(tr.duration??0,0,duration,'transition duration')};
 const mask=c.mask&&t.kind==='video'?normalizeMask(c.mask):null;check((maskKeys+=mask?.keys.length??0)<=36000,'Too many mask keys in this sequence');
 clips.push({id:ck,assetId:asset.id,start,duration,sourceIn,rate,reverse:c.reverse===true,opacity:number(c.opacity??1,0,1,'opacity'),gain:number(c.gain??1,0,4,'gain'),pan:number(c.pan??0,-1,1,'pan'),fadeIn:int(c.fadeIn??0,0,duration,'fade in'),fadeOut:int(c.fadeOut??0,0,duration,'fade out'),transform:transform(c.transform),color:color(c.color),fit:(check(['fit','cover'].includes(c.fit??'fit'),'Invalid aspect fit'),c.fit??'fit'),transition,keyframes:keyframes(c.keyframes,duration),...(mask?{mask}:{})});
 }
 clips.sort((a,b)=>a.start-b.start||a.id.localeCompare(b.id));for(let i=1;i<clips.length;i++)check(clips[i].start>=clips[i-1].start+clips[i-1].duration,'Overlapping clips on one track; use separate video layers');
 tracks.push({id:k,kind:t.kind,name:String(t.name??k).slice(0,120),enabled:t.enabled!==false,mute:t.mute===true,solo:t.solo===true,gain:number(t.gain??1,0,4,'track gain'),pan:number(t.pan??0,-1,1,'track pan'),clips});}
 return{version:1,width,height,fps,assets,tracks};
}
export function evaluateClipChannels(c,local){
 const keys=c.keyframes??[],lerp=(a,b,t)=>a+(b-a)*t;
 const value=(path,fallback)=>{const get=k=>path.reduce((a,b)=>a?.[b],k);let a={tick:0,value:fallback},b=null;for(const k of keys){const v=get(k);if(v===undefined)continue;if(k.tick<=local)a={tick:k.tick,value:v};else{b={tick:k.tick,value:v};break;}}return b?lerp(a.value,b.value,Math.max(0,Math.min(1,(local-a.tick)/(b.tick-a.tick)))):a.value;};
 return {opacity:value(['opacity'],c.opacity),gain:value(['gain'],c.gain),transform:Object.fromEntries(Object.keys(c.transform).map(k=>[k,value(['transform',k],c.transform[k])])),color:Object.fromEntries(Object.keys(c.color).map(k=>[k,value(['color',k],c.color[k])]))};
}
function sliceKeys(c,start,end){
 const a=start-c.start,b=end-c.start,duration=end-start,initial=evaluateClipChannels(c,Math.max(0,a)),last=evaluateClipChannels(c,Math.max(0,Math.min(c.duration,b)));
 const shifted=c.keyframes.filter(k=>k.tick>a&&k.tick<b).map(k=>({...k,tick:k.tick-a}));
 if(c.keyframes.length){
   if(a<0)shifted.unshift({tick:-a,...evaluateClipChannels(c,0)});
   if(b>c.duration&&c.duration-a>0&&c.duration-a<duration)shifted.push({tick:c.duration-a,...evaluateClipChannels(c,c.duration)});
   shifted.push({tick:duration,...last});
 }
 return{...initial,keyframes:shifted};
}
function subclip(c,start,end){const a=start-c.start,b=end-c.start;check(a>=0&&b<=c.duration&&b>a,'Invalid split/trim');return extend(c,start,end);}
function extend(c,start,end){
 const oldEnd=c.start+c.duration,sourceIn=c.sourceIn+scaleTick(c.reverse?oldEnd-end:start-c.start,c.rate);
 return {...c,start,duration:end-start,sourceIn,...sliceKeys(c,start,end),fadeIn:Math.min(c.fadeIn,end-start),fadeOut:Math.min(c.fadeOut,end-start),transition:{...c.transition,duration:Math.min(c.transition.duration,end-start)}};
}
export function editSequence(input,operation,args={}){
 const d=normalizeSequence(input),t=d.tracks.find(x=>x.id===args.trackId);check(t,'Track missing');const i=t.clips.findIndex(x=>x.id===args.clipId),c=t.clips[i];check(c,'Clip missing');const end=c.start+c.duration,delta=args.delta??0;int(delta,-MAX_TICK,MAX_TICK,'edit delta');
 if(operation==='split'){const at=tick(args.tick,'split');t.clips.splice(i,1,subclip(c,c.start,at),{...subclip(c,at,end),id:id(args.newId)});}
 else if(operation==='trim'){const start=args.start??c.start,stop=args.end??end;t.clips[i]=extend(c,start,stop);}
 else if(operation==='ripple'){t.clips[i]=extend(c,c.start,end+delta);for(let j=i+1;j<t.clips.length;j++)t.clips[j].start+=delta;}
 else if(operation==='roll'){const next=t.clips[i+1];check(next&&next.start===end,'Roll requires adjacent next clip');t.clips[i]=extend(c,c.start,end+delta);t.clips[i+1]=extend(next,next.start+delta,next.start+next.duration);}
 else if(operation==='slip'){c.sourceIn+=delta;}
 else if(operation==='slide'){const prev=t.clips[i-1],next=t.clips[i+1];check(prev&&next&&prev.start+prev.duration===c.start&&next.start===end,'Slide requires adjacent neighbor clips');t.clips[i-1]=extend(prev,prev.start,c.start+delta);c.start+=delta;t.clips[i+1]=extend(next,end+delta,next.start+next.duration);}
 else if(operation==='move')c.start+=delta;
 else if(operation==='delete')t.clips.splice(i,1);
 else throw Error('Unsupported edit operation');
 return normalizeSequence(d);
}
export function sequenceDuration(input){return Math.max(0,...input.tracks.flatMap(t=>t.clips.map(c=>c.start+c.duration)));}
export function serializeSequence(d){return JSON.stringify(normalizeSequence(d));}
export function parseSequence(text){check(typeof text==='string'&&text.length<=4*1024*1024,'Invalid sequence JSON');return normalizeSequence(JSON.parse(text));}
export function verifyProxy(asset,{originalHash,duration,hash:proxyHash}){check(asset.hash===originalHash&&duration===asset.duration,'Proxy timing or identity mismatch');return{...asset,proxy:{hash:hash(proxyHash),originalHash,duration}};}
