// Original bounded JS heightfield algorithms. Existing landscape-core remains the
// compatibility path for legacy projects. No external source/assets copied.
// Units: x/z world coordinates, elevation in scene units, row-major vertices.
export const terrainDefaults=Object.freeze({width:65,height:65,originX:-16,originZ:-16,spacing:.5,amplitude:5,frequency:.08,octaves:4,ridge:.3,island:0,valley:0,seaLevel:0,warp:1.2,detailRoughness:.5,heightOffset:0,dunes:0,duneAngle:0});
const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
const mix=(a,b,t)=>a+(b-a)*t;
const smooth=t=>t*t*(3-2*t);
const number=(v,fallback,min,max,name,integer=false)=>{
 v=v===undefined?fallback:v;
 if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max||(integer&&!Number.isInteger(v)))throw Error(name+' outside supported range');
 return v;
};
const cancel=signal=>{if(signal?.aborted)throw Error('Terrain evaluation cancelled');};
const hash=(x,z,s)=>{
 let v=Math.imul(x|0,0x1b873593)^Math.imul(z|0,0x85ebca6b)^Math.imul(s|0,0xc2b2ae35);
 v=Math.imul(v^(v>>>16),0x7feb352d);v=Math.imul(v^(v>>>15),0x846ca68b);
 return ((v^(v>>>16))>>>0)/4294967296;
};
function noise(x,z,seed){
 const i=Math.floor(x),j=Math.floor(z),u=smooth(x-i),v=smooth(z-j);
 return 2*mix(mix(hash(i,j,seed),hash(i+1,j,seed),u),mix(hash(i,j+1,seed),hash(i+1,j+1,seed),u),v)-1;
}
function validateField(f){
 if(!f||!Number.isInteger(f.width)||!Number.isInteger(f.height)||f.width<2||f.height<2||f.width>513||f.height>513||
 !Array.isArray(f.origin)||f.origin.length!==2||!f.origin.every(Number.isFinite)||typeof f.spacing!=='number'||!Number.isFinite(f.spacing)||f.spacing<=0||
 !(f.heights instanceof Float32Array)||f.heights.length!==f.width*f.height||!f.heights.every(Number.isFinite))
 throw Error('Invalid heightfield');
 for(const [key,a] of Object.entries(f.fields??{}))if(!(a instanceof Float32Array)||a.length!==f.heights.length||!a.every(Number.isFinite))throw Error('Invalid heightfield field '+key);
 return f;
}
function copyField(f,heights=f.heights,fields=f.fields){
 return {...f,origin:f.origin.slice(),heights:new Float32Array(heights),fields:Object.fromEntries(Object.entries(fields??{}).map(([k,a])=>[k,a instanceof Float32Array?new Float32Array(a):a]))};
}
// Dependent fields must not silently survive height changes. Retain authored
// mask/ridge values and optional previous hydraulic diagnostic accounting.
function invalidateHeightDerived(f,{preserveSimulation=false}={}){
 delete f.source;delete f.downstream;delete f.ocean;delete f.placements;
 for(const k of ['gradientX','gradientZ','flow','lakeDepth','standingWater','riverMask','coast','sinkFill','temperature','moisture','density','speciesDensity',...weights])delete f.fields[k];
 if(!(preserveSimulation&&f.waterKind==='simulation')){delete f.fields.waterDepth;delete f.fields.sediment;delete f.waterKind;}
}
function invalidateClimateDerived(f){
 delete f.placements;delete f.fields.density;delete f.fields.speciesDensity;
}
function neighbors(i,w,h,fn){
 const x=i%w,z=(i-x)/w;
 if(x>0)fn(i-1);if(x<w-1)fn(i+1);if(z>0)fn(i-w);if(z<h-1)fn(i+w);
}
function slopeAt(f,x,z){
 const {width:w,height:h,heights:a,spacing:s}=f;
 const i=z*w+x;
 if(f.fields?.gradientX&&f.fields?.gradientZ)return [f.fields.gradientX[i],f.fields.gradientZ[i]];
 const l=Math.max(0,x-1),r=Math.min(w-1,x+1),d=Math.max(0,z-1),u=Math.min(h-1,z+1);
 return [(a[z*w+r]-a[z*w+l])/((r-l)*s),(a[u*w+x]-a[d*w+x])/((u-d)*s)];
}
function slopeField(f){
 return Float32Array.from(f.heights,(_,i)=>{const [x,z]=slopeAt(f,i%f.width,Math.floor(i/f.width));return Math.atan(Math.hypot(x,z));});
}
function sourceSample(X,Z,p,seed){
 const {amplitude:amp,frequency:freq,octaves:oct,ridge,island,valley,seaLevel,radius,centerX:cx,centerZ:cz,warp,detailRoughness,heightOffset,dunes,duneAngle}=p;
 const wx=X+noise(X*freq*.68,Z*freq*.68,seed^617)*warp,wz=Z+noise((X+47)*freq*.68,(Z-31)*freq*.68,seed^931)*warp;
 let low=0,r=0,weight=0,gain=1,f=freq;
 for(let o=0;o<oct;o++){
  const n=noise(wx*f,wz*f,(seed+Math.imul(o,7919))>>>0);
  low+=n*gain;r+=(1-Math.abs(n))**2*gain;weight+=gain;gain*=mix(.34,.64,detailRoughness);f*=2;
 }
 const distance=Math.hypot(X-cx,Z-cz)/radius,edge=clamp(1-distance),fall=smooth(edge);
 const channel=Math.exp(-(((X-cx+Math.sin((Z-cz)*freq*2)*radius*.3)/(radius*.26))**2));
 let relief=mix(low/weight,r/weight*1.5-.55,ridge)-valley*.65*channel;
 if(dunes>0){
  const angle=duneAngle*Math.PI/180,u=X*Math.cos(angle)+Z*Math.sin(angle),v=-X*Math.sin(angle)+Z*Math.cos(angle);
  const phase=u*freq*1.6+.3*noise(v*freq*.5,0,seed^581)+.08*noise(u*freq,v*freq,seed^713);
  const t=phase-Math.floor(phase),crest=.72;
  // Asymmetric slip-face dunes; continuously rounded base and crest.
  const dune=t<crest?smooth(t/crest):1-smooth((t-crest)/(1-crest));
  relief=mix(relief,.9*dune-.4+.17*noise(X*freq*.35,Z*freq*.35,seed^313),dunes);
 }
 const y=amp*relief;
 // Broader, longer beach ramp around islands rather than a small summit.
 return [Math.fround(seaLevel+heightOffset+mix(y,y*fall+amp*(fall-.36),island)),r/weight,mix(1,fall,island)];
}
export function heightfield(params={},seed=17,signal){
 return buildField(params,seed,signal,257);
}
function buildField(params,seed,signal,limit){
 const p={...terrainDefaults,...params};
 const w=number(p.width,65,2,limit,'width',true),h=number(p.height,65,2,limit,'height',true),
 x0=number(p.originX,-16,-1e6,1e6,'originX'),z0=number(p.originZ,-16,-1e6,1e6,'originZ'),
 spacing=number(p.spacing,.5,limit===513?.005:.01,100,'spacing');
 const source={amplitude:number(p.amplitude,5,0,100,'amplitude'),
 frequency:number(p.frequency,.08,.0001,10,'frequency'),octaves:number(p.octaves,4,1,8,'octaves',true),
 ridge:number(p.ridge,.3,0,1,'ridge'),island:number(p.island,0,0,1,'island'),valley:number(p.valley,0,0,1,'valley'),
 seaLevel:number(p.seaLevel,0,-100,100,'seaLevel'),radius:number(p.radius,15,.1,1e5,'radius'),
 centerX:number(p.centerX,0,-1e6,1e6,'centerX'),centerZ:number(p.centerZ,0,-1e6,1e6,'centerZ'),
 warp:number(p.warp,1.2,0,100,'warp'),detailRoughness:number(p.detailRoughness,.5,0,1,'detailRoughness'),heightOffset:number(p.heightOffset,0,-100,100,'heightOffset'),dunes:number(p.dunes,0,0,1,'dunes'),duneAngle:number(p.duneAngle,0,-360,360,'duneAngle')};
 seed=number(seed,17,0,0xffffffff,'seed',true);
 const a=new Float32Array(w*h),mask=new Float32Array(w*h),ridged=new Float32Array(w*h),
 dx=new Float32Array(w*h),dz=new Float32Array(w*h),hw=w+2,halo=new Float32Array(hw*(h+2));
 // A one-sample halo is sampled from world-space coordinates; adjacent tiles
 // independently evaluate exactly the same derivative at their shared edge.
 // It is not exported, and raw-source metadata enables coherent upwind climate.
 for(let z=-1;z<=h;z++){
  cancel(signal);
  for(let x=-1;x<=w;x++){
   const [y,r,m]=sourceSample(x0+x*spacing,z0+z*spacing,source,seed);
   halo[(z+1)*hw+x+1]=y;
   if(z>=0&&z<h&&x>=0&&x<w){const i=z*w+x;a[i]=y;ridged[i]=r;mask[i]=m;}
  }
 }
 for(let z=0;z<h;z++)for(let x=0;x<w;x++){
  const i=z*w+x,j=(z+1)*hw+x+1;
  dx[i]=(halo[j+1]-halo[j-1])/(2*spacing);dz[i]=(halo[j+hw]-halo[j-hw])/(2*spacing);
 }
 const out={width:w,height:h,origin:[x0,z0],spacing,heights:a,fields:{mask,ridge:ridged,gradientX:dx,gradientZ:dz},seaLevel:source.seaLevel,source:{params:source,seed}};
 out.fields.slope=slopeField(out);return out;
}
export function sampleHeightfield(f,x,z){
 const {origin:[ox,oz],spacing:s,width:w,height:h,heights:a}=f;
 const X=(x-ox)/s,Z=(z-oz)/s;
 if(!Number.isFinite(X)||!Number.isFinite(Z)||X<0||Z<0||X>w-1||Z>h-1)return null;
 const i=Math.min(w-2,Math.floor(X)),j=Math.min(h-2,Math.floor(Z));
 return mix(mix(a[j*w+i],a[j*w+i+1],X-i),mix(a[(j+1)*w+i],a[(j+1)*w+i+1],X-i),Z-j);
}
const maxWork=14_000_000;
function stepsFor(f,p,defaultSteps){
 const n=number(p.steps,defaultSteps,0,256,'steps',true);
 if(n*f.heights.length>maxWork)throw Error('Terrain solver work budget exceeded; reduce steps or resolution');
 return n;
}
// Explicit conservative water/sediment transport. All fluxes are computed from
// the previous state then accumulated; outgoing flux <= available water.
// Open boundary outflow is tracked separately. Closed boundaries preserve mass.
export function hydraulicErosion(input,p={},signal){
 const f=validateField(input),{width:w,height:h,spacing:s}=f,N=w*h,
 steps=stepsFor(f,p,24),rain=number(p.rain,.035,0,1,'rain'),
 evaporation=number(p.evaporation,.08,0,1,'evaporation'),
 capacity=number(p.capacity,3,0,8,'capacity'),erosion=number(p.erosion,.2,0,1,'erosion'),
 deposition=number(p.deposition,.3,0,1,'deposition'),flowRate=number(p.flowRate,.6,0,1,'flowRate'),
 closed=p.closed??true;
 if(typeof closed!=='boolean')throw Error('closed must be boolean');
 const a=Float64Array.from(f.heights),water=new Float64Array(N),sediment=new Float64Array(N),
 dw=new Float64Array(N),ds=new Float64Array(N),speed=new Float64Array(N);
 const metrics={rain:0,evaporated:0,outflow:0,sedimentOut:0};
 for(let step=0;step<steps;step++){
  cancel(signal);dw.fill(0);ds.fill(0);speed.fill(0);
  for(let i=0;i<N;i++)water[i]+=rain;
  metrics.rain+=rain*N;
  for(let i=0;i<N;i++){
   const surface=a[i]+water[i];
   let total=0,maxDrop=0;
   neighbors(i,w,h,j=>{const delta=Math.max(0,surface-a[j]-water[j]);total+=delta;maxDrop=Math.max(maxDrop,delta);});
   const boundary=i%w===0||i%w===w-1||i<w||i>=N-w;
   const exit=closed||!boundary?0:Math.max(0,water[i]);
   total+=exit;
   if(total<=1e-12||water[i]<=0)continue;
   const out=Math.min(water[i],total*.25)*flowRate;
   const sedimentOut=sediment[i]*out/water[i];
   speed[i]=maxDrop*out/s;
   dw[i]-=out;ds[i]-=sedimentOut;
   neighbors(i,w,h,j=>{const fraction=Math.max(0,surface-a[j]-water[j])/total;dw[j]+=out*fraction;ds[j]+=sedimentOut*fraction;});
   metrics.outflow+=out*exit/total;metrics.sedimentOut+=sedimentOut*exit/total;
  }
  for(let i=0;i<N;i++){
   water[i]=Math.max(0,water[i]+dw[i]);sediment[i]=Math.max(0,sediment[i]+ds[i]);
   const target=capacity*speed[i];
   if(sediment[i]>target){const d=(sediment[i]-target)*deposition;sediment[i]-=d;a[i]+=d;}
   else{const e=Math.min((target-sediment[i])*erosion,s*.2);a[i]-=e;sediment[i]+=e;}
   const e=water[i]*evaporation;water[i]-=e;metrics.evaporated+=e;
  }
 }
 const out=copyField(f,Float32Array.from(a));
 invalidateHeightDerived(out);out.fields.waterDepth=Float32Array.from(water);out.waterKind="simulation";
 out.fields.sediment=Float32Array.from(sediment);
 out.fields.slope=slopeField(out);out.metrics=metrics;
 return out;
}
// Jacobi redistribution to neighbours above the talus threshold. Flux partition
// capped by max excess * 0.5 to avoid one-cell overshoot at high rates.
export function thermalErosion(input,p={},signal){
 const f=validateField(input),{width:w,height:h,spacing:s}=f,N=w*h,
 steps=stepsFor(f,p,24),talus=number(p.talus,.45,0,8,'talus')*s,rate=number(p.rate,.6,0,1,'rate');
 const a=Float64Array.from(f.heights),delta=new Float64Array(N);
 for(let step=0;step<steps;step++){
  cancel(signal);delta.fill(0);
  for(let i=0;i<N;i++){
   let total=0,max=0;
   neighbors(i,w,h,j=>{const d=Math.max(0,a[i]-a[j]-talus);total+=d;max=Math.max(max,d);});
   if(total<=1e-12)continue;
   const amount=max*rate*.5;delta[i]-=amount;
   neighbors(i,w,h,j=>{delta[j]+=amount*Math.max(0,a[i]-a[j]-talus)/total;});
  }
  for(let i=0;i<N;i++)a[i]+=delta[i];
 }
 const out=copyField(f,Float32Array.from(a));invalidateHeightDerived(out,{preserveSimulation:true});out.fields.slope=slopeField(out);
 return out;
}
class MinHeap{
 constructor(a){this.a=a;this.h=[];}
 less(i,j){return this.a[i]<this.a[j]||(this.a[i]===this.a[j]&&i<j);}
 push(i){const h=this.h;let n=h.length;h.push(i);while(n){const p=(n-1)>>1;if(!this.less(h[n],h[p]))break;[h[n],h[p]]=[h[p],h[n]];n=p;}}
 pop(){const h=this.h,first=h[0],tail=h.pop();if(h.length){h[0]=tail;let p=0;while(true){let n=p*2+1;if(n>=h.length)break;if(n+1<h.length&&this.less(h[n+1],h[n]))n++;if(!this.less(h[n],h[p]))break;[h[n],h[p]]=[h[p],h[n]];p=n;}}return first;}
}
// Priority flood creates an acyclic drainage forest even on plateaus and
// enclosed sinks. Processing order determines stable equal-height parent ties.
export function drainage(input,p={},signal){
 const f=validateField(input),{width:w,height:h,heights:a}=f,N=a.length,level=number(p.seaLevel,f.seaLevel??0,-200,200,'seaLevel'),
 threshold=number(p.riverThreshold,Math.max(4,N/80),1,N,'riverThreshold'),riverDepth=number(p.riverDepth,.18,0,4,'riverDepth'),ocean=p.ocean??true;
 if(typeof ocean!=='boolean')throw Error('ocean must be boolean');
 const filled=new Float32Array(a),seen=new Uint8Array(N),downstream=new Int32Array(N).fill(-1),order=new Int32Array(N),heap=new MinHeap(filled);
 for(let i=0;i<N;i++)if(i%w===0||i%w===w-1||i<w||i>=N-w){seen[i]=1;heap.push(i);}
 let count=0;
 while(heap.h.length){
  if((count&1023)===0)cancel(signal);
  const i=heap.pop();order[count++]=i;
  neighbors(i,w,h,j=>{if(seen[j])return;seen[j]=1;filled[j]=Math.max(a[j],filled[i]);downstream[j]=i;heap.push(j);});
 }
 const flow=new Float32Array(N).fill(1);
 for(let k=N-1;k>=0;k--){const i=order[k],j=downstream[i];if(j>=0)flow[j]+=flow[i];}
 const lakeDepth=new Float32Array(N),waterDepth=new Float32Array(N),standingWater=new Float32Array(N),riverMask=new Float32Array(N),coast=new Float32Array(N);
 for(let i=0;i<N;i++){
  lakeDepth[i]=Math.max(0,filled[i]-a[i]);
  const sea=ocean?Math.max(0,level-a[i]):0;
  riverMask[i]=downstream[i]>=0?clamp(Math.log2(flow[i]/threshold+1)-1,0,1):0;
  coast[i]=ocean?1-clamp(Math.abs(a[i]-level)/(f.spacing*2)):0;
  standingWater[i]=Math.max(sea,lakeDepth[i]);waterDepth[i]=Math.max(standingWater[i],riverDepth*riverMask[i]);
 }
 const out=copyField(f);invalidateClimateDerived(out);for(const k of ["temperature","moisture",...weights])delete out.fields[k];Object.assign(out.fields,{flow,lakeDepth,waterDepth,standingWater,riverMask,coast,sinkFill:filled});out.downstream=downstream;out.seaLevel=level;out.waterKind="drainage";out.ocean=ocean;
 return out;
}
const weights=['biomeWater','biomeGrass','biomeForest','biomeDesert','biomeSnow','biomeRock'];
// Climate is an artist-scale approximation, not a meteorological simulator.
export function climate(input,p={},seed=17,signal){
 const f=validateField(input),{width:w,height:h,spacing:s,origin:[ox,oz],heights:a}=f,N=a.length,level=number(p.seaLevel,f.seaLevel??0,-200,200,'seaLevel'),
 base=number(p.baseTemperature,.78,0,1,'baseTemperature'),lapse=number(p.lapseRate,.055,0,1,'lapseRate'),
 moisture=number(p.moisture,.6,0,1,'moisture'),latitude=number(p.latitude,.12,0,1,'latitude'),wind=number(p.wind,1,-1,1,'wind'),frequency=number(p.frequency,.045,.0001,10,'frequency');
 const out=copyField(f),t=new Float32Array(N),m=new Float32Array(N),sl=slopeField(f),b=weights.map(()=>new Float32Array(N));
 for(let z=0;z<h;z++){
  cancel(signal);
  let shadow=0,previous=a[z*w+(wind>=0?0:w-1)];
  for(let j=0;j<w;j++){
   const x=wind>=0?j:w-1-j,i=z*w+x,X=ox+x*s,Z=oz+z*s;
   const n=noise(X*frequency,Z*frequency,seed),n2=noise((X+91)*frequency,(Z-77)*frequency,seed);
   if(f.source){
    // Estimate leeward shelter from a fixed finite world-space fetch. Neither
    // the direction nor length depends on where the requested tile starts.
    const direction=wind>=0?1:-1,fetch=4;
    let obstruction=0;
    for(let k=1;k<=fetch;k++){
     const upstream=sourceSample(X-direction*k*4,Z,f.source.params,f.source.seed)[0];
     obstruction=Math.max(obstruction,(upstream-a[i])/(k*4));
    }
    shadow=clamp(obstruction*.26*Math.abs(wind),0,.75);
   }else shadow=clamp(shadow*.975+Math.abs(wind)*Math.max(0,a[i]-previous)*.055,0,.75);
   previous=a[i];
   const water=clamp(f.waterKind==="simulation"?0:(f.fields?.waterDepth?.[i]??0),0,1);
   t[i]=clamp(base-lapse*Math.max(0,a[i]-level)-latitude*clamp(Math.abs(Z)/100)+.10*n);
   m[i]=clamp(moisture+.25*n2-shadow+.35*water);
   const snow=smooth(clamp((.35-t[i])/.27)),rock=smooth(clamp((sl[i]-.5)/.7))*(1-snow);
   const waterWeight=clamp(water*4),land=1-waterWeight,usable=1-snow-rock;
   const forest=smooth(clamp((m[i]-.4)/.5))*smooth(clamp((t[i]-.24)/.4));
   const desert=smooth(clamp((.47-m[i])/.35))*smooth(clamp((t[i]-.35)/.5));
   const values=[waterWeight,land*usable*(1-forest)*(1-desert),land*usable*forest,land*usable*desert*(1-forest),land*snow,land*rock];
   const total=values.reduce((a,v)=>a+v,0);
   values.forEach((v,k)=>b[k][i]=v/total);
  }
 }
 invalidateClimateDerived(out);Object.assign(out.fields,{temperature:t,moisture:m,slope:sl},Object.fromEntries(weights.map((name,i)=>[name,b[i]])));
 out.seaLevel=level;return out;
}
// Bounded deterministic placement on the terrain grid; competition is a
// distance exclusion, years increase tree establishment over understory.
export function ecosystem(input,p={},seed=17,signal){
 const f=validateField(input),{width:w,height:h,origin:[ox,oz],spacing:s,heights:a}=f,N=a.length,
 distance=number(p.spacing,1.6,.05,100,'spacing'),density=number(p.density,.65,0,1,'density'),
 years=number(p.years,20,0,200,'years'),max=number(p.maxPlants,2000,0,8000,'maxPlants',true);
 const out=copyField(f),map=new Float32Array(N),speciesDensity=new Float32Array(N),placements=[],bins=new Map();
 const fields=f.fields??{},sl=fields.slope??slopeField(f),key=(x,z)=>x+','+z;
 const offsets=Array.from({length:N},(_,i)=>i);
 // Stable Fisher-Yates; no engine-dependent random sort or iteration order.
 let state=seed>>>0;
 for(let i=N-1;i>0;i--){state=(Math.imul(state,1664525)+1013904223)>>>0;const j=state%(i+1);[offsets[i],offsets[j]]=[offsets[j],offsets[i]];}
 for(let k=0;k<N;k++){
  if((k&1023)===0)cancel(signal);
  const i=offsets[k],x=ox+(i%w)*s,z=oz+Math.floor(i/w)*s;
  const forest=fields.biomeForest?.[i]??.45,grass=fields.biomeGrass?.[i]??.5,
  desert=fields.biomeDesert?.[i]??0,snow=fields.biomeSnow?.[i]??0,water=fields.biomeWater?.[i]??0;
  const suitability=clamp((forest+grass*.8+desert*.35+snow*.15)*(1-water)*clamp(1-sl[i]/1.2));
  const mask=clamp(fields.mask?.[i]??1);
  map[i]=suitability*density*mask;speciesDensity[i]=forest*clamp(years/30)*mask;
  if(placements.length>=max||map[i]<=0||hash(i,123,seed)>=map[i])continue;
  const gx=Math.floor(x/distance),gz=Math.floor(z/distance);let blocked=false;
  for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++)for(const p of bins.get(key(gx+dx,gz+dz))??[])if((p.x-x)**2+(p.z-z)**2<distance**2-1e-10)blocked=true;
  if(blocked)continue;
  const r=hash(i,321,seed),species=desert>.55?'cactus':snow>.55?'alpine':r<clamp(forest*years/30)?'tree':r<.55?'shrub':'grass';
  const plant={x,y:a[i],z,index:i,species,scale:.65+.7*hash(i,456,seed)};
  placements.push(plant);const bin=key(gx,gz);if(!bins.has(bin))bins.set(bin,[]);bins.get(bin).push(plant);
 }
 out.fields.density=map;out.fields.speciesDensity=speciesDensity;out.placements=placements;return out;
}
// Color values are linear-light; preserve dark forest/rock contrast under the
// viewport's sRGB output and use subtle global multi-scale breakup.
const palette=[[.035,.115,.13],[.19,.29,.065],[.045,.14,.037],[.57,.33,.125],[.79,.88,.94],[.24,.216,.18]];
function terrainColor(f,i){
 const weightsPresent=weights.every(k=>f.fields?.[k]?.length===f.heights.length);
 const X=f.origin[0]+(i%f.width)*f.spacing,Z=f.origin[1]+Math.floor(i/f.width)*f.spacing;
 const grain=noise(X*1.9,Z*1.9,991),patch=noise(X*.27,Z*.27,1091);
 if(weightsPresent){
  const c=[0,0,0],rock=f.fields.biomeRock[i],desert=f.fields.biomeDesert[i],snow=f.fields.biomeSnow[i];
  for(let k=0;k<weights.length;k++)for(let q=0;q<3;q++)c[q]+=palette[k][q]*f.fields[weights[k]][i];
  // Warm exposed sediment on rock; shallow shoreline deposits shift towards
  // tan sand, and the snow layer remains less noisy than bare land.
  const shore=(f.fields.coast?.[i]??0)*(1-f.fields.biomeWater[i])*.34;
  const band=.91+.13*Math.sin(f.heights[i]*1.7+patch*2)*rock;
  const detail=(1+(.12*patch+.07*grain+.05*desert*grain)*(1-.65*snow))*band;
  return c.map((v,k)=>clamp(mix(v,[.43,.28,.12][k],shore)*detail));
 }
 const sl=f.fields?.slope?.[i]??0,t=clamp(sl/.75);return [mix(.16,.31,t),mix(.28,.26,t),mix(.073,.17,t)].map(v=>clamp(v*(1+.1*grain+.1*patch)));
}
// Split a shared fully evaluated grid into tiles. Border positions, normals and
// colors are computed from global samples (one-cell halo), not each tile alone.
// Chunk meshes are realized editable indexed geometry, not rendering-only LOD.
function* terrainTilesValidated(f,p={},signal){
 const {width:w,height:h,origin:[ox,oz],spacing:s,heights:a}=f,
 size=number(p.chunkSize,32,4,128,'chunkSize',true),water=f.waterKind==='simulation'&&!p.simulationWater?null:(f.fields?.standingWater??f.fields?.waterDepth);
 const single=p.singleTile??false;if(typeof single!=='boolean')throw Error('singleTile must be boolean');
 const tileX=number(p.tileX,0,0,Math.ceil((w-1)/size)-1,'tileX',true),tileZ=number(p.tileZ,0,0,Math.ceil((h-1)/size)-1,'tileZ',true);
 const startX=single?tileX*size:0,startZ=single?tileZ*size:0,endX=single?startX+1:w-1,endZ=single?startZ+1:h-1;
 // Keep each placement exactly once under half-open chunk ownership. The
 // last tile also owns the final grid edge (not a phantom next tile).
 const plantBins=new Map(),lastX=Math.ceil((w-1)/size)-1,lastZ=Math.ceil((h-1)/size)-1;
 for(const plant of f.placements??[]){
  const gx=(plant.x-ox)/s,gz=(plant.z-oz)/s;
  if(!Number.isFinite(gx)||!Number.isFinite(gz)||gx<0||gz<0||gx>w-1||gz>h-1)throw Error('Terrain placement outside snapshot');
  const k=Math.min(lastX,Math.floor(gx/size))+','+Math.min(lastZ,Math.floor(gz/size));
  if(!plantBins.has(k))plantBins.set(k,[]);
  plantBins.get(k).push(plant);
 }
 for(let z0=startZ;z0<endZ;z0+=size)for(let x0=startX;x0<endX;x0+=size){
  cancel(signal);
  const parts=[];let triangles=0;
  const nx=Math.min(size,w-1-x0)+1,nz=Math.min(size,h-1-z0)+1,N=nx*nz,
  positions=new Float32Array(N*3),normals=new Float32Array(N*3),uv=new Float32Array(N*2),colors=new Float32Array(N*3),indices=new Uint32Array((nx-1)*(nz-1)*6);
  let ptr=0;
  for(let z=0;z<nz;z++)for(let x=0;x<nx;x++){
   const gx=x0+x,gz=z0+z,g=gz*w+gx,i=z*nx+x;
   positions.set([ox+gx*s,a[g],oz+gz*s],i*3);
   const [dx,dz]=slopeAt(f,gx,gz),len=Math.hypot(dx,1,dz);
   normals.set([-dx/len,1/len,-dz/len],i*3);uv.set([(ox+gx*s)/16,(oz+gz*s)/16],i*2);colors.set(terrainColor(f,g),i*3);
   if(x<nx-1&&z<nz-1){indices.set([i,i+nx,i+1,i+1,i+nx,i+nx+1],ptr);ptr+=6;}
  }
  triangles+=indices.length/3;
  parts.push({positions,indices,normals,uv,colors,material:'terrain',color:[1,1,1]});
  if(p.water!==false&&water?.length===w*h){
   const wp=[],wi=[],wn=[],wu=[];
   for(let z=0;z<nz-1;z++)for(let x=0;x<nx-1;x++){
    const gx=x+x0,gz=z+z0,corners=[[gx,gz],[gx,gz+1],[gx+1,gz],[gx+1,gz+1]];
    const d=corners.map(([X,Z])=>water[Z*w+X]);if(d.every(v=>v<=.02))continue;
    const vertices=corners.map(([X,Z],i)=>{const ground=a[Z*w+X],depth=d[i];
      // Use signed sea distance for dry corners to avoid extending ocean
      // surfaces up a cliff. Inland flow has sampled (unsigned) depth.
      const signed=depth>0?depth:(f.ocean===false?0:Math.min(0,(f.seaLevel??ground)-ground));
      return [X,Z,ground,depth,signed];
    });
    for(const triangle of [[0,1,2],[2,1,3]]){
     const poly=[];let prev=vertices[triangle[2]];
     for(const v of triangle.map(i=>vertices[i])){
      const aInside=prev[4]>.02,bInside=v[4]>.02;
      if(aInside!==bInside){
       const t=(.02-prev[4])/(v[4]-prev[4]);
       const cut=prev.map((n,k)=>mix(n,v[k],t));cut[3]=.02;poly.push(cut);
      }
      if(bInside)poly.push(v);
      prev=v;
     }
     if(poly.length<3)continue;
     const start=wp.length/3;
     for(const [X,Z,ground,depth] of poly){wp.push(ox+X*s,ground+Math.max(.007,depth),oz+Z*s);wn.push(0,1,0);wu.push((ox+X*s)/16,(oz+Z*s)/16);}
     for(let i=1;i<poly.length-1;i++)wi.push(start,start+i,start+i+1);
    }
   }
   if(wi.length){triangles+=wi.length/3;parts.push({positions:Float32Array.from(wp),indices:Uint32Array.from(wi),normals:Float32Array.from(wn),uv:Float32Array.from(wu),material:'water',color:[.045,.18,.24]});}
   // Watercourses follow actual parent links, separate from standing-water
   // polygons. The source vertex owns each link, ensuring no duplicate
   // segments where tiles meet. Width is bounded to one sample interval.
   if(f.downstream&&f.fields.riverMask){
    const rp=[],ri=[],rn=[],ru=[],rm=f.fields.riverMask;
    const half=i=>s*mix(.06,.38,rm[i]);
    for(let gz=z0;gz<z0+nz-1;gz++)for(let gx=x0;gx<x0+nx-1;gx++){
     const i=gz*w+gx,j=f.downstream[i];if(j<0||rm[i]<=.001||water[i]>.04)continue;
     const tx=j%w,tz=Math.floor(j/w),dx=tx-gx,dz=tz-gz,len=Math.hypot(dx,dz);if(len<=0)continue;
     const x=ox+gx*s,z=oz+gz*s,X=ox+tx*s,Z=oz+tz*s,px=-dz/len,pz=dx/len,first=rp.length/3;
     for(const [vx,vz,k,sign] of [[x,z,i,1],[x,z,i,-1],[X,Z,j,1],[X,Z,j,-1]]){
      const qx=vx+px*half(k)*sign,qz=vz+pz*half(k)*sign;
      const surface=sampleHeightfield(f,qx,qz)??a[k];
      rp.push(qx,surface+Math.max(.015,(f.fields.waterDepth[k]-water[k])*.22),qz);rn.push(0,1,0);ru.push(qx/16,qz/16);
     }
     ri.push(first,first+2,first+1,first+2,first+3,first+1);
    }
    if(ri.length){triangles+=ri.length/3;parts.push({positions:Float32Array.from(rp),indices:Uint32Array.from(ri),normals:Float32Array.from(rn),uv:Float32Array.from(ru),material:'river',color:[.035,.14,.17]});}
   }
  }
  yield {tileX:x0/size,tileZ:z0/size,parts,triangles,placements:(plantBins.get(x0/size+','+z0/size)??[]).map(p=>({...p}))};
 }
}
export function meshTerrain(input,p={},signal){
 const f=validateField(input),parts=[],placements=[];let triangles=0,vertices=0,bytes=0;
 for(const tile of terrainTilesValidated(f,p,signal)){
  triangles+=tile.triangles;
  for(const part of tile.parts){vertices+=part.positions.length/3;bytes+=Object.values(part).reduce((n,v)=>n+(v?.byteLength??0),0);}
  const budget=p.budget;
  if(vertices>(budget?.maxVertices??Infinity)||triangles>(budget?.maxTriangles??Infinity)||bytes>(budget?.maxBytes??Infinity)||parts.length+tile.parts.length>(budget?.maxParts??Infinity))
   throw Error('Terrain mesh exceeds geometry budget; reduce resolution or choose a single tile');
  parts.push(...tile.parts);placements.push(...tile.placements);
 }
 // Retain original deterministic placement order for the complete region.
 const retained=p.singleTile?placements:(f.placements??[]).map(p=>({...p}));
 return {parts,metadata:{triangles,width:f.width,height:f.height,chunkSize:p.chunkSize??32,placements:retained.length,...(retained.length?{ecosystemPlacements:retained}:{})}};
}
// Shared bounded world snapshot: solve continuous water/sediment across
// chunk edges once, never run an isolated erosion solve on each tile.
// This is a finite region, not an unbounded terrain simulation.
export function createTerrainRegion(params={},seed=17,signal){
 const chunkSize=number(params.chunkSize,32,4,128,'chunkSize',true);
 const refinement=number(params.refinement,1,1,2,'refinement',true);
 const chunksX=refinement*number(params.chunksX,2,1,64,'chunksX',true),chunksZ=refinement*number(params.chunksZ,2,1,64,'chunksZ',true);
 const width=chunkSize*chunksX+1,height=chunkSize*chunksZ+1;
 if(width>513||height>513)throw Error('Terrain region exceeds sample budget; reduce tile count or resolution');
 const spacing=number(params.spacing,.5,.01,100,'spacing')/refinement;
 let field=buildField({...params.terrain,width,height,spacing,originX:params.originX??-(width-1)*spacing*.5,originZ:params.originZ??-(height-1)*spacing*.5},seed,signal,513);
 for(const [config,solver] of [[params.hydraulic,(f,p)=>hydraulicErosion(f,p,signal)],[params.thermal,(f,p)=>thermalErosion(f,p,signal)],[params.drainage,(f,p)=>drainage(f,p,signal)],[params.climate,(f,p)=>climate(f,p,seed,signal)],[params.ecosystem,(f,p)=>ecosystem(f,p,seed,signal)]]){
  cancel(signal);
  if(config===undefined||config===false)continue;
  if(config!==true&&(config===null||Array.isArray(config)||typeof config!=='object'))throw Error('Invalid terrain region operation');
  field=solver(field,config===true?{}:config);
 }
 return {heightfield:field,chunkSize,chunksX,chunksZ};
}
// Iterator holds the shared heightfield and one tile's arrays, directly
// yielding ownership to its consumer. No clone of the full world or list of
// accumulated parts. Async yields allow cancellation between tile batches.
export async function* streamTerrainTiles(input,p={}){
 const f=validateField(input),signal=p.signal;
 const yieldEvery=number(p.yieldEvery,1,1,64,'yieldEvery',true);
 const tileCount=p.singleTile?1:Math.ceil((f.width-1)/(p.chunkSize??32))*Math.ceil((f.height-1)/(p.chunkSize??32));
 let done=0;
 for(const tile of terrainTilesValidated(f,p,signal)){
  cancel(signal);yield {...tile,progress:++done/tileCount};
  if(done%yieldEvery===0){await new Promise(r=>setTimeout(r,0));cancel(signal);}
 }
}

