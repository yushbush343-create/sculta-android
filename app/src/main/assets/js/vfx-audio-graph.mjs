// Original offline DSP inspired by standard Web Audio concepts (W3C REC 2021).
export const AUDIO_GRAPH_LIMITS=Object.freeze({nodes:64,edges:128,duration:10,minRate:8000,maxRate:48000,harmonics:64});
const TAU=2*Math.PI,TABLE=2048;
export const AUDIO_NODE_TYPES=Object.freeze(['oscillator','noise','gain','mix','envelope','filter','fm','wavetable','lfo']);
const WAVES=['sine','triangle','saw','square'];
const validId=id=>typeof id==='string'&&/^[A-Za-z0-9_.-]{1,48}$/.test(id);
const number=(v,d,min,max)=>{const x=v??d;if(!Number.isFinite(x)||x<min||x>max)throw new RangeError('Invalid audio parameter.');return x;};
const choice=(v,d,options)=>{const x=v??d;if(!options.includes(x))throw new RangeError('Invalid audio option.');return x;};
function params(type,p){
  if(p==null)p={};if(typeof p!=='object'||Array.isArray(p))throw new TypeError('Invalid audio params.');
  const f=(k,d,l,h)=>number(p[k],d,l,h);
  switch(type){
    case 'oscillator':return {wave:choice(p.wave,'sine',WAVES),frequency:f('frequency',440,0,24000),phase:f('phase',0,0,1)};
    case 'noise':return {};
    case 'lfo':return {wave:choice(p.wave,'sine',WAVES),frequency:f('frequency',2,.01,30),phase:f('phase',0,0,1),depth:f('depth',1,0,1),offset:f('offset',0,-1,1)};
    case 'gain':return {gain:f('gain',1,0,8)};
    case 'mix':return {};
    case 'envelope':return {attack:f('attack',.01,0,10),decay:f('decay',.08,0,10),sustain:f('sustain',.7,0,1),release:f('release',.1,0,10)};
    case 'filter':return {mode:choice(p.mode,'lowpass',['lowpass','highpass']),frequency:f('frequency',1000,1,24000)};
    case 'fm':return {frequency:f('frequency',440,0,24000),depth:f('depth',100,0,24000),phase:f('phase',0,0,1)};
    case 'wavetable':{const harmonics=p.harmonics??[1];if(!Array.isArray(harmonics)||!harmonics.length||harmonics.length>AUDIO_GRAPH_LIMITS.harmonics)throw new RangeError('Invalid wavetable harmonics.');return {frequency:f('frequency',440,0,24000),phase:f('phase',0,0,1),harmonics:harmonics.map(x=>number(x,0,-1,1))};}
  }
}
export const audioPorts=type=>type==='fm'?['modulation']:type==='gain'?['signal','modulation']:['envelope','filter','mix'].includes(type)?['signal']:[];
export function normalizeAudioGraph(input){
  if(!input||input.version!==1||!Array.isArray(input.nodes)||!input.nodes.length||input.nodes.length>AUDIO_GRAPH_LIMITS.nodes||!Array.isArray(input.edges)||input.edges.length>AUDIO_GRAPH_LIMITS.edges)throw new RangeError('Invalid audio graph.');
  const byId=new Map();
  const nodes=input.nodes.map(n=>{if(!n||!validId(n.id)||byId.has(n.id)||!AUDIO_NODE_TYPES.includes(n.type))throw new RangeError('Invalid audio node.');const node={id:n.id,type:n.type,params:params(n.type,n.params)};byId.set(n.id,node);return node;});
  if(!byId.has(input.output))throw new RangeError('Invalid audio output.');
  const seen=new Set(),incoming=new Map(nodes.map(n=>[n.id,[]]));
  const edges=input.edges.map(e=>{if(!e||!byId.has(e.from)||!byId.has(e.to))throw new RangeError('Missing audio edge node.');const dst=byId.get(e.to),input=e.input??(dst.type==='fm'?'modulation':'signal'),key=JSON.stringify([e.from,e.to,input]);if(!audioPorts(dst.type).includes(input)||seen.has(key))throw new RangeError('Invalid or duplicate audio edge.');const list=incoming.get(e.to);if(dst.type!=='mix'&&list.some(e=>e.input===input))throw new RangeError('Only a mixer can take multiple signals.');const edge={from:e.from,to:e.to,input};seen.add(key);list.push(edge);return edge;});
  const visiting=new Set(),done=new Set();
  function visit(id){if(visiting.has(id))throw new RangeError('Audio graph contains a cycle.');if(done.has(id))return;visiting.add(id);for(const e of incoming.get(id))visit(e.from);visiting.delete(id);done.add(id);}
  for(const n of nodes)visit(n.id);
  return {version:1,nodes,edges,output:input.output};
}
function tableFor(wave,harmonics,maxH){
  const out=new Float32Array(TABLE);
  for(let h=1;h<=maxH;h++){let amp=0;if(harmonics)amp=harmonics[h-1]??0;else if(wave==='saw')amp=-2/(Math.PI*h);else if(wave==='square'&&h%2)amp=4/(Math.PI*h);else if(wave==='triangle'&&h%2)amp=(h%4===1?1:-1)*8/(Math.PI*Math.PI*h*h);if(!amp)continue;for(let i=0;i<TABLE;i++)out[i]+=amp*Math.sin(TAU*i*h/TABLE);}
  let peak=1;for(const x of out)peak=Math.max(peak,Math.abs(x));for(let i=0;i<TABLE;i++)out[i]/=peak;return out;
}
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const rise=(p,t)=>p.attack>0&&t<p.attack?t/p.attack:p.decay>0&&t<p.attack+p.decay?1-(1-p.sustain)*(t-p.attack)/p.decay:p.sustain;
// A reachable FM node can create harmonics well above its instantaneous
// frequency. Render that graph at 4x and low-pass before decimation; ordinary
// non-FM graphs keep the original one-sample-per-tick path and exact bytes.
const FM_OVERSAMPLE=4, FM_RADIUS=63;
function decimateFm(high,count,factor,ceiling){
  const kernel=new Float64Array(2*FM_RADIUS+1),cutoff=.455/factor;
  let sum=0;
  for(let k=-FM_RADIUS;k<=FM_RADIUS;k++){
    const sinc=k===0?2*cutoff:Math.sin(TAU*cutoff*k)/(Math.PI*k),window=.42+.5*Math.cos(Math.PI*k/FM_RADIUS)+.08*Math.cos(2*Math.PI*k/FM_RADIUS);
    kernel[k+FM_RADIUS]=sinc*window;sum+=kernel[k+FM_RADIUS];
  }
  for(let i=0;i<kernel.length;i++)kernel[i]/=sum;
  const out=new Float32Array(count);
  for(let i=0;i<count;i++){
    const at=i*factor,lo=Math.max(-FM_RADIUS,-at),hi=Math.min(FM_RADIUS,high.length-1-at);let v=0;
    for(let k=lo;k<=hi;k++)v+=high[at+k]*kernel[k+FM_RADIUS];
    out[i]=clamp(v,-ceiling,ceiling);
  }
  return out;
}
export function renderAudioGraph(source,{sampleRate=22050,duration=1,seed=1,headroom=false}={}){
  if(!Number.isInteger(sampleRate)||sampleRate<AUDIO_GRAPH_LIMITS.minRate||sampleRate>AUDIO_GRAPH_LIMITS.maxRate||!Number.isFinite(duration)||duration<=0||duration>AUDIO_GRAPH_LIMITS.duration||!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw new RangeError('Invalid audio render settings.');
  const graph=normalizeAudioGraph(source),byId=new Map(graph.nodes.map(n=>[n.id,n])),incoming=new Map(graph.nodes.map(n=>[n.id,[]]));
  for(const e of graph.edges)incoming.get(e.to).push(e);
  const ordered=[],done=new Set();
  function visit(id){if(done.has(id))return;for(const k of incoming.get(id))visit(k.from);done.add(id);ordered.push(byId.get(id));}visit(graph.output);
  const indices=new Map(ordered.map((n,i)=>[n.id,i])),values=new Float64Array(ordered.length),count=Math.max(1,Math.round(duration*sampleRate));
  const factor=ordered.some(n=>n.type==='fm')?FM_OVERSAMPLE:1,workRate=sampleRate*factor,workCount=count*factor,out=new Float32Array(workCount);
  const states=ordered.map(n=>{
    const p=n.params,freq=clamp(p.frequency??0,0,.45*sampleRate),harm=Math.max(1,Math.min(AUDIO_GRAPH_LIMITS.harmonics,Math.floor(.45*sampleRate/Math.max(1,freq))));
    let random=(seed^0x9e3779b9)>>>0;for(const c of n.id)random=Math.imul(random^c.charCodeAt(0),16777619)>>>0;if(!random)random=1;
    const end=Math.max(0,(count-1)/sampleRate-(p.release??0)),release=Math.min(p.release??0,(count-1)/sampleRate||(p.release??0));
    return {type:n.type,p,freq,phase:p.phase??0,random,lo:0,coeff:1-Math.exp(-TAU*freq/workRate),inputs:incoming.get(n.id).filter(e=>e.input==='signal').map(e=>indices.get(e.from)),modulation:indices.get(incoming.get(n.id).find(e=>e.input==='modulation')?.from),table:n.type==='wavetable'||(['oscillator','lfo'].includes(n.type)&&p.wave!=='sine')?tableFor(p.wave,p.harmonics,harm):null,end,release,endGain:n.type==='envelope'?rise(p,end):0};
  });
  for(let i=0;i<workCount;i++){const t=i/workRate;for(let j=0;j<states.length;j++){const s=states[j],p=s.p,x=s.inputs.length?values[s.inputs[0]]:0;let y=0;
    switch(s.type){
      case 'oscillator':case 'wavetable':case 'fm':case 'lfo':{
        if(s.table){const k=s.phase*TABLE,a=k|0,u=k-a;y=s.table[a%TABLE]*(1-u)+s.table[(a+1)%TABLE]*u;}else y=Math.sin(TAU*s.phase);
        const f=s.type==='fm'?clamp(s.freq+clamp(values[s.modulation]??0,-1,1)*p.depth,0,.45*workRate):s.freq;s.phase=(s.phase+f/workRate)%1;if(s.type==='lfo')y=clamp(p.offset+p.depth*y,-1,1);break;
      }
      case 'noise':s.random^=s.random<<13;s.random^=s.random>>>17;s.random^=s.random<<5;y=(s.random>>>0)/0x80000000-1;break;
      case 'gain':y=x*p.gain*(s.modulation==null?1:(1+clamp(values[s.modulation],-1,1))*.5);break;
      case 'mix':for(const k of s.inputs)y+=values[k];break;
      case 'filter':s.lo+=s.coeff*(x-s.lo);y=p.mode==='highpass'?x-s.lo:s.lo;break;
      case 'envelope':y=x*(t<s.end||!s.release?rise(p,t):s.endGain*Math.max(0,1-(t-s.end)/s.release));break;
    }
    values[j]=Number.isFinite(y)?y:0;
  }out[i]=clamp(values.at(-1),factor===1&&!headroom?-1:-16,factor===1&&!headroom?1:16);}
  return factor===1?out:decimateFm(out,count,factor,headroom?16:1);
}
