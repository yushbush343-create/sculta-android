// Preview-only diagnostics. Timing describes submitted frames, not GPU time.
import {TierGovernor} from './budget-core.mjs';

export class FrameDiagnostics {
  constructor(limit=120){
    if(!Number.isSafeInteger(limit)||limit<1||limit>1000)throw Error('Invalid frame history limit.');
    this.limit=limit;this.samples=[];
  }
  reset(){this.samples.length=0;}
  record(ms){
    if(!Number.isFinite(ms)||ms<=0||ms>=1000){this.reset();return false;}
    this.samples.push(ms);if(this.samples.length>this.limit)this.samples.shift();return true;
  }
  report(){
    const s=[...this.samples].sort((a,b)=>a-b);
    const q=p=>s.length?s[Math.ceil(s.length*p)-1]:null;
    return {samples:s.length,p50:q(.5),p95:q(.95),worst:s.at(-1)??null};
  }
}
const tiers=[{name:'full',scale:1},{name:'medium',scale:.8},{name:'low',scale:.64}];
export class PreviewGovernor {
  constructor({window=30,upAfter=3}={}){
    this.options={window,upAfter};this.rate=null;this.reset();
  }
  reset(){this.governor=null;this.rate=null;}
  get scale(){return this.governor?.current.scale??1;}
  record(ms,fps,enabled){
    if(!enabled||!Number.isFinite(ms)||ms<=0||ms>=1000||!Number.isFinite(fps)||fps<=0){this.reset();return this.scale;}
    if(this.rate!==fps){
      this.rate=fps;
      this.governor=new TierGovernor(tiers,{...this.options,start:'full',budgetMs:1000/fps*1.15,cost:t=>t.scale*t.scale});
    }
    this.governor.record(ms);return this.scale;
  }
}
export function readCapabilities(env=globalThis,gl=null){
  const nav=env.navigator??{},workers=typeof env.Worker==='function';
  const cores=Number.isInteger(nav.hardwareConcurrency)?Math.max(1,nav.hardwareConcurrency):1;
  const compressed=[];
  for(const name of ['WEBGL_compressed_texture_etc','WEBGL_compressed_texture_astc','WEBGL_compressed_texture_s3tc','WEBGL_compressed_texture_pvrtc']){
    try{if(gl?.getExtension?.(name))compressed.push(name);}catch{}
  }
  return {workers,hardwareConcurrency:cores,recommendedWorkers:workers?Math.min(4,Math.max(1,cores-1)):1,
    webGPUAvailable:typeof nav.gpu==='object'&&nav.gpu!==null,webGPUVerified:false,
    sharedMemory:env.crossOriginIsolated===true&&typeof env.SharedArrayBuffer==='function',
    webGL:!!gl,compressed,deviceMemoryGiB:Number.isFinite(nav.deviceMemory)?nav.deviceMemory:null};
}

// Explicit geometry/texture accounting; excludes implementation/driver overhead.
// Deduplicates shared attributes, interleaved buffers, and shared textures.
export function geometryResources(root, observe){
  const buffers=new Set(),textures=new Set();let geometryBytes=0,textureBytes=0,instances=0,meshes=0;
  const buffer=a=>{
    const v=a?.isInterleavedBufferAttribute?a.data?.array:a?.array;
    if(v?.buffer&&!buffers.has(v.buffer)){observe?.("geometry",v.buffer);buffers.add(v.buffer);geometryBytes+=v.buffer.byteLength;}
  };
  root?.traverse?.(o=>{
    if(!o.isMesh||o.userData?.componentOverlay)return;
    meshes++;if(o.isInstancedMesh){instances+=o.count;buffer(o.instanceMatrix);buffer(o.instanceColor);}
    const g=o.geometry;
    buffer(g?.index);
    for(const a of Object.values(g?.attributes??{}))buffer(a);
    for(const as of Object.values(g?.morphAttributes??{}))for(const a of as)buffer(a);
    for(const m of [o.material].flat())for(const t of Object.values(m??{})){
      if(!t?.isTexture||textures.has(t))continue;textures.add(t);observe?.("maps",t);
      if(t.mipmaps?.length&&t.mipmaps.every(m=>m.data?.byteLength))textureBytes+=t.mipmaps.reduce((n,m)=>n+m.data.byteLength,0);
      else if(t.image?.data?.byteLength)textureBytes+=t.image.data.byteLength*(t.generateMipmaps?4/3:1);
      else textureBytes+=(t.image?.width||0)*(t.image?.height||0)*4*(t.generateMipmaps?4/3:1);
    }
  });
  return {geometryBytes,textureBytes:Math.ceil(textureBytes),meshes,instances};
}

// Optional CPU wall-clock spans. Aborted or throttled frames never enter the mean.
export function frameProbe(now = () => performance.now()) {
  const totals = {};
  let current, start, frames = 0;
  return {
    begin() { current = {}; start = now(); },
    mark(stage) {
      if (!current) return;
      const end = now();
      current[stage] = (current[stage] || 0) + end - start;
      start = end;
    },
    end() {
      if (!current) return;
      for (const [key, value] of Object.entries(current)) totals[key] = (totals[key] || 0) + value;
      current = null;
      frames++;
    },
    report() {
      return { frames, meanMs: Object.fromEntries(Object.entries(totals).map(([k,v]) => [k,v/frames])) };
    },
  };
}
